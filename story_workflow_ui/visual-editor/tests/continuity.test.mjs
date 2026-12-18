import assert from 'node:assert/strict';
import test from 'node:test';
import { buildScene, validatePlan } from '../scene-plan.mjs';
import { fakeSelections } from '../compiler-snapshot.mjs';
import { compileContinuityEpisode, continuityChecks } from '../continuity/index.mjs';

function asset(id, type, group, width, height, names) {
  return { id, name: id, type, canvas: [width, height], groups: {
    [group]: names.map(name => ({ id: `${id}/${name}`, name, bbox: [0, 0, width, height], width, height })),
  } };
}

const catalog = [
  asset('room', 'backgrounds', 'layers', 1920, 1080, ['default', 'other']),
  asset('outside', 'backgrounds', 'layers', 1920, 1080, ['default']),
  asset('hero', 'characters', 'poses', 240, 480, ['stand', 'hurt']),
  asset('bruise', 'props', 'props', 40, 40, ['single']),
  asset('table', 'props', 'props', 200, 100, ['single']),
  { ...asset('die', 'props', 'props', 50, 50, ['six']), name: 'Single die' },
  asset('dice-group', 'props', 'props', 180, 55, ['three dice']),
];
const options = { catalog, registry: {}, poseAnchors: {}, includeStageIR: true, prepareSelections: requests => fakeSelections(requests, catalog) };
const actor = (who, at, rest = {}) => ({ who, pose: 'stand', height: 480, ...(at === undefined ? {} : { at }), ...rest });
const beat = (id, actors, rest = {}) => ({ id, quote: 'Một cảnh kiểm thử.', frames: 45, shot: 'medium', actors, ...rest });
const flag = { continuity: 'episode' };
const plan = (id, beats, rest = {}) => ({ version: 2, id, location: { asset: 'room' }, lockedStage: true, persistStage: true,
  cast: { a: { asset: 'hero' }, b: { asset: 'hero' } }, beats, ...rest });
const table = { prop: 'table', id: 'table', at: 620, y: 970 };
const bruise = { prop: 'bruise', id: 'bruise', wound: true, height: 24, attach: { who: 'a', point: 'eye' } };

test('Episode continuity carries the solved ending, retained prop and one wound child per pose', async () => {
  const first = plan('S01', [beat('b1', [actor('a', 600, { motion: { type: 'dash-right', distance: 180 } }), actor('b', 1450)], { props: [table, bruise] })]);
  const second = plan('S02', [
    beat('b1', [actor('a', 'keep', { faceSteps: [{ atRatio: 0.5, pose: 'hurt' }] }), actor('b', 1480)]),
    beat('b2', [actor('a', 'keep')], { leaveProps: ['bruise', 'table'] }),
  ], { stage: flag });
  const original = JSON.stringify([first, second]);
  const [prior, current] = await compileContinuityEpisode([first, second], options);
  assert.equal(JSON.stringify([first, second]), original);
  assert.equal(prior.effectivePlan, first);
  assert.equal(JSON.stringify(prior.result), JSON.stringify(await buildScene(first, options)));
  const silentOptions = { ...options, includeStageIR: false };
  const [unflagged] = await compileContinuityEpisode([first], silentOptions);
  assert.equal(JSON.stringify(unflagged.result), JSON.stringify(await buildScene(first, silentOptions)));
  const [opening, after] = current.result.stageIR.cuts;
  assert.deepEqual(opening.actors.map(a => [a.who, a.x]), [['a', 780], ['b', 1450]]);
  assert.deepEqual(after.actors.map(a => [a.who, a.x]), [['a', 780], ['b', 1450]]);
  assert.deepEqual(opening.props.map(p => p.id), ['table', 'bruise']);
  assert.deepEqual([opening.props[0].x, opening.props[0].y], [620, 970]);
  assert.deepEqual(opening.attachments.map(({ layerId, parentLayerId, segment }) => [
    current.result.document.layers[layerId].parentId, parentLayerId, segment.from, segment.to, segment.pose,
  ]), [
    [opening.actors[0].pieces[0].layerId, opening.actors[0].pieces[0].layerId, 0, 23, 'stand'],
    [opening.actors[0].pieces[1].layerId, opening.actors[0].pieces[1].layerId, 23, 45, 'hurt'],
  ]);
  assert.deepEqual(after.props, []);
});

test('Episode continuity distinguishes background items, returns by location and yields to authored movement', async () => {
  const a = plan('S01', [beat('b1', [actor('a', 500)], { props: [table] })]);
  const b = plan('S02', [beat('b1', [actor('a', 1500)])], { location: { asset: 'room', item: 2 }, stage: flag });
  const c = plan('S03', [beat('b1', [actor('a', 1200)]), beat('b2', [actor('a', 1250, { motion: 'dash-right' })]), beat('b3', [actor('a', 'keep')])], { stage: flag });
  const [, other, returned] = await compileContinuityEpisode([a, b, c], options);
  assert.deepEqual(other.result.stageIR.cuts.map(cut => [cut.actors[0].x, cut.props.length]), [[1500, 0]]);
  assert.deepEqual(returned.result.stageIR.cuts.map(cut => [cut.actors[0].x, cut.props.length]), [[500, 1], [1250, 1], [1470, 1]]);
  assert.deepEqual(continuityChecks([a, b, c], { catalog }).filter(x => x.code === 'POSITION_JUMP'), []);
});

