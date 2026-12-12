// P2.3 Rhythm / Edit Engine: measurement, auto-ratio allocation, and cut-length / J-L cut suggestions.
import { expandBeatCuts } from '../scene-compiler/beats.mjs';
import {
  SHOT_BOUNDS,
  STRONG_MOTIONS,
  actionMinFrames,
  extractSpeechText,
  hasCutAction,
  hasCutMoodOrFx,
  resolveAutoCutFrames,
  shotCategoryOf,
  startsOnAction,
} from './auto-ratio.mjs';

export const DEFAULT_FPS = 30;
export {
  SHOT_BOUNDS,
  STRONG_MOTIONS,
  actionMinFrames,
  hasCutAction,
  hasCutMoodOrFx,
  resolveAutoCutFrames,
  shotCategoryOf,
  startsOnAction,
};

function findBeatCue(beat, bi, cues) {
  if (!Array.isArray(cues) || !cues.length) return null;
  return cues.find(c => c?.cueId?.endsWith(`-${beat.id}`) || c?.cueId === beat.id) ?? cues[bi] ?? null;
}

/**
 * Analyze cut lengths, speech pacing, action cuts, and BGM beat availability for one scene plan.
 */
export function analyzeSceneRhythm(plan, { cues = [], timingLock = null, fps = DEFAULT_FPS, padFrames = 0 } = {}) {
  const cuts = [];
  const beats = plan?.beats ?? [];

  beats.forEach((beat, bi) => {
    const lockBeat = timingLock?.beats?.[beat.id];
    const totalBeatFrames = Number.isFinite(beat?.frames) ? beat.frames : (lockBeat?.frames ?? 90);
    const expanded = expandBeatCuts({ ...beat, frames: totalBeatFrames });
    const cue = findBeatCue(beat, bi, cues);
    const lockAudioSec = Number.isFinite(lockBeat?.audioFrames) ? lockBeat.audioFrames / fps : lockBeat?.durationSec;
    const rawSec = Number.isFinite(cue?.durationSec) ? cue.durationSec : lockAudioSec;
    const beatAudioFrames = Number.isFinite(rawSec) ? Math.round(rawSec * fps) : null;
    const beatAudioSource = Number.isFinite(cue?.durationSec) ? 'cue-audio' : (Number.isFinite(lockAudioSec) ? 'timing-lock' : 'estimated');

    for (const cut of expanded) {
      const label = `beat ${beat.id}${beat.cuts ? `[${cut.index}]` : ''}`;
      const shot = shotCategoryOf(cut);
      const speechText = extractSpeechText(cut, beat);
      const hasSpeech = speechText.length > 0;
      const speechChars = speechText.length;
      const speechWords = hasSpeech ? speechText.split(/\s+/).filter(Boolean).length : 0;

      let audioFrames = null;
      let audioSource = 'estimated';
      if (hasSpeech) {
        if (beatAudioFrames !== null && totalBeatFrames > 0) {
          audioFrames = Math.max(1, Math.round(beatAudioFrames * (cut.frames / totalBeatFrames)));
          audioSource = beatAudioSource;
        } else {
          audioFrames = Math.max(12, Math.round(speechWords * 5.5));
        }
      }
      const requiredReadFrames = hasSpeech
        ? (audioSource === 'estimated' ? Math.max(12, Math.round(speechWords * 5.5)) : audioFrames + padFrames)
        : 0;
      const tooShort = hasSpeech && cut.frames < requiredReadFrames;
      const hasAction = hasCutAction(cut);
      const exemptLong = hasAction || hasCutMoodOrFx(cut, beat);
      const tooLong = cut.frames > 90 && !hasAction;

      cuts.push({
        label,
        beatId: beat.id,
        cutIndex: cut.index,
        shot,
        frames: cut.frames,
        hasSpeech,
        speechText,
        speechChars,
        speechWords,
        audioFrames,
        requiredReadFrames,
        audioSource,
        speaker: cut.speaker ?? (typeof cut.speech === 'object' ? cut.speech?.who : null) ?? beat.speaker ?? null,
        location: cut.location?.asset ?? beat.location?.asset ?? plan?.location?.asset ?? null,
        tooShort,
        tooLong,
        exemptLong,
        hasAction,
        startsOnAction: startsOnAction(cut),
      });
    }
  });

  return {
    sceneId: plan?.id ?? null,
    fps,
    totalFrames: cuts.reduce((s, c) => s + c.frames, 0),
    cuts,
  };
}

