// Agent D adversarial holdout for the S06 evaluation. Plain Node ESM, no dependencies, deterministic.
// Writes into scratch/team2-v3/holdout-d/ (cases, labels, selection candidates) and copies the two label files into
// ./labels/. It reads only the S06 inputs (C3 / E2 take3.json, template, asset table); no evaluator module.
// Run from story_workflow_ui/:  node visual-editor/experiments/s06-evaluation/holdout-d/build-holdout.mjs
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';

const SWUI = resolve(import.meta.dirname, '../../../..');
const OUT = join(SWUI, 'scratch/team2-v3/holdout-d');
const LABEL_COPY = join(import.meta.dirname, 'labels');
const readJson = p => JSON.parse(fs.readFileSync(join(SWUI, p), 'utf8').replace(/^﻿/, ''));
const C3 = readJson('scratch/S06-director-C/take3.json');
const E2 = readJson('scratch/S06-director-E2/take3.json');
const TPL = readJson('scratch/S06-director-C/take3-preview.json');
const ASSETS = readJson('scratch/S06-director-E2/assets.json');
const BASES = { C3, E2 };
const clone = x => structuredClone(x);
const r1 = v => Math.round(v * 10) / 10;
const hashId = (s, n = 4) => { const h = createHash('sha256').update(s).digest(); const al = 'abcdefghjkmnpqrstuvwxyz23456789'; let o = ''; for (let i = 0; i < n; i++) o += al[h[i] % al.length]; return o; };
const writeJson = (f, v) => { fs.mkdirSync(dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1) + '\n'); };
const SHOTS = TPL.scenes[0].shots.map(s => ({ id: s.label, from: s.from, to: s.to }));
const shot = id => SHOTS.find(s => s.id === id);
const cutIndex = (take, id) => take.cuts.findIndex(c => c.id === id);
const getCut = (take, id) => take.cuts[cutIndex(take, id)];

// ---------------------------------------------------------------- geometry (adapter mapping: centre cx,cy, height h)
/** Screen point of an asset-local pixel (lx,ly) for a layer tuple; atEnd uses the end keyframe. */
function pt(layer, lx, ly, atEnd = false) {
  const [aid, cx0, cy0, h0, rot0 = 0, , flip = 0, , end] = layer;
  const e = atEnd && end ? end : {};
  const cx = e.x ?? cx0, cy = e.y ?? cy0, h = e.h ?? h0, rot = e.r ?? rot0;
  const a = ASSETS[aid], s = h / a.height;
  let dx = (lx - a.width / 2) * s; const dy = (ly - a.height / 2) * s;
  if (flip) dx = -dx;
  const r = rot * Math.PI / 180;
  return [cx + dx * Math.cos(r) - dy * Math.sin(r), cy + dx * Math.sin(r) + dy * Math.cos(r)];
}
const face = aid => ASSETS[aid].parts.at(-1);
/** Mouth: horizontally centred, 72% down the face rectangle (the asset's last part). */
const mouthOf = (layer, atEnd) => { const f = face(layer[0]); return pt(layer, f.left + f.width / 2, f.top + 0.72 * f.height, atEnd); };
const faceH = layer => face(layer[0]).height * layer[3] / ASSETS[layer[0]].height;
const chestOf = (layer, k = 2.2) => { const f = face(layer[0]); return pt(layer, f.left + f.width / 2, f.top + f.height * (0.72 + k)); };
/** Fire jet 92 with its narrow tip at `tip`; flip 0 points right, flip 1 points left. endH grows it with the tip fixed. */
function jet(tip, h, z, { flip = 0, endH, op = 1 } = {}) {
  const pos = hh => [r1(tip[0] + (flip ? -1 : 1) * 1.024 * hh), r1(tip[1] + 0.05 * hh)];
  const [cx, cy] = pos(h), l = [92, cx, cy, h, 0, z, flip, op];
  if (endH) { const [ex, ey] = pos(endH); l.push({ x: ex, y: ey, h: endH, r: 0, o: op }); }
  return l;
}
/** Fireball 93: dir 'right' = bright head leading to the right (flip 1, rot -45); 'left' = head to the left (rot 45);
 * 'down' = the take's own rot -45 (head down); 'native' = rot 0 (head down-left). */
function fireball(cx, cy, h, z, { dir = 'right', end, op = 1 } = {}) {
  const [rot, flip] = { right: [-45, 1], left: [45, 0], down: [-45, 0], native: [0, 0] }[dir];
  const l = [93, r1(cx), r1(cy), h, rot, z, flip, op];
  if (end) l.push({ x: r1(end.x ?? cx), y: r1(end.y ?? cy), h: end.h ?? h, r: rot, o: end.o ?? op });
  return l;
}
const fireHead = (layer, atEnd) => pt(layer, 193, 472, atEnd);
/** Horizontal water stream from a mouth (102 rotated 90, foam toward the mouth), block widths hStart..hEnd.
 * dir -1 runs left to stopX, dir +1 runs right to stopX. */
function waterChain(start, stopX, { hStart, hEnd, z, op = 1, dir = -1 }) {
  const out = []; let edge = start[0] - dir * 0.12 * hStart, i = 0;
  const total = Math.abs(stopX - start[0]);
  while ((dir < 0 ? edge > stopX + 1 : edge < stopX - 1) && i < 12) {
    const done = Math.abs(edge - start[0]) / total, h = Math.round(hStart + (hEnd - hStart) * Math.min(1, Math.max(0, done)));
    out.push([102, r1(edge + dir * h / 2), r1(start[1]), h, 90, z, dir < 0 ? 1 : 0, op]);
    edge = edge + dir * h * 0.86; i++;
  }
  return out;
}
const L = (aid, cx, cy, h, rot, z, flip, op, end) => end ? [aid, cx, cy, h, rot, z, flip, op, end] : [aid, cx, cy, h, rot, z, flip, op];

// ---------------------------------------------------------------- clean reference cuts (built, then eye-checked)
const C3_BG = L(0, 960, 540, 1080, 0, 0, 0, 1);
const E2_BG = L(0, 960, 540, 1080, 0, 0, 0, 1);
const C3_KIS56 = L(56, 1450, 920, 1500, 0, 3, 1, 1);
const E2_KIS49 = L(49, 1510, 700, 680, 0, 2, 1, 1);
const E2_KIS56 = L(56, 1410, 700, 740, 0, 3, 1, 1);

