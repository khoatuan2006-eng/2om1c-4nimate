import assert from 'node:assert/strict';
import test from 'node:test';
import { cameraGrammarChecks } from '../pipeline/camera-grammar.mjs';

const actor = (who, at, look, fields) => ({ who, pose: 'stand', at, look, ...fields });
const beat = (id, ...cuts) => ({ id, quote: 'Fixture', frames: cuts.length * 24, cuts });
const scene = (...beats) => ({
  version: 2, id: 'camera-fixture', location: { asset: 'set' }, lockedStage: true, persistStage: true,
  cast: Object.fromEntries(beats.flatMap(b => b.cuts.flatMap(c => c.actors ?? [])).map(a => [a.who, { asset: 'actor-' + a.who }])),
  beats,
});
const plan = (...cuts) => scene(beat('b1', ...cuts));
const wide = { shot: 'wide' }, close = { shot: 'close' };
const C2 = 'beat b1[2]: [C2] cắt qua lại wide → close → wide cùng bối cảnh (từ beat b1[0], qua beat b1[1]) — cân nhắc giữ một cỡ hoặc ghi rõ lý do cỡ cảnh';
const C12 = 'beat b1[1]: [C12] cặp reverse/OTS từ beat b1[0] lệch hướng nhìn trong đối thoại a ↔ b — b nhìn phải (cần nhìn trái)';
const dialogue = (who, at, look, fields) => ({
  shot: 'close', speech: { who, text: 'Tôi đang nói.' }, actors: [actor(who, at, look)], ...fields,
});

test('a single two-step jump and one-step oscillation emit zero C2 warnings', () => {
  assert.deepEqual(cameraGrammarChecks(plan(wide, close)), []);
  assert.deepEqual(cameraGrammarChecks(plan(wide, {}, wide)), []);
});

test('three-cut ping-pong emits one C2 warning at the returning cut', () => {
  assert.deepEqual(cameraGrammarChecks(plan(wide, close, wide)), [C2]);
  assert.deepEqual(cameraGrammarChecks(plan(close, wide, close)), [
    C2.replace('wide → close → wide', 'close → wide → close'),
  ]);
});

test('changing location on either edge breaks the same-set triplet', () => {
  const location = { asset: 'another set' };
  assert.deepEqual(cameraGrammarChecks(plan(wide, { ...close, location }, wide)), []);
  assert.deepEqual(cameraGrammarChecks(plan(wide, close, { ...wide, location })), []);
});

test('a transition or a declared shot reason on either edge excuses ping-pong', () => {
  assert.deepEqual(cameraGrammarChecks(plan(wide, { ...close, cutTransition: 'dissolve' }, wide)), []);
  assert.deepEqual(cameraGrammarChecks(plan(wide, close, { ...wide, cutTransition: 'dissolve' })), []);
  assert.deepEqual(cameraGrammarChecks(plan(wide, { ...close, _intent: 'Lý do cỡ cảnh: Đọc dấu vết.' }, wide)), []);
  const withBeatReason = plan(wide, close, wide);
  withBeatReason.beats[0].action = 'Lý do cỡ cảnh [3]: Trở lại toàn cảnh để thấy lối thoát.';
  assert.deepEqual(cameraGrammarChecks(withBeatReason), []);
  assert.deepEqual(cameraGrammarChecks(plan(wide, { ...close, _intent: 'Đổi cảm xúc.' }, wide)), [C2]);
});

test('a prop close-up insert emits zero C2 warnings in either position', () => {
  const insert = { ...close, focusProp: 'evidence' };
  assert.deepEqual(cameraGrammarChecks(plan(wide, insert, wide)), []);
  assert.deepEqual(cameraGrammarChecks(plan(close, wide, insert)), []);
});

test('alternating dialogue with one speaker looking away emits one C12 warning', () => {
  assert.deepEqual(cameraGrammarChecks(plan(
    dialogue('a', 500, 'right'),
    dialogue('b', 1300, 'right', { angle: 'reverse' }),
  )), [C12]);
});

