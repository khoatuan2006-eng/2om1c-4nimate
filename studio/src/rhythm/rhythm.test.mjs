import {editorRoot} from '../../../workspace-paths.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { analyzeSceneRhythm, rhythmWarnings, SHOT_BOUNDS, suggestCutLengths } from './index.mjs';
import { expandBeatCuts } from '../scene-compiler/beats.mjs';

test('suggestCutLengths enforces per-shot min/max bounds and shortens static >90f cuts', () => {
  const plan = {
    version: 2,
    id: 'rhythm-bounds',
    beats: [
      { id: 'b1', frames: 10, shot: 'wide', actors: [] },
      { id: 'b2', frames: 120, shot: 'close', actors: [] },
    ],
  };
  const res = suggestCutLengths(plan);
  assert.equal(res[0].current, 10);
  assert.equal(res[0].suggested, SHOT_BOUNDS.wide.min);
  assert.equal(res[1].current, 120);
  assert.equal(res[1].suggested, SHOT_BOUNDS.close.max);
});

test('suggestCutLengths expands too-short speech cuts and snaps to optional BPM grid', () => {
  const plan = {
    version: 2,
    id: 'rhythm-speech',
    beats: [
      {
        id: 'b1',
        frames: 24,
        shot: 'medium',
        speech: { who: 'hero', text: 'Một hai ba bốn năm sáu bảy tám chín mười mười-một mười-hai.' },
      },
    ],
  };
  const noBpm = suggestCutLengths(plan);
  assert.ok(noBpm[0].suggested >= 66, `Expected >= 66f for 12 words, got ${noBpm[0].suggested}`);

  const withBpm = suggestCutLengths(plan, { bpm: 120, fps: 30 }); // 15f per beat (66 -> 60 or 75)
  assert.equal(withBpm[0].suggested % 15, 0);
  assert.ok(withBpm[0].reasons.some(r => r.includes('120 BPM')));
});

test('suggestCutLengths suggests J-cut (audioLeadFrames) and L-cut (audioTailFrames) metadata', () => {
  const plan = {
    version: 2,
    id: 'rhythm-jl',
    beats: [
      { id: 'b1', frames: 48, shot: 'medium', speaker: 'a', speech: { who: 'a', text: 'Câu thứ nhất.' } },
      { id: 'b2', frames: 48, shot: 'close', speaker: 'b', speech: { who: 'b', text: 'Câu đáp lại.' } },
      { id: 'b3', frames: 48, shot: 'close', actors: [{ who: 'a' }] },
    ],
  };
  const res = suggestCutLengths(plan);
  assert.ok(res[1].audioLeadFrames > 0, 'New speaker cut should suggest J-cut lead');
  assert.ok(res[2].audioTailFrames > 0, 'Silent reaction cut after speech should suggest L-cut tail');
});

test('analyzeSceneRhythm reads real cue audio duration when available and detects action cuts', () => {
  const snapPath = resolve(editorRoot, 'test-fixtures/compiler-snapshots/scenes/naruto-hac-hoa__ep01__S01.json');
  const raw = JSON.parse(readFileSync(snapPath, 'utf8'));
  const analysis = analyzeSceneRhythm(raw.plan, { cues: raw.cues ?? [] });
  assert.ok(analysis.cuts.length > 0);
  assert.ok(analysis.cuts.some(c => c.audioSource === 'cue-audio'));
});

test('rhythmWarnings flags unexempted long static cuts and too-short speech cuts, and honors mood/fx/reason exemptions', () => {
  const plan = {
    version: 2,
    id: 'rhythm-warn',
    beats: [
      { id: 'b1', frames: 120, shot: 'medium', actors: [] },
      { id: 'b2', frames: 120, shot: 'medium', mood: 'tension', actors: [] },
      { id: 'b3', frames: 120, shot: 'medium', particles: 'embers', actors: [] },
      { id: 'b4', frames: 120, shot: 'medium', _intent: 'Lý do: giữ nhịp lặng sau cao trào', actors: [] },
      { id: 'b5', frames: 40, shot: 'close', speech: { who: 'a', text: 'Câu thoại rất dài' } },
    ],
  };
  const timingLock = { fps: 30, beats: { b1: { frames: 120 }, b2: { frames: 120 }, b3: { frames: 120 }, b4: { frames: 120 }, b5: { frames: 40, audioFrames: 50 } } };
  const res = rhythmWarnings(plan, { timingLock, padFrames: 5 });
  assert.equal(res.warnings.length, 2);
  assert.match(res.warnings[0], /^\[RHYTHM\] beat b1: dài 120f, tĩnh, đề xuất ≤ 90f$/);
  assert.match(res.warnings[1], /^\[RHYTHM\] beat b5: thoại cần 55f nhưng cut chỉ dài 40f$/);
});

test('expandBeatCuts with ratio="auto" preserves exact beat.frames, keeps speech readable, honors shot bounds, and leaves numeric beats untouched', () => {
  const autoBeat = {
    id: 'b1',
    frames: 150,
    quote: 'Minh bước ra rồi hô lớn.',
    cuts: [
      { shot: 'wide', camera: 'off', actors: [] },
      { shot: 'close', camera: 'push-in', speech: { who: 'hero', text: 'Một hai ba bốn năm sáu bảy tám chín mười.' }, ratio: 'auto', actors: [{ who: 'hero', motion: 'nod' }] },
      { shot: 'medium', ratio: 'auto', actors: [{ who: 'hero', motion: { type: 'step-in', frames: 24 } }] },
    ],
  };
  const fixedBeat = {
    id: 'b2',
    frames: 120,
    cuts: [{ ratio: 0.25, shot: 'wide' }, { ratio: 0.75, shot: 'close' }],
  };
  const expanded = expandBeatCuts({ ...autoBeat, cuts: autoBeat.cuts.map(c => ({ ...c, ratio: c.ratio ?? 'auto' })) });
  assert.equal(expanded.length, 3);
  assert.equal(expanded.reduce((s, c) => s + c.frames, 0), 150);
  assert.ok(expanded[1].frames >= Math.round(10 * 5.5), `speech cut ${expanded[1].frames}f >= 55f`);
  assert.ok(expanded[0].frames >= SHOT_BOUNDS.wide.min && expanded[0].frames <= 90);

  const mixed = expandBeatCuts({
    id: 'b3',
    frames: 120,
    cuts: [
      { ratio: 0.25, shot: 'wide', actors: [] },
      { ratio: 'auto', shot: 'close', speech: { who: 'hero', text: 'Một hai ba bốn năm sáu.' }, actors: [] },
      { ratio: 'auto', shot: 'medium', actors: [] },
    ],
  });
  assert.equal(mixed[0].frames, 30, 'fixed numeric cut ratio keeps its share');
  assert.equal(mixed.reduce((s, c) => s + c.frames, 0), 120);

  const legacy = expandBeatCuts(fixedBeat);
  assert.deepEqual(legacy.map(c => c.frames), [30, 90]);
});
