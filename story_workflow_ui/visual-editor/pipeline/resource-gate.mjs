// Resource approval gate — Stage 2.5, between the casting lock and the voice/timing prepare.
//
// When the story names a thing (a shuriken, a water stream, a crow) that the casting lock cannot show — not even with
// a same-kind stand-in — but the Studio library or the PSD archive has a candidate, the director would otherwise borrow
// a wrong-meaning prop (wind blades as shurikens). The gate stops the run there and asks the human, per need:
//   approve  → extract that PSD through Studio, add it to this scene's casting lock under an alias of the right kind
//   decline  → no extraction; the director keeps the action with motion/pose and built-in effects (said in the brief)
// Approved items leave the gate by themselves once the lock has the prop; declined ones are remembered per need+beats.
// Nothing here extracts on its own: only the CLI below (run by the human or the IDE on their word) does.
//
//   node visual-editor/pipeline/resource-gate.mjs --series=<s> --episode=<e> --scene=S07                  list → scenes/S07.resource-gate.md
//   node ... --approve=shuriken --candidate=psd_<id> [--as=shuriken] [--beats=b30,b31] [--no-lock]   (always extracted as type props)
//   node ... --decline=shuriken [--beats=b30,b31] --note="giữ kunai, ném bằng motion"
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_STUDIO, StudioClient, episodePaths, fail, loadSeriesBible, nowIso, readJson, runCli, writeJson, writeText } from './common.mjs';
import { RESOURCE_NEEDS, openPsdArchive, resolveSceneResources, resourceProposals } from './resource-resolver.mjs';
import { fxFamily } from './scene-props.mjs';
import { sceneInputs } from './scene-scope.mjs';
import { authorGloss } from './author-names.mjs';

const NEED = Object.fromEntries(RESOURCE_NEEDS.map(n => [n.key, n]));
// alias a new lock prop gets per need, so the resolver and guard [A5] recognise its kind (fxFamily / need.lock)
const ALIAS_BASE = { kurama: 'kuramaChakraHead' };
const PSD_ID = /^psd_[a-f0-9]{20}$/;

export const gateFiles = (paths, sceneId) => ({
  decisions: join(paths.scenesDir, `${sceneId}.resource-decisions.json`),
  json: join(paths.scenesDir, `${sceneId}.resource-gate.json`),
  md: join(paths.scenesDir, `${sceneId}.resource-gate.md`),
});

/** Does a casting-lock alias count as this need's kind? (same test the resolver uses) */
export function aliasFits(needKey, alias, prop = {}) {
  const need = NEED[needKey];
  if (!need) return false;
  if (need.family && fxFamily(alias) === need.family) return true;
  return Boolean(need.lock && (need.lock.test(alias) || need.lock.test(String(prop.assetName ?? ''))));
}

/** First free alias of the right kind: waterFx, waterFx2… / shuriken, shuriken2… */
export function suggestAlias(needKey, props = {}) {
  const need = NEED[needKey];
  const base = ALIAS_BASE[needKey] ?? (need?.family ? `${need.family}Fx` : needKey);
  for (let i = 1; ; i++) { const a = i === 1 ? base : `${base}${i}`; if (!props[a]) return a; }
}

export function readDecisions(paths, sceneId) {
  const d = readJson(gateFiles(paths, sceneId).decisions, null);
  return Array.isArray(d?.decisions) ? d.decisions : [];
}

/** Latest decision covering this need and every one of its beats (a decision for b30–b32 covers an item of b30–b31). */
export function decisionFor(item, decisions = []) {
  return decisions.filter(d => d.need === item.need && (!d.beats?.length || item.beats.every(b => d.beats.includes(b)))).at(-1) ?? null;
}

/** Gate items: proposals the lock cannot show even by a stand-in (no `near`) — only a library/archive candidate. */
export function gateItems(rows, castingLock) {
  const props = castingLock?.props ?? {};
  return resourceProposals(rows).filter(p => !p.near.length).map(p => ({
    id: `${p.need}@${p.beats.join('+')}`, need: p.need, label: p.label, beats: p.beats, alias: suggestAlias(p.need, props),
    candidates: p.candidates.map(c => ({ ...c, gloss: authorGloss(c.name).slice(0, 3) })),
  }));
}

