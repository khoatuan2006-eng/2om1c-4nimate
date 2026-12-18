import assert from 'node:assert/strict';
import test from 'node:test';
import { buildScene } from '../scene-plan.mjs';
import { fakeSelections } from '../compiler-snapshot.mjs';
import { CAMERA_DRIFT_SAME_SHOT_PX, CAMERA_JUMP_PX } from '../scene-compiler/camera.mjs';
import { FACE_CUT_MIN, faceCutShare, faceOnScreen } from '../pipeline/draft-review.mjs';

const asset = (id, type, group, canvas, items) => ({
  id, name: id, type, canvas,
  groups: {
    [group]: items.map(([name, bbox]) => ({
      id: `${id}/${name}`, name, bbox, width: bbox[2] - bbox[0], height: bbox[3] - bbox[1],
    })),
  },
});
const catalog = [
  asset('fixture/set', 'backgrounds', 'layers', [1920, 1080], [['stage', [0, 0, 1920, 1080]]]),
  asset('fixture/actor', 'characters', 'poses', [360, 600], [
    ['stand', [0, 0, 360, 600]], ['slim', [120, 0, 240, 600]],
  ]),
  asset('fixture/counter', 'props', 'props', [1200, 300], [['counter', [0, 0, 1200, 300]]]),
  asset('fixture/screen', 'props', 'props', [200, 300], [['screen', [0, 0, 200, 300]]]),
];
const actor = (who, at, fields) => ({ who, at, pose: 'stand', height: 600, ...fields });
const beat = (id, fields) => ({ id, quote: 'Fixture', frames: 48, ...fields });

function compile(id, aliases, beats) {
  return buildScene({
    version: 2, id, location: { asset: 'fixture/set' },
    cast: Object.fromEntries(aliases.map(who => [who, { asset: 'fixture/actor' }])),
    lockedStage: true, persistStage: true, stageContinuity: true, beats,
  }, { catalog, registry: {}, prepareSelections: requests => fakeSelections(requests, catalog), includeStageIR: true });
}

test('Stage continuity snapshot: real counter width, feet, under-counter gap and intentional clipping', async () => {
  const { stageIR, warnings, source } = await compile('continuity-counter', ['feet', 'gap', 'behind'], [
    beat('b1', {
      actors: [
        actor('feet', 420),
        actor('gap', 1400, { yOffset: -60 }),
        actor('behind', 900, { yOffset: -30, behindProp: { prop: 'counter', margin: 0 } }),
      ],
      props: [{ id: 'counter', prop: 'fixture/counter', at: 900, y: 960, height: 300, z: 500 }],
    }),
  ]);
  assert.deepEqual({
    props: stageIR.cuts[0].props,
    warnings,
    clipped: source.polish.filter(p => p.kind === 'actorClip').map(p => [p.layerId, p.clipBottomPct, p.from, p.to]),
    shadows: source.polish.filter(p => p.kind === 'contactShadow').map(p => p.layerId),
  }, {
    props: [{ id: 'counter', x: 900, y: 960, h: 300, z: 500, held: false, w: 1200 }],
    warnings: [
      'beat b1: đạo cụ "counter" (z 500) đè lên vùng chân của "feet" (z 120) đang đứng ngang/trước đạo cụ — hạ z đạo cụ xuống dưới lớp diễn viên (< 120), dời x, hoặc nếu người này phải đứng sau quầy thì lùi họ ra sau bằng yOffset âm',
      'beat b1: "gap" đứng sau đạo cụ "counter" (z 500 > 120) nhưng chân có thể lộ dưới gầm — thêm "behindProp": "counter" hoặc "clipBottom": 0.25',
    ],
    clipped: [['continuity-counter/shot-0/op-b0-behind', 45, 0, 48]],
    shadows: ['continuity-counter/shot-0/op-b0-feet', 'continuity-counter/shot-0/op-b0-gap'],
  });
});

