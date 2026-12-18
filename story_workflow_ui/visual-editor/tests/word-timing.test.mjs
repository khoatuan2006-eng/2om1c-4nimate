import test from 'node:test';
import assert from 'node:assert/strict';
import { findWord, resolveWordAnchors, alignAudio } from '../pipeline/word-timing.mjs';

const words = ['Xin', 'hãy', 'giải', 'phóng', 'một', 'chút', 'chakra,', 'ta', 'sẽ', 'nuốt', 'lấy', 'nó'].map((w, i) => ({ w, start: i * 0.25, end: i * 0.25 + 0.2 }));
const timings = { beats: { b1: { words } } };
const lock = { fps: 30, beats: { b1: { frames: 120 } } };

test('word anchors: cut boundaries, face changes and impacts land on the spoken word', () => {
  assert.equal(findWord(words, 'chakra'), 6);
  assert.equal(findWord(words, 'nuốt lấy'), 9);
  assert.equal(findWord(words, 'rasengan'), -1);
  const dir = { beats: [{ ref: 'b1', cutAtWords: ['chakra'], cuts: [
    { faceSteps: [{ atWord: 'phóng', face: 'x' }] },
    { impact: { atWord: 'nuốt', x: 1, y: 1 }, eyeCut: { who: 'a', atWord: 'nó' } },
  ] }] };
  const { direction, unresolved } = resolveWordAnchors(dir, timings, lock);
  assert.deepEqual(unresolved, []);
  const [c1, c2] = direction.beats[0].cuts;
  assert.equal(c1.ratio, 0.375, '"chakra" starts at 1.5s = frame 45 of 120');
  assert.equal(c2.ratio, 0.625);
  assert.equal(c1.faceSteps[0].atRatio, +(23 / 45).toFixed(3));
  assert.equal(c2.impact.at, 68 - 45, 'frame offset inside cut 2');
  assert.equal(c1.faceSteps[0].atWord, undefined);
  assert.equal(direction.beats[0].cutAtWords, undefined);
  const missing = resolveWordAnchors(dir, null, lock);
  assert.equal(missing.unresolved.length, 4, 'no timings: every anchor is reported, none guessed');
});

test('aligner never downloads: a missing local model is a clear error', () => {
  const run = () => ({ status: 3, stderr: "Chưa có model faster-whisper 'small' trong cache cục bộ" });
  assert.throws(() => alignAudio('a.mp3', 'x', { run }), /cache cục bộ/);
  const ok = () => ({ status: 0, stdout: JSON.stringify({ words: [{ w: 'a', start: 0, end: 0.1 }] }) });
  assert.deepEqual(alignAudio('a.mp3', 'x', { run: ok }), [{ w: 'a', start: 0, end: 0.1 }]);
});