/** blocking: no decision yet, or approved but the prop is not in the lock yet. declined: the human said no. */
export function evaluateResourceGate({ rows, castingLock, decisions = [] }) {
  const items = gateItems(rows, castingLock).map(it => ({ ...it, decision: decisionFor(it, decisions) }));
  const declined = items.filter(i => i.decision?.decision === 'decline');
  const blocking = items.filter(i => i.decision?.decision !== 'decline').map(i => ({ ...i, waiting: i.decision?.decision === 'approve' ? 'lock' : 'decision' }));
  return { open: blocking.length > 0, items, blocking, declined };
}

const cmdBase = (series, episode, sceneId) => `node visual-editor/pipeline/resource-gate.mjs --series=${series} --episode=${episode} --scene=${sceneId}`;

export function renderGateMarkdown({ series, episode, sceneId, gate, studio = DEFAULT_STUDIO }) {
  const base = cmdBase(series, episode, sceneId);
  const L = [`# Duyệt tài nguyên ${sceneId} (${series} ${episode})`, ''];
  if (!gate.items.length) return [...L, 'Không có thứ nào lời kể nhắc mà chỉ có trong kho — cổng mở.', ''].join('\n');
  L.push(gate.open ? `⏸ **${gate.blocking.length} mục chờ người duyệt** trước khi tạo giọng đọc và đạo diễn.` : '✅ Đã quyết hết — chạy lại agent.', '',
    'Lời kể nhắc tới những thứ dưới đây nhưng casting-lock không có (kể cả đồ gần nghĩa). Mỗi mục chọn **một**:',
    '- **Duyệt**: tách tấm PSD qua Studio rồi khóa vào casting-lock của cảnh (lệnh `--approve`).',
    '- **Không tách**: đạo diễn giữ hành động bằng chuyển động/pose và hiệu ứng dựng sẵn (lệnh `--decline`), không mượn đạo cụ khác nghĩa.', '');
  for (const it of gate.items) {
    const d = it.decision;
    const state = d?.decision === 'decline' ? `đã chọn không tách${d.note ? ` — ${d.note}` : ''}` : d?.decision === 'approve' ? `đã duyệt \`${d.candidate}\` → chờ khóa \`${d.alias}\`` : 'chờ quyết';
    L.push(`## ${it.beats.join(', ')} · ${it.label} — ${state}`, '');
    for (const c of it.candidates) {
      const thumb = PSD_ID.test(c.id) ? ` · [xem ảnh](${studio}/api/psd-archive/thumb?id=${c.id})` : '';
      L.push(`- \`${c.id}\` 「${c.name}」${c.gloss.length ? ` (${c.gloss.join(', ')})` : ''}${c.extracted ? ' · đã tách' : ' · chưa tách'}${c.template ? ' · **dạng nhân vật — xem ảnh trước**' : ''}${thumb}`);
    }
    if (d?.decision !== 'decline') {
      const first = it.candidates.find(c => !c.template) ?? it.candidates[0];
      L.push('', '```powershell',
        `${base} --approve=${it.need} --beats=${it.beats.join(',')} --candidate=${first?.id ?? '<psd_id>'} --as=${it.alias}`,
        `${base} --decline=${it.need} --beats=${it.beats.join(',')} --note="<cách thay thế>"`, '```');
    }
    L.push('');
  }
  return L.join('\n');
}

/** Why a scene has no gate yet, in words for the human (null when the inputs are there). */
export function gateInputsMissing(paths, series, episode, sceneId) {
  const scene = readJson(paths.storyBeats, null)?.scenes?.find(s => s.id === sceneId);
  if (!scene) return `Không có cảnh ${sceneId} trong ${paths.storyBeats}.`;
  if (!readJson(sceneInputs(paths, sceneId).castingLock, null)) return `${sceneId} chưa có casting-lock riêng (scenes/${sceneId}/casting-lock.json) — cổng chạy sau Chặng 2. Khóa trước:\n  node visual-editor/pipeline/stage2-casting.mjs --series=${series} --episode=${episode} --scene=${sceneId}   (rồi --lock)`;
  return null;
}

