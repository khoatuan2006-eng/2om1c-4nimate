import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
  WORLD_STATE_VERSION,
  WorldStateSchema,
  buildEpisodeWorldStates,
  createEmptyWorldState,
  renderWorldStateBriefSection,
  transitionWorldState,
  validateWorldState,
  validateWorldTransition,
} from '../production/world-state.mjs';

const castingLock = {
  cast: {
    naruto: { name: 'Naruto', asset: 'asset/naruto' },
    narutoCoat: { name: 'Naruto', asset: 'asset/coat' },
    narutoKid: { name: 'Naruto (nhỏ)', names: ['Naruto'], asset: 'asset/kid' },
    tsunade: { name: 'Tsunade', asset: 'asset/tsunade' },
    keeper: { name: 'Chủ quán', asset: 'asset/keeper' },
  },
};
const options = { castingLock };
const actor = (who, fields = {}) => ({ who, pose: 'standing', ...fields });
const table = { id: 'table', prop: 'desk', at: 'left', y: 1100, z: 500, height: 300 };
const necklace = (who = 'narutoCoat') => ({ id: 'neck', prop: 'necklace', z: 540, attach: { who, point: 'chest' } });
const scene = (id, beats, location = 'tanzakuTavern') => ({ scene: id, location, persistStage: true, beats });
const story = quote => ({ beats: [{ quote }] });
const codes = report => [...report.errors, ...report.warnings].map(message => message.slice(0, 4)).sort();

const start = (actors, props = []) => transitionWorldState(createEmptyWorldState(), scene('S01', [{ actors, props }]), options);

test('empty state is versioned and validation rejects malformed nested state', () => {
  const state = createEmptyWorldState({ series: 'demo', episode: 'ep08' });
  assert.deepEqual(state, {
    version: WORLD_STATE_VERSION, series: 'demo', episode: 'ep08', sceneId: null, location: null,
    actors: {}, props: {}, history: [],
  });
  assert.deepEqual(WorldStateSchema.parse(state), state);
  assert.deepEqual(validateWorldState(state), { ok: true, state, errors: [] });
  assert.equal(validateWorldState({ ...state, version: 2 }).ok, false);
  assert.equal(validateWorldState({ ...state, extra: true }).ok, false);
  const withActor = start([actor('naruto')]);
  withActor.actors.naruto.x = '960';
  withActor.actors.naruto.depth = 'background';
  const result = validateWorldState(withActor);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /actors\.naruto\.x/);
  assert.match(result.errors.join('\n'), /actors\.naruto\.depth/);
});

test('folds cuts without mutation and preserves motion endpoints across a flashback', () => {
  const initial = start([actor('keeper', { at: 'right' })], [{ id: 'cup', prop: 'sakeCup' }]);
  const snapshot = structuredClone(initial);
  const direction = scene('S02', [
    { frames: 48, cuts: [
      { actors: [actor('narutoCoat', { at: 'left', look: 'right', motion: { type: 'dash-right', distance: 120 } })] },
      { location: 'academy', mood: 'flashback', leave: 'narutoCoat', leaveProps: ['cup'], actors: [actor('narutoKid')] },
    ] },
    { actors: [actor('narutoCoat', { at: 'keep', behindProp: { prop: 'table', margin: 42 }, depth: 'mid', yOffset: -40, pose: 2, face: 5 })],
      props: [table, necklace()] },
    { leave: ['keeper'], leaveProps: ['cup'] },
  ]);
  const directionSnapshot = structuredClone(direction);
  const next = transitionWorldState(initial, direction, options);
  assert.deepEqual(next, transitionWorldState(initial, direction, options));
  assert.deepEqual(initial, snapshot);
  assert.deepEqual(direction, directionSnapshot);
  assert.deepEqual(next.actors.narutoCoat, {
    who: 'narutoCoat', identity: 'Naruto', asset: 'asset/coat', present: true,
    x: 680, depth: 'mid', facing: 'right', yOffset: -40, behindProp: 'table',
    attachedProps: [{ id: 'neck', prop: 'necklace', point: 'chest' }], lastPose: '2', lastFace: '5',
  });
  assert.deepEqual(next.props.neck, {
    id: 'neck', prop: 'necklace', present: true, x: null, y: null, z: 540, holder: 'narutoCoat', attachPoint: 'chest',
  });
  assert.equal(next.props.table.x, 560);
  assert.equal(next.actors.keeper.present, false);
  assert.equal(next.props.cup.present, false);
  assert.equal(next.location, 'tanzakuTavern');
  assert.equal(next.actors.narutoKid, undefined);
  assert.equal(next.history.at(-1).locationChanged, false);
  assert.match(next.history.at(-1).changes.join('\n'), /Bỏ qua 1 cut hồi ức/);
  next.history[0].changes.push('Edited output');
  assert.deepEqual(initial, snapshot);
});

