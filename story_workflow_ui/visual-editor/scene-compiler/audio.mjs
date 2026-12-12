// Scene audio bed (BGM / ambience) and cut/event SFX compilation.
import { prepareAudioPreset, BGM_DEFAULT_VOLUME, BGM_DEFAULT_DUCK_VOLUME, SFX_DEFAULT_VOLUMES, SFX_SPEECH_GAIN, AMBIENCE_DEFAULT_VOLUME, AMBIENCE_DEFAULT_DUCK_VOLUME } from '../audio-presets.mjs';
import { planAutoSfx } from '../sound/index.mjs';
import { expandBeatCuts } from './beats.mjs';

/** Overlap in frames between two neighbouring bgm/ambience sections. */
const BED_CROSSFADE = 24;

/** bgm/ambience beds and cut effects of a timed plan, in frames. Pure apart from preparing the preset files. */
export async function buildAudioTracks(plan, { prepareAudioPreset: prepAudio = prepareAudioPreset, mediaDirectory } = {}) {
  const fps = plan.timing?.fps ?? 30;
  const totalDuration = plan.beats.reduce((n, b) => n + b.frames, 0);
  const audioTracks = [];
  // A bed is one preset for the whole scene, or sections [{preset}, {at:"b4.2", preset}] that cross-fade into each other.
  const startOf = new Map(); let clock = 0;
  for (const beat of plan.beats) { startOf.set(beat.id, clock); expandBeatCuts(beat).forEach((c, i) => { startOf.set(`${beat.id}.${i + 1}`, clock); clock += c.frames; }); }
  const emitBed = async (spec, role, d) => {
    if (!spec) return;
    const sections = Array.isArray(spec) ? spec : [typeof spec === 'string' ? { preset: spec } : spec];
    for (let i = 0; i < sections.length; i++) {
      const s = sections[i], next = sections[i + 1];
      if (s.preset === 'off') continue;
      const prepared = await prepAudio(s.preset, { kind: 'bgm', mediaDirectory });
      audioTracks.push({
        id: `${plan.id}-${role}${i ? '-' + (i + 1) : ''}`,
        role,
        preset: s.preset,
        from: i ? startOf.get(s.at) : 0,
        to: next ? Math.min(totalDuration, startOf.get(next.at) + (next.preset === 'off' ? 0 : BED_CROSSFADE)) : totalDuration,
        publicPath: prepared.publicPath,
        ...(prepared.contentHash ? { contentHash: prepared.contentHash } : {}),
        volume: s.volume ?? d.volume,
        duckVolume: s.duckVolume ?? Math.min(d.duck, (s.volume ?? d.volume) * 0.65),
        fadeIn: s.fadeIn ?? (i ? BED_CROSSFADE : d.fadeIn),
        fadeOut: s.fadeOut ?? (next ? BED_CROSSFADE : d.fadeOut),
        ...(s.startFrom ? { startFrom: s.startFrom } : {}),
      });
    }
  };
  await emitBed(plan.bgm, 'bgm', { volume: BGM_DEFAULT_VOLUME, duck: BGM_DEFAULT_DUCK_VOLUME, fadeIn: 12, fadeOut: 18 });
  await emitBed(plan.ambience, 'ambience', { volume: AMBIENCE_DEFAULT_VOLUME, duck: AMBIENCE_DEFAULT_DUCK_VOLUME, fadeIn: 24, fadeOut: 24 });
  let cursor = 0;
  const emitSfx = async (preset, atFrame, volume, idSuffix) => {
    const prepared = await prepAudio(preset, { kind: 'sfx', mediaDirectory });
    const sDurFrames = Math.max(12, Math.ceil((prepared.durationSec ?? 1.5) * fps));
    audioTracks.push({
      id: `${plan.id}-${idSuffix}`,
      role: 'sfx',
      preset,
      from: atFrame,
      to: Math.min(totalDuration, atFrame + sDurFrames),
      publicPath: prepared.publicPath,
      ...(prepared.contentHash ? { contentHash: prepared.contentHash } : {}),
      volume: volume ?? SFX_DEFAULT_VOLUMES[preset] ?? 0.85,
      duckVolume: Number(((volume ?? SFX_DEFAULT_VOLUMES[preset] ?? 0.85) * SFX_SPEECH_GAIN).toFixed(4)),
    });
  };
  for (let bi = 0; bi < plan.beats.length; bi++) {
    const beat = plan.beats[bi];
    const cuts = expandBeatCuts(beat);
    for (let ci = 0; ci < cuts.length; ci++) {
      const cut = cuts[ci], from = cursor; cursor += cut.frames;
      if (cut.sfx) {
        const list = Array.isArray(cut.sfx) ? cut.sfx : [cut.sfx];
        for (let si = 0; si < list.length; si++) {
          const sSpec = typeof list[si] === 'string' ? { preset: list[si] } : list[si];
          await emitSfx(sSpec.preset, from + Math.min(sSpec.at ?? 0, Math.max(0, cut.frames - 3)), sSpec.volume, `b${bi}-c${ci}-sfx${si}`);
        }
      }
      // Event-driven micro-SFX: a transition whoosh and an entrance sound, only when the plan asks for them.
      const transitionSfx = typeof cut.cutTransition === 'object' ? cut.cutTransition?.sfx : undefined;
      if (transitionSfx) await emitSfx(transitionSfx, from, undefined, `b${bi}-c${ci}-transition-sfx`);
      for (const a of cut.actors ?? []) {
        if (a.enterSfx) await emitSfx(a.enterSfx, from, undefined, `b${bi}-c${ci}-enter-${a.who}`);
      }
    }
  }
  if (plan?.audio?.autoSfx === true) {
    for (const ev of planAutoSfx(plan, audioTracks)) {
      await emitSfx(ev.preset, ev.frame, undefined, ev.idSuffix);
    }
  }
  return audioTracks;
}
