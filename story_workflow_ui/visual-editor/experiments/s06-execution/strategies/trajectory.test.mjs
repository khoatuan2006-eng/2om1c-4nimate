import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, analyse, collisionFrame, smooth, poseAtFrame, bladeLength, STRATEGY } from './trajectory.mjs';
import { tuple, dirOn, poseAt } from '../anchors.mjs';
import { geometryProblems } from '../contract.mjs';

// Generic table: a projectile whose bright head points left in the image, two people, one stream fx.
const anchors = {
  assets: {
    10: { character: 'A', mouthOpen: true, mouth: [0, -0.3], face: [0, -0.35, 0.25, 0.25] },
    11: { character: 'B', mouthOpen: true, mouth: [0, -0.3], face: [0, -0.35, 0.25, 0.25] },
    30: { kind: 'projectile', heading: [-1, 0], head: [-0.3, 0] },
  },
  fx: { 'wave:line': { kind: 'emitter', source: [-500, 0], points: [1, 0], length: 1000, thickness: 40 } },
};
const assets = { 0: { type: 'backgrounds', width: 1920, height: 1080 }, 10: { type: 'characters', width: 400, height: 1200 }, 11: { type: 'characters', width: 400, height: 1200 }, 30: { type: 'props', width: 600, height: 600 } };
const bg = [0, 960, 540, 1080, 0, 0, 0, 1];
const ref = { id: 'c', from: 100, to: 160 };
const ctxOf = (cut, targets = { 30: 'B' }) => ({ cut, cutIndex: 0, ref, timeline: { cuts: [cut] }, anchors, assets, masks: {}, targets, allowedIds: [0, 10, 11, 30], fps: 30 });
const headDeg = l => { const t = tuple(l), d = dirOn(poseAt(t, 0), anchors.assets[30].heading); return Math.atan2(d.y, d.x) * 180 / Math.PI; };

test('smooth easing and slash growth match the renderer', () => {
  assert.equal(smooth(0), 0); assert.equal(smooth(1), 1); assert.equal(smooth(0.5), 0.5); assert.equal(smooth(0.25), 0.15625);
  const t = tuple([30, 0, 0, 100, 0, 1, 0, 1, { x: 100 }]);
  assert.equal(poseAtFrame(t, 100, 100, 160).cx, 0); assert.equal(poseAtFrame(t, 159, 100, 160).cx, 100);
  assert.equal(bladeLength({ from: 120 }, 110, 100, 160), 0); assert.equal(bladeLength({}, 159, 100, 160), 2200 * Math.min(1, (1 - (1 - 59 / 60) ** 2.6) * 1.45));
});

test('heading, motion and target are told apart; the head is turned toward the target', () => {
  const cut = { id: 'c', layers: [bg, [30, 400, 400, 200, 0, 2, 0, 1, { x: 700, y: 400 }], [11, 1500, 800, 1000, 0, 1, 0, 1]] };
  const [x] = analyse(cut, ctxOf(cut));
  assert.equal(x.headDeg, 180); assert.equal(x.motionDeg, 0); assert.equal(x.movesAway, false);
  const [c1] = generate(ctxOf(cut));
  assert.equal(c1.id, 'trajectory-01');
  assert.ok(Math.abs(headDeg(c1.cut.layers[1]) - x.targetDeg) < 0.5);
  assert.deepEqual(c1.cut.layers[1].slice(1, 3), [400, 400]); // image turned, path untouched
  assert.equal(c1.cut.layers[1][8].r, c1.cut.layers[1][4]);
});

test('a projectile flying away from its target is sent toward it, keeping its travel length', () => {
  const cut = { id: 'c', layers: [bg, [30, 700, 400, 200, 0, 2, 0, 1, { x: 500, y: 400 }], [11, 1700, 800, 1000, 0, 1, 0, 1]] };
  const out = generate(ctxOf(cut)), c2 = out.find(c => c.id === 'trajectory-02');
  assert.ok(c2, 'path candidate');
  const t = tuple(c2.cut.layers[1]);
  assert.ok(t.end.x > t.cx, 'now moves right');
  assert.ok(Math.abs(Math.hypot(t.end.x - t.cx, t.end.y - t.cy) - 200) < 1);
  assert.deepEqual([t.cx, t.cy], [700, 400]);
});

