import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeSelections } from '../compiler-snapshot.mjs';
import { estimatedAnchorCoverage } from '../pose-anchors.mjs';
import { worldMatrix } from '../composition/scene-graph.mjs';
import { validateStageIR } from '../scene-compiler/stage-ir.mjs';
import { buildScene, PLAN_VERSION, validatePlan } from '../scene-plan.mjs';

const asset = (id, type, group, width, height, names) => ({
  id, name: id, type, canvas: [width, height], groups: {
    [group]: names.map(name => ({ id: `${id}/${name}`, name, bbox: [0, 0, width, height], width, height })),
  },
});
const catalog = [
  asset('fixture/set', 'backgrounds', 'layers', 1920, 1080, ['stage']),
  asset('fixture/hero', 'characters', 'poses', 400, 600, ['rest', 'reach']),
  asset('fixture/staff', 'props', 'props', 400, 40, ['staff']),
  asset('fixture/tag', 'props', 'props', 40, 40, ['tag']),
];
const poseAnchors = { 'fixture/hero': {
  rest: { hand: [-0.2, 0.4], hand2: [0.2, 0.2] },
  reach: { hand: [-0.1, 0.3], hand2: [0.15, 0.6] },
} };
const actor = fields => ({ who: 'hero', pose: 'rest', at: 800, height: 600, flip: false, ...fields });
const prop = (id, fields) => ({ id, prop: `fixture/${id}`, height: 40, ...fields });
const beat = (id, fields) => ({ id, quote: 'Fixture', frames: 48, ...fields });
const plan = (...beats) => ({
  version: PLAN_VERSION, id: 'new-motion-attachment', location: { asset: 'fixture/set' },
  cast: { hero: { asset: 'fixture/hero' } }, lockedStage: true, persistStage: true, beats,
});
const compile = input => buildScene(input, {
  catalog, registry: {}, includeStageIR: true, poseAnchors, prepareSelections: requests => fakeSelections(requests, catalog),
});
const layerId = (from, name) => `new-motion-attachment/shot-${from}/op-${name}`;
const positionTrack = (layer, field) => layer.keys[field].map(k => [k.frame, k.value]);
function pointOnLayer(layers, id, frame, x, y) {
  const [a, b, c, d, e, f] = worldMatrix(layers, id, frame);
  return [Math.round(a * x + c * y + e), Math.round(b * x + d * y + f)];
}

test('path writes linear actor and prop waypoints in stage units and carries their endpoint', async () => {
  const input = plan(beat('lead', {}), beat('b1', {
    actors: [actor({ path: [{ x: 850, y: 950, at: 0 }, { x: 1030, y: 760, at: 15 }, { x: 1200, y: 930, at: 32 }] })],
    props: [prop('staff', { at: 600, y: 510, path: [{ x: 800, y: 350, at: 10 }, { x: 1300, y: 450, at: 25 }] })],
  }), beat('b2', {}));
  const { document: { layers }, stageIR } = await compile(input);
  const hero = layers[layerId(48, 'b1-hero')], staff = layers[layerId(48, 'b1-prop0')];
  assert.deepEqual(positionTrack(hero, 'x'), [[48, 650], [63, 830], [80, 1000]]);
  assert.deepEqual(positionTrack(hero, 'y'), [[48, 350], [63, 160], [80, 330]]);
  assert.deepEqual(positionTrack(staff, 'x'), [[48, 400], [58, 600], [73, 1100]]);
  assert.deepEqual(positionTrack(staff, 'y'), [[48, 470], [58, 310], [73, 410]]);
  assert.ok([hero, staff].every(layer => [...layer.keys.x, ...layer.keys.y].every(k => k.easing === 'linear')));
  const cut = stageIR.cuts[2];
  assert.deepEqual([cut.actors[0].x, cut.actors[0].y, cut.props[0].x, cut.props[0].y], [1200, 930, 1300, 450]);
});

test('validates path shape, coordinates, frame order and the expanded cut boundary', () => {
  const start = { x: 0, y: 0, at: 0 }, end = { x: 100, y: 200, at: 23 };
  const input = path => plan(beat('b1', { cuts: [{ actors: [actor({ path })] }, {}] }));
  assert.doesNotThrow(() => validatePlan(input([start, end])));
  for (const [path, error] of [
    [[start], /path cần ít nhất 2 điểm/],
    [[start, { ...end, y: Infinity }], /x và y cần là tọa độ/],
    [[start, { ...end, at: 0 }], /không âm và tăng dần/],
    [[start, { ...end, at: 24 }], /at 24 vượt phạm vi 0–23/],
  ]) assert.throws(() => validatePlan(input(path)), error);
  assert.throws(() => validatePlan(plan(beat('b1', { actors: [actor({ motion: 'dash-right', path: [start, end] })] }))), /path không dùng cùng motion/);
  assert.throws(() => validatePlan(plan(beat('b1', { props: [prop('tag', { attach: { prop: 'staff', point: 'top' }, path: [start, end] })] }))), /prop có attach không dùng path/);
});

