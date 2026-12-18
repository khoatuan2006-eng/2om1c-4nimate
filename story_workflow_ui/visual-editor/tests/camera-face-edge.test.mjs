import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeSelections } from '../compiler-snapshot.mjs';
import { cameraFaceEdgeActors, cameraFaceEdgeDiagnostics, cameraFaceSamples, partialFaces } from '../scene-compiler/camera-framing.mjs';
import { faceEdgeOverrideWarnings, faceEdgeScaleFloor, solveFaceEdgeTracks } from '../scene-compiler/camera-face-solver.mjs';
import { CAMERA_JUMP_PX } from '../scene-compiler/camera.mjs';
import { buildScene } from '../scene-plan.mjs';

const item = (name, bbox) => ({ id: name, name, bbox, width: bbox[2] - bbox[0], height: bbox[3] - bbox[1] });
const catalog = [
  { id: 'stage', name: 'stage', type: 'backgrounds', canvas: [1920, 1080], groups: { layers: [item('wall', [0, 0, 1920, 1080])] } },
  { id: 'cast', name: 'cast', type: 'characters', canvas: [300, 640], groups: {
    poses: [item('stand', [0, 0, 300, 640])], faces: [item('calm', [110, 60, 190, 115])],
  } },
];
const options = { catalog, registry: {}, includeStageIR: true, prepareSelections: requests => fakeSelections(requests, catalog) };
const actor = (who, at) => ({ who, at, pose: 'stand', face: 'calm', height: 640, flip: false });
const beat = (id, shot, actors) => ({ id, quote: 'Fixture', frames: 36, shot, focus: 'focus', actors });
const scenario = beats => ({ version: 2, id: 'face-edge', location: { asset: 'stage' }, lockedStage: true,
  cast: { focus: { asset: 'cast' }, guest: { asset: 'cast' } }, beats });

test('Continuity and depth include a cropped bystander without moving either actor or exceeding C2', async () => {
  const cast = [actor('focus', 854), actor('guest', 300)];
  const plan = scenario([beat('b1', 'medium', cast), beat('b2', 'close', cast), beat('b3', 'medium', cast)]);
  const before = await buildScene(plan, options);
  // plain lockedStage keeps the eye trace across the cut (C2), which on this blocking also keeps the guest's face whole;
  // the continuity/depth solvers start from the raw framing, which crops it
  assert.deepEqual([...partialFaces(cameraFaceSamples(plan, before)[1])], []);
  for (const stage of [{ continuity: 'episode' }, { placement: 'depth' }]) {
    const flagged = { ...plan, stage };
    const after = await buildScene(flagged, options);
    const face = cameraFaceSamples(flagged, after)[1];
    assert.equal(partialFaces(face).size, 0);
    assert.equal(Math.floor(Math.min(...face.faces.filter(mark => mark.who === 'guest').map(mark => mark.full.left))), 8);
    assert.deepEqual(after.stageIR.cuts[1].actors, before.stageIR.cuts[1].actors);
    assert.equal(after.stageIR.cuts[1].camera.a.scale, before.stageIR.cuts[1].camera.a.scale);
    const spans = after.stageIR.cuts.map(cut => cut.camera);
    for (const i of [1, 2]) assert.ok(Math.abs(spans[i - 1].b.x - spans[i].a.x) <= CAMERA_JUMP_PX);
    assert.equal(after.warnings.filter(s => s.includes('FACE_EDGE_CUT')).length, 0);
  }
  assert.equal(before.warnings.filter(s => s.includes('FACE_EDGE_CUT')).length, 0);
});

test('A camera move that cannot fit the C2 budget preserves the crop and emits one warning', async () => {
  const cast = [actor('focus', 1300), actor('guest', 746)];
  const plan = scenario([beat('b1', 'wide', cast), beat('b2', 'close', cast)]);
  const before = await buildScene(plan, options);
  const after = await buildScene({ ...plan, stage: { continuity: 'episode' } }, options);
  assert.deepEqual([...partialFaces(cameraFaceSamples({ ...plan, stage: { continuity: 'episode' } }, after)[1])], ['guest'], 'the raw framing is kept, crop and all');
  assert.equal(after.stageIR.cuts[1].camera.a.scale, before.stageIR.cuts[1].camera.a.scale);
  assert.deepEqual(after.warnings.filter(s => s.includes('FACE_EDGE_CUT')), [
    '[CRITIC:FACE_EDGE_CUT] b2: mặt "guest" nằm một phần ở mép khung. Giữ khung vì chưa có vị trí thỏa bố cục và C2.',
  ]);
  assert.deepEqual(after.stageIR.diagnostics, [{
    code: 'FACE_EDGE_CUT', severity: 'warning', reason: 'NO_LEGAL_FRAMING', keptOriginal: true, scene: 'face-edge',
    cut: 'b2', beatId: 'b2', cutIndex: 0, who: 'guest', subject: false, firstFrame: 36, lastFrame: 71,
  }]);
});

