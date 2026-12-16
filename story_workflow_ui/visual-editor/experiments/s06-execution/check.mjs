// Director Harness V3 — contract and patch checker (Agent D). Validates a source folder written by candidates.mjs:
// schema names, relative posix paths inside the folder, fps/duration/cuts against the template, `original` in every
// cut with no operations, ≤ MAX_PER_CUT candidates, unique ids, add/remove/replace only and only under that cut,
// patch → timeline exact, other cuts untouched, baseline = input take, allowed assets, finite geometry, no duplicates.
// Run from story_workflow_ui:
//   node visual-editor/experiments/s06-execution/check.mjs --dir scratch/team1-v3/candidates [--source C3|E2|all] [--determinism]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SCHEMA, MAX_PER_CUT, applyPatch, canonical, visualHash, geometryProblems, hash } from './contract.mjs';
import { readJson, cutsOf } from './replay.mjs';

const MANIFEST_KEYS = ['schemaVersion', 'source', 'fps', 'durationFrames', 'baseline', 'cuts'];
const CUT_KEYS = ['cutId', 'from', 'to', 'candidates'];
const CAND_KEYS = ['candidateId', 'strategy', 'timeline', 'patch'];
const PATCH_KEYS = ['schemaVersion', 'cutId', 'candidateId', 'strategy', 'operations', 'assumptions', 'limitations'];
const sameKeys = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) && keys.every(k => k in o) && Object.keys(o).every(k => keys.includes(k));

/** Resolve a manifest-relative posix path; null when it is absolute, uses '\' or leaves the folder. */
export function resolveInside(dir, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\\') || rel.startsWith('/') || /^[a-zA-Z]:/.test(rel)) return null;
  const abs = path.resolve(dir, ...rel.split('/'));
  const root = path.resolve(dir) + path.sep;
  return abs.startsWith(root) ? abs : null;
}

/**
 * Check one source folder. Returns {ok, errors: string[], stats}.
 * opts: { template, allowedIds, inputTakeFile, fps = 30, durationFrames = 1165, cutCount = 14 }
 */