test('changes location within a scene while retaining casting history', () => {
  const prior = start([actor('narutoCoat')], [table, necklace()]);
  const next = transitionWorldState(prior, scene('S02', [
    { actors: [actor('narutoCoat')] },
    { cuts: [{ location: { asset: 'street' }, actors: [actor('tsunade', { at: 'right' })] }] },
  ]), options);
  assert.equal(next.location, 'street');
  assert.equal(next.history.at(-1).locationChanged, true);
  assert.equal(next.actors.narutoCoat.present, false);
  assert.equal(next.actors.narutoCoat.identity, 'Naruto');
  assert.equal(next.actors.narutoCoat.asset, 'asset/coat');
  assert.equal(next.props.table.present, false);
  assert.equal(next.props.neck.holder, null);
  assert.equal(next.actors.tsunade.present, true);
  assert.deepEqual(codes(validateWorldTransition(next, scene('S03', [{ actors: [actor('narutoCoat')] }], 'street'), options)), []);
  assert.deepEqual(codes(validateWorldTransition(next, scene('S03', [{ actors: [actor('narutoKid')] }], 'street'), options)), ['[W1]']);
});

test('W1 compares normalized identities and waives narrated changes and flashbacks', () => {
  const previous = start([actor('narutoCoat')]);
  const changed = scene('S02', [{ actors: [actor('narutoKid')] }], 'street');
  const invalid = validateWorldTransition(previous, changed, options);
  assert.equal(invalid.ok, false);
  assert.deepEqual(codes(invalid), ['[W1]']);
  const withSameAlias = validateWorldTransition(previous, scene('S02', [{ actors: [actor('narutoCoat')] }]), {
    castingLock: { cast: { narutoCoat: { name: 'Naruto', assetName: 'other coat' } } },
  });
  assert.deepEqual(codes(withSameAlias), ['[W1]']);
  const explained = validateWorldTransition(previous, changed, { ...options, storyScene: story('Naruto CỞI ÁO, rồi bước đi.') });
  assert.equal(explained.ok, true);
  assert.deepEqual(codes(explained), []);

  const flashback = scene('S02', [{ mood: 'flashback-cold', actors: [actor('narutoKid')] }], 'academy');
  assert.deepEqual(codes(validateWorldTransition(previous, flashback, options)), []);
  const recalled = transitionWorldState(previous, flashback, options);
  assert.equal(recalled.sceneId, 'S02');
  assert.equal(recalled.location, previous.location);
  assert.deepEqual(recalled.actors, previous.actors);
  assert.deepEqual(recalled.props, previous.props);
});

