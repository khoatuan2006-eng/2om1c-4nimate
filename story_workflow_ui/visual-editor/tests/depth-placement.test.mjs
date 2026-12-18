import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeSelections } from '../compiler-snapshot.mjs';
import { valueAt } from '../model.mjs';
import { buildScene, PLAN_VERSION, validatePlan } from '../scene-plan.mjs';
import { DEFAULT_STAGE } from '../scene-compiler/constants.mjs';
import { resolveDepthPlacements } from '../scene-compiler/placement.mjs';

const asset = (id, type, group, width, height, name) => ({
  id, name: id, type, canvas: [width, height],
  groups: { [group]: [{ id: `${id}/${name}`, name, bbox: [0, 0, width, height], width, height }] },
});
const catalog = [
  asset('fixture/set', 'backgrounds', 'layers', 1920, 1080, 'set'),
  asset('fixture/person', 'characters', 'poses', 300, 600, 'stand'),
];
const person = (who, fields) => ({ who, pose: 'stand', height: 600, ...fields });
const beat = (id, actors) => ({ id, actors, quote: 'Fixture', frames: 48, shot: 'wide' });
const plan = (beats, depth = true) => ({
  version: PLAN_VERSION, id: 'depth-placement', location: { asset: 'fixture/set' },
  cast: Object.fromEntries(['a', 'b', 'c', 'd'].map(who => [who, { asset: 'fixture/person' }])),
  lockedStage: true, persistStage: true, beats, ...(depth ? { stage: { placement: 'depth' } } : {}),
});
const compile = (input, stage) => buildScene(input, {
  catalog, registry: {}, stage, includeStageIR: true, prepareSelections: requests => fakeSelections(requests, catalog),
});
const mark = ({ x, y, h, depth }) => [x, y, h, depth];
const actorLayer = out => out.document.layers['depth-placement/shot-0/op-b0-a'];

test('depth is opt-in and the far plane raises the feet and shrinks the same sprite', async () => {
  const actors = [person('a', { at: 640, depth: 'near' }), person('b', { at: 1480, depth: 'far' })];
  const before = await compile(plan([beat('b1', actors)], false));
  const after = await compile(plan([beat('b1', [actors[0], { ...actors[1], stageDepth: 1 }])]));
  assert.deepEqual(before.stageIR.cuts[0].actors.map(mark), [[640, 960, 600, 'near'], [1480, 960, 600, 'far']]);
  assert.deepEqual(after.stageIR.cuts[0].actors.map(mark), [[640, 960, 600, 'near'], [1480, 720, 372, 'far']]);
  assert.equal(after.stageIR.version, before.stageIR.version);
});

test('depth multiplies each original plan height and preserves the cast ratio through carry', async () => {
  const cast = stageDepth => [
    person('a', { at: 640, height: undefined, depth: 'mid', scale: 0.9, stageDepth }),
    person('b', { at: 1480, height: undefined, depth: 'mid', scale: 1.1, stageDepth }),
  ];
  const original = plan([beat('original', cast(undefined))], false);
  original.cast.a.scale = 0.82;
  original.cast.b.scale = 1.05;
  const on = { ...original, stage: { placement: 'depth' }, beats: [beat('mid', cast(0.5)), beat('far', cast(1)), beat('carry', [])] };
  const heights = cut => cut.actors.map(a => a.h);
  const [a, b] = heights((await compile(original)).stageIR.cuts[0]);
  const [mid, far, carry] = (await compile(on)).stageIR.cuts.map(heights);
  assert.deepEqual(mid, [Math.round(a * 0.82), Math.round(b * 0.82)]);
  assert.deepEqual(far, [Math.round(a * 0.62), Math.round(b * 0.62)]);
  assert.ok(far[0] < mid[0] && far[1] < mid[1]);
  assert.deepEqual(carry, far);
  for (const [ha, hb] of [mid, far, carry]) assert.ok(Math.abs((ha / hb) / (a / b) - 1) <= 0.02);
});

test('b34.1 keeps the dealer head in frame and caps any lift beyond the 54 px margin', () => {
  const camera = [{ x: 243, y: 46, scale: 1.9813 }];
  const dealer = {
    who: 'chu-ban-xuc-xac', index: 0, x: 1110, depth: 0.5, explicitDepth: true, fixedDepth: true,
    yOffset: -60, full: true, flat: true, enforceHead: true, widthRatio: 0.5,
    poses: [{ from: 0, to: 110, ratio: 0.5, offset: 0 }],
  };
  for (const [baseHeight, expectedY, expectedH] of [[535, 780, 439], [600, 810, 492]]) {
    const mark = resolveDepthPlacements([{ ...dealer, baseHeight, legacy: { h: baseHeight, y: 900, depth: 0.5 } }], DEFAULT_STAGE, camera).get(dealer.who);
    assert.deepEqual([mark.y, mark.h], [expectedY, expectedH]);
    const top = 540 + 1.9813 * (mark.y - mark.h - 540) - 46;
    assert.ok(top >= 54, `projected headroom: ${top}px`);
  }
});

