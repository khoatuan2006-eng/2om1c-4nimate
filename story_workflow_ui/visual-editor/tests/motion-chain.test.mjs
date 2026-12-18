import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { fakeSelections } from '../compiler-snapshot.mjs';
import { applyActorMotion, motionChainSpans } from '../scene-compiler/motions.mjs';
import { buildScene, MOTION_PRESETS, PLAN_VERSION, validatePlan } from '../scene-plan.mjs';

const catalog = [
  { id: 'fixture/set', name: 'fixture/set', type: 'backgrounds', canvas: [1920, 1080], groups: {
    layers: [{ id: 'fixture/set/stage', name: 'stage', bbox: [0, 0, 1920, 1080], width: 1920, height: 1080 }],
  } },
  { id: 'fixture/actor', name: 'fixture/actor', type: 'characters', canvas: [360, 600], groups: {
    poses: [{ id: 'fixture/actor/stand', name: 'stand', bbox: [0, 0, 360, 600], width: 360, height: 600 }],
  } },
];
const actor = motion => ({ who: 'hero', pose: 'stand', at: 700, height: 600, motion });
const plan = motion => ({
  version: PLAN_VERSION, id: 'motion-chain', location: { asset: 'fixture/set' },
  cast: { hero: { asset: 'fixture/actor' } }, lockedStage: true, persistStage: true,
  beats: [{ id: 'b1', quote: 'Fixture', frames: 48, actors: [actor(motion)] }],
});
const compile = input => buildScene(input, {
  catalog, registry: {}, includeStageIR: true, prepareSelections: requests => fakeSelections(requests, catalog),
});
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const compiledDigest = ({ source: { scenePlan, ...source }, ...output }) => digest({ source, ...output });

for (const type of MOTION_PRESETS) {
  test(`${type}: singleton matches scalar motion and chain keys stay in the scheduled step`, async () => {
    for (const motion of [type, { type, at: 7, frames: 22 }]) {
      const scalar = await compile(plan(motion));
      const chain = await compile(plan([motion]));
      assert.equal(compiledDigest(chain), compiledDigest(scalar));
      assert.deepEqual(chain.source.scenePlan.plan.beats[0].actors[0].motion, [motion]);
    }

    // With inert steps on both sides, only the middle preset can produce keys after its start.
    const cutStart = 100, cutFrames = 96;
    const motion = [{ type: 'none', frames: 6 }, { type }, { type: 'none', at: 54 }];
    const [, span] = motionChainSpans(motion, cutFrames, cutStart);
    const layer = { base: { x: 520, y: 360 } };
    applyActorMotion(layer, motion, cutStart, cutStart + cutFrames, false, 700);
    const keys = Object.values(layer.keys ?? {}).flat().filter(key => key.frame >= span.from);
    assert.equal(span.from, 106);
    assert.ok(span.to <= 154);
    if (type === 'none') assert.equal(keys.length, 0);
    else {
      assert.ok(keys.length > 0);
      assert.ok(Math.max(...keys.map(key => key.frame)) < span.to);
    }
  });
}

test('walk, stop and nod share the previous endpoint and keep it in the next cut', async () => {
  const input = plan([{ type: 'walk-in-left', frames: 20, toX: 920 }, { type: 'stop' }, { type: 'nod', at: 30 }]);
  input.beats[0].frames = 51;
  input.beats.push({ id: 'b2', quote: 'Fixture', frames: 24, actors: [{ ...actor('none'), at: 'keep' }] });
  const result = await compile(input);
  const layer = result.document.layers['motion-chain/shot-0/op-b0-hero'];
  // Layer positions are measured from the sprite origin, 180 px left of its stage anchor.
  assert.deepEqual(layer.keys.x.map(({ frame, value }) => [frame, value]), [[0, 520], [19, 740], [20, 740]]);
  assert.deepEqual(layer.keys.y.filter(k => k.frame >= 30).map(({ frame, value }) => [frame, value]), [
    [30, 360], [35, 370], [40, 360], [45, 370], [50, 360],
  ]);
  assert.equal(result.stageIR.cuts[1].actors[0].x, 920);
});

