// Director Harness V3 — candidate generation CLI (leader). Writes the contract agreed with Team Cloud 2:
//   <out>/<SOURCE>/manifest.json, baseline/timeline.json, candidates/<cutId>/<candidateId>/{timeline.json,patch.json}
// Every candidate is the full take with one cut changed; patch.json is the RFC 6902 diff from the baseline take.
// Run from story_workflow_ui:
//   node visual-editor/experiments/s06-execution/candidates.mjs [--source C3|E2|all] [--out scratch/team1-v3/candidates]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SCHEMA, MAX_PER_CUT, MAX_PER_STRATEGY, diff, applyPatch, visualHash, geometryProblems, deepFreeze, canonical, hash } from './contract.mjs';
import { readJson, cutsOf, checkContract, loadMasks, C3_IDS, WATER_IDS } from './replay.mjs';
import { sceneTargets, anchorOf, isCharacter, tuple, measureCut, DEFAULTS as ANCHOR_DEFAULTS } from './anchors.mjs';
import { assessCut } from './framing.mjs';
import { makeVariant } from './lab.mjs';

const HERE = import.meta.dirname;
export const SOURCES = {
  C3: { take: 'scratch/S06-director-C/take3.json', allowed: [...C3_IDS] },
  E2: { take: 'scratch/S06-director-E2/take3.json', allowed: [...C3_IDS, ...WATER_IDS] },
};
export const DEFAULT_INPUTS = { template: 'scratch/S06-director-C/take3-preview.json', assets: 'scratch/S06-director-E2/assets.json', media: 'scratch/S06-director-E2/media', anchors: path.join(HERE, 'data/anchors-s06.json') };
const ORDER = ['source', 'trajectory', 'visibility'];

export async function loadStrategies(dir = path.join(HERE, 'strategies')) {
  const out = {};
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs')).sort()) {
    const m = await import(pathToFileURL(path.join(dir, f)).href);
    if (typeof m.generate === 'function' && m.STRATEGY) out[m.STRATEGY] = m;
  }
  return out;
}

/** Why a candidate cut may not be offered (rules of the contract and the "no cheating" list). */
export function rejectReasons(orig, cand, { allowedIds, anchors, assets }) {
  const r = [...geometryProblems(cand)];
  for (const k of new Set([...Object.keys(orig), ...Object.keys(cand)])) if (!['layers', 'fx'].includes(k) && canonical(orig[k]) !== canonical(cand[k])) r.push(`field ${k} changed`);
  for (const l of cand.layers ?? []) if (!allowedIds.includes(Number(l[0]))) r.push(`asset ${l[0]} not allowed`);
  const ol = orig.layers ?? [], cl = cand.layers ?? [];
  if (cl.length < ol.length) r.push('a layer was removed');
  if ((cand.fx ?? []).length < (orig.fx ?? []).length) r.push('an fx was removed');
  ol.forEach((l, j) => {
    const a = tuple(l), b = cl[j] ? tuple(cl[j]) : null;
    if (!b) return;
    const who = x => anchorOf(anchors, x)?.character ?? (isCharacter(anchors, assets, x) ? `asset ${x}` : null);
    if (who(a.asset) !== who(b.asset)) r.push(`layer ${j} actor changed`);
    if (!isCharacter(anchors, assets, a.asset) && a.asset !== 0) {
      if (b.opacity < a.opacity && b.opacity < 0.35) r.push(`layer ${j} effect faded to ${b.opacity}`);
      if (b.h < 0.6 * a.h) r.push(`layer ${j} effect shrunk to ${(b.h / a.h).toFixed(2)}×`);
      const inside = t => t.cx > -0.25 * t.h && t.cx < 1920 + 0.25 * t.h && t.cy > -0.25 * t.h && t.cy < 1080 + 0.25 * t.h;
      if (inside(a) && !inside(b)) r.push(`layer ${j} effect pushed out of frame`);
    }
  });
  return r;
}