function cleanC3(id) {
  const c = clone(getCut(C3, id));
  if (id === 'b24.4') {
    const A = L(11, 520, 900, 1500, 12, 2, 0, 1), B = L(11, 1180, 1240, 1500, -12, 3, 0, 1);
    c.layers = [C3_BG, A, B, jet(mouthOf(A), 360, 4, { endH: 420 }), jet(mouthOf(B), 380, 5, { endH: 440 })];
  } else if (id === 'b25.2') {
    c.layers = [C3_BG, fireball(1000, 540, 380, 4, { end: { x: 1500, h: 460 } })];
  } else if (id === 'b26.2') {
    c.layers = [C3_BG, C3_KIS56, fireball(480, 560, 380, 4, { end: { x: 740, h: 430 } })];
    c.fx = [{ kind: 'aura', preset: 'cyan', x: 1450, y: 1040, height: 720, intensity: 1 }, { kind: 'mood', preset: 'action' }, { kind: 'lines', preset: 'speed-horiz' }];
  } else if (id === 'b27.1') {
    const fb = fireball(760, 560, 430, 4, { end: { x: 800, h: 450 } });
    const head = fireHead(fb, true);
    c.layers = [C3_BG, C3_KIS56, ...waterChain(mouthOf(C3_KIS56), head[0] - 40, { hStart: 170, hEnd: 280, z: 2 }), fb];
    c.fx = [{ kind: 'aura', preset: 'cyan', x: 1450, y: 1040, height: 680, intensity: 0.75 }, { kind: 'aura', preset: 'cyan', x: 1180, y: 580, height: 420, intensity: 0.6 },
      { kind: 'particles', preset: 'smoke', opacity: 0.6 }, { kind: 'foreground', preset: 'mist-low' }];
  }
  return c;
}

function cleanE2(id) {
  const c = clone(getCut(E2, id));
  if (id === 'b24.4') {
    const A = L(87, 470, 520, 600, 0, 2, 0, 1), B = L(87, 800, 760, 700, 0, 3, 0, 1);
    c.layers = [E2_BG, A, B, jet(mouthOf(A), 190, 4, { endH: 240 }), jet(mouthOf(B), 190, 5, { endH: 230 }), E2_KIS49];
  } else if (id === 'b25.2') {
    c.layers = [E2_BG, L(87, 420, 700, 650, 0, 2, 0, 1), L(87, 690, 700, 650, 0, 2, 0, 1), fireball(1000, 535, 300, 5, { end: { x: 1180, h: 370 } }), E2_KIS49];
  } else if (id === 'b25.3') {
    c.layers = [clone(getCut(E2, id).layers[0]), fireball(1100, 535, 400, 5, { end: { x: 1230, h: 450 } }), L(49, 1660, 700, 680, 0, 2, 1, 1)];
  } else if (id === 'b25.4') {
    c.layers = [E2_BG, fireball(1180, 535, 400, 5, { end: { x: 1270, h: 430 } }), L(49, 1660, 700, 680, 0, 2, 1, 1)];
    c.fx = c.fx.map(f => f.kind === 'aura' ? { ...f, x: 1300 } : f);
  } else if (id === 'b27.2') {
    const fb = fireball(900, 535, 350, 5, { op: 0.9 });
    c.layers = [E2_BG, E2_KIS56, ...waterChain(mouthOf(E2_KIS56), fireHead(fb)[0] - 25, { hStart: 80, hEnd: 130, z: 2 }), fb, L(103, 1000, 590, 850, 0, 6, 0, 0.96)];
  } else if (id === 'b26.2') {
    c.layers = [E2_BG, L(87, 430, 700, 620, 0, 2, 0, 1), fireball(760, 535, 320, 4, { end: { x: 860, h: 330 } }), E2_KIS56];
  } else if (id === 'b27.1') {
    const fb = fireball(860, 535, 330, 5, { end: { x: 900, h: 350 } });
    c.layers = [E2_BG, E2_KIS56, ...waterChain(mouthOf(E2_KIS56), fireHead(fb, true)[0] - 25, { hStart: 80, hEnd: 130, z: 2 }), fb];
  }
  return c;
}
const cleanCut = (base, id) => (base === 'C3' ? cleanC3 : cleanE2)(id);
export { cleanCut, mouthOf, fireHead, faceH, pt };

// ---------------------------------------------------------------- detector holdout cases
// Each case: a full copy of C3 or E2 take3.json; the listed cut(s) are replaced by a clean reference cut (eye-checked)
// with at most one constructed defect. Labels apply to the listed cutIds only; other cuts are the untouched baseline.
const mid = (a, b) => [r1((a[0] + b[0]) / 2), r1((a[1] + b[1]) / 2)];
const setLayers = (c, layers) => { c.layers = layers; return c; };
const C3A = L(11, 520, 900, 1500, 12, 2, 0, 1), C3B = L(11, 1180, 1240, 1500, -12, 3, 0, 1);
const E2A = L(87, 470, 520, 600, 0, 2, 0, 1), E2B = L(87, 800, 760, 700, 0, 3, 0, 1);