test('a lone actor keeps the horizontal mark while an actual headroom violation is fixed', async () => {
  const room = await compile(plan([beat('b1', [person('a', { at: 960, look: 'right', height: 1000, yOffset: -200 })])]));
  const [actor] = room.stageIR.cuts[0].actors;
  assert.deepEqual(mark(actor), [960, 760, 706, 'near']);
  assert.equal(actor.y - actor.h, 54);
});

test('in a narrow stage the solver can give an unspecified actor more depth', async () => {
  const out = await compile(plan([beat('b1', [person('a', { at: 630, depth: 'near' }), person('b', { at: 650 })])]),
    { walkableX: [620, 700] });
  const [a, b] = out.stageIR.cuts[0].actors;
  assert.deepEqual(mark(a).slice(1), [960, 600, 'near']);
  assert.ok(b.x >= 620 && b.x <= 700);
  assert.ok(b.y < a.y && b.h < a.h);
});

test('a cut with safe standing marks stays identical after opting in', async () => {
  const beats = [beat('solo', [person('a', { at: 960, look: 'right' })]), beat('pair', [
    person('a', { at: 640, look: 'right' }), person('b', { at: 1280, depth: 'far' }),
  ])];
  const off = await compile(plan(beats, false)), on = await compile(plan(beats));
  assert.deepEqual(on.stageIR, off.stageIR);
  assert.deepEqual(on.document, off.document);
});

test('standing actors at the same depth reach the 160 px spacing without changing plane', async () => {
  const input = { ...plan([beat('pair', [
    person('a', { at: 820, depth: 'near' }), person('b', { at: 900, depth: 'near' }),
  ])]), stageContinuity: true };
  const { stageIR } = await compile(input);
  const [left, right] = stageIR.cuts[0].actors;
  assert.equal(right.x - left.x, 160);
  assert.deepEqual([left.depth, right.depth], ['near', 'near']);
});

test('repair both ends of an inconsistent depth pair on the same stage floor', async () => {
  const { stageIR } = await compile(plan([beat('pair', [
    person('a', { at: 810, depth: 'mid' }), person('b', { at: 1110, depth: 'far' }),
  ])]));
  assert.deepEqual(stageIR.cuts[0].actors.map(mark), [[810, 840, 492, 'mid'], [1110, 720, 372, 'far']]);
});

test('authored height and vertical offsets preserve a clean custom formation', async () => {
  const beats = [beat('pair', [
    person('a', { at: 800, depth: 'mid', height: 200, yOffset: -300 }),
    person('b', { at: 1000, depth: 'far', height: 200, yOffset: -280 }),
  ])];
  const off = await compile(plan(beats, false)), on = await compile(plan(beats));
  assert.deepEqual(on.stageIR, off.stageIR);
});

test('path changes height and z continuously across depth bands and carries the endpoint', async () => {
  const out = await compile(plan([
    beat('b1', [person('a', { stageDepth: 0, path: [{ x: 600, depth: 0, at: 0 }, { x: 900, depth: 1, at: 24 }] })]),
    beat('b2', []),
  ]));
  const layer = actorLayer(out);
  for (const [frame, expected] of [[0, [450, 360, 1, 120]], [12, [600, 297, 0.81, 110]], [24, [750, 234, 0.62, 100]]]) {
    const { x, y, scale, z } = valueAt(layer, frame);
    assert.deepEqual([x, y, +scale.toFixed(4), z], expected);
  }
  assert.deepEqual(out.stageIR.cuts.map(cut => mark(cut.actors[0])), [[600, 960, 600, 'near'], [900, 720, 372, 'far']]);
});

test('walk with toDepth stays on the starting side of a forbidden lane', async () => {
  const out = await compile(plan([beat('b1', [person('a', {
    at: 640, look: 'right', stageDepth: 0, motion: { type: 'walk-in-left', frames: 20, toX: 1200, toDepth: 1 },
  })]), beat('b2', [])]), { walkableX: [400, 1500], forbiddenZones: [{ xMin: 800, xMax: 900 }] });
  const layer = actorLayer(out), end = valueAt(layer, 20);
  assert.deepEqual([end.x, end.y, end.scale, end.z], [649, 234, 0.62, 100]);
  assert.deepEqual(mark(out.stageIR.cuts[1].actors[0]), [799, 720, 372, 'far']);
});

test('validates the scene flag and every continuous depth value', () => {
  const actors = fields => [beat('b1', [person('a', fields)])];
  assert.throws(() => validatePlan({ ...plan(actors({})), stage: { placement: 'automatic' } }), /stage.placement phải là "depth"/);
  assert.throws(() => validatePlan(plan(actors({ stageDepth: 0.7 }), false)), /actor.stageDepth cần stage.placement/);
  assert.throws(() => validatePlan(plan(actors({ stageDepth: 1.1 }))), /trong \[0, 1\]/);
  assert.throws(() => validatePlan(plan(actors({ path: [{ x: 500, depth: 0, at: 0 }, { x: 600, depth: -0.1, at: 12 }] }))), /depth cần là số trong \[0, 1\]/);
  assert.throws(() => validatePlan(plan(actors({ motion: { type: 'dash-left', toDepth: 1 } }))), /motion.toDepth cần .*preset đi bộ/);
});