test('A settled conversation keeps mutual facing across a recoil when the inherited side differs', async () => {
  const first = plan('S01', [beat('b1', [actor('a', 1400), actor('b', 900)])]);
  const second = plan('S02', [
    beat('b1', [actor('a', 500, { look: 'right' }), actor('b', 900, { look: 'left' })]),
    beat('b2', [actor('a', 500, { look: 'right', motion: 'recoil' }), actor('b', 900, { look: 'left' })]),
  ], { stage: flag });
  const [, current] = await compileContinuityEpisode([first, second], options);
  assert.deepEqual(current.effectivePlan.beats.map(b => b.actors.map(a => [a.at, a.look])), [
    [[1400, 'left'], [900, 'right']], [[1400, 'left'], [900, 'right']],
  ]);
});

test('Inherited seeds are solved on a locked stage, and rejected when they would cover a crowded cast', async () => {
  const seed = plan('S01', [beat('b1', [actor('a', 960)])]);
  const target = plan('S02', [beat('b1', [actor('a', 420, { height: 240 }), actor('b', 960, { height: 240 })])], { stage: flag, stageContinuity: true });
  const [, spaced] = await compileContinuityEpisode([seed, target], options);
  assert.deepEqual(spaced.result.stageIR.cuts[0].actors.map(a => [a.who, a.x]), [['a', 785], ['b', 960]]);
  assert.equal(spaced.fallbacks, undefined);

  const actors = [actor('a', 300, { height: 800 }), actor('b', 735, { height: 800 }), actor('c', 1140, { height: 800 }),
    actor('d', 1430, { height: 700 }), actor('e', 1700, { height: 600 })];
  const cast = Object.fromEntries(actors.map(({ who }) => [who, { asset: 'hero' }]));
  const packedSource = plan('S01', [beat('b1', [actor('a', 1560)])]);
  const packedTarget = plan('S02', [beat('b1', actors, { shot: 'wide' })], { cast, stage: flag, stageContinuity: true });
  const [, packed] = await compileContinuityEpisode([packedSource, packedTarget], options);
  assert.equal(packed.effectivePlan, packedTarget);
  assert.deepEqual(packed.result.stageIR.cuts[0].actors.map(a => a.x), [300, 735, 1140, 1430, 1700]);
  assert.equal(packed.fallbacks.length, 1);
  assert.equal(packed.fallbacks[0].who, 'a');
  assert.equal(packed.result.warnings.at(-1), '[CONTINUITY_PLACEMENT] S02/b1: giữ vị trí gốc của a vì hai người cách nhau dưới 160 px.');

  const highSource = plan('S01', [beat('b1', [actor('a', 850, { height: 500, yOffset: -300 })])]);
  const highTarget = plan('S02', [beat('b1', [actor('a', 400, { height: 500 }), actor('b', 1000, { height: 900, depth: 'mid' })])], { stage: flag, stageContinuity: true });
  const [, face] = await compileContinuityEpisode([highSource, highTarget], options);
  assert.deepEqual(face.result.stageIR.cuts[0].actors.map(a => [a.x, a.y]), [[400, 960], [1000, 960]]);
  assert.equal(face.fallbacks[0].reason, 'a che mặt b');
});

test('Props merge using id or catalog asset, inherit unspecified position, and suppress a die covered by a group sprite', async () => {
  const die = { id: 'old-die', prop: 'die', at: 1000, y: 785, height: 50, z: 545 };
  const before = plan('S01', [beat('b1', [actor('a', 400)], { props: [die] })]);
  const tryProp = async prop => {
    const after = plan('S02', [beat('b2', [actor('a', 400)], { props: [prop] })], { stage: flag });
    const [, current] = await compileContinuityEpisode([before, after], options);
    return current.result.stageIR.cuts[0].props.map(p => [p.id, p.x, p.y]);
  };
  const rest = { height: 50, z: 545 };
  assert.deepEqual(await tryProp({ id: 'new-die', prop: 'Single die', ...rest }), [['new-die', 1000, 785]]);
  assert.deepEqual(await tryProp({ id: 'old-die', prop: 'die', at: 1250, ...rest }), [['old-die', 1250, 785]]);
  assert.deepEqual(await tryProp({ id: 'three', prop: 'dice-group', at: 960, y: 785, ...rest }), [['three', 960, 785]]);
});