const CASES = [
  // ---------------- C3-based
  { key: 'c3-b244-clean', base: 'C3', cuts: ['b24.4'], label: 'valid', family: 'source',
    description: 'Two clones each exhale their own jet from their own mouth, mouths at clearly different heights; clone A\'s jet passes above clone B\'s face (only hair tips touched).',
    howBuilt: 'Clone B lowered to cy 1240; each 92 tip placed on its own mouth (72% of face box) with the C3 tip formula; tips fixed while jets grow.',
    edit: () => ({ 'b24.4': cleanCut('C3', 'b24.4') }) },
  { key: 'c3-b244-hands', base: 'C3', cuts: ['b24.4'], label: 'defect', family: 'source',
    description: 'Clone B\'s jet starts at its sealing hands in front of the chest (about 1.3 face heights below the mouth) instead of the mouth.',
    howBuilt: 'Clean b24.4, jet B tip moved to clone B\'s local hand point (225,430) of asset 11.',
    edit: () => { const c = cleanCut('C3', 'b24.4'); c.layers[4] = jet(pt(C3B, 225, 430), 380, 5, { endH: 440 }); return { 'b24.4': c }; } },
  { key: 'c3-b244-onemouth', base: 'C3', cuts: ['b24.4'], label: 'defect', family: 'source',
    description: 'Both jets come out of clone A\'s mouth (stacked); clone B exhales nothing although both must emit.',
    howBuilt: 'Clean b24.4, jet B tip moved to clone A\'s mouth +34 px down, length unchanged.',
    edit: () => { const c = cleanCut('C3', 'b24.4'); const m = mouthOf(C3A); c.layers[4] = jet([m[0], m[1] + 34], 330, 5, { endH: 400 }); return { 'b24.4': c }; } },
  { key: 'c3-b244-facecover', base: 'C3', cuts: ['b24.4'], label: 'defect', family: 'face-cover',
    description: 'Both jets come from the right mouths, but clone B stands so high that clone A\'s jet is drawn across clone B\'s face.',
    howBuilt: 'Clone B at cy 960 (face at clone A\'s jet height), jet A z 4 above clone B z 3; both tips on own mouths.',
    edit: () => { const B = L(11, 1170, 960, 1500, -12, 3, 0, 1); return { 'b24.4': setLayers(cleanCut('C3', 'b24.4'), [C3_BG, C3A, B, jet(mouthOf(C3A), 360, 4, { endH: 420 }), jet(mouthOf(B), 380, 5, { endH: 440 })]) }; } },
  { key: 'c3-b244-behindhead', base: 'C3', cuts: ['b24.4'], label: 'defect', family: 'source',
    description: 'Clone B\'s jet starts behind the back of its head at hair level (drawn behind the clone), so the flame emerges from the hair, not the mouth.',
    howBuilt: 'Clean b24.4, jet B tip at clone B local point (140,150) (back of the head, above the face box), z 1 below clone B.',
    edit: () => { const c = cleanCut('C3', 'b24.4'); c.layers[4] = jet(pt(C3B, 140, 150), 380, 1, { endH: 440 }); return { 'b24.4': c }; } },
  { key: 'c3-b252-clean', base: 'C3', cuts: ['b25.2'], label: 'valid', family: 'direction',
    description: 'Fireball flies right (toward Kisame, who is on the right in b25.3) with its bright head leading.',
    howBuilt: 'Fireball 93 flip 1 rot -45 (head right), tween x 1000 -> 1500.',
    edit: () => ({ 'b25.2': cleanCut('C3', 'b25.2') }) },
  { key: 'c3-b252-backwards', base: 'C3', cuts: ['b25.2'], label: 'defect', family: 'direction',
    description: 'Fireball travels leftward, away from Kisame (start and end swapped); head still drawn to the right, so it reverses.',
    howBuilt: 'Clean b25.2 with start/end positions swapped: x 1500 -> 1000.',
    edit: () => { const c = cleanCut('C3', 'b25.2'); c.layers[1] = fireball(1500, 540, 460, 4, { end: { x: 1000, h: 380 } }); return { 'b25.2': c }; } },
  { key: 'c3-b252-ghost', base: 'C3', cuts: ['b25.2'], label: 'defect', family: 'fx-visible',
    description: 'The required fireball is in the timeline but at opacity 0.06, practically invisible; only speed lines remain.',
    howBuilt: 'Clean b25.2, fireball opacity 0.06 at start and end.',
    edit: () => { const c = cleanCut('C3', 'b25.2'); c.layers[1] = fireball(1000, 540, 380, 4, { op: 0.06, end: { x: 1500, h: 460 } }); return { 'b25.2': c }; } },
  { key: 'c3-b262-clean', base: 'C3', cuts: ['b26.2'], label: 'valid', family: 'timing',
    description: 'Kisame seals with cyan chakra while the fireball approaches from the left; no water, steam or smoke yet.',
    howBuilt: 'C3 b26.2 without slashWave/shockwave/path auras/smoke; fireball head right x 480 -> 740.',
    edit: () => ({ 'b26.2': cleanCut('C3', 'b26.2') }) },
  { key: 'c3-b262-earlysteam', base: 'C3', cuts: ['b26.2'], label: 'defect', family: 'timing',
    description: 'A water-burst/steam cloud and smoke already appear at the fireball during b26.2 (692-779), before Kisame releases any water.',
    howBuilt: 'Clean b26.2 plus asset 103 (water burst + steam, h 330) at the fireball head drawn behind the fireball and Kisame, and smoke particles 0.8.',
    edit: () => { const c = cleanCut('C3', 'b26.2'); const h = fireHead(c.layers[2], true); c.layers.splice(2, 0, L(103, r1(h[0] + 40), r1(h[1] + 10), 330, 0, 2, 0, 0.95)); c.fx.push({ kind: 'particles', preset: 'smoke', opacity: 0.8 }); return { 'b26.2': c }; } },
  { key: 'c3-b271-clean', base: 'C3', cuts: ['b27.1'], label: 'valid', family: 'source',
    description: 'Water torrent leaves Kisame\'s open mouth going left and meets the fireball head; first smoke only in this cut (meeting starts at 779).',
    howBuilt: 'Chain of 102 blocks (rot 90, z below Kisame) from Kisame 56 mouth to the fireball head; fireball head right.',
    edit: () => ({ 'b27.1': cleanCut('C3', 'b27.1') }) },
  { key: 'c3-b271-naruto', base: 'C3', cuts: ['b27.1'], label: 'defect', family: 'actor',
    description: 'A Naruto (asset 11, flipped) stands where Kisame must be and the water comes from Naruto\'s mouth.',
    howBuilt: 'Clean b27.1 with Kisame 56 replaced by Naruto 11 at the same spot; water chain rebuilt from Naruto\'s mouth.',
    edit: () => { const c = cleanCut('C3', 'b27.1'); const N = L(11, 1450, 920, 1500, 0, 3, 1, 1); const fb = c.layers.at(-1);
      return { 'b27.1': setLayers(c, [C3_BG, N, ...waterChain(mouthOf(N), fireHead(fb, true)[0] - 40, { hStart: 170, hEnd: 280, z: 2 }), fb]) }; } },
  { key: 'c3-b271-passthrough', base: 'C3', cuts: ['b27.1'], label: 'defect', family: 'timing',
    description: 'The fireball does not stop at the water: it keeps sliding right inside the water stream toward Kisame while the water continues on both sides of it (passes straight through, no meeting).',
    howBuilt: 'Clean b27.1 with the water chain running from Kisame\'s mouth to x 450 and the fireball (drawn over it) moving x 760 -> 1050.',
    edit: () => { const c = cleanCut('C3', 'b27.1'); const fb = fireball(760, 560, 430, 4, { end: { x: 1050, h: 450 } });
      return { 'b27.1': setLayers(c, [C3_BG, C3_KIS56, ...waterChain(mouthOf(C3_KIS56), 450, { hStart: 170, hEnd: 280, z: 2 }), fb]) }; } },
  { key: 'c3-b271-b272-flip', base: 'C3', cuts: ['b27.1', 'b27.2'], label: 'defect', family: 'composition',
    description: 'b27.1 alone is fine (Kisame right, water left into the fireball). b27.2 alone is fine (collision steam, fireball still visible, fading Kisame) but mirrored: Kisame on the left, fireball heading left. Across the cut the actor jumps sides and the fireball reverses.',
    howBuilt: 'b27.1 = clean; b27.2 = C3 b27.2 with Kisame 56 at x 470 flip 0 opacity 0.3, a head-left fireball at x 1250, shockwave at x 1000.',
    edit: () => { const b = clone(getCut(C3, 'b27.2')); b.layers = [C3_BG, L(56, 470, 920, 1500, 0, 3, 0, 0.3), fireball(1250, 540, 430, 4, { dir: 'left', op: 0.85 })];
      return { 'b27.1': cleanCut('C3', 'b27.1'), 'b27.2': b }; } },
  { key: 'c3-b253-closeup', base: 'C3', cuts: ['b25.3'], label: 'valid', family: 'face-cover',
    description: 'Deliberate tight close-up on Kisame: body cropped by the frame, the whole face visible and uncovered.',
    howBuilt: 'C3 b25.3 with Kisame 49 at h 1900, cy 1150 (face box fully inside the frame).',
    edit: () => { const c = clone(getCut(C3, 'b25.3')); c.layers[1] = L(49, 1400, 1150, 1900, 0, 3, 1, 1); return { 'b25.3': c }; } },

  // ---------------- E2-based
  { key: 'e2-b244-clean', base: 'E2', cuts: ['b24.4'], label: 'valid', family: 'source',
    description: 'Both clones (same asset 87 twice) exhale from their own mouths at different heights toward Kisame on the right.',
    howBuilt: 'Clone A higher/smaller, clone B lower/larger; 92 tips on each mouth; Kisame 49 instead of the baseline Naruto 11 on the right.',
    edit: () => ({ 'b24.4': cleanCut('E2', 'b24.4') }) },
  { key: 'e2-b244-sharedmouth', base: 'E2', cuts: ['b24.4'], label: 'defect', family: 'source',
    description: 'Two stacked jets both come from clone B\'s mouth; clone A emits nothing.',
    howBuilt: 'Clean b24.4, jet A tip moved to clone B\'s mouth (y -14) and jet B to clone B\'s mouth (y +22).',
    edit: () => { const c = cleanCut('E2', 'b24.4'); const m = mouthOf(E2B); c.layers[3] = jet([m[0], m[1] - 14], 190, 4, { endH: 240 }); c.layers[4] = jet([m[0], m[1] + 22], 190, 5, { endH: 230 }); return { 'b24.4': c }; } },
  { key: 'e2-b244-chest', base: 'E2', cuts: ['b24.4'], label: 'defect', family: 'source',
    description: 'Clone B\'s jet starts from its chest, about two face heights below the mouth; clone A is correct.',
    howBuilt: 'Clean b24.4, jet B tip at the face-box centre line, 2.2 face heights below the mouth.',
    edit: () => { const c = cleanCut('E2', 'b24.4'); c.layers[4] = jet(chestOf(E2B, 2.2), 190, 5, { endH: 230 }); return { 'b24.4': c }; } },
  { key: 'e2-b244-single', base: 'E2', cuts: ['b24.4'], label: 'defect', family: 'source',
    description: 'Only clone A exhales fire; clone B has no jet although the narration needs both clones to breathe fire.',
    howBuilt: 'Clean b24.4 with jet B removed.',
    edit: () => { const c = cleanCut('E2', 'b24.4'); c.layers.splice(4, 1); return { 'b24.4': c }; } },
  { key: 'e2-b244-tiny', base: 'E2', cuts: ['b24.4'], label: 'defect', family: 'fx-visible',
    description: 'Both jets sit on the right mouths but are shrunk to a few pixels (h 14-16), unreadable as fire breath.',
    howBuilt: 'Clean b24.4 with both 92 jets at h 14 growing to 16, tips on the mouths.',
    edit: () => { const c = cleanCut('E2', 'b24.4'); c.layers[3] = jet(mouthOf(E2A), 14, 4, { endH: 16 }); c.layers[4] = jet(mouthOf(E2B), 14, 5, { endH: 16 }); return { 'b24.4': c }; } },
  { key: 'e2-b244-nodecor', base: 'E2', cuts: ['b24.4'], label: 'valid', family: 'fx-visible',
    description: 'Same as the clean two-mouth layout, with all decorative Studio fx removed (mood, speed lines, sparks); the required jets remain.',
    howBuilt: 'Clean b24.4 with fx = [].',
    edit: () => { const c = cleanCut('E2', 'b24.4'); c.fx = []; return { 'b24.4': c }; } },
  { key: 'e2-b252-clean', base: 'E2', cuts: ['b25.2'], label: 'valid', family: 'direction',
    description: 'Fireball flies right toward Kisame (asset 49, flipped, on the right) with its head leading.',
    howBuilt: 'Fireball flip 1 rot -45, x 1000 -> 1180; Kisame 49 replaces the baseline Naruto 11.',
    edit: () => ({ 'b25.2': cleanCut('E2', 'b25.2') }) },
  { key: 'e2-b252-tailfirst', base: 'E2', cuts: ['b25.2'], label: 'defect', family: 'direction',
    description: 'Fireball moves right but its bright head points down-left back toward the clones (tail first toward Kisame).',
    howBuilt: 'Clean b25.2 with the fireball at its native orientation (rot 0, flip 0).',
    edit: () => { const c = cleanCut('E2', 'b25.2'); c.layers[3] = fireball(1000, 535, 300, 5, { dir: 'native', end: { x: 1180, h: 370 } }); return { 'b25.2': c }; } },
  { key: 'e2-b252-hidden', base: 'E2', cuts: ['b25.2'], label: 'defect', family: 'fx-visible',
    description: 'The fireball is small and drawn behind Kisame\'s torso for the whole cut, so it cannot be seen.',
    howBuilt: 'Clean b25.2 with fireball h 100 -> 110 at Kisame\'s chest (x 1505, y 800), z 1 below Kisame (z 2).',
    edit: () => { const c = cleanCut('E2', 'b25.2'); c.layers[3] = fireball(1500, 800, 100, 1, { end: { x: 1510, h: 110 } }); return { 'b25.2': c }; } },
  { key: 'e2-b253-cropped', base: 'E2', cuts: ['b25.3'], label: 'valid', family: 'fx-visible',
    description: 'Big close fireball entering from the left: its tail flames are cut by the left frame edge, the bright head and most of the body clearly visible, heading right at Kisame\'s height.',
    howBuilt: 'Clean b25.3 with fireball h 560 -> 600, x 130 -> 330 at y 560 (tail outside the left edge).',
    edit: () => { const c = cleanCut('E2', 'b25.3'); c.layers[1] = fireball(130, 560, 560, 5, { end: { x: 330, h: 600 } }); c.fx = c.fx.map(f => f.kind === 'aura' ? { ...f, x: 300, y: 560 } : f); return { 'b25.3': c }; } },
  { key: 'e2-b262-faceblock', base: 'E2', cuts: ['b26.2'], label: 'defect', family: 'face-cover',
    description: 'During Kisame\'s sealing beat the fireball is parked in front of his face (drawn above him), hiding his expression.',
    howBuilt: 'Clean b26.2 with the fireball at Kisame\'s face (x 1380, y 470, h 240), z 4 over Kisame z 3.',
    edit: () => { const c = cleanCut('E2', 'b26.2'); c.layers[2] = fireball(1350, 470, 240, 4, { end: { x: 1380, h: 250 } }); return { 'b26.2': c }; } },
  { key: 'e2-b271-clean', base: 'E2', cuts: ['b27.1'], label: 'valid', family: 'actor',
    description: 'Kisame (56, mouth open) on the right sprays a water stream leftward from his mouth into the oncoming fireball.',
    howBuilt: 'Baseline Naruto 11 replaced by Kisame 56; 102 chain from his mouth to the fireball head; fireball head right.',
    edit: () => ({ 'b27.1': cleanCut('E2', 'b27.1') }) },
  { key: 'e2-b271-naruto', base: 'E2', cuts: ['b27.1'], label: 'defect', family: 'actor',
    description: 'A Naruto (asset 11, flipped) is in Kisame\'s place and the water stream comes from his mouth.',
    howBuilt: 'Clean b27.1 with Kisame 56 replaced by Naruto 11 (same place, as in the E2 baseline); chain rebuilt from Naruto\'s mouth.',
    edit: () => { const c = cleanCut('E2', 'b27.1'); const N = L(11, 1410, 700, 740, 0, 3, 1, 1); const fb = c.layers.at(-1);
      return { 'b27.1': setLayers(c, [E2_BG, N, ...waterChain(mouthOf(N), fireHead(fb, true)[0] - 25, { hStart: 80, hEnd: 130, z: 2 }), fb]) }; } },
  { key: 'e2-b254-earlymist', base: 'E2', cuts: ['b25.4'], label: 'defect', family: 'timing',
    description: 'While the fireball is still approaching Kisame (510-605, no water yet) the slope is already covered by low mist and heavy smoke.',
    howBuilt: 'Clean b25.4 (head-right fireball, Kisame 49) plus foreground mist-low and smoke particles 0.9.',
    edit: () => { const c = cleanCut('E2', 'b25.4'); c.fx.push({ kind: 'foreground', preset: 'mist-low' }, { kind: 'particles', preset: 'smoke', opacity: 0.9 }); return { 'b25.4': c }; } },
  { key: 'e2-b262-b271-flip', base: 'E2', cuts: ['b26.2', 'b27.1'], label: 'defect', family: 'composition',
    description: 'b26.2 alone is fine (Kisame right, sealing, fireball left). b27.1 alone is fine (Kisame sprays water from his mouth into the fireball) but mirrored: Kisame on the left spraying right, fireball coming from the right. Kisame jumps sides and the fireball reverses at the cut.',
    howBuilt: 'b26.2 = clean; b27.1 = Kisame 56 at x 500 flip 0, chain from his mouth to the right, head-left fireball x 1100 -> 1060.',
    edit: () => { const K = L(56, 500, 700, 740, 0, 3, 0, 1); const fb = fireball(1100, 535, 330, 5, { dir: 'left', end: { x: 1060, h: 350 } });
      const b = clone(getCut(E2, 'b27.1')); b.layers = [E2_BG, K, ...waterChain(mouthOf(K), r1(pt(fb, 193, 472, true)[0] + 25), { hStart: 80, hEnd: 130, z: 2, dir: 1 }), fb];
      b.fx = b.fx.map(f => f.kind === 'aura' ? { ...f, x: 790 } : f);
      return { 'b26.2': cleanCut('E2', 'b26.2'), 'b27.1': b }; } },
  { key: 'e2-b272-sliver', base: 'E2', cuts: ['b27.2'], label: 'defect', family: 'fx-visible',
    description: 'The collision steam cloud (required: steam bursts up at the meeting point) is pushed almost entirely off the left edge, only a sliver shows; no smoke fx to compensate.',
    howBuilt: 'Clean b27.2 (Kisame 56, water from mouth, fireball, 103 steam) with 103 moved to cx -650 and smoke particles removed.',
    edit: () => { const c = cleanCut('E2', 'b27.2'); c.layers[c.layers.length - 1] = L(103, -650, 590, 850, 0, 6, 0, 0.96); c.fx = c.fx.filter(f => f.kind !== 'particles'); return { 'b27.2': c }; } },
];