/** Compute (and by default write) the gate of one scene. Returns null without an archive or a casting lock. */
export function sceneResourceGate({ paths, series, episode, sceneId, archive, studio, write = true }) {
  const castingLock = readJson(sceneInputs(paths, sceneId).castingLock, null);
  const storyBeats = readJson(paths.storyBeats, null);
  const scene = storyBeats?.scenes?.find(s => s.id === sceneId);
  if (!archive || !castingLock || !scene) return null;
  const rows = resolveSceneResources({ beats: scene.beats ?? [], castingLock, seriesBible: loadSeriesBible(paths), archive });
  const gate = evaluateResourceGate({ rows, castingLock, decisions: readDecisions(paths, sceneId) });
  if (write) {
    const f = gateFiles(paths, sceneId);
    writeJson(f.json, { version: 1, scene: sceneId, generatedAt: nowIso(), open: gate.open, blocking: gate.blocking, declined: gate.declined });
    writeText(f.md, renderGateMarkdown({ series, episode, sceneId, gate, studio }));
  }
  return gate;
}

export function recordDecision(paths, sceneId, entry) {
  const f = gateFiles(paths, sceneId).decisions;
  const prev = readJson(f, null) ?? { version: 1, scene: sceneId, decisions: [] };
  prev.decisions.push({ ...entry, at: nowIso() });
  writeJson(f, prev);
  return prev;
}

/** Brief helper: "need|beat" keys the human declined (the director must not wait for those candidates). */
export function declinedKeys(decisions = []) {
  const out = new Map();
  for (const d of decisions) for (const b of d.beats ?? []) out.set(`${d.need}|${b}`, d.decision === 'decline' ? (d.note || 'không tách') : null);
  return new Map([...out].filter(([, v]) => v !== null));
}

