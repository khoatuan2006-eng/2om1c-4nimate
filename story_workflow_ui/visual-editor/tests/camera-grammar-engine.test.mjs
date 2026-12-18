import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeSelections } from '../compiler-snapshot.mjs';
import { valueAt } from '../model.mjs';
import { compilePlan, resolvePlan, validatePlan } from '../scene-plan.mjs';
import { createCutCache } from '../scene-compiler/incremental.mjs';
import { cameraEditReason, cameraShakeWindows, groupCameraShakeWindows, limitGrammarCameraCut,
  MAX_CAMERA_GRAMMAR_SHAKE_PX, segmentCameraKeys } from '../scene-compiler/camera.mjs';

const sprite = (id, type, group, width, height) => ({ id, name: id, type, canvas: [width, height], groups: {
  [group]: [{ id: id + '-media', name: 'Art', width, height, bbox: [0, 0, width, height] }],
} });

test('A locked edit above the C2 budget settles toward the usual close framing only with the flag', async () => {
  const catalog = [sprite('room', 'backgrounds', 'layers', 1920, 1080), sprite('person', 'characters', 'poses', 240, 640)];
  const actor = { who: 'lead', at: 450, pose: 'Art', height: 640 };
  const plan = { version: 2, id: 'frames', location: { asset: 'room' }, cast: { lead: { asset: 'person' } }, lockedStage: true,
    beats: ['wide', 'close'].map((shot, i) => ({ id: 'b' + i, quote: 'Test', frames: 36, shot, actors: [actor], focus: 'lead' })) };
  const resolved = resolvePlan(plan, catalog);
  const selection = await fakeSelections(resolved.requests, catalog);
  const get = (input, cutCache) => compilePlan(input, resolved, selection, { includeStageIR: true, registry: {}, cutCache }).stageIR.cuts[1];
  const before = get(plan);
  const grammarPlan = { ...plan, stage: { camera: 'grammar' } };
  assert.doesNotThrow(() => resolvePlan(grammarPlan, catalog));
  assert.throws(() => validatePlan({ ...plan, stage: { camera: 'auto' } }), /stage\.camera phải là "grammar"/);
  const cache = createCutCache();
  const after = get(grammarPlan, cache);
  // plain lockedStage keeps the eye trace (C2): the lead lands 225px from where the wide showed them, not on the raw -630
  assert.equal(before.camera.a.x, -560);
  assert.equal(after.camera.a.x, -250);
  assert.deepEqual(after.actors, before.actors);
  assert.equal(after.camera.b.x, -630, 'grammar settles on the usual close framing');
  assert.deepEqual(after.camera.midKeys.map(({ frame, x }) => [frame, x]), [[48, -630]]);
  const intentional = { ...plan, stage: { camera: 'grammar' }, beats: [plan.beats[0], { ...plan.beats[1], cutTransition: 'dissolve' }] };
  assert.equal(get(intentional).camera.a.x, -630);
  const changedPrevious = { ...grammarPlan, beats: [{ ...plan.beats[0], camera: 'drift' }, plan.beats[1]] };
  assert.equal(get(changedPrevious, cache).camera.a.x, -232);
  assert.deepEqual(get(changedPrevious, cache), get(changedPrevious));
});

test('A pull-out preserves 120 px on the same shot while adding just enough temporary overscan', () => {
  const key = { x: 0, y: 0, scale: 1 };
  const span = { from: 20, endFrame: 40, a: key, b: key, midKeys: [] };
  const limited = limitGrammarCameraCut(span, { x: -600, y: 0, scale: 1.8 }, true);
  assert.deepEqual(limited.a, { x: -480, y: 0, scale: 1.5 });
  assert.deepEqual(limited.midKeys, [{ ...key, frame: 32, easing: 'smooth' }]);
  assert.equal(cameraEditReason({ background: 'bg', focus: 'a' }, { background: 'bg', focus: 'b' }), 'subject');
  assert.equal(cameraEditReason({ background: 'bg', focus: ['a', 'b'] }, { background: 'bg', focus: 'b' }), null);
  assert.equal(cameraEditReason({ background: 'bg', focus: 'a', visibleFaces: ['a'] }, { background: 'bg', focus: ['a', 'b'] }), 'reveal');
  assert.equal(cameraEditReason({ background: 'bg' }, { background: 'bg', focusProp: 'sign' }), 'insert');
  assert.equal(limitGrammarCameraCut(span, { x: -780 }, false, 0, [{ x: 1770, h: 640 }]), span);
});

test('Camera shake, hitstop and impact across a cut use one envelope capped at 24 px', () => {
  const first = cameraShakeWindows({ frames: 18, cameraShake: { at: 3, frames: 14, intensity: 80 }, hitstop: { atRatio: 0.25, frames: 3, shake: 50 }, impact: true }, 0, 17);
  const second = cameraShakeWindows({ frames: 18, cameraShake: { at: 0, frames: 8, intensity: 40 }, impactFrame: true }, 18, 35);
  assert.deepEqual(first.map(w => [w.from, w.to, w.amp]), [[3, 17, 80], [8, 17, 50], [0, 10, 10]]);
  assert.deepEqual(groupCameraShakeWindows([...first, ...second]).map(group => [group.from, group.to, group.windows.length]), [[0, 26, 5]]);
  const rest = { x: 0, y: 0, scale: 1.2 };
  const keys = segmentCameraKeys({ camSpans: [{ from: 0, endFrame: 17, a: rest, b: rest, midKeys: [], shakeWindows: first },
    { from: 18, endFrame: 35, a: rest, b: rest, midKeys: [], shakeWindows: second }] });
  const get = frame => valueAt({ base: rest, keys }, frame);
  const max = Math.max(...Array.from({ length: 36 }, (_, frame) => Math.hypot(get(frame).x, get(frame).y)));
  assert.ok(max > 23 && max <= MAX_CAMERA_GRAMMAR_SHAKE_PX + 0.001);
  for (const frame of [0, 17, 18, 26, 35]) assert.deepEqual([get(frame).x, get(frame).y, get(frame).scale], [0, 0, 1.2]);
});

test('Grammar keeps the hitstop freeze and flash while routing its shake to the camera', async () => {
  const catalog = [sprite('room', 'backgrounds', 'layers', 1920, 1080)];
  const plan = { version: 2, id: 'hit', location: { asset: 'room' }, cast: {},
    beats: [{ id: 'b1', quote: 'Test', frames: 30, hitstop: { frames: 4, shake: 20 } }] };
  const run = async input => {
    const resolved = resolvePlan(input, catalog);
    return compilePlan(input, resolved, await fakeSelections(resolved.requests, catalog), { registry: {} });
  };
  const old = await run(plan), revised = await run({ ...plan, stage: { camera: 'grammar' } });
  assert.equal(old.source.effects[0].shake, 20);
  assert.deepEqual(revised.source.effects[0], { ...old.source.effects[0], shake: 0 });
  const camera = Object.values(revised.document.layers).find(layer => layer.camera).camera;
  assert.ok(camera.keys.x.some(key => Math.abs(key.value) >= 8));
});