test('alternating dialogue that looks away on opposite sides still emits just one warning', () => {
  assert.deepEqual(cameraGrammarChecks(plan(
    dialogue('a', 500, 'left'),
    dialogue('b', 1300, 'right', { angle: 'reverse' }),
  )), [C12.replace('b nhìn phải', 'a nhìn trái (cần nhìn phải), b nhìn phải')]);
});

test('correct geometry, unknown direction and unknown position emit zero C12 warnings', () => {
  const a = dialogue('a', 'left', 'right');
  assert.deepEqual(cameraGrammarChecks(plan(a, dialogue('b', 'right', 'left', { angle: 'reverse' }))), []);
  assert.deepEqual(cameraGrammarChecks(plan(a, dialogue('b', 'right', undefined, { angle: 'reverse' }))), []);
  assert.deepEqual(cameraGrammarChecks(plan(a, dialogue('b', 'keep', 'right', { angle: 'reverse' }))), []);
});

test('reciprocal faceTo establishes an OTS pair without speech, while faceTo a third actor excludes it', () => {
  const a = actor('a', 500, 'right', { faceTo: 'b' });
  const b = actor('b', 1300, 'right', { faceTo: 'a' });
  assert.deepEqual(cameraGrammarChecks(plan({ actors: [a] }, { angle: 'ots', actors: [b] })), [
    C12,
  ]);
  assert.deepEqual(cameraGrammarChecks(plan(
    dialogue('a', 500, 'right'),
    dialogue('b', 1300, 'right', { angle: 'ots', actors: [{ ...b, faceTo: 'third' }] }),
  )), []);
});

test('EP05/S05 b21[2] → b22[0]: reverse coverage and a reply do not establish two speakers', () => {
  const actors = [actor('sarutobi', 960, 'left'), actor('hinata', 1300, 'left')];
  assert.deepEqual(cameraGrammarChecks(scene(
    beat('b21', { shot: 'medium', angle: 'reverse', focus: ['sarutobi', 'hinata'], actors }),
    beat('b22', { shot: 'close', focus: 'hinata', speech: { who: 'hinata', text: 'Thưa ngài Hokage.' }, actors }),
  )), []);
});

test('EP05/S06 b28[0] → b28[1]: both speakers can be looking toward Sarutobi', () => {
  const actors = [
    actor('sarutobi', 960), actor('kakashi', 290, 'right'), actor('sakura', 450, 'right'),
    actor('sasuke', 610, 'right'), actor('ino', 1160, 'left'), actor('shikamaru', 1320, 'left'),
    actor('choji', 1475, 'left'), actor('asuma', 1630, 'left'),
  ];
  assert.deepEqual(cameraGrammarChecks(scene(beat('b28',
    { shot: 'medium', angle: 'reverse', focus: 'shikamaru', speech: { who: 'shikamaru', text: 'Thưa ngài Hokage.' }, actors },
    { shot: 'medium', focus: 'choji', speech: { who: 'choji', text: 'Tôi cũng có ý kiến.' }, actors },
  ))), []);
});

test('EP07/S03 b11[1] → b11[2]: both eyelines point toward the attendant at x 1400', () => {
  const actors = [actor('narutoCoat', 420, 'right'), actor('tsunade', 980, 'right'), actor('tieu-nhi-song-bac', 1400, 'left')];
  assert.deepEqual(cameraGrammarChecks(scene(beat('b11',
    { shot: 'medium', focus: 'tsunade', actors },
    { shot: 'medium', angle: 'ots', actors },
  ))), []);
});

test('guard leaves the plan JSON unchanged when reporting warnings', () => {
  const input = plan(
    dialogue('a', 500, 'right', wide),
    dialogue('b', 1300, 'right', { ...close, angle: 'reverse' }),
    wide,
  );
  const before = JSON.stringify(input);
  assert.deepEqual(cameraGrammarChecks(input), [C12, C2]);
  assert.equal(JSON.stringify(input), before);
});
