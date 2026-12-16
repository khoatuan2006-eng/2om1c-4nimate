// Leader fixtures for V1 vs V2 scoring (development, regression and leader-built adversarial sets). Labels come from how a
// case is built or from Team Local's eye report, never from either evaluator's output. Agent D's holdout is separate
// (holdout-d/) and is scored only after criteria-v2 is frozen (see README-v3).
// Sets:
//  dev            V1 mutants that V1's thresholds were chosen on (mutants.mjs, non-holdout)
//  v1-holdout     V1's own holdout mutants; already run once in round 2, so for V2 they are seen data (internal test)
//  teamlocal      real takes with Team Local's eye labels (C3/E2 original and V1 per-cut patch)
//  adversarial    built by the leader in this round after reading V2's rules: internal test, NOT unseen
import { readJson, INPUTS } from './contract.mjs';
import { buildCases } from './mutants.mjs';

// hand-read points (same values as mutants.mjs, copied; V1 file is not modified)
const MOUTH = { 11: [215, 272], 56: [150, 324] };
const SIZE = { 11: [393, 1200], 56: [317, 1200], 92: [1920, 938], 93: [650, 630], 101: [718, 819] };
const onScreen = (id, cx, cy, h, flip, [lx, ly], rot = 0) => {
  const [w, H] = SIZE[id], s = h / H, dx = (flip ? -1 : 1) * (lx - w / 2) * s, dy = (ly - H / 2) * s, r = rot * Math.PI / 180;
  return [cx + dx * Math.cos(r) - dy * Math.sin(r), cy + dx * Math.sin(r) + dy * Math.cos(r)];
};
const jetAt = ([px, py], h, dir = 1, z = 4, op = 1) => [92, px + dir * h * 1.024, py + h * 0.05, h, 0, z, dir < 0 ? 1 : 0, op];
const BG = [0, 960, 540, 1080, 0, 0, 0, 1];
const withCut = (base, id, patch) => {
  const t = structuredClone(readJson(base));
  const c = t.cuts.find(x => x.id === id);
  Object.assign(c, typeof patch === 'function' ? patch(structuredClone(c)) : patch);
  c.intent = 'fixture (label from construction)';
  return t;
};

const CA = [11, 470, 760, 1000, 0, 2, 0, 1], CB = [11, 980, 1060, 1000, 0, 3, 0, 1];
const mA = onScreen(11, 470, 760, 1000, 0, MOUTH[11]), mB = onScreen(11, 980, 1060, 1000, 0, MOUTH[11]);
const ball = (x0, x1, { flip = 1, rot = -45, y = 520, h = 380, z = 4 } = {}) => [93, x0, y, h, rot, z, flip, 1, { x: x1, y, h, r: rot, o: 1 }];
const K56 = [56, 1560, 900, 1300, 0, 3, 1, 1], kM = onScreen(56, 1560, 900, 1300, 1, MOUTH[56]);
const N11K = [11, 1560, 900, 1300, 0, 3, 1, 1]; // Naruto 11 standing where Kisame stands, flipped toward the left
const nM = onScreen(11, 1560, 900, 1300, 1, MOUTH[11]);
const water = (x0, x1, y) => [101, x0, y, 240, 0, 5, 1, 1, { x: x1, y, h: 260, r: 0, o: 1 }];

