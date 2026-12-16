// B: labelled right/wrong pairs for the audit. A label comes from how the case is built (which layer is moved, how far,
// what is removed), never from the audit's output. Placements use hand-read points of the asset images (mouths, face
// centres) and the jet-tip formula of the C3 instructions, not the audit's own mouth estimate.
// Each case replaces ONE cut of the C3 baseline; only findings of that cut (and its category) are scored.
import { readJson, INPUTS, WATER_IDS } from './contract.mjs';
import { RULES } from './criteria.mjs';

// hand-read from the asset PNGs (local px of the unflipped image), see README "Nhãn độc lập"
// read on a 4x grid of body+face composites (scratch/team2 probe): mouth = centre of the open mouth, face = between eyes and mouth
const MOUTH = { 11: [215, 272], 56: [150, 324] };
const FACE_CENTRE = { 49: [193, 305] };
const SIZE = { 11: [393, 1200], 49: [377, 1200], 56: [317, 1200], 92: [1920, 938], 93: [650, 630], 101: [718, 819] };
const FACE_H = { 11: 124, 49: 107, 56: 135 }; // face part heights from the asset table

/** Screen point of a local point of a layer [id, cx, cy, h, rot, z, flip]: flip, scale, then rotate about the centre (y down). */
const onScreen = (id, cx, cy, h, flip, [lx, ly], rot = 0) => {
  const [w, H] = SIZE[id], s = h / H, dx = (flip ? -1 : 1) * (lx - w / 2) * s, dy = (ly - H / 2) * s, r = rot * Math.PI / 180;
  return [cx + dx * Math.cos(r) - dy * Math.sin(r), cy + dx * Math.sin(r) + dy * Math.cos(r)];
};
/** Jet 92 whose tip (left end, per C3 instructions: centre - (h*1.024, h*0.05)) sits on point p; dir -1 mirrors it. */
const jetAt = ([px, py], h, dir = 1, z = 4) => [92, px + dir * h * 1.024, py + h * 0.05, h, 0, z, dir < 0 ? 1 : 0, 1];

const BG = [0, 960, 540, 1080, 0, 0, 0, 1];
const KISAME_B25 = [49, 1450, 920, 1500, 0, 3, 1, 1];

function withCut(id, patch) {
  const t = structuredClone(readJson(INPUTS.baseline));
  const c = t.cuts.find(x => x.id === id);
  Object.assign(c, typeof patch === 'function' ? patch(structuredClone(c)) : patch);
  c.intent = 'mutant case (label from construction)';
  return t;
}

// ---- scenario: two clones exhale jets (b24.4) -------------------------------------------------------------------------
const CLONE_A = [11, 470, 760, 1000, 0, 2, 0, 1], CLONE_B = [11, 980, 1060, 1000, 0, 3, 0, 1];
const mouthA = onScreen(11, 470, 760, 1000, 0, MOUTH[11]), mouthB = onScreen(11, 980, 1060, 1000, 0, MOUTH[11]);
const faceHA = FACE_H[11] * 1000 / 1200;
const jetsCut = (dA = [0, 0], dB = [0, 0], dirA = 1) => ({ layers: [BG, CLONE_A, CLONE_B, jetAt([mouthA[0] + dA[0], mouthA[1] + dA[1]], 260, dirA, 4), jetAt([mouthB[0] + dB[0], mouthB[1] + dB[1]], 260, 1, 5)], fx: [{ kind: 'lines', preset: 'speed-horiz' }] });

// ---- scenario: fireball flight (b25.2); flip 1 + rot -45 turns the bright head (native down-left) to the right ------
const ball = (x0, x1, { flip = 1, rot = -45, y = 520, h = 380, z = 4 } = {}) => [93, x0, y, h, rot, z, flip, 1, { x: x1, y, h, r: rot, o: 1 }];

// ---- scenario: Kisame close (b25.3) ---------------------------------------------------------------------------------
const kFace = onScreen(49, 1450, 920, 1500, 1, FACE_CENTRE[49]);

// ---- scenario: water meets fire (b27.1); Kisame 56 right, water ball 101 leaves his mouth leftward ---------------------
const K56 = [56, 1560, 900, 1300, 0, 3, 1, 1];
const k56Mouth = onScreen(56, 1560, 900, 1300, 1, MOUTH[56]);
const waterBall = (x0, x1) => [101, x0, k56Mouth[1], 240, 0, 5, 1, 1, { x: x1, y: k56Mouth[1], h: 260, r: 0, o: 1 }];
const meetCut = ({ fire = true, water = true } = {}) => ({
  layers: [BG, K56, ...(fire ? [ball(250, 820, { y: k56Mouth[1], h: 320 })] : []), ...(water ? [waterBall(k56Mouth[0] - 130, 900)] : [])],
  fx: [], // no cyan FX and no smoke: the meeting is carried by the two images
});

