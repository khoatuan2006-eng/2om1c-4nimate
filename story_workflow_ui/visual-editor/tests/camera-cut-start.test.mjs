// [C1] at the first frame of a cut (DeepSeek V4 Pro, real runs on EP08-S01: Tsunade out of frame "lúc đầu cut" at b3, b5,
// b6, b8; Naruto at b7). A staged (DSL) scene compiles with stageContinuity, so every cut's first camera key was bounded
// against the previous cut's last one (limitCameraCut) without asking who the cut is about: the start was a blend of
// the old framing and the new, and a cut-in on someone at the other side of the set began with that person off the
// edge for its first 12 frames. The bound now gives way until the cut's subjects are in frame.
// Fixture: the frozen EP08-S01 case (evals/labeled, real casting and timing locks). The model's own files from those
// runs are not in the repo, so the direction is the frozen plan's own cuts written in the DSL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { caseEnv, evaluateDirection, labeledCases } from '../evals/director-bench.mjs';
import { CAMERA_DRIFT_SAME_SHOT_PX, cutSubjects, facesFitCamera, limitCameraCut } from '../scene-compiler/camera.mjs';

const ep08 = labeledCases().find(c => c.id === 'label-ep08-S01');
const blocking = { tavernKeeper: 'left', narutoCoat: 'center', tsunade: 'right' };
// the frozen plan's cuts: a medium on the speaker, then a close (push-in / zoom-punch) on one person
const cuts = {
  b1: [['medium', ['narutoCoat', 'tsunade'], 'drift'], ['close', 'tavernKeeper', 'push-in']],
  b2: [['medium', 'tsunade', 'drift'], ['close', 'narutoCoat', 'zoom-punch']],
  b3: [['close', ['tsunade', 'narutoCoat'], 'push-in']],
  b4: [['medium', 'narutoCoat', 'drift'], ['close', 'narutoCoat', 'off']],
  b5: [['medium', 'tsunade', 'drift'], ['close', 'tsunade', 'push-in']],
  b6: [['medium', 'narutoCoat', 'drift'], ['close', 'narutoCoat', 'off']],
  b7: [['medium', ['narutoCoat', 'tsunade'], 'drift'], ['close', 'tsunade', 'push-in']],
  b8: [['medium', 'tsunade', 'drift'], ['close', 'tsunade', 'push-in']],
};
const direction = {
  version: 1, scene: 'S01',
  stage: { location: 'tanzakuTavern', blocking, props: { diceTable: 'center-left' } },
  beats: Object.entries(cuts).map(([ref, list]) => ({ ref, cuts: list.map(([shot, on, camera], i) => ({ _intent: `Cut ${i + 1} của ${ref}: ${shot} vào ${[on].flat().join(' và ')}`, shot, on, camera })) })),
};

test('EP08-S01 in the DSL: no cut starts with the person it is about off the frame', async () => {
  const env = caseEnv(ep08, mkdtempSync(join(tmpdir(), 'ep08-cut-start-')));
  const result = await evaluateDirection(env, { direction });
  assert.equal(result.compiled, true);
  assert.equal(result.plan.stageContinuity, true, 'a staged scene runs the bounded camera this test is about');
  // before the fix: 'beat b2[0]: [C1] (khung nháp) "tsunade" là người cut này nói tới nhưng mặt ở ngoài khung lúc đầu cut'
  assert.deepEqual(result.errors.filter(e => /\[C1\]|\[C6\]/.test(e)), []);
});

test('limitCameraCut: the bound holds while the subject fits, and gives way only as far as the subject needs', () => {
  const span = { from: 0, endFrame: 60, a: { x: 400, y: 0, scale: 1.42 }, b: { x: 430, y: 0, scale: 1.45 }, midKeys: [] };
  const previous = { x: -400, y: 0, scale: 1.42 };
  // nobody to keep: the start is held inside the same-size drift bound from the previous framing
  const bare = limitCameraCut(span, previous, true);
  assert.ok(Math.abs(bare.a.x - previous.x) < CAMERA_DRIFT_SAME_SHOT_PX);
  // the subject at world x 1400 (h 600) is off the right edge at that bounded start; the start moves on until it fits
  const subject = [{ x: 1400, h: 600, face: 0.12 }];
  assert.equal(facesFitCamera(subject, bare.a), false);
  const kept = limitCameraCut(span, previous, true, subject);
  assert.equal(facesFitCamera(subject, kept.a), true);
  assert.ok(kept.a.x > bare.a.x && kept.a.x < span.a.x, 'it still starts between the two framings, not on the new one');
  assert.equal(kept.midKeys[0].frame, 12, 'and reaches its own framing at the usual settle key');
  // a subject already in frame at the bounded start changes nothing
  assert.deepEqual(limitCameraCut(span, previous, true, [{ x: 700, h: 600, face: 0.12 }]), bare);
  // a subject the cut's own framing does not show either: nothing to blend toward, the cut starts on its framing
  assert.deepEqual(limitCameraCut(span, previous, true, [{ x: 3000, h: 600, face: 0.12 }]), span);
});

test('cutSubjects: focus first, then the speaker, then the person a close frames, else everyone', () => {
  const e = ['a', 'b', 'c'].map((who, i) => ({ who, x: 400 * (i + 1), h: 600 }));
  const who = list => list.map(x => x.who);
  assert.deepEqual(who(cutSubjects(e, { focusSet: new Set(['b']) })), ['b']);
  assert.deepEqual(who(cutSubjects(e, { focusSet: new Set(['b']), speaker: 'c' })), ['b', 'c'], 'a wider shot on b while c speaks keeps c too');
  assert.deepEqual(who(cutSubjects(e, { focusSet: new Set(['b']), speaker: 'c', closeUp: true })), ['b'], 'a close on the listener is a reaction shot');
  assert.deepEqual(who(cutSubjects(e, { speaker: 'c' })), ['c']);
  assert.deepEqual(who(cutSubjects(e, { closeUp: true, primaryWho: 'a' })), ['a']);
  assert.deepEqual(who(cutSubjects(e, {})), ['a', 'b', 'c']);
});