test('W2 detects missing carried props and respects removals, narration and transfers', () => {
  const previous = start([actor('narutoCoat')], [necklace()]);
  const missing = scene('S02', [{ actors: [actor('narutoCoat')] }]);
  assert.deepEqual(codes(validateWorldTransition(previous, missing, options)), ['[W2]']);
  assert.equal(transitionWorldState(previous, missing, options).props.neck.present, false);
  const removed = scene('S02', [{ actors: [actor('narutoCoat')], leaveProps: ['neck'] }]);
  assert.deepEqual(codes(validateWorldTransition(previous, removed, options)), []);
  const next = transitionWorldState(previous, removed, options);
  assert.deepEqual(next.actors.narutoCoat.attachedProps, []);
  assert.equal(next.props.neck.holder, null);
  assert.deepEqual(codes(validateWorldTransition(previous, missing, { ...options, storyScene: story('Cậu tháo sợi dây.') })), []);
  const transferred = scene('S02', [{ actors: [actor('narutoCoat'), actor('tsunade')], props: [necklace('tsunade')] }]);
  assert.deepEqual(codes(validateWorldTransition(previous, transferred, options)), []);
  const handover = transitionWorldState(previous, transferred, options);
  assert.equal(handover.props.neck.holder, 'tsunade');
  assert.deepEqual(handover.actors.narutoCoat.attachedProps, []);
  assert.deepEqual(handover.actors.tsunade.attachedProps, [{ id: 'neck', prop: 'necklace', point: 'chest' }]);

  const laterRemoval = scene('S02', [{ actors: [actor('narutoCoat')] }, { leaveProps: ['neck'] }]);
  assert.deepEqual(codes(validateWorldTransition(previous, laterRemoval, options)), []);
  const flashbackRemoval = scene('S02', [{ actors: [actor('narutoCoat')] }, { mood: 'flashback', leaveProps: ['neck'] }]);
  assert.deepEqual(codes(validateWorldTransition(previous, flashbackRemoval, options)), ['[W2]']);
});

test('W3 compares the old motion endpoint to the new opening position at a 300px threshold', () => {
  const previous = start([actor('tsunade', { at: 'left', motion: { type: 'dash-right', distance: 100 } })]);
  const opening = (at, fields = {}, cut = {}) => scene('S02', [{ ...cut, actors: [actor('tsunade', { at, ...fields })] }]);
  const report = validateWorldTransition(previous, opening(960), options);
  assert.equal(report.ok, true);
  assert.deepEqual(codes(report), ['[W3]']);
  assert.deepEqual(codes(validateWorldTransition(previous, opening(959), options)), []);
  const afterInsert = scene('S02', [{ props: [table] }, ...opening(960).beats]);
  assert.deepEqual(codes(validateWorldTransition(previous, afterInsert, options)), ['[W3]']);
  for (const motion of ['walk-in-right', 'slide-in-left', 'dash-right', { type: 'run-left' }]) {
    assert.deepEqual(codes(validateWorldTransition(previous, opening(1200, { motion }), options)), []);
  }
  for (const angle of ['reverse', 'ots']) {
    assert.deepEqual(codes(validateWorldTransition(previous, opening(1200, {}, { angle }), options)), []);
  }
});

test('W4 flags loss of the table relationship in its region', () => {
  const previous = start([actor('tsunade', { at: 'left', behindProp: 'table' })], [table]);
  const next = scene('S02', [{ actors: [actor('tsunade', { at: 600 })], props: [table] }]);
  assert.deepEqual(codes(validateWorldTransition(previous, next, options)), ['[W4]']);
  assert.deepEqual(codes(validateWorldTransition(previous, next, { ...options, storyScene: story('Tsunade đứng dậy.') })), []);
  const away = scene('S02', [{ actors: [actor('tsunade', { at: 800 })], props: [table] }]);
  assert.deepEqual(codes(validateWorldTransition(previous, away, options)), []);
});

