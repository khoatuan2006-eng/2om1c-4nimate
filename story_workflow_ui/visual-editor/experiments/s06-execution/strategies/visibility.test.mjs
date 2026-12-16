import test from 'node:test';
import assert from 'node:assert/strict';
import { tuple, emitterOf, mouthOf } from '../anchors.mjs';
import { roleOrder } from '../framing.mjs';
import { geometryProblems, deepFreeze } from '../contract.mjs';
import { generate, issuesOf, stillAt, STRATEGY } from './visibility.mjs';

// Generic table: no scene data.
const anchors = {
  assets: {
    10: { character: 'A', mouthOpen: true, mouth: [0, -0.3], face: [0, -0.35, 0.25, 0.25] },
    11: { character: 'B', mouthOpen: true, mouth: [0, -0.3], face: [0, -0.35, 0.25, 0.25] },
    20: { kind: 'emitter', source: [-1, 0], points: [1, 0] },
    30: { kind: 'projectile', heading: [1, 0], head: [0.3, 0] },
  },
};
const assets = { 0: { type: 'backgrounds', width: 1920, height: 1080 }, 10: { type: 'characters', width: 400, height: 1200 }, 11: { type: 'characters', width: 400, height: 1200 }, 20: { type: 'props', width: 2000, height: 1000 }, 30: { type: 'props', width: 600, height: 600 }, 40: { type: 'props', width: 1000, height: 1000 } };
const bg = [0, 960, 540, 1080, 0, 0, 0, 1];
const ctxOf = cut => deepFreeze({ cut: structuredClone(cut), cutIndex: 0, ref: { id: cut.id, from: 0, to: 60 }, timeline: { cuts: [cut] }, anchors, assets, masks: {}, targets: {}, allowedIds: [0, 10, 11, 20, 30, 40], fps: 30 });
const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));
function checkCandidate(orig, c) {
  assert.match(c.id, /^visibility-0[1-3]$/);
  for (const k of ['id', 'from', 'to', 'intent']) same(c.cut[k], orig[k]);
  assert.deepEqual(geometryProblems(c.cut), []);
  assert.equal(c.cut.layers.length, orig.layers.length);
  c.cut.layers.forEach((l, j) => {
    const a = tuple(orig.layers[j]), b = tuple(l);
    assert.equal(b.asset, a.asset); assert.equal(b.opacity, a.opacity);
    assert.ok(b.h >= 0.75 * a.h - 1e-6, `layer ${j} shrunk`);
  });
  same(c.cut.fx, orig.fx);
  assert.equal(roleOrder(c.cut, anchors, assets), roleOrder(orig, anchors, assets));
  assert.ok(c.assumptions.length && Array.isArray(c.limitations));
}

test('strategy name and a clean cut gives nothing', () => {
  assert.equal(STRATEGY, 'visibility');
  const cut = { id: 'c', from: 0, to: 60, intent: 'x', layers: [bg, [10, 500, 900, 1200, 0, 1, 0, 1], [11, 1400, 900, 1200, 0, 2, 0, 1]], fx: [] };
  assert.deepEqual(generate(ctxOf(cut)), []);
});

test('the eased middle sits halfway between start and end', () => {
  const t = tuple([30, 100, 200, 300, 0, 3, 0, 1, { x: 300, y: 400, h: 500, r: 20, o: 0.5 }]);
  const m = stillAt(t, 0.5);
  assert.deepEqual([m.cx, m.cy, m.h, m.rot, m.opacity, m.end], [200, 300, 400, 10, 0.75, null]);
});

test('a projectile that ends on a face: issues at the end, fixed by order or path, everything else kept', () => {
  const cut = { id: 'c', from: 0, to: 60, intent: 'fireball flies right', layers: [bg, [11, 1500, 900, 1200, 0, 1, 0, 1], [30, 400, 480, 300, 0, 2, 0, 1, { x: 1500, y: 480 }]], fx: [{ kind: 'flash', color: 'white' }] };
  const ctx = ctxOf(cut);
  const iss = issuesOf(cut, ctx);
  assert.ok(iss.some(x => x.kind === 'face' && x.u === 1 && x.c === 1));
  assert.ok(!iss.some(x => x.u === 0 && x.kind === 'face'));
  const out = generate(ctx);
  assert.ok(out.length >= 1 && out.length <= 3);
  for (const c of out) { checkCandidate(cut, c); assert.ok(c.score.after < c.score.before); }
  const z = out.find(c => /thứ tự lớp/.test(c.assumptions[0]));
  assert.ok(z, 'order candidate'); assert.ok(tuple(z.cut.layers[2]).z < tuple(z.cut.layers[1]).z);
  assert.equal(tuple(z.cut.layers[0]).z, 0);
  same(generate(ctxOf(cut)), out);                                      // deterministic
});

test('a stream crossing another person keeps its start on the owner mouth in every candidate', () => {
  // A at left breathes right; B stands in the stream's path with the face on the stream's line
  const cut = { id: 'c', from: 0, to: 60, layers: [bg, [10, 400, 900, 1200, 0, 1, 0, 1], [11, 900, 900, 1200, 0, 2, 0, 1], [20, 800, 540, 400, 0, 3, 0, 1]], fx: [] };
  assert.ok(Math.hypot(emitterOf(cut.layers[3], anchors).source.x - mouthOf(tuple(cut.layers[1]), anchors).x, emitterOf(cut.layers[3], anchors).source.y - mouthOf(tuple(cut.layers[1]), anchors).y) < 1);
  const out = generate(ctxOf(cut));
  assert.ok(out.length);
  for (const c of out) {
    checkCandidate(cut, c);
    const s = emitterOf(c.cut.layers[3], anchors).source, m = mouthOf(tuple(c.cut.layers[1]), anchors);
    assert.ok(Math.hypot(s.x - m.x, s.y - m.y) < 1, `${c.id}: stream left the mouth`);
  }
});

test('a sheet without anchors (mist) covering faces is intentional: no candidate', () => {
  const cut = { id: 'c', from: 0, to: 60, layers: [bg, [10, 600, 900, 1200, 0, 1, 0, 1], [40, 600, 500, 800, 0, 5, 0, 0.9]], fx: [{ kind: 'foreground', preset: 'mist-low' }] };
  assert.deepEqual(issuesOf(cut, ctxOf(cut)), []);
  assert.deepEqual(generate(ctxOf(cut)), []);
});

test('a ghosted person is not protected', () => {
  const cut = { id: 'c', from: 0, to: 60, layers: [bg, [11, 1000, 900, 1200, 0, 1, 0, 0.2], [30, 1000, 480, 300, 0, 2, 0, 1]], fx: [] };
  assert.deepEqual(issuesOf(cut, ctxOf(cut)), []);
});
