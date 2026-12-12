import { createHash } from 'node:crypto';
import { cameraGrammarOn } from './camera.mjs';

const cutOutputs = [
  'commands', 'panels', 'effects', 'polish', 'planWarnings', 'actorMotions', 'actorTilts',
  'propEnters', 'propMotions', 'attachments', 'hiddenEyeLayers', 'stageCuts',
];

const cutDigest = value => createHash('sha256').update(JSON.stringify(value, (_, v) => {
  if (v instanceof Map || v instanceof Set) return [...v];
  return v;
})).digest('hex');

export function createCutCache(maxEntries = 256) {
  const entries = new Map();
  return {
    get(key) {
      const value = entries.get(key);
      if (value) {
        entries.delete(key);
        entries.set(key, value);
      }
      return value;
    },
    set(key, value) {
      entries.set(key, value);
      if (entries.size > maxEntries) entries.delete(entries.keys().next().value);
    },
  };
}

export function createCutRun(ctx, cache, stageOverride) {
  const { beats, ...planSettings } = ctx.plan;
  const environment = cutDigest([planSettings, ctx.registry, stageOverride, ctx.poseAnchors, !!ctx.stageCuts]);
  const usesByCut = Map.groupBy(ctx.resolved.uses, use => `${use.beat}:${use.cut ?? 0}`);
  const propsByCut = Map.groupBy(ctx.resolved.propUses ?? [], use => `${use.beat}:${use.cut ?? 0}`);
  const stats = { compiledCuts: 0, reusedCuts: 0 };
  const grammar = cameraGrammarOn(ctx.plan);

  function run(b, fc, seg, compile) {
    const { bi, ci, from, to, cut } = fc;
    const { beat, beatFrom, beatTo, beatAudioStart, beatAudioEnd, beatSpeechSpec } = b;
    const { stage, panels, bubbleSideByLayer, collisionSeen, overFeetSeen } = ctx;
    const cutRef = `${bi}:${ci}`;
    const uses = usesByCut.get(cutRef) ?? [], propUses = propsByCut.get(cutRef) ?? [];
    const fxKeys = (cut.fx ?? []).map(fx => ctx.resolved.effects[fx.effect]);
    const assetKeys = new Set([...uses, ...propUses, ...stage.stageActors.values(), ...stage.stageProps.values()]
      .map(item => item.use?.key ?? item.key).concat(fxKeys));
    // Camera only reads the prior span in stable staging. Speech only reads earlier bubbles
    // that overlap the current window. Beat-level speech is rebuilt after replay.
    const previousCamera = ctx.plan.lockedStage === true && (ctx.plan.stageContinuity === true || grammar) && !cut.solo ? seg.camSpans.at(-1) : null;
    const overlappingPanels = panels.filter(p => p.style === 'speech' && p.from < to && p.to > from);
    const key = cutDigest([
      environment, bi, ci, from, to, cut, beat.id, !!beat.cuts, beat.quote,
      beatFrom, beatTo, beatAudioStart, beatAudioEnd, beatSpeechSpec,
      seg.layerId, seg.name, seg.anyCamera, previousCamera?.b, previousCamera?.shot, ctx.faceEdgePans?.get(from),
      ...(grammar ? [previousCamera?.intent, previousCamera?.locked] : []), previousCamera?.faceBaseSpan?.b,
      stage, collisionSeen, overFeetSeen, overlappingPanels,
      uses, propUses, fxKeys, [...assetKeys].map(id => [id, ctx.selections[id]]),
    ]);

    // Record only append-only outputs. Shared prefixes may differ after an edit.
    const outputs = [seg.camSpans, seg.actors, b.beatCutStages, b.lines, ...cutOutputs.map(name => ctx[name]).filter(Boolean)];
    const sets = [b.beatLayerIds, b.actorSet, collisionSeen, overFeetSeen];
    const cached = cache.get(key);
    if (cached) {
      const delta = structuredClone(cached);
      for (const [i, added] of delta.outputs.entries()) outputs[i].push(...added);
      for (const [i, added] of delta.sets.entries()) for (const entry of added) sets[i].add(entry);
      for (const [layerId, side] of delta.bubbleSides) bubbleSideByLayer.set(layerId, side);
      ctx.stage = delta.stage;
      seg.anyCamera = delta.anyCamera;
      stats.reusedCuts++;
      return;
    }

    const lengths = outputs.map(list => list.length);
    const sizes = sets.map(set => set.size);
    const sideCount = bubbleSideByLayer.size;
    compile();
    cache.set(key, structuredClone({
      outputs: outputs.map((list, i) => list.slice(lengths[i])),
      sets: sets.map((set, i) => [...set].slice(sizes[i])),
      bubbleSides: [...bubbleSideByLayer].slice(sideCount),
      stage: ctx.stage,
      anyCamera: seg.anyCamera,
    }));
    stats.compiledCuts++;
  }
  return { run, stats };
}