test('W5 requires a staged return after leave in the same location', () => {
  const previous = transitionWorldState(start([actor('keeper', { at: 'right' })]), scene('S02', [{ leave: 'keeper' }]), options);
  const next = (fields, location) => scene('S03', [{ actors: [actor('keeper', fields)] }], location);
  assert.deepEqual(codes(validateWorldTransition(previous, next({}), options)), ['[W5]']);
  for (const fields of [{ enter: 'fade-in' }, { motion: 'walk-in-right' }, { motion: { type: 'drop-in' } }]) {
    assert.deepEqual(codes(validateWorldTransition(previous, next(fields), options)), []);
  }
  assert.deepEqual(codes(validateWorldTransition(previous, next({}, 'street'), options)), []);
  const unpositioned = transitionWorldState(createEmptyWorldState(), scene('S02', [{ leave: 'keeper' }]), options);
  assert.equal(unpositioned.actors.keeper.x, null);
  assert.deepEqual(codes(validateWorldTransition(unpositioned, next({}), options)), ['[W5]']);
});

test('builds three scene snapshots, aggregates reports and renders the brief section', () => {
  const directions = [
    scene('S01', [{ actors: [actor('narutoCoat', { at: 'left', behindProp: 'table' }), actor('keeper')], props: [table, necklace()] }]),
    scene('S02', [{ actors: [actor('narutoCoat', { at: 'left', behindProp: 'table' })], props: [necklace()] }, { leave: 'keeper' }]),
    scene('S03', [{ actors: [actor('naruto', { at: 'right' }), actor('keeper')], props: [necklace('naruto')] }]),
  ];
  const result = buildEpisodeWorldStates(directions, {
    ...options, series: 'demo', episode: 'ep08', storyBeats: { scenes: [{ id: 'S03', ...story('Naruto thay đồ.') }] },
  });
  assert.deepEqual(Object.keys(result.statesByScene), ['S01', 'S02', 'S03']);
  assert.equal(result.statesByScene.S01.actors.keeper.present, true);
  assert.equal(result.finalState.sceneId, 'S03');
  assert.equal(result.finalState.episode, 'ep08');
  assert.equal(result.finalState.history.length, 3);
  assert.deepEqual(result.transitions.map(t => [t.fromScene, t.toScene, codes(t)]), [
    ['S01', 'S02', []], ['S02', 'S03', ['[W3]', '[W5]']],
  ]);
  assert.equal(result.totalErrors, 1);
  assert.equal(result.totalWarnings, 1);
  const brief = renderWorldStateBriefSection(result.statesByScene.S02);
  assert.match(brief, /^## 2g\. Trạng thái thế giới từ cảnh trước \(World State\)\n\n/);
  assert.match(brief, /tanzakuTavern/);
  assert.match(brief, /Naruto.*x=560.*sau `table`.*`neck` \(necklace, chest\)/);
  assert.match(brief, /`keeper` đã rời bối cảnh/);
  assert.match(renderWorldStateBriefSection(createEmptyWorldState()), /Chưa có trạng thái từ cảnh trước/);

  const resumed = buildEpisodeWorldStates(directions.slice(1), { ...options, initialState: result.statesByScene.S01 });
  assert.equal(resumed.transitions[0].fromScene, 'S01');
  assert.deepEqual(resumed.finalState.actors, result.finalState.actors);
});

const fixture = new URL('../../preproduction/naruto-hac-hoa/ep08/scenes/S01.json', import.meta.url);
const fixtureCasting = new URL('../../preproduction/naruto-hac-hoa/ep08/casting-lock.json', import.meta.url);
test('EP08 S01 direction and casting lock smoke test', { skip: !existsSync(fixture) }, () => {
  const direction = JSON.parse(readFileSync(fixture, 'utf8'));
  const lock = JSON.parse(readFileSync(fixtureCasting, 'utf8'));
  const state = transitionWorldState(createEmptyWorldState({ series: lock.series, episode: lock.episode }), direction, { castingLock: lock });
  assert.equal(validateWorldState(state).ok, true);
  assert.equal(state.sceneId, 'S01');
  assert.equal(state.location, 'tanzakuTavern');
  assert.equal(state.actors.narutoCoat.identity, 'Naruto');
  assert.equal(state.actors.narutoCoat.asset, lock.cast.narutoCoat.asset);
  assert.equal(state.actors.tavernKeeper.present, false);
  assert.equal(state.props.neck.holder, 'narutoCoat');
});