export async function main({ flags }, { client, archive, stage2, log = console.log } = {}) {
  const { series, episode } = flags;
  const sceneId = flags.scene;
  if (!series || !episode || !sceneId) fail('Cần --series, --episode và --scene');
  const paths = episodePaths({ series, episode, root: flags.root ? resolve(flags.root) : undefined });
  const lockFile = sceneInputs(paths, sceneId).castingLock;
  archive ??= await openPsdArchive();
  if (!archive) fail('Máy này không có chỉ mục kho PSD — không lập được cổng duyệt tài nguyên.', { code: 'NO_ARCHIVE' });
  const gateNow = () => sceneResourceGate({ paths, series, episode, sceneId, archive, studio: flags.studio });
  const beatsFlag = flags.beats ? String(flags.beats).split(',').map(s => s.trim()).filter(Boolean) : null;
  const pickItems = (gate, need) => {
    const items = gate.items.filter(i => i.need === need && (!beatsFlag || i.beats.some(b => beatsFlag.includes(b))));
    if (!items.length) fail(`Không có mục "${need}"${beatsFlag ? ` ở ${beatsFlag.join(',')}` : ''} trong cổng duyệt ${sceneId}. Các mục: ${gate.items.map(i => i.id).join(', ') || '(trống)'}`);
    return items;
  };

  if (flags.decline) {
    const gate = gateNow() ?? fail(gateInputsMissing(paths, series, episode, sceneId) ?? 'Chưa lập được cổng');
    const items = pickItems(gate, String(flags.decline));
    const beats = beatsFlag ?? [...new Set(items.flatMap(i => i.beats))];
    recordDecision(paths, sceneId, { need: String(flags.decline), beats, decision: 'decline', note: flags.note ? String(flags.note) : '' });
    log(`✓ ${sceneId} ${flags.decline} (${beats.join(',')}): không tách${flags.note ? ` — ${flags.note}` : ''}`);
  } else if (flags.approve) {
    const need = String(flags.approve);
    const gate = gateNow() ?? fail(gateInputsMissing(paths, series, episode, sceneId) ?? 'Chưa lập được cổng');
    const items = pickItems(gate, need);
    const candidate = String(flags.candidate ?? '');
    const hit = items.flatMap(i => i.candidates).find(c => c.id === candidate);
    if (!hit) fail(`--candidate=${candidate || '?'} không thuộc ứng viên của "${need}". Chọn một trong: ${[...new Set(items.flatMap(i => i.candidates.map(c => c.id)))].join(', ')}`);
    const lock = readJson(lockFile, {});
    const alias = String(flags.as ?? items[0].alias);
    if (!aliasFits(need, alias)) fail(`Alias "${alias}" không được nhận là loại "${need}" (guard và bộ phân giải sẽ không thấy). Dùng ví dụ --as=${suggestAlias(need, lock.props)}`);
    if (lock.props?.[alias]) fail(`Alias "${alias}" đã có trong casting-lock (${lock.props[alias].assetName ?? lock.props[alias].asset}). Chọn alias khác, ví dụ --as=${suggestAlias(need, lock.props)}`);
    const beats = beatsFlag ?? [...new Set(items.flatMap(i => i.beats))];
    client ??= new StudioClient({ base: flags.studio });
    let catalogId = hit.catalogId;
    // casting-lock props accept only catalog type "props" (stage2 CATEGORY_TYPES): the archive's guess for an effect
    // sheet is often "backgrounds"/"effects", so the gate always extracts as a prop
    if (hit.extracted && hit.type && hit.type !== 'props') fail(`「${hit.name}」 đã tách với loại "${hit.type}"; casting-lock chỉ nhận đạo cụ loại "props". Tách lại tấm này dưới loại props trong Studio (Kho PSD) rồi chạy lại --approve.`);
    if (!hit.extracted) {
      if (!PSD_ID.test(hit.id)) fail(`Ứng viên ${hit.id} không phải PSD trong kho`);
      log(`… tách 「${hit.name}」 qua Studio (loại props)`);
      await client.json('/api/psd-archive/extract', { method: 'POST', body: { id: hit.id, type: 'props', label: hit.name } });
      catalogId = `import/${hit.id}`;
    }
    recordDecision(paths, sceneId, { need, beats, decision: 'approve', candidate: hit.id, catalogId, alias });
    log(`✓ ${sceneId} ${need} (${beats.join(',')}): duyệt 「${hit.name}」 → ${catalogId}`);
    if (!flags['no-lock']) {
      stage2 ??= await import('./stage2-casting.mjs');
      const multi = { 'add-prop': [`${alias}:${hit.name}`], 'set-prop': [`${alias}=${catalogId}`] };
      await stage2.main({ flags: { series, episode, scene: sceneId, lock: true, ...(flags.root ? { root: flags.root } : {}), ...(flags.studio ? { studio: flags.studio } : {}) }, getAll: k => multi[k] ?? [] }, { client, log });
    } else {
      log(`  Khóa sau: node visual-editor/pipeline/stage2-casting.mjs --series=${series} --episode=${episode} --scene=${sceneId} --add-prop=${alias}:${hit.name} --set-prop=${alias}=${catalogId} --lock`);
    }
  }
  const gate = gateNow();
  const f = gateFiles(paths, sceneId);
  if (!gate) { const why = gateInputsMissing(paths, series, episode, sceneId) ?? 'Chưa lập được cổng.'; log(why); return { open: false, items: [], blocking: [], declined: [], missing: why }; }
  log(gate.open
    ? `⏸ ${sceneId}: ${gate.blocking.length} mục chờ duyệt tài nguyên → ${f.md}\n${gate.blocking.map(i => `  - ${i.id}: ${i.label}${i.waiting === 'lock' ? ' (đã duyệt, chờ khóa casting-lock)' : ''} · ${i.candidates.slice(0, 3).map(c => `「${c.name.slice(0, 24)}」`).join(', ')}`).join('\n')}`
    : `✓ ${sceneId}: cổng duyệt tài nguyên mở${gate.declined.length ? ` (${gate.declined.length} mục chọn không tách)` : ''} — chạy lại agent.`);
  return gate;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