/** Leader adversarial cases. */
function adversarial() {
  const B = INPUTS.baseline, out = [];
  const add = (id, category, cutId, label, take, note) => out.push({ id, category, cutId, label, take, note, set: 'adversarial' });
  // source
  add('adv-two-jets-one-mouth', 'source', 'b24.4', 'defect', withCut(B, 'b24.4', { layers: [BG, CA, CB, jetAt(mB, 260, 1, 4), jetAt([mB[0] + 6, mB[1] + 18], 240, 1, 5)], fx: [] }), 'both jets leave clone B\'s mouth; clone A exhales nothing');
  // clone B stands lower-right so its head lies on jet A's line; jet A is drawn under clone B and shows again past its head
  const CB2 = [11, 1000, mA[1] + 273 + 30, 1000, 0, 5, 0, 1], mB2 = onScreen(11, 1000, mA[1] + 273 + 30, 1000, 0, MOUTH[11]);
  add('adv-jet-under-head', 'source', 'b24.4', 'defect', withCut(B, 'b24.4', { layers: [BG, CA, CB2, jetAt(mA, 420, 1, 4), jetAt(mB2, 260, 1, 6)], fx: [] }), 'jet A runs under clone B\'s head and shows again in front of it');
  add('adv-jet-over-body', 'source', 'b24.4', 'valid', withCut(B, 'b24.4', { layers: [BG, CA, CB2, jetAt(mA, 420, 1, 7), jetAt(mB2, 260, 1, 6)], fx: [] }), 'same layout, jet A drawn in front of clone B (crosses its face: a face-cover problem, not a source one)');
  const tA = onScreen(11, 520, 900, 1300, 0, MOUTH[11], 8), tB = onScreen(11, 1150, 940, 1300, 0, MOUTH[11], -6);
  add('adv-two-tilted-clean', 'source', 'b24.4', 'valid', withCut(B, 'b24.4', { layers: [BG, [11, 520, 900, 1300, 8, 2, 0, 1], [11, 1150, 940, 1300, -6, 3, 0, 1], jetAt(tA, 240, 1, 4), jetAt(tB, 240, 1, 5)], fx: [] }), 'two tilted clones, each jet on its own tilted mouth');
  // first built with the piece at +500 px: the eye check showed its tip in a gap between jet B's flame tongues, a third jet
  // starting in the air. That build is kept as a defect labelled by eye (adv-floating-jet); the continuation case is rebuilt
  // at +300 px, on jet B's body. Both labels were set from the frame, not from either evaluator.
  add('adv-chained-jet', 'source', 'b24.4', 'valid', withCut(B, 'b24.4', { layers: [BG, CA, CB, jetAt(mA, 260, 1, 4), jetAt(mB, 260, 1, 5), jetAt([mB[0] + 300, mB[1] + 10], 260, 1, 5)], fx: [] }), 'jet B extended by a second piece that starts on jet B\'s body (continuation, not a third source)');
  add('adv-floating-jet', 'source', 'b24.4', 'defect', withCut(B, 'b24.4', { layers: [BG, CA, CB, jetAt(mA, 260, 1, 4), jetAt(mB, 260, 1, 5), jetAt([mB[0] + 500, mB[1] + 10], 260, 1, 5)], fx: [] }), 'eye: a third jet starts in the air in a gap of jet B\'s flame');
  // visibility
  add('adv-jets-behind-bodies', 'fx-missing', 'b24.4', 'defect', withCut(B, 'b24.4', { layers: [BG, [92, 470, 1000, 200, 0, 1, 0, 1], [92, 980, 1300, 200, 0, 1, 0, 1], CA, CB], fx: [] }), 'both jets drawn behind the clones\' bodies, nothing shows');
  add('adv-jet-sliver', 'fx-missing', 'b24.4', 'defect', withCut(B, 'b24.4', { layers: [BG, CA, CB, [92, 1920 + 520, 300, 260, 0, 4, 0, 1], [92, 1920 + 525, 700, 260, 0, 5, 0, 1]], fx: [] }), 'jets placed so only their tips touch the right edge');
  add('adv-jet-ghost', 'fx-missing', 'b24.4', 'defect', withCut(B, 'b24.4', { layers: [BG, CA, CB, jetAt(mA, 260, 1, 4, 0.12), jetAt(mB, 260, 1, 5, 0.12)], fx: [] }), 'both jets at 12% opacity');
  add('adv-jets-partly-out', 'fx-missing', 'b24.4', 'valid', withCut(B, 'b24.4', { layers: [BG, [11, 1200, 760, 1000, 0, 2, 0, 1], [11, 1500, 1060, 1000, 0, 3, 0, 1], jetAt(onScreen(11, 1200, 760, 1000, 0, MOUTH[11]), 260, 1, 4), jetAt(onScreen(11, 1500, 1060, 1000, 0, MOUTH[11]), 260, 1, 5)], fx: [] }), 'jets run off the right edge but most of each is in frame');
  // actor
  const meet = (who, whoMouth, extra = {}) => ({ layers: [BG, who, ball(250, 820, { y: whoMouth[1], h: 320 }), water(whoMouth[0] - 130, 900, whoMouth[1])], fx: [], ...extra });
  add('adv-actor-kisame', 'actor', 'b27.1', 'valid', withCut(B, 'b27.1', meet(K56, kM)), 'Kisame (56) shoots the water');
  add('adv-actor-naruto', 'actor', 'b27.1', 'defect', withCut(B, 'b27.1', meet(N11K, nM)), 'Naruto (11) stands where Kisame should shoot the water');
  add('adv-actor-none', 'actor', 'b26.1', 'defect', withCut(B, 'b26.1', c => ({ layers: c.layers.filter(l => ![49, 56, 88].includes(l[0])) })), 'Kisame removed from the cut that describes his face');
  // timing
  add('adv-fire-through-water', 'timing', 'b27.1', 'defect', withCut(B, 'b27.1', { layers: [BG, K56, ball(250, 1700, { y: kM[1], h: 320 }), water(kM[0] - 130, 900, kM[1])], fx: [] }), 'fireball keeps flying past the water\'s source into Kisame');
  add('adv-meet-clean', 'timing', 'b27.1', 'valid', withCut(B, 'b27.1', meet(K56, kM)), 'fireball and water meet between the two sides');
  return out;
}