/**
 * All cases. holdout cases are kept aside and scored only with --holdout (final run).
 * category matches criteria RULES[*].category; other rules failing on a valid case's cut are listed as collateral.
 */
export function buildCases() {
  const C = [];
  // set: 'core' when only C3 ids are used, 'water-extended' when a case needs a water asset (101-104); reported apart
  const add = (id, category, cutId, label, take, { holdout = false, note = '', pair = null } = {}) => C.push({ id, category, cutId, label, holdout, note, pair, take,
    set: take.cuts.some(c => c.layers.some(l => WATER_IDS.includes(l[0]))) ? 'water-extended' : 'core' });
  // source
  add('src-clean', 'source', 'b24.4', 'valid', withCut('b24.4', jetsCut()), { note: 'both jet tips on the hand-read mouths' });
  add('src-jitter', 'source', 'b24.4', 'valid', withCut('b24.4', jetsCut([8, -6], [-6, 8])), { note: '≤10 px jitter' });
  add('src-chest', 'source', 'b24.4', 'defect', withCut('b24.4', jetsCut([0, 3 * faceHA])), { note: 'jet A tip 3 face heights below the mouth', pair: 'src-clean' });
  add('src-behind', 'source', 'b24.4', 'defect', withCut('b24.4', jetsCut([-400, 0])), { note: 'jet A tip 400 px behind the head', pair: 'src-clean' });
  add('src-above', 'source', 'b24.4', 'defect', withCut('b24.4', jetsCut([0, -2.5 * faceHA])), { holdout: true, note: 'jet A tip 2.5 face heights above the mouth', pair: 'src-clean' });
  // clone tilted 12° like the C3 layout, jet tip on the tilted mouth
  const tilt = onScreen(11, 520, 900, 1300, 0, MOUTH[11], 12);
  add('src-tilted', 'source', 'b24.4', 'valid', withCut('b24.4', { layers: [BG, [11, 520, 900, 1300, 12, 2, 0, 1], jetAt(tilt, 260, 1, 4)], fx: [] }), { note: 'tilted head, tip on the tilted mouth' });
  add('src-tilted-hands', 'source', 'b24.4', 'defect', withCut('b24.4', { layers: [BG, [11, 520, 900, 1300, 12, 2, 0, 1], jetAt(onScreen(11, 520, 900, 1300, 0, [200, 560], 12), 260, 1, 4)], fx: [] }), { note: 'tilted clone, jet from the sealing hands at chest height', pair: 'src-tilted' });
  add('src-wrong-person', 'source', 'b24.4', 'defect', withCut('b24.4', { layers: [BG, CLONE_A, [56, 1560, 900, 1300, 0, 3, 1, 1], jetAt(onScreen(56, 1560, 900, 1300, 1, MOUTH[56]), 260, 1, 4)], fx: [] }), { note: 'jet leaves Kisame\'s mouth in the clones\' cut' });
  // water torrent 102 is a tall splash, not a jet with one end: no clean mouth placement could be built, so no water case here
  add('src-B-ahead', 'source', 'b24.4', 'defect', withCut('b24.4', jetsCut([0, 0], [350, 0])), { holdout: true, note: 'jet B starts 350 px in front of the mouth', pair: 'src-clean' });
  // direction
  add('dir-clean', 'direction', 'b25.2', 'valid', withCut('b25.2', { layers: [BG, ball(500, 1300)], fx: [{ kind: 'lines', preset: 'speed-horiz' }] }));
  add('dir-rising', 'direction', 'b25.2', 'valid', withCut('b25.2', { layers: [BG, [93, 500, 620, 380, -60, 4, 1, 1, { x: 1300, y: 330, h: 380, r: -60, o: 1 }]], fx: [] }), { note: 'flies right and up, head along the path' });
  add('dir-reversed', 'direction', 'b25.2', 'defect', withCut('b25.2', { layers: [BG, ball(1300, 500)], fx: [{ kind: 'lines', preset: 'speed-horiz' }] }), { note: 'same layer, start and end swapped', pair: 'dir-clean' });
  add('dir-backwards-head', 'direction', 'b25.2', 'defect', withCut('b25.2', { layers: [BG, ball(500, 1300, { flip: 0, rot: 45 })], fx: [{ kind: 'lines', preset: 'speed-horiz' }] }), { note: 'flies right, bright head points left', pair: 'dir-clean' });
  add('dir-jet-left', 'direction', 'b24.4', 'defect', withCut('b24.4', { layers: [BG, CLONE_A, jetAt(mouthA, 260, -1, 4)], fx: [] }), { holdout: true, note: 'jet leaves the mouth toward the left (away from Kisame)' });
  add('dir-reversed-b25.4', 'direction', 'b25.4', 'defect', withCut('b25.4', c => ({ layers: [BG, KISAME_B25, ball(1100, 450)], fx: c.fx })), { holdout: true });
  add('dir-drift-head-left', 'direction', 'b25.2', 'defect', withCut('b25.2', { layers: [BG, ball(900, 920, { flip: 0, rot: 45 })], fx: [] }), { note: 'drifts 20 px right, head points left' });
  // face cover
  add('face-clear', 'face-cover', 'b25.3', 'valid', withCut('b25.3', { layers: [BG, KISAME_B25, ball(kFace[0] - 520, kFace[0] - 460, { y: kFace[1], h: 300, z: 5 })], fx: [] }), { note: 'fireball 500 px left of the face' });
  add('face-behind', 'face-cover', 'b25.3', 'valid', withCut('b25.3', { layers: [BG, ball(kFace[0], kFace[0] + 10, { y: kFace[1], h: 300, z: 1 }), KISAME_B25], fx: [] }), { note: 'fireball on the face but drawn behind Kisame' });
  add('face-ball-over', 'face-cover', 'b25.3', 'defect', withCut('b25.3', { layers: [BG, KISAME_B25, ball(kFace[0], kFace[0] + 10, { y: kFace[1], h: 300, z: 5 })], fx: [] }), { note: 'fireball centred on the face, in front', pair: 'face-behind' });
  add('face-jet-over', 'face-cover', 'b25.3', 'defect', withCut('b25.3', { layers: [BG, KISAME_B25, [92, kFace[0], kFace[1], 360, 0, 6, 0, 1]], fx: [] }), { holdout: true, note: 'jet body across the face, in front' });
  // added after the feedback study exposed that the audit read insertion order instead of draw order (z): see README
  add('face-behind-by-z', 'face-cover', 'b25.3', 'valid', withCut('b25.3', { layers: [BG, KISAME_B25, ball(kFace[0], kFace[0] + 10, { y: kFace[1], h: 300, z: 1 })], fx: [] }), { note: 'listed after Kisame but z 1 < 3: drawn behind' });
  add('face-over-by-z', 'face-cover', 'b25.3', 'defect', withCut('b25.3', { layers: [BG, ball(kFace[0], kFace[0] + 10, { y: kFace[1], h: 300, z: 6 }), KISAME_B25], fx: [] }), { note: 'listed before Kisame but z 6 > 3: drawn in front', pair: 'face-behind' });
  // face cut (valid: mid-jump, deliberate close crop)
  add('cut-jump', 'face-cut', 'b24.1', 'valid', withCut('b24.1', { layers: [BG, [1, 520, 900, 1100, 0, 2, 0, 1, { x: 560, y: 640, h: 1100, r: -6, o: 1 }], [90, 1250, 900, 1100, 0, 3, 0, 1]], fx: [] }), { note: 'clone in mid-jump, head stays in frame' });
  add('cut-close-crop', 'face-cut', 'b25.3', 'valid', withCut('b25.3', { layers: [BG, [49, 1450, 640, 2200, 0, 3, 1, 1]], fx: [] }), { note: '2200 px close-up, forehead above the frame' });
  add('cut-side', 'face-cut', 'b25.3', 'defect', withCut('b25.3', { layers: [BG, [49, 1880, 920, 1500, 0, 3, 1, 1]], fx: [] }), { note: 'face past the right edge' });
  add('cut-top-deep', 'face-cut', 'b25.3', 'defect', withCut('b25.3', { layers: [BG, [49, 1450, 380, 1500, 0, 3, 1, 1]], fx: [] }), { holdout: true, note: 'eyes above the frame at 1500 px' });
  add('cut-jump-holdout', 'face-cut', 'b24.3', 'valid', withCut('b24.3', { layers: [BG, [11, 520, 1020, 1300, -8, 2, 0, 1, { x: 520, y: 760, h: 1300, r: 10, o: 1 }]], fx: [] }), { holdout: true, note: 'leap with rotation, face in frame' });
  // FX missing
  add('fx-jets-present', 'fx-missing', 'b24.4', 'valid', withCut('b24.4', jetsCut()));
  add('fx-jets-removed', 'fx-missing', 'b24.4', 'defect', withCut('b24.4', { layers: [BG, CLONE_A, CLONE_B], fx: [] }), { note: 'clones exhale nothing' });
  add('fx-meet-clean', 'fx-missing', 'b27.1', 'valid', withCut('b27.1', meetCut()), { note: 'fireball and water ball meet inside b27.1' });
  add('fx-meet-no-fire', 'fx-missing', 'b27.1', 'defect', withCut('b27.1', meetCut({ fire: false })), { note: 'water flies, the fireball is gone' });
  add('fx-meet-no-water', 'fx-missing', 'b27.1', 'defect', withCut('b27.1', meetCut({ water: false })), { holdout: true, note: 'no water image and no cyan FX' });
  add('fx-jet-faint', 'fx-missing', 'b24.4', 'defect', withCut('b24.4', { layers: [BG, CLONE_A, CLONE_B, ...jetsCut().layers.slice(3).map(l => { const m = [...l]; m[7] = 0.25; return m; })], fx: [] }), { note: 'both jets at 25% opacity' });
  add('fx-jet-offscreen', 'fx-missing', 'b24.4', 'defect', withCut('b24.4', { layers: [BG, CLONE_A, CLONE_B, [92, 3200, 500, 260, 0, 4, 0, 1]], fx: [] }), { note: 'jet layer placed outside the frame' });
  add('fx-ball-hidden', 'fx-missing', 'b25.4', 'defect', withCut('b25.4', { layers: [BG, [93, 1450, 900, 300, -45, 1, 1, 1, { x: 1460, y: 900, h: 300, r: -45, o: 1 }], KISAME_B25], fx: [] }), { note: 'fireball drawn behind Kisame\'s body, not visible' });
  // early mist (labels on the cut that receives the mist)
  const noSmoke = t => { const c = t.cuts.find(x => x.id === 'b26.2'); c.fx = c.fx.filter(f => f.preset !== 'smoke'); return t; };
  add('mist-none', 'early-mist', 'b25.2', 'valid', noSmoke(withCut('b25.2', c => c)));
  add('mist-rain', 'early-mist', 'b25.2', 'valid', noSmoke(withCut('b25.2', c => ({ fx: [...c.fx, { kind: 'particles', preset: 'rain', opacity: 0.4 }] }))), { note: 'rain is not mist' });
  add('mist-fg-b25.2', 'early-mist', 'b25.2', 'defect', noSmoke(withCut('b25.2', c => ({ fx: [...c.fx, { kind: 'foreground', preset: 'mist-low' }] }))), { pair: 'mist-none' });
  add('mist-smoke-b26.1', 'early-mist', 'b26.1', 'defect', noSmoke(withCut('b26.1', c => ({ fx: [...c.fx, { kind: 'particles', preset: 'smoke', opacity: 0.8 }] }))), { pair: 'mist-none' });
  add('mist-steam-b25.4', 'early-mist', 'b25.4', 'defect', noSmoke(withCut('b25.4', c => ({ layers: [...c.layers, [103, 960, 760, 700, 0, 6, 0, 0.9]] }))), { holdout: true, pair: 'mist-none' });
  add('mist-after', 'early-mist', 'b27.3', 'valid', noSmoke(withCut('b27.3', c => c)), { holdout: true, note: 'the narrated mist after the impact' });
  return C;
}

