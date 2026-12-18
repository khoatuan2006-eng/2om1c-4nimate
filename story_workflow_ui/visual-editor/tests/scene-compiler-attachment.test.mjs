import assert from 'node:assert/strict';
import test from 'node:test';
import { buildScene } from '../scene-plan.mjs';
import { digest, fakeSelections } from '../compiler-snapshot.mjs';
import { valueAt } from '../model.mjs';
import { createCutCache } from '../scene-compiler/incremental.mjs';
import { validateStageIR } from '../scene-compiler/stage-ir.mjs';

const asset = (id, type, group, canvas, items) => ({
  id, name: id, type, canvas,
  groups: {
    [group]: items.map(([name, bbox]) => ({
      id: `${id}/${name}`, name, bbox, width: bbox[2] - bbox[0], height: bbox[3] - bbox[1],
    })),
  },
});
const catalog = [
  asset('fixture/p11-set', 'backgrounds', 'layers', [1920, 1080], [['stage', [0, 0, 1920, 1080]]]),
  asset('fixture/p11-actor', 'characters', 'poses', [400, 600], [
    ['rest', [0, 0, 400, 600]], ['reach', [200, 0, 400, 600]],
  ]),
  asset('fixture/p11-prop', 'props', 'props', [80, 100], [['token', [0, 0, 80, 100]]]),
];
const anchors = { 'fixture/p11-actor': { rest: { head: [0.2, 0.7] }, reach: { head: [-0.1, 0.8] } } };
const restOnly = { 'fixture/p11-actor': { rest: anchors['fixture/p11-actor'].rest } };
const reach = { atRatio: 0.5, pose: 'reach' };

function compile({ faceSteps, poseAnchors = anchors, includeStageIR = true, cutCache } = {}) {
  return buildScene({
    version: 2, id: 'attachment-pose', location: { asset: 'fixture/p11-set' },
    cast: { hero: { asset: 'fixture/p11-actor' } }, lockedStage: true,
    beats: [{
      id: 'b1', quote: 'Attachment fixture', frames: 48,
      actors: [{ who: 'hero', at: 800, pose: 'rest', height: 600, flip: true, ...(faceSteps ? { faceSteps } : {}) }],
      props: [{ id: 'token', prop: 'fixture/p11-prop', height: 40, attach: { who: 'hero', point: 'head', dx: 12, dy: -8 } }],
    }],
  }, { catalog, registry: {}, prepareSelections: requests => fakeSelections(requests, catalog), includeStageIR, poseAnchors, cutCache });
}

const layerId = (from, name) => `attachment-pose/shot-${from}/op-${name}`;
const childLayers = ({ document }) => Object.entries(document.layers).flatMap(([id, layer]) => layer.parentId?.includes('/op-b0-hero')
  ? [[id, layer.parentId, layer.asset.from, layer.asset.to, layer.base.x, layer.base.y, layer.base.scale, valueAt(layer, layer.asset.from).opacity]]
  : []);
const segment = (from, to, pose, x, y, estimated, placementX, placementY) => ({
  from, to, pose, point: 'head', x, y, estimated, placement: { x: placementX, y: placementY },
});

test('Attachment places each child from the anchor and sprite centre of its own pose', async () => {
  const out = await compile({ faceSteps: [reach] });
  assert.equal(out.stageIR.version, 3);
  const [cut] = out.stageIR.cuts;
  assert.deepEqual(cut.actors[0].pieces.map(p => [p.from, p.to, p.pose, p.x]), [[0, 24, 'rest', 900], [24, 48, 'reach', 800]]);
  assert.deepEqual(cut.attachments, [
    { layerId: layerId(0, 'b0-prop0'), parentLayerId: layerId(0, 'b0-hero'), segment: segment(0, 24, 'rest', 780, 540, false, 768, 552) },
    { layerId: layerId(24, 'b0-prop0-p1'), parentLayerId: layerId(24, 'b0-hero-f1'), segment: segment(24, 48, 'reach', 860, 480, false, 848, 492) },
  ]);
  assert.deepEqual(childLayers(out), [
    [layerId(0, 'b0-prop0'), layerId(0, 'b0-hero'), 0, 24, 728, 482, 0.4, 1],
    [layerId(24, 'b0-prop0-p1'), layerId(24, 'b0-hero-f1'), 24, 48, 808, 422, 0.4, 1],
  ]);
  assert.deepEqual(out.warnings, []);
  const malformed = structuredClone(out.stageIR);
  malformed.cuts[0].attachments[1].segment.from = 25;
  assert.throws(() => validateStageIR(malformed), /attachment/);
});

test('Attachment estimates only the missing pose and warns once for repeated pieces of that pose', async () => {
  const out = await compile({
    poseAnchors: restOnly,
    faceSteps: [{ atRatio: 1 / 3, pose: 'reach' }, { atRatio: 2 / 3, pose: 'reach' }],
  });
  assert.deepEqual(out.stageIR.cuts[0].attachments.map(a => a.segment), [
    segment(0, 16, 'rest', 780, 540, false, 768, 552),
    segment(16, 32, 'reach', 800, 420, true, 788, 432),
    segment(32, 48, 'reach', 800, 420, true, 788, 432),
  ]);
  assert.deepEqual(childLayers(out), [
    [layerId(0, 'b0-prop0'), layerId(0, 'b0-hero'), 0, 16, 728, 482, 0.4, 1],
    [layerId(16, 'b0-prop0-p1'), layerId(16, 'b0-hero-f1'), 16, 32, 748, 362, 0.4, 1],
    [layerId(32, 'b0-prop0-p2'), layerId(32, 'b0-hero-f2'), 32, 48, 748, 362, 0.4, 1],
  ]);
  assert.deepEqual(out.warnings, [
    'beat b1: điểm "head" của fixture/p11-actor/reach dùng vị trí ước lượng — nên hiệu chỉnh trong pose-anchors.json',
  ]);
});

test('Attachment single pose preserves its pre-change compiled output', async () => {
  const out = await compile({ poseAnchors: {}, includeStageIR: false });
  assert.deepEqual(childLayers(out), [
    [layerId(0, 'b0-prop0'), layerId(0, 'b0-hero'), 0, 48, 748, 362, 0.4, 1],
  ]);
  assert.equal(digest(out), '98bb2f1179825c4286829ee1e7bf6548e16fd6526b1711cf3d49e16b7e9792e9');
});

test('Attachment cache replays segments and invalidates a cut when calibration changes', async () => {
  const cutCache = createCutCache();
  const cold = await compile({ faceSteps: [reach], cutCache });
  const warm = await compile({ faceSteps: [reach], cutCache });
  assert.deepEqual(cold.incremental, { compiledCuts: 1, reusedCuts: 0 });
  assert.deepEqual(warm.incremental, { compiledCuts: 0, reusedCuts: 1 });
  assert.deepEqual(warm.stageIR, cold.stageIR);
  const revised = await compile({ faceSteps: [reach], poseAnchors: restOnly, cutCache });
  assert.deepEqual(revised.incremental, { compiledCuts: 1, reusedCuts: 0 });
  assert.deepEqual(revised.stageIR.cuts[0].attachments[1].segment, segment(24, 48, 'reach', 800, 420, true, 788, 432));
});