test('nod in the middle completes both dips before the next step', async () => {
  const result = await compile(plan([{ type: 'stop', frames: 8 }, { type: 'nod' }, { type: 'stop' }]));
  const { keys } = result.document.layers['motion-chain/shot-0/op-b0-hero'];
  assert.deepEqual(keys.y.map(({ frame, value }) => [frame, value]), [
    [0, 360], [8, 360], [13, 370], [18, 360], [23, 370], [28, 360],
  ]);
  assert.deepEqual(keys.x.map(({ frame, value }) => [frame, value]), [[0, 520], [29, 520]]);
});

test('drop-in reserves the full descent and settle before the next step', async () => {
  const result = await compile(plan([{ type: 'drop-in' }, { type: 'stop' }]));
  const { keys } = result.document.layers['motion-chain/shot-0/op-b0-hero'];
  assert.deepEqual(keys.y.map(({ frame, value }) => [frame, value]), [[0, -520], [12, 380], [17, 360]]);
  assert.equal(keys.x.at(-1).frame, 18);
});

test('unsized looping presets and holds fill the next explicit start or the end of the cut', () => {
  for (const type of ['tremble', 'bob', 'breathe', 'float', 'stop', 'none']) {
    const hold = { type }, first = { type: 'none', frames: 6 };
    assert.equal(motionChainSpans([first, hold, { type: 'stop', at: 37 }], 68)[1].to, 37, type);
    assert.equal(motionChainSpans([first, hold], 68)[1].to, 68, type);
    assert.equal(motionChainSpans([first, { type, frames: 11 }], 68)[1].to, 17, type);
  }
});

test('an entry preset in a later step starts where the previous step ends', async () => {
  const result = await compile(plan([{ type: 'dash-right', frames: 12, distance: 100 }, { type: 'walk-in-left', frames: 20 }]));
  const layer = result.document.layers['motion-chain/shot-0/op-b0-hero'];
  assert.deepEqual(layer.keys.x.map(({ frame, value }) => [frame, value]), [[0, 520], [11, 620], [12, 620], [31, 960]]);
});

for (const [name, motion, message] of [
  ['empty array', [], 'actor "hero".motion cần ít nhất 1 bước'],
  ['unknown type', [{ type: 'teleport' }], 'actor "hero".motion[0]: type "teleport" không hợp lệ'],
  ['overlap', [{ type: 'walk-in-left', frames: 20 }, { type: 'nod', at: 19 }], 'actor "hero".motion[1]: thời gian chồng lên bước trước (frame 19 < 20)'],
  ['overrun', [{ type: 'walk-in-left', frames: 32 }, { type: 'nod', frames: 17 }], 'actor "hero".motion[1]: bước kết thúc ở frame 49, vượt 48 frame của cut'],
]) {
  test(`motion validation: ${name}`, () => {
    assert.throws(() => validatePlan(plan(motion)), { message: `Kế hoạch cảnh: beat b1: ${message}` });
  });
}

test('motion validation uses the resolved cut length, including ratio rounding', () => {
  const input = plan('none');
  delete input.beats[0].actors;
  input.beats[0].cuts = [
    { ratio: 1, actors: [actor([{ type: 'walk-in-left', frames: 17 }])] },
    { ratio: 2, actors: [actor([{ type: 'walk-in-left', frames: 17 }])] },
  ];
  assert.throws(() => validatePlan(input), {
    message: 'Kế hoạch cảnh: beat b1.cuts[0]: actor "hero".motion[0]: bước kết thúc ở frame 17, vượt 16 frame của cut',
  });
  input.beats[0].cuts[0].actors[0].motion[0].frames = 16;
  assert.doesNotThrow(() => validatePlan(input));
});