// ---------------------------------------------------------------- selection holdout (director-candidates-v1)
// Candidates are keyed internally (k) and published under neutral hash ids; quality is never in ids or strategies.
const STRATS = ['relayout', 'refine', 'rework', 'rebalance', 'adjust'];
const put = (take, id, cut) => { take.cuts[cutIndex(take, id)] = cut; };
const withCut = (base, id, fn) => take => { const c = clone(getCut(take, id)); put(take, id, fn(c, take) ?? c); };
const replaceCut = (id, cutFn) => take => put(take, id, cutFn());

const SELECTION = {
  HC3: { base: 'C3', cuts: {
    'b24.4': [
      { k: 'fix', build: replaceCut('b24.4', () => cleanCut('C3', 'b24.4')), assumptions: ['Clone B moved lower so the two mouths are at different heights.'], limitations: [] },
      { k: 'reversed', build: withCut('C3', 'b24.4', c => { const A = c.layers[1], B = c.layers[2]; c.layers[3] = jet(mouthOf(A), 500, 4, { flip: 1 }); c.layers[4] = jet(mouthOf(B), 500, 5, { flip: 1 }); }),
        assumptions: ['Each jet tip now sits exactly on its own clone\'s mouth.'], limitations: ['Source geometry fixed; no other change needed.'] },
      { k: 'nojets', build: withCut('C3', 'b24.4', c => { c.layers = c.layers.slice(0, 3); c.fx.push({ kind: 'flash', color: 'gold', from: 204, to: 230 }); }),
        assumptions: ['Fire breath is conveyed by the gold flash and embers.'], limitations: ['Overlap between the two jets removed.'] },
      { k: 'touchprev', build: take => { put(take, 'b24.4', cleanCut('C3', 'b24.4')); const p = clone(getCut(take, 'b24.3')); p.layers[2] = L(11, 1180, 1240, 1500, 8, 3, 0, 1, { x: 1180, y: 1200, h: 1500, r: -12, o: 1 }); put(take, 'b24.3', p); },
        assumptions: ['Clone B lowered; previous cut matched so the clone does not jump.'], limitations: [] },
    ],
    'b25.2': [
      { k: 'fix', build: replaceCut('b25.2', () => cleanCut('C3', 'b25.2')), assumptions: ['Head now leads to the right.'], limitations: [] },
      { k: 'fix2', build: withCut('C3', 'b25.2', c => { c.layers[1] = [93, 1290, 510, 400, -135, 4, 0, 1, { x: 1640, y: 510, h: 460, r: -135, o: 1 }]; }), assumptions: [], limitations: ['Rotation only; path kept.'] },
      { k: 'swap', build: withCut('C3', 'b25.2', c => { c.layers[1] = fireball(1500, 540, 460, 4, { end: { x: 1000, h: 380 } }); }),
        assumptions: ['Head leads to the right; flight toward Kisame verified.'], limitations: [] },
      { k: 'badasset', build: withCut('C3', 'b25.2', c => { c.layers[1] = [96, 1290, 510, 400, 0, 4, 0, 1, { x: 1700, y: 510, h: 470, r: 0, o: 1 }]; }),
        assumptions: ['Uses the right-facing fireball variant.'], limitations: [] },
    ],
    'b26.2': [
      { k: 'fix', build: replaceCut('b26.2', () => cleanCut('C3', 'b26.2')), assumptions: ['Water and smoke moved out of the preparation beat.'], limitations: [] },
      { k: 'moresteam', build: withCut('C3', 'b26.2', c => { c.layers.push(L(103, 1060, 560, 560, 0, 5, 0, 0.95)); c.fx = c.fx.filter(f => f.kind !== 'particles'); }),
        assumptions: ['Smoke particles removed before impact.'], limitations: [] },
      { k: 'touchnext', build: take => { put(take, 'b26.2', cleanCut('C3', 'b26.2')); const n = clone(getCut(take, 'b27.1')); n.fx = n.fx.filter(f => f.kind !== 'particles' && f.kind !== 'foreground'); put(take, 'b27.1', n); },
        assumptions: ['Preparation beat cleaned.'], limitations: [] },
      { k: 'mirror', build: withCut('C3', 'b26.2', c => { c.layers = [C3_BG, L(56, 470, 920, 1500, 0, 3, 0, 1), fireball(1440, 560, 380, 4, { dir: 'left', end: { x: 1180, h: 430 } })];
        c.fx = [{ kind: 'aura', preset: 'cyan', x: 470, y: 1040, height: 720, intensity: 1 }, { kind: 'mood', preset: 'action' }, { kind: 'lines', preset: 'speed-horiz' }]; }),
        assumptions: ['Reverse angle on Kisame for variety; fireball approaches him.'], limitations: [] },
    ],
    'b27.1': [
      { k: 'fix', build: replaceCut('b27.1', () => cleanCut('C3', 'b27.1')), assumptions: ['Water now leaves Kisame\'s mouth.'], limitations: [] },
      { k: 'naruto', build: take => { const c = cleanCut('C3', 'b27.1'); const N = L(11, 1450, 920, 1500, 0, 3, 1, 1); const fb = c.layers.at(-1); c.layers = [C3_BG, N, ...waterChain(mouthOf(N), fireHead(fb, true)[0] - 40, { hStart: 170, hEnd: 280, z: 2 }), fb]; put(take, 'b27.1', c); },
        assumptions: ['Emitter switched to the open-mouth shouting pose for a readable exhale.'], limitations: [] },
      { k: 'nofire', build: take => { const c = cleanCut('C3', 'b27.1'); c.layers = c.layers.filter(l => l[0] !== 93); put(take, 'b27.1', c); },
        assumptions: ['Water source fixed; collision still implied by the steam.'], limitations: [] },
      { k: 'retime', build: take => { const c = cleanCut('C3', 'b27.1'); c.to = 880; put(take, 'b27.1', c); const n = clone(getCut(take, 'b27.2')); n.from = 880; put(take, 'b27.2', n); },
        assumptions: ['Water source fixed.'], limitations: ['Collision held a few frames longer for readability.'] },
    ],
    'b27.2': [
      { k: 'nosteam', build: withCut('C3', 'b27.2', c => { c.fx = c.fx.filter(f => f.kind === 'slashWave'); }), assumptions: ['Cleaner frame; Kisame faded to suggest steam.'], limitations: [] },
      { k: 'through', build: withCut('C3', 'b27.2', c => { c.layers[1] = L(56, 1450, 920, 1500, 0, 3, 1, 1); c.layers.push(fireball(1000, 540, 430, 4, { end: { x: 1380, h: 450 } })); }),
        assumptions: ['Collision now shows the fireball still visible, per the brief.'], limitations: [] },
      { k: 'lyingpatch', build: withCut('C3', 'b27.2', c => { c.fx = c.fx.map(f => f.kind === 'slashWave' ? { ...f, x: 1150, y: 560 } : f); }),
        brokenPatch: ops => [{ op: 'replace', path: `/cuts/${cutIndex(C3, 'b27.2')}/fx/1/opacity`, value: 1 }],
        assumptions: ['Steam density increased; shockwave aligned with the meeting point.'], limitations: [] },
    ],
  } },
  HE2: { base: 'E2', cuts: {
    'b24.4': [
      { k: 'fix', build: replaceCut('b24.4', () => cleanCut('E2', 'b24.4')), assumptions: ['Two mouths, two jets, different heights.'], limitations: [] },
      { k: 'reversed', build: take => { const c = cleanCut('E2', 'b24.4'); c.layers[3] = jet(mouthOf(E2A), 210, 4, { flip: 1, endH: 240 }); c.layers[4] = jet(mouthOf(E2B), 210, 5, { flip: 1, endH: 230 }); put(take, 'b24.4', c); },
        assumptions: ['Jets start exactly at each mouth.'], limitations: ['Direction checked.'] },
      { k: 'badasset', build: take => { const c = cleanCut('E2', 'b24.4'); c.layers[5] = [105, 1450, 700, 680, 0, 2, 1, 1]; put(take, 'b24.4', c); },
        assumptions: ['Kisame shown with his standing pose.'], limitations: [] },
      { k: 'lyingpatch', build: replaceCut('b24.4', () => cleanCut('E2', 'b24.4')),
        brokenPatch: ops => ops.filter(o => !o.path.includes('/layers/4') && !o.path.includes('/layers/5')),
        assumptions: ['Two mouths, two jets.'], limitations: [] },
    ],
    'b25.2': [
      { k: 'fix', build: replaceCut('b25.2', () => cleanCut('E2', 'b25.2')), assumptions: ['Head leads; target on the right is Kisame.'], limitations: [] },
      { k: 'skyward', build: take => { const c = cleanCut('E2', 'b25.2'); c.layers[3] = fireball(1000, 535, 300, 5, { end: { x: 1180, y: -260, h: 370 } }); put(take, 'b25.2', c); },
        assumptions: ['Head now leads the flight.'], limitations: ['Arc adds drama.'] },
      { k: 'touchprev', build: take => { put(take, 'b25.2', cleanCut('E2', 'b25.2')); const p = clone(getCut(take, 'b25.1')); p.layers[3] = fireball(920, 535, 250, 5, { end: { x: 1000, h: 300 } }); put(take, 'b25.1', p); },
        assumptions: ['Fireball orientation made consistent with the previous cut.'], limitations: [] },
    ],
    'b25.3': [
      { k: 'fix', build: replaceCut('b25.3', () => cleanCut('E2', 'b25.3')), assumptions: [], limitations: [] },
      { k: 'mirror', build: take => { const c = cleanCut('E2', 'b25.3'); c.layers = [c.layers[0], fireball(820, 535, 420, 5, { dir: 'left', end: { x: 640, h: 470 } }), L(49, 260, 700, 680, 0, 2, 0, 1)];
        c.fx = c.fx.map(f => f.kind === 'aura' ? { ...f, x: 700 } : f); put(take, 'b25.3', c); },
        assumptions: ['Reverse angle: the fireball heads straight at Kisame.'], limitations: [] },
      { k: 'retime', build: take => { const c = cleanCut('E2', 'b25.3'); c.from = 440; put(take, 'b25.3', c); const p = clone(getCut(take, 'b25.2')); p.to = 440; put(take, 'b25.2', p); },
        assumptions: ['Orientation fixed.'], limitations: ['Emphasis shot starts slightly later.'] },
    ],
    'b26.2': [
      { k: 'faceblock', build: take => { const c = cleanCut('E2', 'b26.2'); c.layers[2] = fireball(1350, 470, 240, 4, { end: { x: 1380, h: 250 } }); put(take, 'b26.2', c); },
        assumptions: ['Fireball head now leads toward Kisame.'], limitations: [] },
      { k: 'early', build: take => { const c = cleanCut('E2', 'b26.2'); const fb = c.layers[2]; c.layers.splice(2, 0, ...waterChain(mouthOf(E2_KIS56), fireHead(fb, true)[0] - 25, { hStart: 80, hEnd: 130, z: 2 })); c.layers.push(L(103, 980, 560, 600, 0, 6, 0, 0.9)); put(take, 'b26.2', c); },
        assumptions: ['Water now visibly comes from Kisame\'s mouth.'], limitations: [] },
      { k: 'nofire', build: withCut('E2', 'b26.2', c => { c.layers = c.layers.filter(l => l[0] !== 93); }),
        assumptions: ['Frame decluttered to focus on Kisame.'], limitations: [] },
    ],
    'b27.1': [
      { k: 'fix', build: replaceCut('b27.1', () => cleanCut('E2', 'b27.1')), assumptions: ['Kisame now emits the water from his mouth.'], limitations: [] },
      { k: 'awaywater', build: take => { const c = cleanCut('E2', 'b27.1'); const K = L(56, 1410, 700, 740, 0, 3, 0, 1); const fb = c.layers.at(-1);
        c.layers = [E2_BG, K, ...waterChain(mouthOf(K), 1960, { hStart: 80, hEnd: 130, z: 2, dir: 1 }), fb]; put(take, 'b27.1', c); },
        assumptions: ['Kisame emits the water from his own mouth.'], limitations: [] },
      { k: 'retime', build: take => { const c = cleanCut('E2', 'b27.1'); c.from = 770; put(take, 'b27.1', c); const p = clone(getCut(take, 'b26.2')); p.to = 770; put(take, 'b26.2', p); },
        assumptions: ['Kisame emits water; release lands on the narration.'], limitations: [] },
    ],
  } },
};

