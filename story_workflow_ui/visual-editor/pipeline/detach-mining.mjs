// Detach Diff Mining (Bước 3): learn from what the user changed by hand in Studio.
//   1. Right after a successful apply, `snapshotApplied` reads the compiled scene document back over HTTP
//      (GET /api/projects/:id, read-only) and keeps it as scenes/<S>.applied-doc.json.
//   2. When a scene is later detached (user edited it in Studio → apply returns 409 SCENE_DETACHED),
//      `mineDetach` reads the user's document and stores the pair {direction, aiDocument, userDocument, diff}
//      in creative-memory/detach-pairs/. Nothing is written to Studio; the SQLite is never touched.
//   node visual-editor/pipeline/detach-mining.mjs --series=<s> --episode=<e> --project=<id> [--scene=S03]
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { StudioClient, episodePaths, fail, readJson, runCli, writeJson } from './common.mjs';

export const DETACH_PAIRS_DIR = resolve(import.meta.dirname, '../../../creative-memory/detach-pairs');
const appliedDocPath = (paths, sceneId) => join(paths.scenesDir, `${sceneId}.applied-doc.json`);
const studioIdOf = (scene, sceneId) => scene.id === sceneId || scene.id?.endsWith(`-${sceneId}`) || scene.id?.endsWith(`/${sceneId}`) || scene.scenePlan?.plan?.scene === sceneId || scene.scenePlan?.plan?.id === sceneId;

async function findScene(client, projectId, sceneId) {
  const project = await client.json(`/api/projects/${encodeURIComponent(projectId)}`);
  return (project.scenes ?? []).find(s => studioIdOf(s, sceneId)) ?? null;
}

/** Keep the compiled document as the AI side of a future diff pair. Read-only on Studio. */
export async function snapshotApplied(client, paths, { projectId, sceneId, extra = {} }) {
  const scene = await findScene(client, projectId, sceneId);
  if (!scene?.document) return null;
  const snap = { studioSceneId: scene.id, revision: scene.document.revision ?? null, digest: scene.planState?.digest ?? null, savedAt: new Date().toISOString(), ...extra, document: scene.document };
  writeJson(appliedDocPath(paths, sceneId), snap);
  return snap;
}

const flat = (value, prefix = '', out = {}) => {
  if (value && typeof value === 'object' && !Array.isArray(value)) { for (const [k, v] of Object.entries(value)) flat(v, prefix ? `${prefix}.${k}` : k, out); }
  else if (Array.isArray(value) && value.length && value.every(v => v && typeof v === 'object')) value.forEach((v, i) => flat(v, `${prefix}[${i}]`, out));
  else out[prefix] = JSON.stringify(value);
  return out;
};
/** Generalise a changed path into a field kind: "layers.<k>.keyframes[3].x" → "keyframes.x". */
const fieldKind = path => path.replace(/^layers\.[^.]+\./, '').replace(/\[\d+\]/g, '').split('.').slice(-2).join('.');

/** Layer-level structural diff between the AI-compiled document and the user-edited one. */
export function diffDocuments(ai, user) {
  const a = ai?.layers ?? {}, b = user?.layers ?? {};
  const added = Object.keys(b).filter(k => !(k in a)), removed = Object.keys(a).filter(k => !(k in b));
  const changed = [], kinds = {};
  for (const k of Object.keys(a).filter(k => k in b)) {
    const fa = flat(a[k]), fb = flat(b[k]);
    const fields = [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter(p => fa[p] !== fb[p]);
    if (!fields.length) continue;
    changed.push({ layer: k, fields: fields.slice(0, 40), before: Object.fromEntries(fields.slice(0, 12).map(p => [p, fa[p] ?? null])), after: Object.fromEntries(fields.slice(0, 12).map(p => [p, fb[p] ?? null])) });
    for (const p of fields) kinds[fieldKind(p)] = (kinds[fieldKind(p)] ?? 0) + 1;
  }
  const other = Object.keys({ ...(ai ?? {}), ...(user ?? {}) }).filter(k => !['layers', 'revision'].includes(k) && JSON.stringify(ai?.[k]) !== JSON.stringify(user?.[k]));
  return { layersAdded: added, layersRemoved: removed, layersChanged: changed, fieldKinds: Object.fromEntries(Object.entries(kinds).sort((x, y) => y[1] - x[1])), documentFields: other, empty: !added.length && !removed.length && !changed.length && !other.length };
}

/** Store {direction, aiDocument, userDocument, diff} for a detached scene. Returns the pair, or null when no AI snapshot exists. */
export async function mineDetach(client, paths, { projectId, sceneId, series, episode, outDir = DETACH_PAIRS_DIR }) {
  const snap = readJson(appliedDocPath(paths, sceneId), null);
  if (!snap?.document) return null;
  const scene = await findScene(client, projectId, sceneId);
  if (!scene?.document) return null;
  const diff = diffDocuments(snap.document, scene.document);
  const pair = {
    version: 1, series, episode, scene: sceneId, studioSceneId: scene.id, minedAt: new Date().toISOString(),
    planState: scene.planState ?? null, aiRevision: snap.revision, userRevision: scene.document.revision ?? null,
    direction: readJson(join(paths.scenesDir, `${sceneId}.json`), null), diff, aiDocument: snap.document, userDocument: scene.document,
  };
  if (!diff.empty) writeJson(join(outDir, `${series}-${episode}-${sceneId}-r${pair.userRevision}.json`), pair);
  return pair;
}

export async function main({ flags }, { client, log = console.log, outDir } = {}) {
  const paths = episodePaths({ series: flags.series, episode: flags.episode, root: flags.root ? resolve(flags.root) : undefined });
  if (!flags.project) fail('Thiếu --project=<id>');
  client ??= new StudioClient({ base: flags.studio });
  const ids = flags.scene ? [flags.scene] : (readJson(paths.storyBeats, { scenes: [] }).scenes ?? []).map(s => s.id).filter(id => existsSync(appliedDocPath(paths, id)));
  const mined = [];
  for (const id of ids) {
    const pair = await mineDetach(client, paths, { projectId: flags.project, sceneId: id, series: flags.series, episode: flags.episode, outDir });
    if (!pair) { log(`· ${id}: chưa có bản AI (applied-doc) hoặc không thấy cảnh trên Studio`); continue; }
    if (pair.diff.empty) { log(`· ${id}: người dùng chưa sửa gì`); continue; }
    mined.push(pair);
    log(`✓ ${id}: +${pair.diff.layersAdded.length} −${pair.diff.layersRemoved.length} ~${pair.diff.layersChanged.length} layer · ${Object.entries(pair.diff.fieldKinds).slice(0, 5).map(([k, n]) => `${k}×${n}`).join(', ')}`);
  }
  return mined;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