const asArray = v => (Array.isArray(v) ? v : []);
export const MAX_COMBINED = 2;
/** Geometric findings (status fail) of one cut placed in the full take, so scene targets stay the scene's own. */
export function cutFailures(cut, { anchors, assets, masks, targets }) {
  return [...measureCut(cut, anchors, assets, ANCHOR_DEFAULTS, targets), ...assessCut(cut, anchors, assets, masks)].filter(r => r.status === 'fail').length;
}
function combine(cut, singles, strategies, ctxFor, base, cutIndex, env) {
  const stage = (s, c) => (c === cut ? (singles[s] ?? []) : runStrategy(strategies[s], ctxFor(c))).filter(x => !x.error && x.cut).slice(0, 2);
  let chains = [{ cut, used: [], ass: [], lim: [] }];
  for (const s of ORDER) {
    if (!strategies[s]) continue;
    const next = [];
    for (const ch of chains) {
      next.push(ch);
      for (const x of stage(s, ch.cut)) next.push({ cut: x.cut, used: [...ch.used, `${s}:${x.id}`], ass: [...ch.ass, ...asArray(x.assumptions)], lim: [...ch.lim, ...asArray(x.limitations)] });
    }
    chains = next;
  }
  const scored = chains.filter(ch => ch.used.length >= 2).map(ch => ({ ...ch, fails: cutFailures(ch.cut, env), h: visualHash(ch.cut) }));
  scored.sort((a, b) => a.fails - b.fails || b.used.length - a.used.length || a.used.join().localeCompare(b.used.join()));
  const out = [], seen = new Set();
  for (const ch of scored) {
    if (seen.has(ch.h) || out.length >= MAX_COMBINED) continue;
    seen.add(ch.h);
    out.push({ id: `combined-0${out.length + 1}`, strategy: 'combined', cut: structuredClone(ch.cut), assumptions: [`Nối tiếp ${ch.used.join(' → ')}.`, ...ch.ass], limitations: ch.lim, changes: [{ geometricFailures: ch.fails }] });
  }
  return out;
}

function runStrategy(mod, ctx) {
  try { return asArray(mod.generate(ctx)).slice(0, MAX_PER_STRATEGY); }
  catch (e) { return [{ error: `${mod.STRATEGY}: ${e.message}` }]; }
}

/** All candidates for every cut of one take. Pure apart from reading inputs; deterministic. */
export async function generateAll({ base, template, anchors, assets, masks, allowedIds, strategies }) {
  const frozenBase = deepFreeze(structuredClone(base));
  const refs = cutsOf(template), targets = sceneTargets(frozenBase, anchors, assets), fps = template.fps ?? 30;
  const bc = makeVariant('BC', structuredClone(base), anchors, assets, masks).timeline;
  const out = [], report = [];
  for (const [cutIndex, cut] of frozenBase.cuts.entries()) {
    const ref = refs.find(r => r.id === cut.id);
    const ctxFor = c => deepFreeze({ cut: deepFreeze(structuredClone(c)), cutIndex, ref, timeline: frozenBase, anchors, assets, masks, targets, allowedIds, fps });
    const pool = [{ id: 'original', strategy: 'original', cut: structuredClone(cut), assumptions: ['Bản gốc, luôn giữ để fallback.'], limitations: [] }];
    pool.push({ id: 'bc', strategy: 'bc', cut: structuredClone(bc.cuts[cutIndex]), assumptions: ['BC của Team Cloud 1 (neo rồi bố trí rồi neo lại), áp dụng cho cả take rồi lấy riêng cut này.'], limitations: ['Mục tiêu của projectile được tính trên cả cảnh.'] });
    const singles = {};
    for (const s of ORDER) if (strategies[s]) singles[s] = runStrategy(strategies[s], ctxFor(cut)).map(c => ({ ...c, strategy: s }));
    // combined: chain compatible changes (source → trajectory → visibility, each stage run on the previous result).
    // Several chains are built; the two with the fewest geometric findings in this cut are offered. This is only a
    // filter on our own anchor/framing checks, not an artistic score and not the official choice (Team Cloud 2).
    const combos = combine(cut, singles, strategies, ctxFor, frozenBase, cutIndex, { anchors, assets, masks, targets });
    if (combos[0]) pool.push(combos[0]); // the second chain only gets a slot left over by the single strategies
    const rr = Math.max(0, ...Object.values(singles).map(a => a.length));
    for (let k = 0; k < rr; k++) for (const s of ORDER) if (singles[s]?.[k]) pool.push(singles[s][k]);
    pool.push(...combos.slice(1));
    const seen = new Set(), kept = [], dropped = [];
    for (const c of pool) {
      if (c.error) { dropped.push({ id: c.id ?? '?', why: c.error }); continue; }
      const bad = c.id === 'original' ? [] : rejectReasons(cut, c.cut, { allowedIds, anchors, assets });
      if (bad.length) { dropped.push({ id: c.id, why: bad.join('; ') }); continue; }
      const h = visualHash(c.cut);
      if (seen.has(h)) { dropped.push({ id: c.id, why: 'trùng hình với phương án trước' }); continue; }
      if (kept.length >= MAX_PER_CUT) { dropped.push({ id: c.id, why: `vượt giới hạn ${MAX_PER_CUT}` }); continue; }
      seen.add(h); kept.push({ ...c, visualHash: h });
    }
    out.push({ cutIndex, ref, candidates: kept });
    report.push({ cutId: cut.id, kept: kept.map(c => c.id), dropped });
  }
  return { cuts: out, report, targets };
}

