// Team Cloud 1, RD S06: shared loader, measurement and validation. Leader-owned; the three directions (A, B, C) may import
// this module but never each other's code. The evaluator of commit cc10aaf (../s06-evaluation) is used read-only, through
// its own grading path (makeGrader = auditTakeV2 + continuityFindings, exactly what selectAndCompose runs on a composed
// take). Solvers must NOT import this module's grading functions: grading is for measurement only, never inside a solver.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const EXP = path.resolve(HERE, '..');                       // visual-editor/experiments/rd-s06-team1
export const ROOT = path.resolve(EXP, '../../..');                 // story_workflow_ui
export const OUT = 'scratch/rd-s06-team1';
export const EVAL_COMMIT = 'cc10aaf1e494b3b9b52c9198616273f58dc99def';
export const GEN_COMMIT = '2ab9003964a2ecbecddbb4e354b96a4789b0d9b0';

export const abs = p => path.resolve(ROOT, p);
export const readJson = p => JSON.parse(fs.readFileSync(abs(p), 'utf8').replace(/^\uFEFF/, ''));
export const writeJson = (p, v) => { fs.mkdirSync(path.dirname(abs(p)), { recursive: true }); fs.writeFileSync(abs(p), JSON.stringify(v, null, 1)); };
export const sha256 = buf => createHash('sha256').update(buf).digest('hex');
export const sha256File = p => sha256(fs.readFileSync(abs(p)));

/** Inputs shared by every direction. Paths relative to story_workflow_ui/. */
export const INPUTS = Object.freeze({
  template: 'scratch/S06-director-C/take3-preview.json',   // timing, narration (subtitleCues), shots
  assets: 'scratch/S06-director-E2/assets.json',          // asset table (names, sizes, parts)
  media: 'scratch/S06-director-E2/media',
  c3Instructions: 'scratch/C3-E2-handoff/C3-instructions.txt',
});

/** Allowed asset ids per source (contract.mjs of cc10aaf: CORE = the ids of the C3 set; E2 may also use the water set). */
export const CORE_IDS = Object.freeze([0, 1, 11, 49, 56, 78, 79, 87, 88, 89, 90, 91, 92, 93, 95]);
export const WATER_IDS = Object.freeze([101, 102, 103, 104]);
export const SOURCES = Object.freeze({
  C3: { v3: 'scratch/RD-v3/runs/C3/selected-timeline.json', v3Findings: 'scratch/RD-v3/runs/C3/findings.json', allowed: CORE_IDS },
  E2: { v3: 'scratch/RD-v3/runs/E2/selected-timeline.json', v3Findings: 'scratch/RD-v3/runs/E2/findings.json', allowed: [...CORE_IDS, ...WATER_IDS] },
});

/** Contract frames (from, mid, to-1) of every cut + extra action frames, identical for every source and direction. */
export function frameList(template) {
  const shots = template.scenes[0].shots;
  const contract = shots.flatMap(s => [s.from, Math.floor((s.from + s.to) / 2), s.to - 1]);
  // extra frames fixed by the leader before any solution existed: jet emission (b24.4 start/mid), fireball flight,
  // water emission and the narrated meeting ("thủy hỏa tương ngộ" window starts at 779), steam spread
  const extra = [215, 240, 300, 390, 560, 735, 790, 810, 840, 885, 920];
  return [...new Set([...contract, ...extra])].sort((a, b) => a - b);
}

/** Cut list of the template in order. */
export const cutsOf = template => template.scenes[0].shots.map(s => ({ id: s.label, from: s.from, to: s.to }));

// ---- evaluator access (measurement only) -----------------------------------------------------------------------------
let ctxP = null;
export async function evalContext() {
  if (!ctxP) {
    const prev = process.cwd();
    ctxP = (async () => { const { loadContext } = await import('../../s06-evaluation/audit-v2.mjs'); return loadContext({}); })();
    void prev;
  }
  return ctxP;
}

/** Grade one take with the cc10aaf composed-take path. Returns findings (V2 + continuity). */
export async function grade(take) {
  const ctx = await evalContext();
  const { makeGrader } = await import('../../s06-evaluation/selector.mjs');
  const g = makeGrader(ctx).grade(take);
  return g.findings;
}

/** Severity key (fail+UNKNOWN per tier 1..6) as the cc10aaf selector computes it. */
export async function severityKey(findings) {
  const { keyOf } = await import('../../s06-evaluation/selector.mjs');
  return keyOf(findings);
}

const fkey = f => `${f.rule}|${f.cutId}`;
/** Counts by status, by cut and by rule. */
export function summarize(findings) {
  const bad = findings.filter(f => f.status !== 'pass');
  const by = (sel) => { const o = {}; for (const f of bad) { const k = sel(f); o[k] ??= { FAIL: 0, UNKNOWN: 0 }; o[k][f.status === 'fail' ? 'FAIL' : 'UNKNOWN']++; } return o; };
  return {
    FAIL: bad.filter(f => f.status === 'fail').length,
    UNKNOWN: bad.filter(f => f.status === 'UNKNOWN').length,
    byCut: by(f => f.cutId), byRule: by(f => f.rule),
    boundary: bad.filter(f => /^C[1-4]$/.test(f.rule)).map(f => `${f.rule}@${f.cutId}:${f.status}`),
    list: bad.map(f => ({ cutId: f.cutId, frame: f.frame, rule: f.rule, status: f.status, tier: f.tier, observed: f.observed })),
  };
}