/**
 * Emit non-blocking [RHYTHM] warnings for guardScene (long static cuts without exemption, or too-short speech cuts).
 */
export function rhythmWarnings(plan, opts = {}) {
  const t0 = performance.now();
  const analysis = analyzeSceneRhythm(plan, opts);
  const warnings = [];
  for (const c of analysis.cuts) {
    const maxShot = (SHOT_BOUNDS[c.shot] ?? SHOT_BOUNDS.medium).max;
    if (c.tooLong && !c.exemptLong) {
      warnings.push(`[RHYTHM] ${c.label}: dài ${c.frames}f, tĩnh, đề xuất ≤ ${maxShot}f`);
    }
    if (c.tooShort) {
      warnings.push(`[RHYTHM] ${c.label}: thoại cần ${c.requiredReadFrames}f nhưng cut chỉ dài ${c.frames}f`);
    }
  }
  return { warnings, elapsedMs: +(performance.now() - t0).toFixed(2) };
}

/**
 * Suggest cut durations and optional J/L audio overlaps for a scene plan (advisory only, does not mutate plan).
 */
export function suggestCutLengths(plan, opts = {}) {
  const {
    fps = DEFAULT_FPS,
    bpm = null,
    cues = [],
    bounds = SHOT_BOUNDS,
    allowJL = true,
  } = opts;
  const analysis = analyzeSceneRhythm(plan, { cues, fps });
  const beatFrames = bpm > 0 ? Math.max(4, Math.round((60 / bpm) * fps)) : null;

  return analysis.cuts.map((c, i) => {
    const b = bounds[c.shot] ?? SHOT_BOUNDS.medium;
    let suggested = c.frames;
    const reasons = [];

    if (c.hasSpeech) {
      const minForSpeech = Math.max(b.min, c.audioFrames ?? Math.ceil(c.speechWords * 5.5));
      if (suggested < minForSpeech) {
        suggested = minForSpeech;
        reasons.push(`nới lên ${minForSpeech}f để đủ thời gian đọc (${c.audioSource === 'cue-audio' ? 'audio cue' : `${c.speechWords} từ`})`);
      }
    }

    if (suggested < b.min) {
      suggested = b.min;
      reasons.push(`chạm ngưỡng tối thiểu ${b.min}f của cỡ ${c.shot}`);
    } else if (suggested > b.max && !c.hasSpeech && !c.hasAction) {
      suggested = b.max;
      reasons.push(`cắt bớt xuống tối đa ${b.max}f của cỡ ${c.shot} (không thoại/hành động)`);
    } else if (c.tooLong) {
      suggested = Math.min(suggested, b.max);
      reasons.push(`cut tĩnh > 90f không có hành động, rút gọn còn ${suggested}f`);
    }

    if (beatFrames) {
      const snapped = Math.max(b.min, Math.round(suggested / beatFrames) * beatFrames);
      if (snapped !== suggested) {
        suggested = snapped;
        reasons.push(`khớp lưới nhịp ${bpm} BPM (${beatFrames}f/beat)`);
      }
    }

    let audioLeadFrames = 0;
    let audioTailFrames = 0;
    if (allowJL && i > 0) {
      const prev = analysis.cuts[i - 1];
      if (c.hasSpeech && prev.speaker !== c.speaker && c.frames >= 24) {
        audioLeadFrames = Math.min(10, Math.floor(c.frames * 0.25));
      }
      if (!c.hasSpeech && prev.hasSpeech && c.frames >= 24) {
        audioTailFrames = Math.min(8, Math.floor(c.frames * 0.25));
      }
    }

    if (!reasons.length) reasons.push('giữ nguyên');
    return {
      label: c.label,
      shot: c.shot,
      current: c.frames,
      suggested,
      min: b.min,
      max: b.max,
      audioLeadFrames,
      audioTailFrames,
      reasons,
    };
  });
}
