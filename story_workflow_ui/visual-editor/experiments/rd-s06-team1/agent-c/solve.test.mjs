// node --test visual-editor/experiments/rd-s06-team1/agent-c/solve.test.mjs   (run from story_workflow_ui/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { solve, analyseAsset } from './solve.mjs';
import { toScreen, centreFor, segHitsBox, parseNarration, storyPlan, classifyAsset, stateAt } from './lib.mjs';
import { loadSolverInputs } from '../shared/studio.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../../..');
const readJ = p => JSON.parse(fs.readFileSync(path.resolve(ROOT, p), 'utf8').replace(/^\uFEFF/, ''));
const V3 = { C3: readJ('scratch/RD-v3/runs/C3/selected-timeline.json'), E2: readJ('scratch/RD-v3/runs/E2/selected-timeline.json') };
const decl = JSON.parse(fs.readFileSync(path.join(HERE, 'declarations.json'), 'utf8'));
const S = loadSolverInputs('E2');
const kind = aid => classifyAsset(S.assets[aid], decl);

test('geometry: centreFor puts the native point on the target; segment/box test', () => {
  const info = { w: 400, h: 1200 };
  for (const [r, flip] of [[0, 0], [37, 1], [-120, 0]]) {
    const [x, y] = centreFor([700, 300], info, [100, 200], 600, r, flip);
    const q = toScreen({ x, y, h: 600, r, flip }, info, [100, 200]);
    assert.ok(Math.hypot(q[0] - 700, q[1] - 300) < 1e-6);
  }
  assert.equal(segHitsBox([0, 0], [10, 10], [4, 4, 6, 6]), true);
  assert.equal(segHitsBox([0, 0], [10, 0], [4, 4, 6, 6]), false);
});

test('narration → events and an anchor snapped to a cut boundary after the water is emitted', () => {
  const roles = ['Naruto', 'Kisame', 'Uchiha Itachi'];
  const cues = S.template.scenes[0].subtitleCues.map(c => ({ ...c }));
  const ev = parseNarration(cues, roles, decl);
  const fire = ev.find(e => e.type === 'emit' && e.element === 'fire'), water = ev.find(e => e.type === 'emit' && e.element === 'water');
  assert.equal(fire.count, 2); assert.equal(fire.role, 'Naruto'); assert.equal(water.role, 'Kisame');
  const plan = storyPlan(ev, S.shots);
  assert.ok(S.shots.some(c => c.from === plan.tc), 'tc is a cut start');
  assert.ok(plan.tc >= plan.te + 15);
  assert.equal(plan.targetRole, 'Kisame');
});

test('deterministic, valid, allowed assets only (C3 never borrows water assets)', async () => {
  for (const src of ['C3', 'E2']) {
    const a = await solve({ source: src, input: V3[src] }), b = await solve({ source: src, input: V3[src] });
    assert.deepEqual(a.take, b.take);
    const allowed = new Set(loadSolverInputs(src).allowedIds.map(Number));
    assert.equal(a.take.cuts.length, S.shots.length);
    a.take.cuts.forEach((c, i) => { assert.equal(c.id, S.shots[i].id); assert.equal(c.from, S.shots[i].from); assert.equal(c.to, S.shots[i].to); for (const l of c.layers) assert.ok(allowed.has(l[0])); });
  }
});

test('anchor: fireball front and water head meet at tc; no steam/smoke/shock before tc', async () => {
  const { take, metrics } = await solve({ source: 'E2', input: V3.E2 });
  const tc = metrics.plan.tc, wcut = take.cuts.find(c => c.to === tc), ccut = take.cuts.find(c => c.from === tc);
  const fb = wcut.layers.find(l => kind(l[0]).kind === 'projectile'), ball = wcut.layers.find(l => kind(l[0]).kind === 'ball');
  const info = await analyseAsset(S.assets[fb[0]], S.mediaDir, decl);
  const front = fb[8].x + info.front * fb[8].h;          // fireball flies toward +x here
  const ballLeft = ball[8].x - 0.5 * ball[8].h * S.assets[ball[0]].width / S.assets[ball[0]].height;
  assert.ok(Math.abs(front - ballLeft) < 0.25 * ball[8].h, `gap ${front - ballLeft}`);
  for (const c of take.cuts.filter(c => c.to <= tc)) {
    assert.ok(!c.layers.some(l => kind(l[0]).kind === 'steam'));
    assert.ok(!c.fx.some(f => (f.kind === 'particles' && f.preset === 'smoke') || (f.kind === 'slashWave' && f.style === 'shockwave') || f.kind === 'foreground'));
  }
  assert.ok(ccut.layers.some(l => kind(l[0]).kind === 'steam') && ccut.fx.some(f => f.kind === 'slashWave' && f.from === tc));
  // projectile gap to the anchor never increases along the flight (screen direction constant)
  const xs = take.cuts.flatMap(c => c.layers.filter(l => kind(l[0]).kind === 'projectile').map(l => [l[1], l[8]?.x ?? l[1]]));
  for (const [a, b] of xs) assert.ok(b >= a - 1e-6);
});

test('ablation keeps the input reaction timing (premature smoke stays in C3)', async () => {
  const full = await solve({ source: 'C3', input: V3.C3 }), abl = await solve({ source: 'C3', input: V3.C3, ablate: true });
  const tc = full.metrics.plan.tc;
  const early = t => t.cuts.filter(c => c.to <= tc).flatMap(c => c.fx).filter(f => f.kind === 'particles' && f.preset === 'smoke').length;
  assert.equal(early(full.take), 0); assert.ok(early(abl.take) > 0);
});

test('robust to a broken input: two jets from one mouth, wrong person at the target', async () => {
  const bad = structuredClone(V3.E2);
  const { metrics } = await solve({ source: 'E2', input: V3.E2 });
  const emit = bad.cuts.find(c => c.id === metrics.plan.emitCut);
  const jets = emit.layers.filter(l => kind(l[0]).kind === 'jet');
  jets.forEach(j => { j[1] = jets[0][1]; j[2] = jets[0][2]; });
  const wcut = bad.cuts.find(c => c.from === metrics.plan.te);
  for (const l of wcut.layers) if (kind(l[0]).role === 'Kisame') l[0] = 11;
  const { take } = await solve({ source: 'E2', input: bad });
  const e = take.cuts.find(c => c.id === metrics.plan.emitCut), J = e.layers.filter(l => kind(l[0]).kind === 'jet');
  assert.equal(J.length, 2);
  const tips = await analyseAsset(S.assets[J[0][0]], S.mediaDir, decl);
  const t = J.map(l => toScreen({ x: l[8].x, y: l[8].y, h: l[8].h, r: l[8].r, flip: l[6] }, tips, tips.tip));
  assert.ok(Math.hypot(t[0][0] - t[1][0], t[0][1] - t[1][1]) > 50, 'two different mouths');
  const w = take.cuts.find(c => c.from === metrics.plan.te);
  assert.ok(w.layers.some(l => kind(l[0]).role === 'Kisame'));
  void stateAt;
});