test('Grammar removes the cropped bystander and still joins within the shot budget when feasible', async () => {
  const cast = [actor('focus', 1300), actor('guest', 746)];
  const plan = scenario([beat('b1', 'wide', cast), beat('b2', 'close', cast), beat('b3', 'medium', cast)]);
  const before = await buildScene(plan, options);
  const flagged = { ...plan, stage: { camera: 'grammar' } };
  const after = await buildScene(flagged, options);
  const samples = cameraFaceSamples(flagged, after);
  assert.deepEqual([...partialFaces(cameraFaceSamples(plan, before)[1])], [], 'plain lockedStage: the eye trace (C2) already keeps this face whole');
  assert.equal(samples.flatMap(cut => [...partialFaces(cut)]).length, 0);
  assert.equal(Math.round(samples[1].faces.find(face => face.who === 'guest').full.left), 321);
  assert.deepEqual(samples[1].actors, before.stageIR.cuts[1].actors);
  assert.equal(Math.round(samples[1].camera.a.x - samples[0].camera.b.x), 112);
  assert.deepEqual(after.warnings.filter(warning => warning.includes('FACE_EDGE')), []);
});

test('A face-edge correction reports the exact C2 overage for a genuine camera join', () => {
  const cut = (label, from, x, props = {}) => ({ label, from, shot: 'close', locked: true,
    intent: { background: 'bg', focus: 'focus', ...props }, camera: { a: { x }, b: { x } } });
  const before = [cut('b1', 0, 0), cut('b2', 36, 120)];
  const corrected = [before[0], cut('b2', 36, 176.5)];
  const corrections = new Map([[36, [{ frame: 36, x: 176.5 }]]]);
  assert.deepEqual(faceEdgeOverrideWarnings(before, corrected, corrections), [
    '[CAMERA:FACE_EDGE_C2] b1 → b2: 176.5 px, vượt 56.5 px (ngưỡng 120 px) để giữ trọn mặt ở mép.',
  ]);
  assert.deepEqual(faceEdgeOverrideWarnings(before, corrected, new Map()), []);
  assert.deepEqual(faceEdgeOverrideWarnings([before[0], cut('b2', 36, 120, { focus: 'guest' })], corrected, corrections), []);
});

function frameWithFaces(scale, marks) {
  const faces = marks.map(([who, subject, left, right]) => {
    const worldFull = { left, right, top: 400, bottom: 480 };
    const full = { left: 960 + (left - 960) * scale, right: 960 + (right - 960) * scale,
      top: 540 - 140 * scale, bottom: 540 - 60 * scale };
    return { who, subject, frame: 36, depth: 1, full, core: full, worldFull, worldCore: worldFull };
  });
  return { label: 'b2', beatId: 'b2', cutIndex: 0, shot: 'close', from: 36, to: 37, locked: false, faces,
    track: { enabled: true, base: { x: 0, y: 0, scale }, keys: { x: [], y: [], scale: [] } } };
}

test('Face-edge chooses the pan that ejects a bystander while keeping the authored zoom', () => {
  const cut = frameWithFaces(1.5, [['focus', true, 870, 950], ['guest', false, 1570, 1640]]);
  const fixed = solveFaceEdgeTracks([cut], cameraFaceEdgeActors).get(36);
  assert.deepEqual(fixed, [{ frame: 36, x: -53, y: 0, scale: 1.5, easing: 'linear' }]);
});

test('A pull-out stays in the close band, and an impossible close keeps its framing with a diagnostic', () => {
  const cut = frameWithFaces(1.6, [['left', true, 340, 420], ['right', true, 1520, 1580]]);
  const fixed = solveFaceEdgeTracks([cut], cameraFaceEdgeActors).get(36);
  assert.deepEqual(fixed, [{ frame: 36, x: 0, y: 0, scale: 1.536, easing: 'linear' }]);
  assert.equal(faceEdgeScaleFloor('close'), 825 / 900);
  assert.equal(faceEdgeScaleFloor('medium'), 0.85);
  assert.equal(faceEdgeScaleFloor('wide'), 1);
  const impossible = frameWithFaces(1.6, [['focus', true, 285, 1635]]);
  assert.equal(solveFaceEdgeTracks([impossible], cameraFaceEdgeActors).size, 0);
  assert.deepEqual(cameraFaceEdgeDiagnostics('demo', [impossible], true), [{
    code: 'FACE_EDGE_CUT', severity: 'warning', reason: 'NO_LEGAL_FRAMING', keptOriginal: true, scene: 'demo',
    cut: 'b2', beatId: 'b2', cutIndex: 0, who: 'focus', subject: true, firstFrame: 36, lastFrame: 36,
  }]);
});