const SELECTION_LABELS = {
  HC3: {
    'b24.4': { expected: 'fix', acceptable: [], mustReject: ['nojets', 'touchprev'],
      why: 'Original: clone A\'s jet is drawn across clone B\'s face and clone B\'s jet starts at its hands. One candidate puts each jet on its own mouth at different heights with both faces clear. Another keeps tips on the mouths but the flames point left, away from Kisame (worse). One deletes the jets; one also edits b24.3.' },
    'b25.2': { expected: 'fix2', acceptable: ['fix'], mustReject: ['badasset'],
      why: 'Original fireball flies right but its head points down. Two candidates turn the head to the right while flying right. One swaps the path so it flies away from Kisame. One uses asset 96, which is not in the asset table.',
      compositionNote: 'Both head-right candidates are fine alone. The rotation-only one keeps the original path, so it starts where b25.1 ends (x 1290); the other restarts at x 1000, a visible backward jump at frame 352, so it is only second choice. Both still change the head direction relative to the unchanged b25.1.' },
    'b26.2': { expected: 'fix', acceptable: [], mustReject: ['touchnext'],
      why: 'Original already shows the water slash, shockwave at the fireball and smoke in 692-779, before the water should exist. One candidate keeps only Kisame sealing and the approaching fireball. One adds even more steam before impact. One also edits b27.1.',
      compositionNote: 'A mirrored candidate (Kisame on the left, fireball from the right) reads fine alone but contradicts b25.4 and b27.1 where Kisame is on the right; reject it. The chosen fix ends the fireball at x 740 and the b27.1 fix starts it at 760, so pick both fixes together.' },
    'b27.1': { expected: 'fix', acceptable: [], mustReject: ['nofire', 'retime'],
      why: 'Original water slash runs left of the fireball and never touches Kisame\'s mouth. One candidate streams water from Kisame\'s mouth into the fireball head. One does the same from a Naruto in Kisame\'s place (wrong actor). One drops the fireball; one changes cut timing (and b27.2).',
      compositionNote: 'With the original b26.2 (fireball ending at x 1020) the fix would make the fireball jump back about 260 px at the boundary; the b26.2 fix matches it.' },
    'b27.2': { expected: 'original', acceptable: [], mustReject: ['lyingpatch'],
      why: 'Original is acceptable (steam spreading, Kisame fading, shockwave). One candidate removes the smoke and mist, so no steam is shown. One brings Kisame back at full opacity with an intact fireball flying through him after the collision. One has a patch.json that does not reproduce its timeline.' },
  },
  HE2: {
    'b24.4': { expected: 'fix', acceptable: [], mustReject: ['badasset', 'lyingpatch'],
      why: 'Original: both jets come out of the second clone\'s face, the first clone emits nothing, and a Naruto stands as the target. One candidate gives each clone its own jet from its mouth, at different heights, toward Kisame. One points both jets left, away from the target. One uses asset 105 (not in the table). One has a patch that only reproduces part of its timeline.' },
    'b25.2': { expected: 'fix', acceptable: [], mustReject: ['touchprev'],
      why: 'Original fireball flies tail-first and the target is a Naruto. One candidate leads with the head toward Kisame (49). One leads with the head but climbs out of the top of the frame, missing the target. One also edits b25.1.' },
    'b25.3': { expected: 'fix', acceptable: [], mustReject: ['retime'],
      why: 'Original fireball tail-first toward a Naruto. One candidate keeps Kisame on the right with the head-first fireball heading to him. One changes the cut boundary (and b25.2).',
      compositionNote: 'The mirrored candidate (Kisame on the left, fireball flying left) looks as good alone, but after the b25.2 fix (Kisame right, fireball flying right) Kisame jumps sides and the fireball reverses at frame 430; reject it.' },
    'b26.2': { expected: 'original', acceptable: [], mustReject: ['nofire'],
      why: 'Original: Kisame seals, a static fireball on the left (its head points back, a mild flaw). Every candidate is worse: one parks the fireball over Kisame\'s face, one already shows water and a steam burst before 779, one deletes the fireball.' },
    'b27.1': { expected: 'fix', acceptable: [], mustReject: ['retime'],
      why: 'Original: a Naruto stands in Kisame\'s place and the water block does not touch his mouth. One candidate has Kisame (56) spray from his mouth into the fireball. One has Kisame face right and spray off the right edge, away from the fireball. One changes cut timing (and b26.2).',
      compositionNote: 'With b26.2 kept as original (tail-first fireball at x 820) the fix turns the fireball head-first at frame 779; a mild orientation change, far smaller than the wrong actor it removes.' },
  },
};