test('Across a desk, inherited x and depth cannot bring a seated actor in front of the desk', async () => {
  const desk = { ...table, at: 960, y: 1010, height: 260, z: 115 };
  const before = plan('S01', [beat('b1', [actor('a', 1120, { depth: 'near' })], { props: [desk] })]);
  for (const placement of [undefined, 'depth']) {
    const stage = placement ? { ...flag, placement } : flag;
    const after = plan('S02', [beat('b2', [actor('a', 810, { depth: 'mid', yOffset: -40 })], { props: [desk] })], { stage });
    const [, current] = await compileContinuityEpisode([before, after], options);
    assert.deepEqual(current.result.stageIR.cuts[0].actors.map(a => [a.x, a.y, a.z]), [[810, 920, 110]]);
    assert.deepEqual(current.fallbacks, [{ who: 'a', cut: 'b2', reason: 'a đổi quan hệ trước/sau với đạo cụ lớn table (sau → trước)', scene: 'S02' }]);
  }
});

test('Continuity checks report four plain-data codes with exact locations and do not mutate plans', () => {
  const first = plan('S01', [
    beat('b1', [actor('a', 500, { motion: 'run-right' }), actor('b', 1400)]),
    beat('b2', [actor('a', 1400, { motion: 'run-left' }), actor('b', 500)], { props: [table, bruise] }),
  ]);
  const next = plan('S02', [beat('b3', [actor('a', 600), actor('b', 1200)])]);
  const original = JSON.stringify([first, next]);
  const issues = continuityChecks([first, next]);
  assert.equal(JSON.stringify([first, next]), original);
  assert.deepEqual(issues, [
    { code: 'AXIS_180', scene: 'S01', cut: 'b2', message: 'b1 → b2: a/b đảo thứ tự màn hình (chênh x -666 → 900 px) mà chưa thấy đổi trục trong khung.' },
    { code: 'SCREEN_DIRECTION', scene: 'S01', cut: 'b2', message: 'b1 → b2: a đổi hướng trái → phải thành phải → trái.' },
    { code: 'PROP_LOST', scene: 'S02', cut: 'b3', message: 'S01 → S02: Thiếu table trên cùng bối cảnh, chưa khai leaveProps.' },
    { code: 'WOUND_LOST', scene: 'S02', cut: 'b3', message: 'S01 → S02: a mất bruise trên cùng bối cảnh, chưa khai leaveProps.' },
    { code: 'POSITION_JUMP', scene: 'S02', cut: 'b3', message: 'S01 → S02: a nhảy 566 px (x=1166 → 600).' },
    { code: 'POSITION_JUMP', scene: 'S02', cut: 'b3', message: 'S01 → S02: b nhảy 700 px (x=500 → 1200).' },
  ]);
});

test('Visible crossing, neutral wide cut, explicit removal and entrance are valid continuity', () => {
  const a = plan('S01', [
    beat('b1', [actor('a', 300, { path: [{ x: 300, y: 1000, at: 0 }, { x: 1400, y: 1000, at: 30 }] }), actor('b', 960)]),
    beat('b2', [actor('a', 1400), actor('b', 960)], { shot: 'wide' }),
    beat('b3', [actor('a', 1400, { motion: 'dash-left' }), actor('b', 960)], { props: [table, bruise] }),
  ]);
  const b = plan('S02', [beat('b4', [actor('a', 400, { motion: 'walk-in-left' }), actor('b', 960)], { leaveProps: ['table', 'bruise'] })]);
  assert.deepEqual(continuityChecks([a, b]), []);
});

test('Complementary OTS singles need explicit reciprocal eye lines before reporting the axis', () => {
  const first = beat('b1', [actor('a', 500, { look: 'right', faceTo: 'b' })], { angle: 'ots' });
  const second = beat('b2', [actor('b', 1300, { look: 'right', faceTo: 'a' })], { angle: 'reverse' });
  assert.deepEqual(continuityChecks([plan('S01', [first, second])]), [
    { code: 'AXIS_180', scene: 'S01', cut: 'b2', message: 'b1 → b2: a/b đối thoại qua hai góc nhưng cùng nhìn phải.' },
  ]);
  assert.deepEqual(continuityChecks([plan('S01', [first, { ...second, actors: [actor('b', 1300, { look: 'left', faceTo: 'a' })] }])]), []);
});

test('Continuity flag and an attached wound are optional and validated', () => {
  const valid = plan('S01', [beat('b1', [actor('a', 500)], { props: [bruise] })]);
  assert.equal(validatePlan(valid), valid);
  assert.doesNotThrow(() => validatePlan({ ...valid, stage: { placement: 'depth', ...flag } }));
  assert.throws(() => validatePlan({ ...valid, stage: { continuity: true } }), /stage\.continuity phải là "episode"/);
  assert.throws(() => validatePlan({ ...valid, beats: [beat('b1', [], { props: [{ ...table, wound: true }] })] }), /wound.*gắn vào nhân vật/);
});