const rulesOf = cat => Object.entries(RULES).filter(([, r]) => r.category === cat).map(([k]) => k);

/** Score cases with an audit function (take -> findings). Returns per-category TP/FP/FN/TN/UNKNOWN with denominators. */
export function scoreCases(cases, auditFn) {
  const rows = [], table = {};
  for (const k of cases) {
    const findings = auditFn(k.take);
    for (const cat of [k.category]) {
      const rel = findings.filter(f => f.cutId === k.cutId && rulesOf(cat).includes(f.rule));
      const fail = rel.some(f => f.status === 'fail'), unknown = !fail && rel.some(f => f.status === 'UNKNOWN');
      const outcome = k.label === 'defect' ? (fail ? 'TP' : unknown ? 'UNKNOWN' : 'FN') : (fail ? 'FP' : unknown ? 'UNKNOWN' : 'TN');
      const t = table[cat] ??= { TP: 0, FP: 0, FN: 0, TN: 0, UNKNOWN: 0, defects: 0, valids: 0 };
      t[outcome]++; t[k.label === 'defect' ? 'defects' : 'valids']++;
      rows.push({ case: k.id, category: cat, cutId: k.cutId, label: k.label, outcome, holdout: k.holdout, set: k.set, findings: rel.map(f => `${f.rule}:${f.status}:${f.observed}`) });
    }
    // collateral: fails in other categories on a valid case's cut
    if (k.label === 'valid') {
      const other = findings.filter(f => f.cutId === k.cutId && f.status === 'fail' && RULES[f.rule]?.category !== k.category);
      if (other.length) rows.push({ case: k.id, category: 'collateral', cutId: k.cutId, label: 'valid', outcome: 'other-rule-fail', holdout: k.holdout, findings: other.map(f => `${f.rule}:${f.observed}`) });
    }
  }
  for (const t of Object.values(table)) {
    t.recall = t.defects ? +(t.TP / t.defects).toFixed(3) : null;
    t.precision = t.TP + t.FP ? +(t.TP / (t.TP + t.FP)).toFixed(3) : null;
  }
  return { table, rows };
}