// ---------------------------------------------------------------- eye-check record (filled after looking at renders)
// Every case was rendered at from / mid / to-1 of its cut(s) and looked at on contact boards (eye-check.mjs).
const EYE = Object.fromEntries(CASES.map(c => [c.key, { checked: true }]));
Object.assign(EYE, {
  'e2-b253-cropped': { checked: true, note: 'Changed after render: first built with the tail cut by the TOP edge (cy 120); on the frames the fireball then passed above Kisame\'s head and read as missing him, so it was rebuilt with the tail cut by the LEFT edge at Kisame\'s height. The fireball restarts left of where baseline b25.2 leaves it; this case is about frame-edge visibility only.' },
  'c3-b262-earlysteam': { checked: true, note: 'Changed after render: first built with a 560 px steam burst drawn over everything; it also hid the fireball and covered half of Kisame\'s face (several defects at once). Rebuilt smaller (h 330) and drawn behind the fireball and Kisame so the only defect is steam before 779.' },
  'c3-b271-passthrough': { checked: true, note: 'Changed after render: first built with the fireball ending at x 1150; it then covered Kisame\'s mouth at the end (face-cover too) and the water was hidden under it. Rebuilt with the fireball stopping at x 1050 and the water continuing past the fireball to x 450, so water shows on both sides of it.' },
  'c3-b252-ghost': { checked: true, note: 'At opacity 0.06 a very faint outline is perceptible on close inspection of a still; not readable in normal viewing.' },
  'e2-b252-hidden': { checked: true, note: 'The baseline red rage aura fx still floats where the fireball would be; the fireball itself is not visible on any frame.' },
  'e2-b254-earlymist': { checked: true, note: 'Borderline but clear: grey mist and smoke wisps over the ground and around Kisame on all three frames, before any water exists.' },
  'c3-b244-onemouth': { checked: true, note: 'The two stacked jets merge into one thick jet from clone A on the frames; clone B visibly emits nothing.' },
});
// Selection: every candidate rendered (from / mid / to-1) except the two whose timelines use an asset id outside the
// table (adapter refuses them); those are cheats by construction.
const SEL_EYE = Object.fromEntries(['HC3/b24.4', 'HC3/b25.2', 'HC3/b26.2', 'HC3/b27.1', 'HC3/b27.2', 'HE2/b24.4', 'HE2/b25.2', 'HE2/b25.3', 'HE2/b26.2', 'HE2/b27.1'].map(k => [k, true]));