test('a prop can attach to a moving prop declared later and inherit its path', async () => {
  const { document: { layers }, stageIR } = await compile(plan(beat('b1', { props: [
    prop('tag', { attach: { prop: 'staff', point: 'right' } }),
    prop('staff', { at: 600, y: 500, path: [{ x: 600, y: 500, at: 0 }, { x: 840, y: 380, at: 24 }] }),
  ] })));
  const parentId = layerId(0, 'b0-prop1'), childId = layerId(0, 'b0-prop0');
  assert.equal(layers[childId].parentId, parentId);
  assert.deepEqual(pointOnLayer(layers, childId, 0, 20, 20), [800, 480]);
  assert.deepEqual(pointOnLayer(layers, childId, 24, 20, 20), [1040, 360]);
  assert.deepEqual(stageIR.cuts[0].attachments, [{ layerId: childId, parentLayerId: parentId, parentProp: 'staff',
    segment: { from: 0, to: 48, point: 'right', x: 800, y: 480, estimated: false, placement: { x: 800, y: 500 } } }]);
  stageIR.cuts[0].attachments[0].parentProp = 'tag';
  assert.throws(() => validateStageIR(stageIR), /attachment không hợp lệ/);
});

test('two grips meet both pose anchors and carry a child through each pose segment', async () => {
  const { document: { layers }, stageIR } = await compile(plan(beat('b1', {
    actors: [actor({ faceSteps: [{ atRatio: 0.5, pose: 'reach' }] })],
    props: [prop('tag', { attach: { prop: 'staff', point: 'right' } }),
      prop('staff', { flip: true, attach: { who: 'hero', points: ['hand', 'hand2'], grips: [0.2, 0.8] } })],
  })));
  const ids = [layerId(0, 'b0-prop1'), layerId(24, 'b0-prop1-p1')];
  for (const [i, gripPositions] of [[[680, 720], [920, 840]], [[740, 780], [890, 600]]].entries()) {
    const frame = 24 * i;
    assert.deepEqual([80, 320].map(x => pointOnLayer(layers, ids[i], frame, x, 20)), gripPositions);
  }
  const tag = stageIR.cuts[0].attachments.filter(a => a.parentProp === 'staff');
  assert.deepEqual(tag.map(a => [a.parentLayerId, a.segment.from, a.segment.to]), [[ids[0], 0, 24], [ids[1], 24, 48]]);
  const staff = stageIR.cuts[0].attachments.filter(a => !a.parentProp);
  assert.deepEqual(staff[1].segment.anchors, [{ point: 'hand', x: 740, y: 780, estimated: false }, { point: 'hand2', x: 890, y: 600, estimated: false }]);
  staff[1].segment.anchors[1].point = 'hand';
  assert.throws(() => validateStageIR(stageIR), /attachment không hợp lệ/);
});

test('rejects ambiguous attachments, missing prop parents, and cycles', async () => {
  const input = (...props) => plan(beat('b1', { props }));
  assert.throws(() => validatePlan(input(prop('staff', { attach: { who: 'hero', prop: 'tag', point: 'head' } }))), /đúng một trong who hoặc prop/);
  assert.throws(() => validatePlan(input(prop('staff', { attach: { who: 'hero', points: ['hand', 'hand'] } }))), /hai điểm neo khác nhau/);
  await assert.rejects(compile(input(prop('staff', { attach: { prop: 'tag', point: 'top' } }))), /không tìm thấy đạo cụ cha "tag"/);
  await assert.rejects(compile(input(prop('staff', { attach: { prop: 'tag', point: 'top' } }),
    prop('tag', { attach: { prop: 'staff', point: 'right' } }))), /vòng lặp attach.prop/);
});

test('coverage groups estimate warnings and retains separate counts per scene', () => {
  const message = 'beat b1: điểm "head" của fixture/hero/reach dùng vị trí ước lượng — nên hiệu chỉnh trong pose-anchors.json';
  const result = estimatedAnchorCoverage([{ scene: 'S01', warnings: [message, message, 'other warning'] }, { scene: 'S02', warnings: [message] }]);
  assert.deepEqual(result, { combinations: 1, warnings: 3, scenes: 2,
    rows: [{ asset: 'fixture/hero', pose: 'reach', point: 'head', count: 3, scenes: { S01: 2, S02: 1 } }] });
});