const posix = (...p) => p.join('/');
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1) + '\n'); };

/** Write one source's contract folder. Returns the manifest. */
export function writeContract({ outDir, source, base, template, result }) {
  fs.rmSync(outDir, { recursive: true, force: true });
  writeJson(path.join(outDir, 'baseline', 'timeline.json'), base);
  const manifest = { schemaVersion: SCHEMA.manifest, source, fps: template.fps ?? 30, durationFrames: template.scenes[0].duration, baseline: 'baseline/timeline.json', cuts: [] };
  for (const { cutIndex, ref, candidates } of result.cuts) {
    const entry = { cutId: ref.id, from: ref.from, to: ref.to, candidates: [] };
    for (const c of candidates) {
      const timeline = structuredClone(base); timeline.cuts[cutIndex] = c.cut;
      const ops = diff(base, timeline);
      const rel = posix('candidates', ref.id, c.id);
      writeJson(path.join(outDir, rel, 'timeline.json'), timeline);
      writeJson(path.join(outDir, rel, 'patch.json'), { schemaVersion: SCHEMA.patch, cutId: ref.id, candidateId: c.id, strategy: c.strategy, operations: ops, assumptions: asArray(c.assumptions), limitations: asArray(c.limitations) });
      entry.candidates.push({ candidateId: c.id, strategy: c.strategy, timeline: posix(rel, 'timeline.json'), patch: posix(rel, 'patch.json') });
    }
    manifest.cuts.push(entry);
  }
  writeJson(path.join(outDir, 'manifest.json'), manifest);
  return manifest;
}

function args(argv) { const o = {}; for (let i = 0; i < argv.length; i += 2) o[argv[i].replace(/^--/, '')] = argv[i + 1]; return o; }

export async function run(o = {}) {
  const t0 = performance.now(), names = (o.source ?? 'all') === 'all' ? Object.keys(SOURCES) : [o.source];
  const outRoot = o.out ?? 'scratch/team1-v3/candidates';
  const template = readJson(o.template ?? DEFAULT_INPUTS.template), assets = readJson(o.assets ?? DEFAULT_INPUTS.assets), anchors = readJson(o.anchors ?? DEFAULT_INPUTS.anchors);
  const strategies = await loadStrategies(), summary = {};
  for (const name of names) {
    const src = SOURCES[name], before = hash(fs.readFileSync(src.take, 'utf8'));
    const base = readJson(src.take);
    const problems = checkContract(base, template, { allowedIds: src.allowed });
    if (problems.length) throw Error(`${name}: ${problems.join('; ')}`);
    const ids = [...new Set(base.cuts.flatMap(c => c.layers.map(l => Number(l[0]))))];
    const masks = await loadMasks(assets, o.media ?? DEFAULT_INPUTS.media, ids.filter(id => !['characters', 'backgrounds'].includes(assets[id]?.type)));
    const t1 = performance.now();
    const result = await generateAll({ base, template, anchors, assets, masks, allowedIds: src.allowed, strategies });
    const outDir = path.join(outRoot, name);
    writeContract({ outDir, source: name, base, template, result });
    writeJson(path.join(outRoot, `${name}.report.json`), { source: name, strategies: Object.keys(strategies), targets: result.targets, cuts: result.report });
    if (hash(fs.readFileSync(src.take, 'utf8')) !== before) throw Error(`${name}: input take changed on disk`);
    summary[name] = { candidates: result.cuts.reduce((s, c) => s + c.candidates.length, 0), perCut: Object.fromEntries(result.cuts.map(c => [c.ref.id, c.candidates.map(x => x.id)])), ms: Math.round(performance.now() - t1) };
  }
  const usage = process.resourceUsage();
  const bench = { totalMs: Math.round(performance.now() - t0), maxRssMB: Math.round(usage.maxRSS / 1024), strategies: Object.keys(strategies), summary };
  writeJson(path.join(outRoot, 'generate-bench.json'), bench);
  return bench;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const b = await run(args(process.argv.slice(2)));
  for (const [k, v] of Object.entries(b.summary)) { console.log(`${k}: ${v.candidates} candidates in ${v.ms} ms`); for (const [cut, ids] of Object.entries(v.perCut)) console.log(`  ${cut}: ${ids.join(', ')}`); }
  console.log(`total ${b.totalMs} ms, max RSS ${b.maxRssMB} MB, strategies: ${b.strategies.join(', ') || 'none'}`);
}
