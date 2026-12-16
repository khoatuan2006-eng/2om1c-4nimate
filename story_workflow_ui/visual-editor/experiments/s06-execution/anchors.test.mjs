import test from 'node:test';
import assert from 'node:assert/strict';
import { tuple, pointOn, mouthOf, emitterOf, measureCut, alignCut, alignTimeline, assignOwners, sceneTargets } from './anchors.mjs';

// Generic table: nothing here is S06 data.
const anchors = {
  assets: {
    10: { character: 'A', pose: 'shout', mouthOpen: true, mouth: [0.1, -0.3], face: [0.1, -0.35, 0.25, 0.25] },
    11: { character: 'B', pose: 'shout', mouthOpen: true, mouth: [-0.05, -0.25], face: [0, -0.3, 0.25, 0.25] },
    12: { character: 'B', pose: 'stand', mouthOpen: false, mouth: [0, -0.25], face: [0, -0.3, 0.25, 0.25] },
    20: { kind: 'emitter', source: [-1, 0], points: [1, 0] },
    30: { kind: 'projectile', heading: [-1, 0], head: [-0.3, 0] },
  },
  fx: { 'wave:line': { kind: 'emitter', source: [-500, 0], points: [1, 0], length: 1000, thickness: 40 } },
};
const assets = { 0: { type: 'backgrounds', width: 1920, height: 1080 }, 10: { type: 'characters', width: 400, height: 1200 }, 11: { type: 'characters', width: 400, height: 1200 }, 12: { type: 'characters', width: 400, height: 1200 }, 20: { type: 'props', width: 2000, height: 1000 }, 30: { type: 'props', width: 600, height: 600 }, 40: { type: 'props', width: 100, height: 100 } };
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('a mouth follows translation, scale, flip and rotation', () => {
  const base = tuple([10, 500, 600, 1000, 0, 1, 0, 1]);
  let m = mouthOf(base, anchors); close(m.x, 600); close(m.y, 300);
  m = mouthOf({ ...base, cx: 800 }, anchors); close(m.x, 900);                    // moved person
  m = mouthOf({ ...base, h: 2000 }, anchors); close(m.x, 700); close(m.y, 0);     // scaled
  m = mouthOf({ ...base, flip: 1 }, anchors); close(m.x, 400); close(m.y, 300);   // mirrored: offset changes side
  m = mouthOf({ ...base, rot: 90 }, anchors); close(m.x, 800); close(m.y, 700);   // clockwise on screen: (100,-300) → (300,100)
  m = mouthOf({ ...base, flip: 1, rot: 90 }, anchors); close(m.x, 800); close(m.y, 500); // flip first, then rotate
});

test('the end pose of a moving layer is used at t=1', () => {
  const t = tuple([10, 500, 600, 1000, 0, 1, 0, 1, { x: 700, y: 650, h: 1000, r: 0, o: 1 }]);
  const m = mouthOf(t, anchors, 1); close(m.x, 800); close(m.y, 350);
});

test('an asset without an anchor is UNKNOWN, never guessed', () => {
  const cut = { id: 'c1', layers: [[0, 960, 540, 1080, 0, 0, 0, 1], [40, 900, 500, 100, 0, 1, 0, 1]], fx: [{ kind: 'slashWave', style: 'shockwave', x: 1, y: 1 }] };
  const rows = measureCut(cut, anchors, assets);
  assert.deepEqual(rows.map(r => [r.rule, r.status]), [['anchor.known', 'UNKNOWN'], ['anchor.known', 'UNKNOWN']]);
  assert.equal(mouthOf(tuple([40, 0, 0, 10]), anchors), null);
});