export function checkContractDir(dir, { template, allowedIds, inputTakeFile, fps = 30, durationFrames = 1165, cutCount = 14 } = {}) {
  const errors = [], err = m => errors.push(m);
  const stats = { cuts: 0, candidates: 0, perCut: {}, patchesVerified: 0 };
  const mfile = path.join(dir, 'manifest.json');
  if (!fs.existsSync(mfile)) return { ok: false, errors: ['manifest.json missing'], stats };
  let m;
  try { m = readJson(mfile); } catch (e) { return { ok: false, errors: [`manifest.json: ${e.message}`], stats }; }
  if (!sameKeys(m, MANIFEST_KEYS)) err(`manifest keys ${Object.keys(m).join(',')} ≠ ${MANIFEST_KEYS.join(',')}`);
  if (m.schemaVersion !== SCHEMA.manifest) err(`manifest schemaVersion ${m.schemaVersion}`);
  if (m.fps !== fps) err(`fps ${m.fps} ≠ ${fps}`);
  if (m.durationFrames !== durationFrames) err(`durationFrames ${m.durationFrames} ≠ ${durationFrames}`);
  const bfile = resolveInside(dir, m.baseline);
  if (!bfile || !fs.existsSync(bfile)) return { ok: false, errors: [...errors, `baseline path ${m.baseline} invalid`], stats };
  const baseline = readJson(bfile);
  if (inputTakeFile && canonical(readJson(inputTakeFile)) !== canonical(baseline)) err('baseline differs from the input take');
  const refs = template ? cutsOf(template) : null;
  if (!Array.isArray(m.cuts)) return { ok: false, errors: [...errors, 'cuts is not an array'], stats };
  if (m.cuts.length !== cutCount) err(`${m.cuts.length} cuts ≠ ${cutCount}`);
  if (baseline.cuts?.length !== cutCount) err(`baseline has ${baseline.cuts?.length} cuts`);
  const baseCanon = (baseline.cuts ?? []).map(canonical);
  for (const c of m.cuts) {
    stats.cuts++;
    const where = `cut ${c.cutId}`;
    if (!sameKeys(c, CUT_KEYS)) err(`${where}: keys ${Object.keys(c).join(',')}`);
    const idx = (baseline.cuts ?? []).findIndex(x => x.id === c.cutId);
    if (idx < 0) { err(`${where}: not in baseline`); continue; }
    const ref = refs?.find(r => r.id === c.cutId);
    if (refs && (!ref || ref.from !== c.from || ref.to !== c.to)) err(`${where}: range ${c.from}-${c.to} ≠ template ${ref?.from}-${ref?.to}`);
    if (!(Number.isInteger(c.from) && Number.isInteger(c.to) && c.from < c.to && c.from >= 0 && c.to <= durationFrames)) err(`${where}: bad range ${c.from}-${c.to}`);
    const cands = Array.isArray(c.candidates) ? c.candidates : [];
    stats.perCut[c.cutId] = cands.length; stats.candidates += cands.length;
    if (cands.length > MAX_PER_CUT) err(`${where}: ${cands.length} candidates > ${MAX_PER_CUT}`);
    const ids = cands.map(x => x.candidateId);
    if (new Set(ids).size !== ids.length) err(`${where}: duplicate candidateId`);
    if (!ids.includes('original')) err(`${where}: no original`);
    const hashes = new Map();
    for (const k of cands) {
      const w = `${where}/${k.candidateId}`;
      if (!sameKeys(k, CAND_KEYS)) err(`${w}: keys ${Object.keys(k).join(',')}`);
      if (typeof k.candidateId !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(k.candidateId)) err(`${w}: bad candidateId`);
      const tf = resolveInside(dir, k.timeline), pf = resolveInside(dir, k.patch);
      if (!tf || !fs.existsSync(tf)) { err(`${w}: timeline path ${k.timeline} invalid`); continue; }
      if (!pf || !fs.existsSync(pf)) { err(`${w}: patch path ${k.patch} invalid`); continue; }
      const t = readJson(tf), p = readJson(pf);
      if (!sameKeys(p, PATCH_KEYS)) err(`${w}: patch keys ${Object.keys(p).join(',')}`);
      if (p.schemaVersion !== SCHEMA.patch) err(`${w}: patch schemaVersion ${p.schemaVersion}`);
      if (p.cutId !== c.cutId || p.candidateId !== k.candidateId || p.strategy !== k.strategy) err(`${w}: patch ids ${p.cutId}/${p.candidateId}/${p.strategy} do not match manifest`);
      if (!Array.isArray(p.assumptions) || !Array.isArray(p.limitations)) err(`${w}: assumptions/limitations not arrays`);
      const ops = Array.isArray(p.operations) ? p.operations : (err(`${w}: operations not an array`), []);
      if (k.candidateId === 'original' && ops.length) err(`${w}: original has ${ops.length} operations`);
      if (k.candidateId !== 'original' && !ops.length) err(`${w}: no operations`);
      const prefix = `/cuts/${idx}/`;
      for (const o of ops) {
        if (!['add', 'remove', 'replace'].includes(o.op)) err(`${w}: op ${o.op}`);
        if (typeof o.path !== 'string' || !o.path.startsWith(prefix)) err(`${w}: op path ${o.path} outside ${prefix}`);
      }
      let rebuilt = null;
      try { rebuilt = applyPatch(baseline, ops); } catch (e) { err(`${w}: patch does not apply: ${e.message}`); }
      if (rebuilt) { if (canonical(rebuilt) === canonical(t)) stats.patchesVerified++; else err(`${w}: patch does not reproduce timeline.json`); }
      if (!Array.isArray(t.cuts) || t.cuts.length !== baseline.cuts.length) { err(`${w}: timeline has ${t.cuts?.length} cuts`); continue; }
      t.cuts.forEach((x, i) => { if (i !== idx && canonical(x) !== baseCanon[i]) err(`${w}: cut ${x.id} changed (outside ${c.cutId})`); });
      for (const key of Object.keys({ ...t, ...baseline })) if (key !== 'cuts' && canonical(t[key]) !== canonical(baseline[key])) err(`${w}: top-level ${key} changed`);
      const cut = t.cuts[idx];
      if (cut.id !== c.cutId) err(`${w}: cut id changed`);
      for (const f of ['from', 'to']) if (canonical(cut[f]) !== canonical(baseline.cuts[idx][f])) err(`${w}: cut ${f} changed`);
      if (allowedIds) for (const l of cut.layers ?? []) if (!allowedIds.includes(Number(l[0]))) err(`${w}: asset ${l[0]} not allowed`);
      for (const g of geometryProblems(cut)) err(`${w}: ${g}`);
      const h = visualHash(cut);
      if (hashes.has(h)) err(`${w}: same picture as ${hashes.get(h)}`); else hashes.set(h, k.candidateId);
    }
  }
  return { ok: errors.length === 0, errors, stats };
}

