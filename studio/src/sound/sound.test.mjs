import test from 'node:test';
import assert from 'node:assert/strict';
import { SFX_PRESET_FILES } from '../audio-presets.mjs';
import { buildAudioTracks } from '../scene-compiler/audio.mjs';
import { stagingChecks } from '../../../agent/src/pipeline/rule-guards.mjs';
import { analyzeSceneSound, DEFAULT_SFX_MAPPING } from './index.mjs';

test('every proposed DEFAULT_SFX_MAPPING entry points to a real SFX_PRESET_FILES asset', () => {
  for (const m of DEFAULT_SFX_MAPPING) {
    assert.ok(SFX_PRESET_FILES[m.preset], `Missing preset ${m.preset} in SFX_PRESET_FILES`);
    assert.equal(m.file, SFX_PRESET_FILES[m.preset]);
  }
});

test('analyzeSceneSound flags triggers missing SFX within ±6f and stays quiet when covered', () => {
  const plan = {
    version: 2,
    id: 'sound-check',
    beats: [
      { id: 'b1', frames: 48, actors: [{ who: 'a', motion: 'walk-in-left' }], impact: true },
      { id: 'b2', frames: 48, flash: 'white', slashWave: 'diagonal-slash', actors: [] },
    ],
  };
  const uncovered = analyzeSceneSound(plan, { audioTracks: [] });
  assert.equal(uncovered.missingSfx.length, 4);
  assert.ok(uncovered.missingSfx.every(m => Number.isInteger(m.frame)));

  const covered = analyzeSceneSound(plan, {
    audioTracks: [
      { role: 'bgm', volume: 0.2 },
      { role: 'sfx', from: 2, volume: 0.85 },
      { role: 'sfx', from: 48, volume: 0.7 },
    ],
  });
  assert.equal(covered.missingSfx.length, 0);
  assert.deepEqual(covered.volumesByRole, { bgm: [0.2], ambience: [], sfx: [0.85, 0.7] });
});

test('buildAudioTracks emits autoSfx only when audio.autoSfx === true and skips already-covered cues', async () => {
  const fakePrep = async (preset, { kind = 'sfx' } = {}) => ({ publicPath: `audio/${kind}-${preset}.mp3`, durationSec: 1.0 });
  const basePlan = {
    id: 'auto-sfx-test',
    beats: [
      { id: 'b1', frames: 48, actors: [{ who: 'a', motion: 'walk-in-left' }], impact: true },
      { id: 'b2', frames: 48, flash: 'white', sfx: { preset: 'chime', at: 0 }, actors: [] },
    ],
  };

  const off = await buildAudioTracks(basePlan, { prepareAudioPreset: fakePrep });
  assert.equal(off.length, 1, 'Without audio.autoSfx, only explicit cut.sfx is emitted');

  const on = await buildAudioTracks({ ...basePlan, audio: { autoSfx: true } }, { prepareAudioPreset: fakePrep });
  const presets = on.map(t => t.preset).sort();
  assert.deepEqual(presets, ['chime', 'footsteps', 'impact']);
});

test('stagingChecks skips label-only different-depth warnings under stage.placement=depth when StageIR geometry is clean', () => {
  const actors = [{ who: 'a', at: 500, depth: 'near' }, { who: 'b', at: 700, depth: 'far' }];
  const flat = [{ beat: { id: 'b1' }, cut: { index: 0, actors }, label: 'beat b1' }];
  const legacy = stagingChecks({ location: 'room' }, flat);
  assert.equal(legacy.length, 1);

  const depthPlan = { location: 'room', stage: { placement: 'depth' } };
  const cleanIR = {
    cuts: [{
      beatId: 'b1', cutIndex: 0, from: 0, to: 48,
      actors: [
        { who: 'a', x: 500, y: 960, h: 600, z: 120, pieces: [{ x: 500, w: 200, from: 0, to: 48 }] },
        { who: 'b', x: 900, y: 840, h: 480, z: 100, pieces: [{ x: 900, w: 160, from: 0, to: 48 }] },
      ],
    }],
  };
  assert.deepEqual(stagingChecks(depthPlan, flat, { stageIR: cleanIR }), []);

  const occludedIR = {
    cuts: [{
      beatId: 'b1', cutIndex: 0, from: 0, to: 48,
      actors: [
        { who: 'a', x: 500, y: 960, h: 600, z: 120, pieces: [{ x: 500, w: 260, from: 0, to: 48 }] },
        { who: 'b', x: 500, y: 900, h: 550, z: 100, pieces: [{ x: 500, w: 240, from: 0, to: 48 }] },
      ],
    }],
  };
  assert.equal(stagingChecks(depthPlan, flat, { stageIR: occludedIR }).length, 1);
});
