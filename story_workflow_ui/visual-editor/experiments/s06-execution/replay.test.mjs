import test from 'node:test';
import assert from 'node:assert/strict';
import { buildScene, framesOf, checkContract, cutsOf, CONTRACT } from './replay.mjs';
import { makeVariant, compare } from './lab.mjs';

// A synthetic template with the contract's shape: 14 shots over 1165 frames at 30 fps.
function template() {
  const bounds = Array.from({ length: 15 }, (_, i) => Math.round(i * 1165 / 14));
  const shots = bounds.slice(0, -1).map((from, i) => ({ label: `c${i + 1}`, from, to: bounds[i + 1] }));
  return { fps: 30, scenes: [{ duration: 1165, shots, effects: [], document: { layers: { old: {} }, beats: { items: [] } } }] };
}
const assets = { 0: { type: 'backgrounds', width: 1920, height: 1080, parts: [] }, 7: { type: 'props', width: 600, height: 300, parts: [] } };
const timelineOf = T => ({ cuts: cutsOf(T).map(c => ({ ...c, layers: [[0, 960, 540, 1080, 0, 0, 0, 1]], fx: [] })) });

test('evidence frames: first, middle and last frame of each cut (42 for 14 cuts)', () => {
  const T = template(), f = framesOf(cutsOf(T));
  assert.equal(f.length, CONTRACT.cuts * CONTRACT.framesPerCut);
  assert.deepEqual(f.slice(0, 3).map(x => x.frame), [0, 41, 82]);
  assert.equal(f.at(-1).frame, 1164);
});

test('buildScene keeps the E2 maths: centre → top-left, scale = h / height, one smooth key pair to to-1', () => {
  const T = template(), tl = timelineOf(T);
  tl.cuts[1].layers.push([7, 800, 400, 150, 10, 3, 1, 0.9, { x: 1000, h: 300 }]);
  tl.cuts[1].fx.push({ kind: 'flash', color: 'white', from: 0, to: 9999 });
  const { scene, problems } = buildScene({ timeline: tl, assets, template: T, tag: 'X' });
  assert.deepEqual(problems, []);
  const c = cutsOf(T)[1], key = `EP09-S06/shot-${c.from}/op-X-2`, L = scene.document.layers[key];
  assert.deepEqual(L.base, { x: 500, y: 250, scale: 0.5, rotation: 10, z: 3, flipX: true, opacity: 0.9 });
  assert.deepEqual(L.keys.x, [{ frame: c.from, value: 500, easing: 'smooth' }, { frame: c.to - 1, value: 700, easing: 'smooth' }]);
  assert.equal(L.keys.scale[1].value, 1); assert.equal(L.keys.y[1].value, 250);
  assert.equal(L.asset.from, c.from); assert.equal(L.asset.to, c.to);
  const fx = scene.effects[0]; assert.equal(fx.from, c.from); assert.equal(fx.to, c.to); assert.equal(fx.z, 8400);
  assert.ok(!('old' in scene.document.layers));
});

test('contract: ids, ranges and allowed assets', () => {
  const T = template(), tl = timelineOf(T);
  assert.deepEqual(checkContract(tl, T, { allowedIds: [0] }), []);
  tl.cuts[0].layers.push([101, 1, 1, 1]); tl.cuts[2].to += 1; tl.cuts.pop();
  const p = checkContract(tl, T, { allowedIds: [0] });
  assert.ok(p.some(x => /missing cut c14/.test(x))); assert.ok(p.some(x => /asset 101/.test(x))); assert.ok(p.some(x => /c3 range/.test(x)));
});

test('variants keep the baseline when nothing applies, and compare lists fixed and new findings', () => {
  const T = template(), tl = timelineOf(T);
  for (const v of ['baseline', 'B', 'C', 'BC']) assert.deepEqual(makeVariant(v, tl, { assets: {} }, assets, {}).timeline, tl);
  assert.throws(() => makeVariant('Z', tl, {}, assets, {}));
  const f = (rule, status) => ({ cutId: 'c1', frame: 0, rule, status, observed: 'layer 1 x', evidence: {} });
  const r = compare([f('a', 'fail'), f('b', 'pass')], [f('a', 'pass'), f('b', 'fail')]);
  assert.equal(r.fixed.length, 1); assert.equal(r.introduced.length, 1); assert.equal(r.introduced[0].rule, 'b');
});
