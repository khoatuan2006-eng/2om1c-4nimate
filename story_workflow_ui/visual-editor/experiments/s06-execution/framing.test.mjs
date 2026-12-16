import test from 'node:test';
import assert from 'node:assert/strict';
import { tuple, emitterOf } from './anchors.mjs';
import { assessCut, frameCut, roleOrder, layerCovers } from './framing.mjs';

const anchors = {
  assets: {
    10: { character: 'A', mouthOpen: true, mouth: [0, -0.3], face: [0, -0.35, 0.25, 0.25] },
    11: { character: 'B', mouthOpen: true, mouth: [0, -0.3], face: [0, -0.35, 0.25, 0.25] },
    20: { kind: 'emitter', source: [-1, 0], points: [1, 0] },
  },
};
const assets = { 0: { type: 'backgrounds', width: 1920, height: 1080 }, 10: { type: 'characters', width: 400, height: 1200 }, 11: { type: 'characters', width: 400, height: 1200 }, 20: { type: 'props', width: 2000, height: 1000 }, 40: { type: 'props', width: 1000, height: 1000 } };
const bg = [0, 960, 540, 1080, 0, 0, 0, 1];
// two people at one level, each breathing a stream to the right from the mouth (y = 900 - 0.3*1200 = 540)
const twin = () => ({ id: 'c', layers: [bg, [10, 500, 900, 1200, 0, 1, 0, 1], [11, 1000, 900, 1200, 0, 2, 0, 1], [20, 900, 540, 400, 0, 3, 0, 1], [20, 1400, 540, 400, 0, 4, 0, 1]] });

test('streams leaving at one level are spread apart; people keep left/right roles and streams stay on mouths', () => {
  const cut = twin();
  assert.ok(assessCut(cut, anchors, assets).some(r => r.rule === 'framing.stream_levels' && r.status === 'fail'));
  const { cut: out, changes } = frameCut(cut, anchors, assets);
  assert.ok(changes.some(c => c.why === 'framing.stream_levels'));
  assert.equal(roleOrder(out, anchors, assets), roleOrder(cut, anchors, assets));
  const a = emitterOf(out.layers[3], anchors), b = emitterOf(out.layers[4], anchors);
  assert.ok(Math.abs(a.source.y - b.source.y) >= 0.35 * 400 - 0.2);
  for (const r of assessCut(out, anchors, assets)) if (r.rule === 'framing.stream_levels') assert.equal(r.status, 'pass');
  assert.equal(tuple(out.layers[1]).cx, 500); assert.equal(tuple(out.layers[2]).cx, 1000);
});

test('a stream crossing another person’s face goes behind that person', () => {
  const cut = { id: 'c', layers: [bg, [10, 500, 900, 1200, 0, 1, 0, 1], [11, 1000, 900, 1200, 0, 2, 0, 1], [20, 900, 540, 400, 0, 5, 0, 1]] };
  const before = assessCut(cut, anchors, assets).filter(r => r.rule === 'framing.face_occluded' && r.status === 'fail');
  assert.equal(before.length, 1); assert.match(before[0].observed, /mặt layer 2/);
  const { cut: out } = frameCut(cut, anchors, assets);
  assert.ok(tuple(out.layers[3]).z < tuple(out.layers[2]).z);
  assert.equal(tuple(out.layers[0]).z, 0);
  assert.ok(assessCut(out, anchors, assets).filter(r => r.rule === 'framing.face_occluded').every(r => r.status === 'pass'));
});

test('an effect sheet without anchors (a mist veil) is reported but not reordered', () => {
  const cut = { id: 'c', layers: [bg, [10, 500, 900, 1200, 0, 1, 0, 1], [40, 500, 500, 600, 0, 5, 0, 1]] };
  assert.ok(assessCut(cut, anchors, assets).some(r => r.rule === 'framing.face_occluded' && r.status === 'fail'));
  const { cut: out, skipped } = frameCut(cut, anchors, assets);
  assert.deepEqual(out.layers, cut.layers);
  assert.ok(skipped.some(s => /không có neo/.test(s.why)));
});

test('a face in the subtitle band is lifted; motion keeps its length', () => {
  const cut = { id: 'c', layers: [bg, [10, 900, 1500, 1200, 0, 1, 0, 1, { x: 1100, y: 1550 }]] };
  assert.ok(assessCut(cut, anchors, assets).some(r => r.rule === 'framing.face_safe_area' && r.status === 'fail'));
  const { cut: out } = frameCut(cut, anchors, assets);
  const t = tuple(out.layers[1]);
  assert.ok(t.cy < 1500); assert.equal(t.end.y - t.cy, 50); assert.equal(t.end.x, 1100);
  assert.ok(assessCut(out, anchors, assets).filter(r => r.rule === 'framing.face_safe_area').every(r => r.status === 'pass'));
});

test('a person entering from outside the frame or ghosted is left alone', () => {
  const entering = { id: 'c', layers: [bg, [10, -300, 1500, 1200, 0, 1, 0, 1, { x: 400, y: 1500 }]] };
  assert.deepEqual(frameCut(entering, anchors, assets).cut.layers, entering.layers);
  const ghost = { id: 'c', layers: [bg, [10, 900, 1500, 1200, 0, 1, 0, 0.2]] };
  assert.deepEqual(frameCut(ghost, anchors, assets).cut.layers, ghost.layers);
});

test('coverage uses the effect alpha mask when given', () => {
  const t = tuple([40, 500, 500, 1000, 0, 1, 0, 1]);
  const masks = { 40: { w: 2, h: 1, alpha: Uint8Array.from([255, 0]) } }; // left half opaque only
  assert.equal(layerCovers(t, 0, { x: 300, y: 500 }, assets, masks), true);
  assert.equal(layerCovers(t, 0, { x: 700, y: 500 }, assets, masks), false);
  assert.equal(layerCovers({ ...t, flip: 1 }, 0, { x: 700, y: 500 }, assets, masks), true);
});
