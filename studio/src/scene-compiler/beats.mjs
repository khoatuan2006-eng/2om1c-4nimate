// Beat-to-cut expansion keeping total beat frames exact.
import { resolveAutoCutFrames } from '../rhythm/auto-ratio.mjs';

/** Expand a beat into 1..N visual cuts whose frames sum strictly to beat.frames. */
export function expandBeatCuts(beat) {
  if (!beat.cuts?.length) {
    return [{
      index: 0, frames: beat.frames,
      shot: beat.shot, framing: beat.framing, angle: beat.angle, speaker: beat.speaker, speech: beat.speech, location: beat.location, camera: beat.camera, cameraShake: beat.cameraShake,
      lines: beat.lines, backdrop: beat.backdrop, hitstop: beat.hitstop, popText: beat.popText, lottieFx: beat.lottieFx, mangaPanels: beat.mangaPanels, flash: beat.flash, mood: beat.mood, particles: beat.particles, impact: beat.impact, lightning: beat.lightning, sfxText: beat.sfxText, shake: beat.shake,
      cutTransition: beat.cutTransition, filmBurn: beat.filmBurn, halftone: beat.halftone, letterbox: beat.letterbox, portalGlow: beat.portalGlow, swarm: beat.swarm, dof: beat.dof, sfx: beat.sfx,
      impactFrame: beat.impactFrame, lighting: beat.lighting, splitPanel: beat.splitPanel,
      titleCard: beat.titleCard, slashWave: beat.slashWave, beatPulse: beat.beatPulse, beatPunch: beat.beatPunch,
      ambientGrade: beat.ambientGrade, contactShadow: beat.contactShadow, foreground: beat.foreground, eyeCut: beat.eyeCut, reactionCorner: beat.reactionCorner, focusRack: beat.focusRack, signatureFx: beat.signatureFx,
      focus: beat.focus, focusProp: beat.focusProp, solo: beat.solo, leave: beat.leave, leaveProps: beat.leaveProps,
      actors: beat.actors ?? [], props: beat.props ?? [], clips: beat.clips ?? [], panel: beat.panel, fx: beat.fx ?? [],
    }];
  }
  const auto = resolveAutoCutFrames(beat);
  let raw;
  if (auto) {
    raw = auto;
  } else {
    const weights = beat.cuts.map(c => c.ratio ?? 1), sum = weights.reduce((a, b) => a + b, 0);
    raw = weights.map(w => Math.max(6, Math.round(beat.frames * (w / sum))));
    const diff = beat.frames - raw.reduce((a, b) => a + b, 0);
    raw[raw.length - 1] = Math.max(6, raw[raw.length - 1] + diff);
  }
  const hasCutSpeech = beat.cuts.some(c => c.speech !== undefined);
  const beatSpeaker = beat.speaker ?? (typeof beat.speech === 'object' ? beat.speech?.who : undefined);
  return beat.cuts.map((c, i) => ({
    index: i, frames: raw[i],
    shot: c.shot ?? beat.shot, framing: c.framing ?? beat.framing, angle: c.angle ?? beat.angle,
    speaker: c.speaker ?? (hasCutSpeech ? (i === 0 ? beatSpeaker : undefined) : beatSpeaker),
    speech: (!hasCutSpeech && beat.speech !== undefined) ? undefined : c.speech,
    location: c.location ?? beat.location, camera: c.camera ?? beat.camera,
    cameraShake: c.cameraShake ?? (i === 0 ? beat.cameraShake : undefined),
    lines: c.lines, backdrop: c.backdrop ?? beat.backdrop, hitstop: c.hitstop ?? (i === 0 ? beat.hitstop : undefined), popText: c.popText ?? (i === 0 ? beat.popText : undefined), lottieFx: c.lottieFx ?? (i === 0 ? beat.lottieFx : undefined), mangaPanels: c.mangaPanels ?? (i === 0 ? beat.mangaPanels : undefined), flash: c.flash, mood: c.mood ?? beat.mood, particles: c.particles, impact: c.impact, lightning: c.lightning, sfxText: c.sfxText, shake: c.shake,
    cutTransition: c.cutTransition, filmBurn: c.filmBurn ?? beat.filmBurn, halftone: c.halftone ?? beat.halftone, letterbox: c.letterbox ?? beat.letterbox, portalGlow: c.portalGlow, swarm: c.swarm, dof: c.dof ?? beat.dof, sfx: c.sfx ?? (i === 0 ? beat.sfx : undefined),
    impactFrame: c.impactFrame ?? (i === 0 ? beat.impactFrame : undefined), lighting: c.lighting ?? beat.lighting, splitPanel: c.splitPanel,
    titleCard: c.titleCard ?? (i === 0 ? beat.titleCard : undefined),
    slashWave: c.slashWave ?? (i === 0 ? beat.slashWave : undefined),
    beatPulse: c.beatPulse ?? beat.beatPulse,
    beatPunch: c.beatPunch ?? (i === 0 ? beat.beatPunch : undefined),
    focus: c.focus ?? beat.focus, focusProp: c.focusProp ?? beat.focusProp, solo: c.solo ?? beat.solo, leave: c.leave ?? (i === 0 ? beat.leave : undefined), leaveProps: c.leaveProps ?? (i === 0 ? beat.leaveProps : undefined),
    ambientGrade: c.ambientGrade !== undefined ? c.ambientGrade : beat.ambientGrade, contactShadow: c.contactShadow !== undefined ? c.contactShadow : beat.contactShadow,
    foreground: c.foreground !== undefined ? c.foreground : beat.foreground, eyeCut: c.eyeCut ?? (i === 0 ? beat.eyeCut : undefined), reactionCorner: c.reactionCorner ?? (i === 0 ? beat.reactionCorner : undefined), focusRack: c.focusRack ?? (i === 0 ? beat.focusRack : undefined),
    signatureFx: c.signatureFx ?? (i === 0 ? beat.signatureFx : undefined),
    actors: c.actors ?? [], props: c.props ?? [], clips: c.clips ?? [], panel: c.panel ?? (i === 0 ? beat.panel : undefined), fx: c.fx ?? [],
  }));
}