test('overshoot stops at the contact point instead of passing through the face', () => {
  const cut = { id: 'c', layers: [bg, [30, 300, 450, 200, 180, 2, 0, 1, { x: 1900, y: 450 }], [11, 1200, 800, 1000, 0, 1, 0, 1]] };
  const c2 = generate(ctxOf(cut)).find(c => c.id === 'trajectory-02');
  const t = tuple(c2.cut.layers[1]);
  assert.ok(t.end.x < 1200 - 125, `stops before the face, got ${t.end.x}`);
  assert.ok(t.end.x > 600);
  assert.match(c2.changes.map(x => x.why).join(' '), /điểm chạm/);
});

test('smoke and impact effects that start before contact start at the contact frame; cut range untouched', () => {
  const cut = { id: 'c', from: 100, to: 160, intent: 'x', layers: [bg, [30, 300, 450, 200, 180, 2, 0, 1, { x: 1000, y: 450 }], [11, 1200, 800, 1000, 0, 1, 0, 1]],
    fx: [{ kind: 'particles', preset: 'smoke', opacity: 0.8 }, { kind: 'slashWave', style: 'shockwave', color: 'cyan', x: 1100, y: 450, angle: 0 }, { kind: 'mood', preset: 'action' }] };
  const hit = collisionFrame(cut, ctxOf(cut));
  assert.ok(hit && hit.f > 110 && hit.f < 160, JSON.stringify(hit));
  const c3 = generate(ctxOf(cut)).find(c => c.id === 'trajectory-03'), hit3 = collisionFrame(c3.cut, ctxOf(c3.cut)); // built on the stopped path
  assert.equal(c3.cut.fx[0].from, hit3.f); assert.equal(c3.cut.fx[1].from, hit3.f);
  assert.equal(c3.cut.fx[2].from, undefined);
  assert.deepEqual([c3.cut.id, c3.cut.from, c3.cut.to, c3.cut.intent], ['c', 100, 160, 'x']);
  assert.equal(c3.cut.fx.length, 3);
});

test('without a collision in the cut, smoke is kept and the reason is given', () => {
  const cut = { id: 'c', layers: [bg, [30, 300, 450, 200, 180, 2, 0, 1]], fx: [{ kind: 'foreground', preset: 'mist-low' }] };
  const out = generate(ctxOf(cut, {}));
  assert.ok(out.every(c => c.cut.fx[0].from === undefined));
});

test('a stream leaving a mouth that misses the projectile is turned to it, its start kept', () => {
  // person B at right, mouth (1500, 400); stream fx points left but 200px too high
  const fx = { kind: 'wave', style: 'line', x: 1000, y: 400, angle: 180 }; // source = (1500, 400)
  const cut = { id: 'c', layers: [bg, [11, 1500, 700, 1000, 0, 1, 0, 1], [30, 900, 650, 200, 0, 2, 0, 1]], fx: [fx] };
  const c = generate(ctxOf(cut)).find(x => x.changes.some(ch => ch.kind === 'stream-aim'));
  assert.ok(c);
  const n = c.cut.fx[0], a = n.angle * Math.PI / 180;
  assert.ok(Math.abs(n.x - 500 * Math.cos(a) - 1500) < 0.2 && Math.abs(n.y - 500 * Math.sin(a) - 400) < 0.2, 'source kept on the mouth');
  assert.ok(collisionFrame(c.cut, ctxOf(c.cut)));
});

test('deterministic, no mutation, no NaN, at most 3, stable ids', () => {
  const cut = { id: 'c', layers: [bg, [30, 700, 400, 200, 0, 2, 0, 1, { x: 500, y: 400 }], [11, 1700, 800, 1000, 0, 1, 0, 1]], fx: [{ kind: 'particles', preset: 'smoke' }] };
  const before = JSON.stringify(cut), a = generate(ctxOf(cut)), b = generate(ctxOf(cut));
  assert.equal(JSON.stringify(cut), before); assert.deepEqual(a, b); assert.ok(a.length <= 3);
  for (const c of a) { assert.match(c.id, /^trajectory-0[1-3]$/); assert.deepEqual(geometryProblems(c.cut), []); assert.ok(c.assumptions.length); }
  assert.equal(STRATEGY, 'trajectory');
  assert.deepEqual(generate(ctxOf({ id: 'c', layers: [bg, [10, 500, 800, 1000, 0, 1, 0, 1]] })), []);
});