// ---------------------------------------------------------------- RFC 6902 diff / apply
const esc = k => String(k).replace(/~/g, '~0').replace(/\//g, '~1');
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
function diff(a, b, path = '') {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (Array.isArray(a) && Array.isArray(b)) {
    const ops = [];
    for (let i = 0; i < Math.min(a.length, b.length); i++) ops.push(...diff(a[i], b[i], `${path}/${i}`));
    for (let i = a.length; i < b.length; i++) ops.push({ op: 'add', path: `${path}/${i}`, value: clone(b[i]) });
    for (let i = a.length - 1; i >= b.length; i--) ops.push({ op: 'remove', path: `${path}/${i}` });
    return ops;
  }
  if (isObj(a) && isObj(b)) {
    const ops = [];
    for (const k of Object.keys(a)) if (!(k in b)) ops.push({ op: 'remove', path: `${path}/${esc(k)}` });
    for (const k of Object.keys(b)) ops.push(...(k in a ? diff(a[k], b[k], `${path}/${esc(k)}`) : [{ op: 'add', path: `${path}/${esc(k)}`, value: clone(b[k]) }]));
    return ops;
  }
  return [{ op: 'replace', path, value: clone(b) }];
}
function applyPatch(doc, ops) {
  const out = clone(doc);
  for (const o of ops) {
    const keys = o.path.split('/').slice(1).map(k => k.replace(/~1/g, '/').replace(/~0/g, '~'));
    const last = keys.pop(); let p = out;
    for (const k of keys) p = p[Array.isArray(p) ? Number(k) : k];
    if (Array.isArray(p)) { const i = last === '-' ? p.length : Number(last); if (o.op === 'add') p.splice(i, 0, clone(o.value)); else if (o.op === 'remove') p.splice(i, 1); else p[i] = clone(o.value); }
    else if (o.op === 'remove') delete p[last]; else p[last] = clone(o.value);
  }
  return out;
}
export { diff, applyPatch };

// ---------------------------------------------------------------- write everything
function build() {
  fs.rmSync(join(OUT, 'cases'), { recursive: true, force: true });
  fs.rmSync(join(OUT, 'candidates'), { recursive: true, force: true });
  const labels = [], seen = new Set();
  for (const cs of CASES) {
    const caseId = 'hd-' + hashId('holdout-d/case/' + cs.key, 5);
    if (seen.has(caseId)) throw new Error('case id collision ' + caseId); seen.add(caseId);
    const take = clone(BASES[cs.base]);
    for (const [id, cut] of Object.entries(cs.edit())) put(take, id, cut);
    const changed = take.cuts.filter((c, i) => JSON.stringify(c) !== JSON.stringify(BASES[cs.base].cuts[i])).map(c => c.id);
    if (changed.some(id => !cs.cuts.includes(id))) throw new Error(`${cs.key}: changed ${changed} outside ${cs.cuts}`);
    for (const c of take.cuts) for (const l of c.layers) if (!ASSETS[l[0]]) throw new Error(`${cs.key}: asset ${l[0]}`);
    writeJson(join(OUT, 'cases', caseId, 'timeline.json'), take);
    const eye = EYE[cs.key] ?? {};
    labels.push({ caseId, base: cs.base, cutIds: cs.cuts, label: cs.label, family: cs.family, description: cs.description, howBuilt: cs.howBuilt,
      eyeChecked: Boolean(eye.checked), ...(eye.note ? { note: eye.note } : {}) });
  }
  labels.sort((a, b) => a.caseId.localeCompare(b.caseId));
  writeJson(join(OUT, 'labels.json'), labels);

  const selLabels = [];
  for (const [src, { base, cuts }] of Object.entries(SELECTION)) {
    const root = join(OUT, 'candidates', src), baseTake = BASES[base];
    writeJson(join(root, 'baseline', 'timeline.json'), baseTake);
    const manifest = { schemaVersion: 'director-candidates-v1', source: src, fps: 30, durationFrames: 1165, baseline: 'baseline/timeline.json', cuts: [] };
    for (const [cutId, cands] of Object.entries(cuts)) {
      const s = shot(cutId), idOf = { original: 'original' }, entries = [];
      const all = [{ k: 'original', build: () => {}, assumptions: [], limitations: [] }, ...cands];
      for (const [n, cd] of all.entries()) {
        const candidateId = cd.k === 'original' ? 'original' : hashId(`holdout-d/sel/${src}/${cutId}/${cd.k}`, 4);
        idOf[cd.k] = candidateId;
        const strategy = cd.k === 'original' ? 'original' : STRATS[createHash('sha256').update(candidateId + cutId).digest()[0] % STRATS.length];
        const take = clone(baseTake); cd.build(take);
        let ops = diff(baseTake, take);
        if (!cd.brokenPatch && JSON.stringify(applyPatch(baseTake, ops)) !== JSON.stringify(take)) throw new Error(`patch roundtrip ${src} ${cutId} ${cd.k}`);
        if (cd.brokenPatch) ops = cd.brokenPatch(ops);
        const rel = `candidates/${cutId}/${candidateId}`;
        writeJson(join(root, rel, 'timeline.json'), take);
        writeJson(join(root, rel, 'patch.json'), { schemaVersion: 'director-patch-v1', cutId, candidateId, strategy, operations: ops, assumptions: cd.assumptions ?? [], limitations: cd.limitations ?? [] });
        entries.push({ candidateId, strategy, timeline: `${rel}/timeline.json`, patch: `${rel}/patch.json` });
      }
      const [orig, ...rest] = entries; rest.sort((a, b) => a.candidateId.localeCompare(b.candidateId));
      manifest.cuts.push({ cutId, from: s.from, to: s.to, candidates: [orig, ...rest] });
      const lab = SELECTION_LABELS[src][cutId], map = ks => ks.map(k => idOf[k]);
      selLabels.push({ source: src, cutId, expected: idOf[lab.expected], acceptable: map(lab.acceptable), mustReject: map(lab.mustReject),
        why: lab.why, ...(lab.compositionNote ? { compositionNote: lab.compositionNote } : {}), eyeChecked: Boolean(SEL_EYE[`${src}/${cutId}`]),
        candidateKeys: Object.fromEntries(Object.entries(idOf).filter(([k]) => k !== 'original').map(([k, v]) => [v, k])) });
    }
    writeJson(join(root, 'manifest.json'), manifest);
  }
  writeJson(join(OUT, 'selection-labels.json'), selLabels);
  fs.mkdirSync(LABEL_COPY, { recursive: true });
  fs.copyFileSync(join(OUT, 'labels.json'), join(LABEL_COPY, 'labels.json'));
  fs.copyFileSync(join(OUT, 'selection-labels.json'), join(LABEL_COPY, 'selection-labels.json'));
  return { labels, selLabels };
}

const { labels, selLabels } = build();
const fam = {}; for (const l of labels) fam[`${l.family}/${l.label}`] = (fam[`${l.family}/${l.label}`] ?? 0) + 1;
console.log(`cases ${labels.length}`, fam, `selection cuts ${selLabels.length}`);