/** Hash every file under a folder (relative posix name → hash). */
export function hashTree(dir) {
  const out = {};
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const f = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'frames' && e.name !== 'boards') walk(f); } else out[path.relative(dir, f).split(path.sep).join('/')] = hash(fs.readFileSync(f, 'latin1')); } };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

/** Generate twice into two folders and compare all contract files byte for byte (bench files excluded). */
export async function determinism({ source = 'all', root = 'scratch/team1-v3/agent-d/determinism' } = {}) {
  const { run } = await import('./candidates.mjs');
  const a = path.join(root, 'a'), b = path.join(root, 'b');
  await run({ source, out: a }); await run({ source, out: b });
  const skip = f => /bench\.json$/.test(f);
  const ha = hashTree(a), hb = hashTree(b), diffs = [];
  for (const f of new Set([...Object.keys(ha), ...Object.keys(hb)])) if (!skip(f) && ha[f] !== hb[f]) diffs.push(f);
  return { ok: diffs.length === 0, files: Object.keys(ha).filter(f => !skip(f)).length, diffs };
}

function args(argv) { const o = {}; for (let i = 0; i < argv.length; i++) { if (argv[i].startsWith('--')) { const n = argv[i + 1]; o[argv[i].slice(2)] = n === undefined || n.startsWith('--') ? true : (i++, n); } } return o; }

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const o = args(process.argv.slice(2));
  const { SOURCES, DEFAULT_INPUTS } = await import('./candidates.mjs');
  const dir = o.dir ?? 'scratch/team1-v3/candidates', template = readJson(o.template ?? DEFAULT_INPUTS.template);
  const names = (o.source ?? 'all') === 'all' ? Object.keys(SOURCES) : [o.source];
  let failed = false;
  const rows = [];
  for (const n of names) {
    const r = checkContractDir(path.join(dir, n), { template, allowedIds: SOURCES[n].allowed, inputTakeFile: SOURCES[n].take });
    rows.push({ source: n, ok: r.ok, cuts: r.stats.cuts, candidates: r.stats.candidates, patchesVerified: r.stats.patchesVerified, maxPerCut: Math.max(0, ...Object.values(r.stats.perCut)), errors: r.errors.length });
    for (const e of r.errors) console.error(`  ${n}: ${e}`);
    if (!r.ok) failed = true;
  }
  console.table(rows);
  if (o.determinism) {
    const d = await determinism({ source: o.source ?? 'all' });
    console.log(`determinism: ${d.ok ? 'ok' : 'DIFFERS'} (${d.files} files)${d.diffs.length ? ' ' + d.diffs.slice(0, 10).join(', ') : ''}`);
    if (!d.ok) failed = true;
  }
  process.exit(failed ? 1 : 0);
}