/** Fixed / new / remaining between a reference grading (V3) and a new one, by rule|cut and status. */
export function compare(refF, newF) {
  const m = l => new Map(l.filter(f => f.status !== 'pass').map(f => [fkey(f), f]));
  const R = m(refF), N = m(newF);
  const fixed = [...R.entries()].filter(([k]) => !N.has(k)).map(([, f]) => `${f.rule}@${f.cutId}:${f.status}`);
  const fresh = [...N.entries()].filter(([k]) => !R.has(k)).map(([, f]) => `${f.rule}@${f.cutId}:${f.status}`);
  const remaining = [...N.entries()].filter(([k]) => R.has(k)).map(([k, f]) => `${f.rule}@${f.cutId}:${R.get(k).status}->${f.status}`);
  return { fixed, new: fresh, remaining };
}

// ---- validation and anti-cheat diagnostics ----------------------------------------------------------------------------
const FX_NAME = /Luồng lửa|Cầu lửa|Biển lửa|nước|hơi nước/i;
const isFx = a => a && a.type !== 'characters' && a.type !== 'backgrounds' && FX_NAME.test(a.name ?? '');
const isChar = a => a?.type === 'characters';

/**
 * Hard checks (a solution failing one is invalid): 14 cuts with template ids/times, allowed asset ids only, finite tuples,
 * opacity in [0,1]. Soft diagnostics vs the V3 input (reported, never hidden): action FX layers removed from a cut,
 * FX opacity lowered under 0.6, FX shrunk by >40%, FX centre moved off frame, character layers removed.
 */
export function validate(take, source, { template, assets, v3 }) {
  const errors = [], warnings = [];
  const ref = cutsOf(template), allowed = new Set(SOURCES[source].allowed);
  if (!Array.isArray(take?.cuts) || take.cuts.length !== ref.length) errors.push(`cần ${ref.length} cut`);
  for (const [i, r] of ref.entries()) {
    const c = take.cuts?.[i];
    if (!c) continue;
    if (c.id !== r.id || c.from !== r.from || c.to !== r.to) errors.push(`cut ${i}: ${c.id} ${c.from}-${c.to} ≠ ${r.id} ${r.from}-${r.to}`);
    for (const [j, l] of (c.layers ?? []).entries()) {
      const [aid, cx, cy, h, rot = 0, z = 0, flip = 0, op = 1, end] = l;
      if (!allowed.has(Number(aid))) errors.push(`${c.id} layer ${j}: asset ${aid} không thuộc danh sách được phép của ${source}`);
      if (![cx, cy, h, rot, z].every(Number.isFinite) || !(h > 0) || !(op >= 0 && op <= 1)) errors.push(`${c.id} layer ${j}: tuple không hợp lệ`);
      if (end != null && typeof end !== 'object') errors.push(`${c.id} layer ${j}: end không hợp lệ`);
    }
    const b = v3?.cuts?.find(x => x.id === c.id);
    if (!b) continue;
    const fxOf = cut => (cut.layers ?? []).filter(l => isFx(assets[l[0]]));
    const chOf = cut => (cut.layers ?? []).filter(l => isChar(assets[l[0]]));
    const kinds = cut => { const o = {}; for (const l of fxOf(cut)) { const k = assets[l[0]].name.split('·')[0].trim(); o[k] = (o[k] ?? 0) + 1; } return o; };
    const kb = kinds(b), kc = kinds(c);
    for (const [k, n] of Object.entries(kb)) if (!kc[k] && !(/hơi nước|mây hơi/i.test(k))) warnings.push(`${c.id}: bỏ hết ${n} lớp FX "${k}" có trong V3`);
    if (chOf(b).length > chOf(c).length) warnings.push(`${c.id}: số nhân vật giảm ${chOf(b).length} → ${chOf(c).length}`);
    for (const l of fxOf(c)) {
      const [aid, cx, cy, h, , , , op = 1, end] = l;
      const ops = [op, end?.o ?? op];
      if (Math.min(...ops) < 0.6) warnings.push(`${c.id}: FX asset ${aid} opacity ${Math.min(...ops)} < 0.6`);
      const same = fxOf(b).filter(x => x[0] === aid);
      if (same.length) { const hb = Math.max(...same.map(x => x[3])); if (h < 0.6 * hb) warnings.push(`${c.id}: FX asset ${aid} thu nhỏ ${hb} → ${h}`); }
      const pts = [[cx, cy], [end?.x ?? cx, end?.y ?? cy]];
      if (pts.every(([x, y]) => x < -100 || x > 2020 || y < -100 || y > 1180)) warnings.push(`${c.id}: tâm FX asset ${aid} nằm ngoài khung`);
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

/** Leaf-level change size of a take against V3 (same measure as cc10aaf diffSize). */
export async function changeSize(a, b) {
  const { diffSize } = await import('../../s06-evaluation/candidates.mjs');
  return diffSize(a, b);
}
export async function contentHash(take) {
  const { contentHash: h } = await import('../../s06-evaluation/candidates.mjs');
  return h(take);
}
