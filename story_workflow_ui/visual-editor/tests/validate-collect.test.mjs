import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePlan, validatePlanAll } from '../scene-plan.mjs';
import { guardScene, formatPlanError } from '../pipeline/stage4-direct.mjs';

const good = () => ({ version: 1, id: 't1', location: { asset: 'bg' }, cast: { a: { asset: 'A' } }, beats: [{ id: 'b1', quote: 'x', frames: 60, cuts: [{ ratio: 1, camera: 'push-in', actors: [{ who: 'a', at: 'left', pose: 'p' }] }] }] });

test('validatePlanAll collects every independent error with path + did-you-mean fix; validatePlan still fails fast', () => {
  assert.deepEqual(validatePlanAll(good()), { ok: true, errors: [], warnings: ['plan v1, đã nâng lên v2'] });
  const bad = good();
  bad.captionStyle = 'clasic'; bad.beats[0].cuts[0].mood = 'flashbak'; bad.beats[0].cuts[0].camra = 'drift'; bad.beats[0].cuts.push({ ratio: 1, lighting: 'nite' });
  const { ok, errors } = validatePlanAll(bad);
  assert.equal(ok, false);
  assert.equal(errors.length, 4);
  const byPath = Object.fromEntries(errors.map(e => [e.path, e]));
  assert.equal(byPath['plan.captionStyle'].fix, 'đổi "clasic" thành "classic"');
  assert.equal(byPath['beats[0].cuts[0].mood'].fix, 'đổi "flashbak" thành "flashback"');
  assert.equal(byPath['beats[0].cuts[1].lighting'].code, 'INVALID_VALUE');
  assert.ok(errors.some(e => e.code === 'UNKNOWN_FIELD' && e.fix === 'đổi "camra" thành "camera"'));
  assert.throws(() => validatePlan(bad), /captionStyle/);
  assert.equal(validatePlanAll(null).errors[0].code, 'INVALID_PLAN');
  assert.match(formatPlanError(errors[0]), /^Kế hoạch cảnh: \[INVALID_VALUE\] plan\.captionStyle: .* → đổi/);
});

test('guardScene returns all schema errors at once (structured + formatted)', () => {
  const bad = good(); bad.beats[0].cuts[0].mood = 'flashbak'; bad.beats[0].cuts[0].camra = 'drift';
  const r = guardScene({ plan: bad, timingLock: { fps: 30, beats: {} }, castingLock: { cast: {} } });
  assert.equal(r.planErrors.length, 2);
  assert.equal(r.errors.filter(e => e.startsWith('Kế hoạch cảnh: [')).length, 2);
});
