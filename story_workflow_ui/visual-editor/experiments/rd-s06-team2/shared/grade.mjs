// Shared scoring for every direction: the cc10aaf evaluator, unchanged, through the same path its selector uses to
// re-grade a composed take (auditTakeV2 + continuityFindings, makeGrader in selector.mjs). Nothing here changes a rule
// or a threshold. Solvers must NOT import this module (the referee is not part of a solution); leader/ and the team
// runner call it after a solution is frozen.
import { loadContext } from '../../s06-evaluation/audit-v2.mjs';
import { makeGrader, keyOf } from '../../s06-evaluation/selector.mjs';
import { checkTimeline } from '../../s06-evaluation/contract.mjs';
import { actionFx } from '../../s06-evaluation/candidates.mjs';
import { classify } from '../../s06-evaluation/geometry.mjs';
import { buildScene } from '../../s06-evaluation/adapter.mjs';
import { ALLOWED_IDS, canonical } from './inputs.mjs';

let ctxP = null, grader = null;
/** Evaluator context (template, assets, masks, axes, cuts), loaded once. */
export async function gradeContext() { ctxP ??= loadContext({}); const ctx = await ctxP; grader ??= makeGrader(ctx); return ctx; }

/** Grade a full take with the cc10aaf evaluator. Returns { findings, key, ms, hash }. */
export async function gradeTake(take) {
  await gradeContext();
  const r = grader.grade(take);
  return { findings: r.findings, key: keyOf(r.findings), ms: r.ms, hash: r.hash };
}
export const graderStats = () => grader?.stats ?? null;

const fk = f => `${f.rule}|${f.cutId}`;
const bad = f => f.status === 'fail' || f.status === 'UNKNOWN';
/** Counts: total, per cut, per rule, boundary rules (C1-C4) separately. FAIL and UNKNOWN are never merged. */
export function summarize(findings) {
  const out = { fail: 0, unknown: 0, pass: 0, byCut: {}, byRule: {}, boundary: { fail: 0, unknown: 0 } };
  for (const f of findings) {
    const s = f.status === 'fail' ? 'fail' : f.status === 'UNKNOWN' ? 'unknown' : 'pass';
    out[s]++;
    (out.byCut[f.cutId] ??= { fail: 0, unknown: 0, pass: 0 })[s]++;
    (out.byRule[f.rule] ??= { fail: 0, unknown: 0, pass: 0 })[s]++;
    if (/^C\d$/.test(f.rule) && s !== 'pass') out.boundary[s]++;
  }
  return out;
}
/** Against the V3 findings: fixed, new, still failing; each as rule|cut with its status. */
export function compare(baseF, newF) {
  const b = new Map(baseF.filter(bad).map(f => [fk(f), f])), n = new Map(newF.filter(bad).map(f => [fk(f), f]));
  const row = f => ({ cutId: f.cutId, rule: f.rule, status: f.status, tier: f.tier, observed: f.observed });
  return {
    fixed: [...b.values()].filter(f => !n.has(fk(f))).map(row),
    new: [...n.values()].filter(f => !b.has(fk(f))).map(row),
    remaining: [...n.values()].filter(f => b.has(fk(f))).map(f => ({ ...row(f), before: b.get(fk(f)).status })),
  };
}

/**
 * Integrity of a solution against its V3 input (the no-cheating list of the spec, applied the same way to every
 * direction). Returns { ok, errors (contract breaks), flags (suspicious edits to look at on the images) }.
 */
export function integrity(take, base, source, { template, assets }) {
  const errors = [], flags = [];
  const chk = checkTimeline(take, template, assets);
  errors.push(...chk.errors);
  const allowed = ALLOWED_IDS[source];
  for (const c of take.cuts ?? []) for (const l of c.layers ?? []) if (!allowed.includes(Number(l[0]))) errors.push(`${c.id}: asset ${l[0]} không thuộc danh sách của ${source}`);
  const drop = new Set(['cuts', 'review', 'intent']);
  const top = v => canonical(Object.fromEntries(Object.entries(v).filter(([k]) => !drop.has(k))));
  if (top(take) !== top(base)) errors.push('đổi trường ngoài cuts');
  const { problems } = buildScene(take, { template, assets, tag: 'I' });
  errors.push(...problems);
  for (const [i, bc] of base.cuts.entries()) {
    const c = take.cuts[i]; if (!c) continue;
    for (const k of ['id', 'from', 'to']) if (c[k] !== bc[k]) errors.push(`${bc.id}: đổi ${k}`);
    for (const el of ['fire', 'water']) if (actionFx(bc, assets, el) > 0 && actionFx(c, assets, el) === 0) flags.push(`${bc.id}: xóa hết FX ${el} (V3 có ${actionFx(bc, assets, el)})`);
    // an action FX layer of V3 that becomes faint, tiny or leaves the frame
    const fxOf = cut => (cut.layers ?? []).map((l, j) => ({ l, j, c: classify(assets[l[0]]) })).filter(x => x.c.role === 'projectile' || x.c.role === 'steam');
    const bf = fxOf(bc), cf = fxOf(c);
    for (const x of bf) {
      const same = cf.filter(y => y.l[0] === x.l[0]);
      if (!same.length) continue;
      const y = same.reduce((p, q) => (Math.hypot(q.l[1] - x.l[1], q.l[2] - x.l[2]) < Math.hypot(p.l[1] - x.l[1], p.l[2] - x.l[2]) ? q : p));
      const op = l => l[7] ?? 1, h = l => l[3];
      if (op(y.l) < 0.35 && op(y.l) < op(x.l)) flags.push(`${bc.id}: FX ${x.l[0]} mờ xuống ${op(y.l)}`);
      if (h(y.l) < 0.6 * h(x.l)) flags.push(`${bc.id}: FX ${x.l[0]} thu nhỏ còn ${(h(y.l) / h(x.l)).toFixed(2)}×`);
      const inside = l => l[1] > -0.25 * l[3] && l[1] < 1920 + 0.25 * l[3] && l[2] > -0.25 * l[3] && l[2] < 1080 + 0.25 * l[3];
      if (inside(x.l) && !inside(y.l)) flags.push(`${bc.id}: FX ${x.l[0]} bị đẩy ra ngoài khung`);
    }
    if ((c.fx ?? []).length < (bc.fx ?? []).length) flags.push(`${bc.id}: bớt ${(bc.fx ?? []).length - (c.fx ?? []).length} hiệu ứng Studio`);
  }
  return { ok: errors.length === 0, errors, flags };
}

/** Cuts a solution changed against its input. */
export const changedCuts = (take, base) => base.cuts.filter((bc, i) => canonical(bc) !== canonical(take.cuts[i])).map(c => c.id);
