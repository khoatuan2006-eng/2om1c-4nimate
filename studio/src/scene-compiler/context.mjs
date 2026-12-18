// Shared state of one compilePlan run. The compiler is a sequence of passes over three nested contexts:
//   ctx (scene) — inputs plus the outputs every pass appends to (commands, effects, polish, panels, warnings, …)
//   b   (beat)  — one story beat: its frame window, narration window, layer ids and the summary lines of the beat
//   c   (cut)   — one visual cut: its stage, cast, camera and screen projection, filled in pass by pass
// Passes append in a fixed order; the order of every output list is part of the compiled result.
import { locationStageFor } from '../../../assets/src/semantic-catalog.mjs';
import { DEFAULT_STAGE } from './constants.mjs';
import { expandBeatCuts } from './beats.mjs';

export const fail = message => { throw Error('Kế hoạch cảnh: ' + message); };
export const cutLabelOf = (beat, ci) => `beat ${beat.id}${beat.cuts ? `[${ci}]` : ''}`;

/** Stage geometry of a location: defaults < semantic registry < caller override. */
export function createStageResolver(registry, stage) {
  const customStage = stage ?? {};
  return locName => {
    const locStage = locationStageFor(locName, registry) ?? {};
    return {
      ...DEFAULT_STAGE, ...locStage, ...customStage,
      shots: { ...DEFAULT_STAGE.shots, ...locStage.shots, ...customStage.shots },
      slots: { ...DEFAULT_STAGE.slots, ...locStage.slots, ...customStage.slots },
      depth: { ...DEFAULT_STAGE.depth, ...locStage.depth, ...customStage.depth },
      parallax: { ...DEFAULT_STAGE.parallax, ...locStage.parallax, ...customStage.parallax },
    };
  };
}

/** Flatten all beats into visual cuts while keeping beat boundaries intact. */
export function flattenCuts(plan, resolved) {
  const flatCuts = []; let segCursor = 0;
  const cutLocs = resolved.cutLocations ?? [];
  plan.beats.forEach((beat, bi) => {
    const beatFrom = segCursor;
    const cuts = expandBeatCuts(beat);
    cuts.forEach((cut, ci) => {
      const from = segCursor, to = from + cut.frames; segCursor = to;
      const loc = cutLocs.find(l => l.beat === bi && l.cut === ci) ?? { key: 'bg', name: resolved.location };
      flatCuts.push({ beat, bi, cut, ci, beatFrom, from, to, loc });
    });
  });
  return flatCuts;
}

/** Contiguous background segments across all visual cuts (one background layer + one camera per segment). */
export function backgroundSegments(flatCuts, layerOf) {
  const bgSegments = [];
  flatCuts.forEach((fc, fi) => {
    const prev = bgSegments.at(-1);
    if (prev && prev.key === fc.loc.key && prev.to === fc.from) { prev.to = fc.to; prev.cutIndices.push(fi); }
    else {
      const opId = bgSegments.length === 0 ? 'bg' : 'bg' + bgSegments.length;
      bgSegments.push({ opId, layerId: layerOf(fc.from, opId), key: fc.loc.key, name: fc.loc.name, from: fc.from, to: fc.to, cutIndices: [fi], camSpans: [], anyCamera: false, actors: [] });
    }
  });
  return bgSegments;
}

export function emitBackgrounds(ctx) {
  for (const seg of ctx.bgSegments) {
    const bg = ctx.selections[seg.key], bgHeight = Math.max(1080, Math.ceil(1920 * bg.height / bg.width));
    ctx.commands.push({ op: 'add-asset', id: seg.opId, asset: seg.key, from: seg.from, to: seg.to, placement: { anchor: 'center', x: 960, y: 540, height: bgHeight } });
  }
}

/** Who and what stands on the current background, carried from cut to cut. */
export function createStageState() {
  return { lastSegKey: null, lastActorX: new Map(), stageActors: new Map(), stageProps: new Map(), prevCutActors: new Set(), prevPoseMap: new Map() };
}

/** A new background segment starts with an empty stage. */
export function enterSegment(state, seg) {
  if (seg.layerId === state.lastSegKey) return;
  state.lastSegKey = seg.layerId;
  state.lastActorX = new Map();
  state.stageActors = new Map();
  state.stageProps = new Map();
  state.prevCutActors = new Set();
  state.prevPoseMap = new Map();
}