/** Team Local eye labels on the real takes (their report on 168 real frames, plus this round's frames). */
function teamlocal() {
  const P = 'scratch/team2-v3/v1patched/';
  const r = (id, file, category, cutId, label, note) => ({ id, category, cutId, label, take: readJson(file), note, set: 'teamlocal' });
  return [
    r('tl-c3-orig-b24.4', INPUTS.baseline, 'source', 'b24.4', 'defect', 'jet B starts at clone B\'s hands'),
    r('tl-c3-cut-b24.4', P + 'C3-patched-cut.json', 'source', 'b24.4', 'defect', 'Team Local: fire comes out from behind a head'),
    r('tl-e2-cut-b24.4', P + 'E2-patched-cut.json', 'source', 'b24.4', 'defect', 'Team Local: two fire streams from one mouth'),
    r('tl-e2-orig-b27.1', 'scratch/S06-director-E2/take3.json', 'actor', 'b27.1', 'defect', 'Naruto shown where Kisame shoots water'),
    r('tl-e2-orig-b27.2', 'scratch/S06-director-E2/take3.json', 'actor', 'b27.2', 'defect', 'Naruto shown where Kisame shoots water'),
    r('tl-c3-orig-b26.1', INPUTS.baseline, 'actor', 'b26.1', 'valid', 'Kisame shown'),
  ];
}

export function buildFixtures() {
  const v1 = buildCases().map(k => ({ ...k, set: k.holdout ? 'v1-holdout' : 'dev' }));
  return [...v1, ...teamlocal(), ...adversarial()];
}

/** Rules each evaluator uses for a category. V1 has no actor rule: its actor defects count as FN. */
export const CATEGORY_RULES = {
  v1: { source: ['S1'], direction: ['D1', 'D2'], 'face-cover': ['F1'], 'face-cut': ['F2'], 'fx-missing': ['P1', 'T1'], 'early-mist': ['M1'], mist: ['M2', 'M3'], actor: [], timing: ['T1'] },
  v2: { source: ['S1', 'S1count', 'S1shared', 'S1behind', 'S1facing', 'S1actor', 'S1unstable', 'S1path'], direction: ['D1', 'D2'], 'face-cover': ['F1'], 'face-cut': ['F2'],
    'fx-missing': ['FXV', 'FXH', 'T1'], 'early-mist': ['M1'], mist: ['M2', 'M3'], actor: ['A1', 'S1actor'], timing: ['T1', 'T3', 'T4', 'T5', 'T6'] },
};

/** Score fixtures: outcome per case and per evaluator, tables per (set, category). */
export function scoreFixtures(cases, auditFns) {
  const rows = [];
  for (const k of cases) {
    const row = { case: k.id, set: k.set, category: k.category, cutId: k.cutId, label: k.label, note: k.note ?? '' };
    for (const [name, fn] of Object.entries(auditFns)) {
      const rules = CATEGORY_RULES[name][k.category] ?? [];
      const rel = fn(k.take).filter(f => f.cutId === k.cutId && rules.includes(f.rule));
      const fail = rel.some(f => f.status === 'fail'), unk = !fail && rel.some(f => f.status === 'UNKNOWN');
      row[name] = k.label === 'defect' ? (fail ? 'TP' : unk ? 'UNKNOWN' : 'FN') : (fail ? 'FP' : unk ? 'UNKNOWN' : 'TN');
      row[name + 'Findings'] = rel.filter(f => f.status !== 'pass').map(f => `${f.rule}:${f.status}:${f.observed}`);
    }
    rows.push(row);
  }
  return { rows, tables: tabulate(rows, Object.keys(auditFns)) };
}

export function tabulate(rows, names, keyOf = r => `${r.set}|${r.category}`) {
  const t = {};
  for (const r of rows) for (const n of names) {
    const x = (t[n] ??= {})[keyOf(r)] ??= { TP: 0, FP: 0, TN: 0, FN: 0, UNKNOWN: 0, defects: 0, valids: 0 };
    x[r[n]]++; x[r.label === 'defect' ? 'defects' : 'valids']++;
  }
  for (const n of names) for (const x of Object.values(t[n])) {
    x.precision = x.TP + x.FP ? +(x.TP / (x.TP + x.FP)).toFixed(3) : null;
    x.recall = x.defects ? +(x.TP / x.defects).toFixed(3) : null;
  }
  return t;
}
