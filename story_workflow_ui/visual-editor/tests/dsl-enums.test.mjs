// Values from a closed list written a little differently (DeepSeek V4 Pro, real run on EP08-S01: "far right" for
// "far-right", then "slow-drift" for "drift"). The compiler reads a spelling that means exactly one listed value as
// that value and says so; anything else is an error that lists the values. The fields and lists are written once in
// dsl-spec.mjs (DSL_ENUM_FIELDS).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expandStagedDirection } from '../pipeline/direction-dsl.mjs';
import { DSL_BEAT_KEYS, DSL_CUT_KEYS, DSL_ENUM_ERROR_MARK, DSL_ENUM_FIELDS, DSL_SCENE_FIELDS, STAGE_KEYS, dslEnumValues, normalizeDslEnums, readDslEnum } from '../pipeline/dsl-spec.mjs';
import { caseEnv, evaluateDirection, labeledCases } from '../evals/director-bench.mjs';
import { terms } from '../ontology/index.mjs';

const ep08 = labeledCases().find(c => c.id === 'label-ep08-S01');
const direction = ({ tsunade = 'right', camera = 'drift', shot = 'medium' } = {}) => ({
  version: 1, scene: 'S01',
  stage: { location: 'tanzakuTavern', blocking: { tavernKeeper: 'left', narutoCoat: 'center', tsunade } },
  beats: Object.keys(ep08.quotes).map((ref, i) => ({ ref, cuts: [
    { _intent: `Trung cảnh beat ${ref} giữ cả quán`, shot: i === 0 ? shot : 'medium', on: ['narutoCoat', 'tsunade'], camera: i === 0 ? camera : 'drift' },
  ] })),
});

test('EP08-S01: "far right" and "slow-drift" compile as far-right and drift, and the reading is said', async () => {
  const env = caseEnv(ep08, mkdtempSync(join(tmpdir(), 'ep08-enums-')));
  const loose = await evaluateDirection(env, { direction: direction({ tsunade: 'far right', camera: 'slow-drift', shot: 'Medium' }) });
  assert.equal(loose.compiled, true);
  assert.deepEqual(loose.errors.filter(e => /far right|slow-drift|Medium|phải thuộc/.test(e)), []);
  for (const said of [
    'stage.blocking.tsunade: viết "far right", đã đọc thành "far-right"',
    'beats[0].cuts[0].camera: viết "slow-drift", đã đọc thành "drift"',
    'beats[0].cuts[0].shot: viết "Medium", đã đọc thành "medium"',
  ]) assert.ok(loose.warnings.includes(said), said);
  // the same scene written with the listed values stages the same plan
  const exact = await evaluateDirection(env, { direction: direction({ tsunade: 'far-right' }) });
  assert.deepEqual(loose.plan.beats, exact.plan.beats);
});

test('readDslEnum: case, spaces, underscores and camelCase; a variant only when one value fits', () => {
  const camera = dslEnumValues('camera'), slot = dslEnumValues('slot'), shot = dslEnumValues('shot');
  assert.deepEqual(readDslEnum('far-right', slot), { value: 'far-right' });
  for (const written of ['far right', 'Far Right', 'far_right', 'farRight', ' far  right ']) assert.deepEqual(readDslEnum(written, slot), { value: 'far-right', read: true }, written);
  assert.deepEqual(readDslEnum('slow-drift', camera), { value: 'drift', read: true });
  assert.deepEqual(readDslEnum('zoom', camera), { value: 'zoom-punch', read: true }, 'the start of exactly one value');
  assert.deepEqual(readDslEnum('far-right-side', slot), { value: 'far-right', read: true }, 'the most specific of far-right and right');
  assert.deepEqual(readDslEnum('two shot', shot), { value: 'two-shot', read: true });
  assert.deepEqual(readDslEnum('pan', camera), { candidates: ['pan-left', 'pan-right'] });
  assert.deepEqual(readDslEnum('medium close', shot), { candidates: ['medium', 'close'] });
  assert.deepEqual(readDslEnum('dolly', camera), { candidates: [] });
  assert.deepEqual(readDslEnum(3, slot), { value: 3 }, 'a number is left to the shape checks');
});

test('a value that means none or several listed values is an error with the whole list', () => {
  const castingLock = ep08.castingLock;
  const { errors } = expandStagedDirection({ ...direction({ camera: 'pan' }), beats: [{ ref: 'b1', cuts: [{ _intent: 'Lia máy qua quán rượu', shot: 'wide', on: 'tsunade', camera: 'pan', exit: { tsunade: 'out' } }] }] }, { castingLock, sceneId: 'S01' });
  assert.equal(errors[0], `beats[0].cuts[0].camera: "pan" ${DSL_ENUM_ERROR_MARK} camera (có thể là: pan-left, pan-right) — chọn một trong: ${dslEnumValues('camera').join(', ')}`);
  assert.equal(errors[1], `beats[0].cuts[0].exit.tsunade: "out" ${DSL_ENUM_ERROR_MARK} side — chọn một trong: left, right`);
});

test('normalizeDslEnums reads objects, alias maps and prop marks, and leaves the input as it was', () => {
  const raw = {
    camera: { type: 'Push In' },
    stage: { blocking: { a: { at: 'center left', depth: 'Far' }, b: 'Under: table' }, props: { table: { at: 'far_left' } } },
    beats: [{ ref: 'b1', recipe: 'walk_out', with: { who: 'a', exit: 'Right' } },
      { ref: 'b2', cuts: [{ move: { a: { to: 'CENTER' } }, act: { a: { look: 'left', motion: 'nod' }, b: 'đứng / cười' } }] }],
  };
  const before = structuredClone(raw);
  const { direction: out, warnings, errors } = normalizeDslEnums(raw);
  assert.deepEqual(raw, before);
  assert.deepEqual(errors, []);
  assert.equal(out.camera.type, 'push-in');
  assert.deepEqual(out.stage.blocking, { a: { at: 'center-left', depth: 'far' }, b: 'under:table' });
  assert.equal(out.stage.props.table.at, 'far-left');
  assert.equal(out.beats[0].with.exit, 'right');
  assert.equal(out.beats[1].cuts[0].move.a.to, 'center');
  assert.equal(out.beats[1].cuts[0].act.b, 'đứng / cười');
  assert.equal(warnings.length, 7);
});

test('DSL_ENUM_FIELDS names real DSL fields, and its lists are the ones the output schema teaches', () => {
  const keysAt = { '': DSL_SCENE_FIELDS, stage: STAGE_KEYS, 'beats[]': [...DSL_BEAT_KEYS, 'with'], 'beats[].cuts[]': DSL_CUT_KEYS };
  for (const [path] of DSL_ENUM_FIELDS) {
    const parts = path.split('.');
    const owner = ['', 'stage', 'beats[]', 'beats[].cuts[]'].filter(o => path.startsWith(o)).at(-1);
    const field = owner ? parts[owner.split('.').length] : parts[0];
    assert.ok(keysAt[owner].includes(field), `${path}: ${field} is a field of ${owner || 'the root'}`);
  }
  for (const list of new Set(DSL_ENUM_FIELDS.map(([, l]) => l))) assert.ok(dslEnumValues(list).length >= 2, list);
  assert.deepEqual(dslEnumValues('slot'), terms('slot'));
  assert.deepEqual(dslEnumValues('camera'), terms('camera'));
  assert.deepEqual(dslEnumValues('shot'), [...terms('shot'), 'two-shot']);
});