test('Stage continuity snapshot: pose-specific actor and prop occlusion, deduplicated across cuts', async () => {
  const { stageIR, warnings } = await compile('continuity-occlusion', ['back', 'front'], [
    beat('b1', {
      actors: [
        actor('back', 700, { depth: 'mid', faceSteps: [{ atRatio: 0.5, pose: 'slim' }] }),
        actor('front', 830),
      ],
      props: [{ id: 'screen', prop: 'fixture/screen', at: 830, y: 650, height: 300, z: 500 }],
    }),
    beat('b2', { actors: [] }),
  ]);
  assert.deepEqual({
    marks: stageIR.cuts.map(cut => cut.actors.map(a => [a.who, a.x, a.z, a.pieces.map(p => [p.from, p.to, p.w])])),
    screen: stageIR.cuts.map(cut => cut.props.map(p => [p.id, p.x, p.w])),
    warnings,
  }, {
    marks: [
      [['back', 700, 110, [[0, 24, 360], [24, 48, 120]]], ['front', 830, 120, [[0, 48, 360]]]],
      [['back', 700, 110, [[48, 96, 120]]], ['front', 830, 120, [[48, 96, 360]]]],
    ],
    screen: [[['screen', 830, 200]], [['screen', 830, 200]]],
    warnings: [
      'beat b1: [bbox] "front" che 92% khung sprite của "back" (66000 px²)',
      'beat b1: [bbox] "screen" che 40% nửa trên khung sprite của "back" (43500 px²)',
      'beat b1: [bbox] "screen" che 54% nửa trên khung sprite của "front" (58000 px²)',
    ],
  });
});

test('Stage continuity snapshot: camera limits changes of shot size and same-size cuts separately', async () => {
  const { stageIR, document } = await compile('continuity-camera', ['left', 'right'], [
    beat('b1', { shot: 'wide', actors: [actor('left', 320), actor('right', 1600)] }),
    beat('b2', { shot: 'medium', focus: 'left' }),
    beat('b3', { shot: 'medium', focus: 'right' }),
    beat('b4', { shot: 'medium', focus: 'right', camera: 'drift' }),
  ]);
  const displacement = (prev, next) => {
    const zoom = Math.abs(next.scale - prev.scale);
    return Math.max(Math.abs(next.x - prev.x) + 960 * zoom, Math.abs(next.y - prev.y) + 540 * zoom);
  };
  const cameras = stageIR.cuts.map(cut => cut.camera);
  const cameraKeys = document.layers['continuity-camera/shot-0/op-bg'].camera.keys;
  const jumps = cameras.slice(1).map((camera, i) => Math.round(displacement(cameras[i].b, camera.a)));
  assert.deepEqual({
    jumps,
    settleFrames: cameras.map(camera => camera.midKeys.map(key => key.frame)),
    xKeys: cameraKeys.x.map(key => [key.frame, Math.round(key.value)]),
    marks: stageIR.cuts.map(cut => cut.actors.map(a => a.x)),
  }, {
    jumps: [248, 444, 54],
    settleFrames: [[], [60], [108], []],
    xKeys: [[0, 0], [47, 0], [48, -124], [60, -403], [95, -403], [96, 41], [108, 403], [143, 403], [144, 430], [191, 471]],
    marks: [[320, 1600], [320, 1600], [320, 1600], [320, 1600]],
  });
  // a change of size stays inside the jump bound
  assert.ok(displacement(cameras[0].b, cameras[1].a) <= CAMERA_JUMP_PX);
  // a same-size cut on the same subject stays inside the drift bound
  assert.ok(displacement(cameras[2].b, cameras[3].a) <= CAMERA_DRIFT_SAME_SHOT_PX);
  // a same-size cut to "right" can't stay inside the drift bound and show him: the bound gives way, so "right" is in
  // frame from the first frame, at most a sliver past the edge (it used to start 118 px from "left"'s medium with "right" fully off the edge: C1)
  const right = stageIR.cuts[2].actors.find(a => a.who === 'right');
  assert.ok(faceCutShare(faceOnScreen(right, cameras[2].a)) < FACE_CUT_MIN);
});