test('a stream is measured in pixels against its owner mouth and moved onto it', () => {
  const cut = { id: 'c1', layers: [[10, 500, 600, 1000, 0, 1, 0, 1], [20, 1400, 380, 400, 0, 2, 0, 1]] };
  const [row] = measureCut(cut, anchors, assets).filter(r => r.rule === 'anchor.mouth');
  // source at 1400 - 400 = 1000, y 380; mouth at (600, 300)
  assert.equal(row.status, 'fail'); close(row.errorPx, Math.round(Math.hypot(400, 80) * 10) / 10, 0.11);
  const { cut: out } = alignCut(cut, anchors, assets);
  const e = emitterOf(out.layers[1], anchors, 0);
  close(e.source.x, 600, 0.1); close(e.source.y, 300, 0.1);
  assert.ok(measureCut(out, anchors, assets).filter(r => r.rule === 'anchor.mouth').every(r => r.status === 'pass'));
});

test('a stream follows a moving owner: end key added so the start stays on the mouth', () => {
  const cut = { id: 'c1', layers: [[10, 500, 600, 1000, 0, 1, 0, 1, { x: 500, y: 700, h: 1000, r: 10, o: 1 }], [20, 1200, 300, 400, 0, 2, 0, 1]] };
  const { cut: out } = alignCut(cut, anchors, assets);
  for (const at of [0, 1]) { const e = emitterOf(out.layers[1], anchors, at), m = mouthOf(tuple(out.layers[0]), anchors, at); close(e.source.x, m.x, 0.1); close(e.source.y, m.y, 0.1); }
});

test('two streams near one mouth get one owner each', () => {
  const cut = { id: 'c1', layers: [[10, 500, 600, 1000, 0, 1, 0, 1], [11, 900, 600, 1000, 0, 1, 0, 1], [20, 1150, 300, 300, 0, 3, 0, 1], [20, 1160, 330, 300, 0, 3, 0, 1]] };
  const owners = assignOwners(cut, anchors, assets);
  assert.notEqual(owners.get(2).i, owners.get(3).i);
});

test('the owner pose with a closed mouth is reported', () => {
  const cut = { id: 'c1', layers: [[12, 500, 600, 1000, 0, 1, 0, 1], [20, 900, 350, 400, 0, 2, 0, 1]] };
  assert.ok(measureCut(cut, anchors, assets).some(r => r.rule === 'anchor.pose' && r.status === 'fail'));
});

test('a projectile faces the scene target even when pushed back, and its motion when no target is in the cut', () => {
  const timeline = { cuts: [
    { id: 'fly', layers: [[30, 300, 500, 200, 0, 2, 0, 1, { x: 900, y: 500 }], [11, 1500, 600, 1000, 0, 1, 0, 1]] },
    { id: 'push', layers: [[30, 900, 500, 200, 0, 2, 0, 1, { x: 700, y: 500 }], [11, 1500, 600, 1000, 0, 1, 0, 1]] },
    { id: 'alone', layers: [[30, 300, 500, 200, 0, 2, 0, 1, { x: 900, y: 700 }]] },
  ] };
  assert.deepEqual(sceneTargets(timeline, anchors, assets), { 30: 'B' });
  const { timeline: out } = alignTimeline(timeline, anchors, assets);
  // heading [-1,0] → rot 180 points right (towards B) in both cuts with B
  for (const id of ['fly', 'push']) { const t = tuple(out.cuts.find(c => c.id === id).layers[0]); assert.ok(Math.abs(Math.abs(t.rot) - 180) < 20, `${id} rot ${t.rot}`); }
  const alone = tuple(out.cuts[2].layers[0]); close(alone.rot, -180 + 18.4, 0.2);
});

test('an fx stream is put on the mouth with its own geometry', () => {
  const cut = { id: 'c1', layers: [[11, 1500, 600, 1000, 0, 1, 1, 1]], fx: [{ kind: 'wave', style: 'line', x: 1000, y: 540, angle: 180 }] };
  const { cut: out } = alignCut(cut, anchors, assets);
  const e = emitterOf(out.fx[0], anchors), m = mouthOf(tuple(cut.layers[0]), anchors);
  close(e.source.x, m.x, 0.1); close(e.source.y, m.y, 0.1);
  close(pointOn({ cx: 0, cy: 0, h: 1, rot: 180, flip: 0 }, [-500, 0], 1).x, 500);
});
