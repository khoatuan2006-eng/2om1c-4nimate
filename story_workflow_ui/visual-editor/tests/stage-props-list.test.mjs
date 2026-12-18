// stage.props written as a list (DeepSeek V4 Pro, real run on EP08-S01: "props": ["diceTable", "rainCape", "sakeCup"]).
// The intent is plain, so the compiler reads the list as the alias map; anything it cannot read gets an error that names
// the field, what came and what is needed, with an example. Fixture: the frozen EP08-S01 case (evals/labeled), with its
// real casting lock, timing lock and beats; the direction around the props is a minimal one written for this test (the
// model's own file from that run is not in the repo).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expandStagedDirection, propsListToMap } from '../pipeline/direction-dsl.mjs';
import { caseEnv, evaluateDirection, labeledCases } from '../evals/director-bench.mjs';

const ep08 = labeledCases().find(c => c.id === 'label-ep08-S01');
const castingLock = ep08.castingLock;
const blocking = { tavernKeeper: 'left', narutoCoat: 'center', tsunade: 'right' };
const direction = props => ({
  version: 1, scene: 'S01',
  stage: { location: 'tanzakuTavern', blocking, props },
  beats: Object.keys(ep08.quotes).map((ref, i) => ({ ref, cuts: [{ _intent: 'Giữ ba người trong quán', shot: 'medium', on: ['tsunade', 'narutoCoat', 'tavernKeeper'][i % 3] }] })),
});
const propErrors = errors => errors.filter(e => /stage\.props|direction cần stage/.test(e));

test('EP08-S01: a props list compiles as the alias map, each prop on a slot nobody stands on', async () => {
  const env = caseEnv(ep08, mkdtempSync(join(tmpdir(), 'ep08-props-')));
  const listed = await evaluateDirection(env, { direction: direction(['diceTable', 'rainCape', 'sakeCup']) });
  assert.equal(listed.compiled, true);
  assert.deepEqual(propErrors(listed.errors), []);
  assert.ok(listed.warnings.some(w => w.startsWith('stage.props: viết dạng mảng')), 'the conversion is said, not silent');
  const placed = new Map(listed.plan.beats[0].cuts[0].props.map(p => [p.id, p]));
  assert.deepEqual([...placed.keys()], ['diceTable', 'rainCape', 'sakeCup']);
  // the same scene written as the map the DSL teaches stages the props in the same places
  const map = await evaluateDirection(env, { direction: direction({ diceTable: 'center-left', rainCape: 'center-right', sakeCup: 'far-left' }) });
  assert.deepEqual(map.plan.beats[0].cuts[0].props.map(p => [p.id, p.at]), [...placed.values()].map(p => [p.id, p.at]));
});

test('a props list: free slots first, items with their own place keep it, a repeated alias is read once', () => {
  assert.deepEqual(propsListToMap(['a', 'b'], { x: 'center', y: { at: 'center-left' } }).props, { a: 'center-right', b: 'left' });
  assert.deepEqual(propsListToMap([{ prop: 'table', at: 'left', z: 3 }, { id: 'cup' }, 'cup'], {}).props, { table: { at: 'left', z: 3 }, cup: 'center' });
  assert.deepEqual(propsListToMap([{ prop: 'diceTable', id: 'table' }], {}).props, { diceTable: { id: 'table', at: 'center' } });
  assert.match(propsListToMap(['a', 5], {}).error, /^stage\.props\[1\]: 5 không phải alias đạo cụ/);
});

test('stage errors name the field, what came, what is needed and a valid example from the casting lock', () => {
  const errorsOf = d => expandStagedDirection(d, { castingLock, sceneId: 'S01' }).errors;
  const [asString] = errorsOf({ stage: { location: 'tanzakuTavern', blocking, props: 'diceTable' }, beats: [] });
  assert.equal(asString, 'stage.props: cần object {alias: "<chỗ>" | {at, …}}, nhận được string "diceTable" — vd "props": {"diceTable":"center"}');
  const listErrors = errorsOf({ stage: { location: 'tanzakuTavern', blocking, props: ['diceTable', 5] }, beats: [] });
  assert.equal(listErrors[0], 'stage.props[1]: 5 không phải alias đạo cụ');
  assert.match(listErrors[1], /^stage\.props: .*nhận được mảng \["diceTable",5\]/);
  const [badBlocking, beatsInside] = errorsOf({ stage: { location: 'tanzakuTavern', blocking: ['tsunade'], beats: [] } });
  assert.match(badBlocking, /^stage\.blocking: cần object \{alias: "<chỗ>"\}, nhận được mảng \["tsunade"\] — vd "blocking": \{"tsunade":"left","tavernKeeper":"right"\}$/);
  assert.match(beatsInside, /^beats: cần mảng beat ở gốc direction, nhận được undefined \(đang nằm trong stage/);
  for (const e of [asString, ...listErrors, badBlocking, beatsInside]) assert.doesNotMatch(e, /direction cần stage với/);
});
