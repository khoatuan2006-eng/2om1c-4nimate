import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneCastFor, scenePropsFor, INTENT_PLACEHOLDER } from '../pipeline/stage4-direct.mjs';

const castingLock = {
  cast: {
    hero: { name: 'Minh' },
    heroKid: { name: 'Minh (nhỏ)' },
    heroCoat: { name: 'Minh' },
    rival: { name: 'Phong' },
    elder: { name: 'Ông Tư' },
  },
  props: { sword: { assetName: 'Kiếm' }, lamp: { assetName: 'Đèn lồng' }, cup: { assetName: 'Chén trà' } },
};

test('sceneCastFor collapses costume variants of one name to the ones continuing from the previous scene', () => {
  const cast = sceneCastFor({ text: 'Minh rút kiếm đối mặt Phong.', castingLock, previousCast: ['heroCoat', 'rival'] });
  assert.deepEqual(cast.sort(), ['heroCoat', 'rival']);
});

test('sceneCastFor falls back to the first variant and never lists unnamed characters', () => {
  assert.deepEqual(sceneCastFor({ text: 'Minh đứng một mình.', castingLock }), ['hero']);
});

test('sceneCastFor keeps a real direction cast but ignores an untouched scaffold', () => {
  const directed = { cast: ['heroKid'], beats: [{ cuts: [{ _intent: 'Cận Minh hồi nhỏ' }] }] };
  assert.deepEqual(sceneCastFor({ text: 'Minh nhớ lại.', castingLock, direction: directed }), ['heroKid']);
  const scaffold = { cast: ['hero', 'heroKid', 'heroCoat', 'rival', 'elder'], beats: [{ cuts: [{ _intent: INTENT_PLACEHOLDER }] }] };
  assert.deepEqual(sceneCastFor({ text: 'Minh nhớ lại.', castingLock, direction: scaffold }), ['hero']);
});

test('scenePropsFor lists only props named in the text, used by the direction or left by the previous scene', () => {
  const direction = { beats: [{ cuts: [{ props: [{ prop: 'cup' }] }] }] };
  const keys = scenePropsFor({ text: 'Minh rút Kiếm.', castingLock, direction, previousProps: ['lamp', 'missing'] }).map(([k]) => k).sort();
  assert.deepEqual(keys, ['cup', 'lamp', 'sword']);
  assert.deepEqual(scenePropsFor({ text: 'Không có gì.', castingLock }), []);
});
