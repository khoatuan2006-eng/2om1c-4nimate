// P2.4 Sound Design Engine (measurement + preset mapping proposal only, not wired into compiler).
import { SFX_PRESET_FILES } from '../audio-presets.mjs';
import { expandBeatCuts } from '../scene-compiler/beats.mjs';

export const DEFAULT_SFX_MAPPING = Object.freeze([
  { category: 'walk/run', trigger: 'walk-in-left / walk-in-right / step-in', preset: 'footsteps', file: SFX_PRESET_FILES.footsteps },
  { category: 'walk/run', trigger: 'run-left / run-right', preset: 'ninja-run', file: SFX_PRESET_FILES['ninja-run'] },
  { category: 'walk/run', trigger: 'dash-left / dash-right / slide-in-* / leap-out-*', preset: 'whoosh', file: SFX_PRESET_FILES.whoosh },
  { category: 'walk/run', trigger: 'drop-in', preset: 'body-thud', file: SFX_PRESET_FILES['body-thud'] },
  { category: 'impact/hitstop', trigger: 'impact / hitstop', preset: 'impact', file: SFX_PRESET_FILES.impact },
  { category: 'strong-fx', trigger: 'impactFrame', preset: 'tension-hit', file: SFX_PRESET_FILES['tension-hit'] },
  { category: 'strong-fx', trigger: 'flash', preset: 'chime', file: SFX_PRESET_FILES.chime },
  { category: 'strong-fx', trigger: 'slashWave', preset: 'katana-slash', file: SFX_PRESET_FILES['katana-slash'] },
  { category: 'strong-fx', trigger: 'lightning', preset: 'jutsu-lightning', file: SFX_PRESET_FILES['jutsu-lightning'] },
  { category: 'strong-fx', trigger: 'signatureFx (sharingan/mangekyou)', preset: 'sharingan', file: SFX_PRESET_FILES.sharingan },
]);

const WALK_RUN_MOTIONS = new Set([
  'walk-in-left', 'walk-in-right', 'step-in',
  'run-left', 'run-right',
  'dash-left', 'dash-right', 'slide-in-left', 'slide-in-right', 'leap-out-left', 'leap-out-right', 'drop-in',
]);

function collectSfxFrames(plan, audioTracks) {
  if (Array.isArray(audioTracks) && audioTracks.length) {
    return audioTracks.filter(t => t.role === 'sfx' && Number.isFinite(t.from)).map(t => t.from);
  }
  const frames = [];
  let cursor = 0;
  for (const beat of plan?.beats ?? []) {
    const bf = Number.isFinite(beat?.frames) ? beat.frames : 90;
    for (const cut of expandBeatCuts({ ...beat, frames: bf })) {
      for (const s of [].concat(cut.sfx ?? [])) {
        if (!s) continue;
        const at = typeof s === 'object' ? (s.at ?? 0) : 0;
        frames.push(cursor + Math.min(at, Math.max(0, cut.frames - 3)));
      }
      cursor += cut.frames;
    }
  }
  return frames;
}

/**
 * Scan a plan + compiled audioTracks for action/FX cuts missing nearby SFX (±toleranceFrames)
 * and collect volume/duckVolume metadata by role.
 */
export function analyzeSceneSound(plan, { audioTracks = [], toleranceFrames = 6 } = {}) {
  const sfxFrames = collectSfxFrames(plan, audioTracks);
  const hasNearSfx = frame => sfxFrames.some(sf => Math.abs(sf - frame) <= toleranceFrames);
  const missingSfx = [];
  let cursor = 0;

  for (const beat of plan?.beats ?? []) {
    const bf = Number.isFinite(beat?.frames) ? beat.frames : 90;
    for (const cut of expandBeatCuts({ ...beat, frames: bf })) {
      const label = `beat ${beat.id}${beat.cuts ? `[${cut.index}]` : ''}`;
      const cutFrom = cursor;
      const triggers = [];

      for (const a of cut.actors ?? []) {
        const m = typeof a?.motion === 'string' ? a.motion : a?.motion?.type;
        if (WALK_RUN_MOTIONS.has(m)) triggers.push({ category: 'walk/run', trigger: m, frame: cutFrom });
      }
      const atOf = v => (v && typeof v === 'object' && Number.isFinite(v.at) ? v.at : 0);
      if (cut.impact) triggers.push({ category: 'impact/hitstop', trigger: 'impact', frame: cutFrom + atOf(cut.impact) });
      if (cut.hitstop) triggers.push({ category: 'impact/hitstop', trigger: 'hitstop', frame: cutFrom + Math.round(cut.frames * (typeof cut.hitstop === 'object' && Number.isFinite(cut.hitstop.atRatio) ? cut.hitstop.atRatio : 0.25)) });
      if (cut.impactFrame) triggers.push({ category: 'strong-fx', trigger: 'impactFrame', frame: cutFrom + atOf(cut.impactFrame) });
      if (cut.flash) triggers.push({ category: 'strong-fx', trigger: 'flash', frame: cutFrom + atOf(cut.flash) });
      if (cut.slashWave) triggers.push({ category: 'strong-fx', trigger: 'slashWave', frame: cutFrom + atOf(cut.slashWave) });
      if (cut.lightning) triggers.push({ category: 'strong-fx', trigger: 'lightning', frame: cutFrom });

      for (const tr of triggers) {
        if (!hasNearSfx(tr.frame)) missingSfx.push({ label, ...tr });
      }
      cursor += cut.frames;
    }
  }

  const volumesByRole = { bgm: [], ambience: [], sfx: [] };
  for (const t of audioTracks ?? []) {
    if (volumesByRole[t.role] && Number.isFinite(t.volume)) volumesByRole[t.role].push(t.volume);
  }

  return { sceneId: plan?.id ?? null, missingSfx, volumesByRole };
}

function mapTriggerPreset(trigger) {
  if (trigger === 'walk-in-left' || trigger === 'walk-in-right' || trigger === 'step-in') return 'footsteps';
  if (trigger === 'run-left' || trigger === 'run-right') return 'ninja-run';
  if (trigger === 'drop-in') return 'body-thud';
  if (trigger === 'impact' || trigger === 'hitstop') return 'impact';
  if (trigger === 'impactFrame') return 'tension-hit';
  if (trigger === 'flash') return 'chime';
  if (trigger === 'slashWave') return 'katana-slash';
  if (trigger === 'lightning') return 'jutsu-lightning';
  return 'whoosh';
}

/**
 * Compute opt-in auto-SFX events for a scene when `plan.audio?.autoSfx === true`,
 * deduplicating identical preset+frame within ±toleranceFrames.
 */
export function planAutoSfx(plan, audioTracks = [], { toleranceFrames = 6 } = {}) {
  const { missingSfx } = analyzeSceneSound(plan, { audioTracks, toleranceFrames });
  const planned = [];
  for (let i = 0; i < missingSfx.length; i++) {
    const m = missingSfx[i];
    const preset = mapTriggerPreset(m.trigger);
    if (!SFX_PRESET_FILES[preset]) continue;
    if (planned.some(p => p.preset === preset && Math.abs(p.frame - m.frame) <= toleranceFrames)) continue;
    planned.push({
      preset,
      frame: m.frame,
      idSuffix: `autosfx-${i}-${preset}`,
      category: m.category,
      trigger: m.trigger,
    });
  }
  return planned;
}
