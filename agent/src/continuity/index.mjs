import { buildScene } from '../../../studio/src/scene-plan.mjs';
import { departures, enters, forgetProp, openingReadings, propId, recordLocations, sceneCuts, stageView, stageX } from './world.mjs';
import { authoredProps, propIdentity, sameProp, sourcePosition, substitutesProp } from './props.mjs';
import { placementFallbacks, solveOpeningMarks } from './placement.mjs';

export { continuityChecks } from './checks.mjs';

const EPISODE_CONTINUITY = 'episode';

function inheritActor(actor, reading, previous, plan, origins) {
  const who = actor.who;
  const saved = Object.hasOwn(previous.state.actors, who) ? previous.state.actors[who] : undefined;
  const previousActor = previous.actors.get(who);
  if (!saved?.present || !Number.isFinite(saved.x) || previousActor?.asset !== plan.cast[who]?.asset) return actor;
  const at = actor.at === 'keep' ? undefined : actor.at;
  if (!origins.has(who)) origins.set(who, { at, depth: actor.depth, stageDepth: actor.stageDepth, yOffset: actor.yOffset });
  const origin = origins.get(who);
  if (!origin || actor.path || enters(actor) || actor.exit || (at !== undefined && origin.at !== undefined && at !== origin.at) ||
      (actor.depth !== undefined && actor.depth !== origin.depth) ||
      (actor.stageDepth !== undefined && actor.stageDepth !== origin.stageDepth) ||
      (actor.yOffset !== undefined && actor.yOffset !== origin.yOffset)) {
    origins.set(who, null);
    return actor;
  }
  if (origin.at === undefined) origin.at = at;
  if (!stageView(plan, reading.cut)) return actor;
  const previousDepth = previousActor.stageDepth;
  const patch = {};
  if ((actor.at === 'keep' && !origin.placed) ||
      (actor.at !== 'keep' && actor.at !== saved.x && (at === undefined || stageX(at, reading.stage) !== saved.x))) patch.at = saved.x;
  origin.placed = true;
  if ((actor.depth ?? 'near') !== saved.depth) patch.depth = saved.depth;
  // A route can end above the valid range of a static mark. Keep the new scene's offset in that case.
  if ((actor.yOffset ?? 0) !== saved.yOffset && saved.yOffset >= -300 && saved.yOffset <= 450) patch.yOffset = saved.yOffset;
  if (plan.stage.placement === 'depth' && previousDepth !== undefined && actor.stageDepth !== previousDepth) patch.stageDepth = previousDepth;
  return Object.keys(patch).length ? { ...actor, ...patch } : actor;
}

function maintainMutualLook(before, after, stage) {
  if (before.length !== 2 || before.some(a => a.faceTo || a.flip !== undefined || !a.look)) return after;
  const side = actors => {
    const [a, b] = actors;
    if (a.at === 'keep' || b.at === 'keep') return 0;
    return Math.sign(stageX(b.at, stage) - stageX(a.at, stage));
  };
  const oldSide = side(before), newSide = side(after);
  const firstLooksRight = before[0].look === 'right';
  if (oldSide * newSide >= 0 || before[0].look === before[1].look || firstLooksRight !== (oldSide > 0)) return after;
  return after.map(actor => ({ ...actor, look: actor.look === 'right' ? 'left' : 'right' }));
}

/** Materialize candidates before asset resolution. The caller's plan and World State are read-only. */
function proposeContinuity(plan, readings, previous, excluded, matches) {
  const opening = openingReadings(readings), authored = authoredProps(opening);
  const inventory = new Map([...previous.props].filter(([id]) => previous.state.props[id]?.present));
  const props = new Map([...inventory].filter(([id, prop]) => !authored.some(({ prop: current, mark }) =>
    matches(prop, current) || substitutesProp(previous.propMarks.get(id), mark))));
  const origins = new Map(), visible = new Set(), replacements = new Map(), inheritedByCut = new Map();
  for (const reading of opening) {
    const { cut, source } = reading;
    for (const who of departures(cut)) {
      origins.set(who, null);
      visible.delete(who);
      for (const [id, prop] of props) if (prop.attach?.who === who) forgetProp(props, id);
    }
    for (const id of cut.leaveProps ?? []) {
      forgetProp(props, id);
      forgetProp(inventory, id);
    }
    for (const prop of cut.props) {
      if (!prop.exit) continue;
      forgetProp(props, propId(prop));
      const saved = [...inventory].find(([, old]) => matches(old, prop));
      if (saved) forgetProp(inventory, saved[0]);
    }
    const seeds = cut.actors.map(actor => excluded.has(actor.who) ? actor : inheritActor(actor, reading, previous, plan, origins));
    const inherited = new Set(seeds.filter((actor, i) => actor !== cut.actors[i]).map(actor => actor.who));
    if (inherited.size) inheritedByCut.set(source, inherited);
    const actors = maintainMutualLook(cut.actors, solveOpeningMarks(seeds, inherited, reading), reading.stage);
    const explicit = new Set(actors.map(actor => actor.who));
    const onscreen = new Set(plan.persistStage && !cut.solo ? [...visible, ...explicit] : explicit);
    if (stageView(plan, cut) && !cut.solo && !cut.focusProp) for (const who of explicit) visible.add(who);
    const ownProps = cut.props.map(prop => sourcePosition(prop, !prop.exit && [...inventory.values()].find(saved => matches(saved, prop))));
    const allowed = new Map(ownProps.filter(prop => !prop.exit).map(prop => [propId(prop), prop]));
    const carried = [];
    if (stageView(plan, cut) && !cut.focusProp && !cut.solo) {
      // Only inherit attached assets when the holder/parent is in the cast of this cut.
      function add(id, prop, visiting = new Set()) {
        if (allowed.has(id)) return true;
        if (visiting.has(id) || (prop.attach?.who && !onscreen.has(prop.attach.who))) return false;
        if ([...allowed.values()].some(current => matches(prop, current))) return false;
        let parent = prop.attach?.prop;
        if (parent && !allowed.has(parent) && inventory.has(parent)) {
          const existing = [...allowed].find(([, current]) => matches(inventory.get(parent), current));
          if (existing) {
            parent = existing[0];
            prop = { ...prop, attach: { ...prop.attach, prop: parent } };
          }
        }
        if (parent && !allowed.has(parent)) {
          visiting.add(id);
          if (!props.has(parent) || !add(parent, props.get(parent), visiting)) return false;
        }
        allowed.set(id, prop);
        carried.push(prop);
        return true;
      }
      for (const [id, prop] of props) add(id, prop);
    }
    const propsChanged = carried.length || ownProps.some((prop, i) => prop !== cut.props[i]);
    const actorsChanged = actors.some((actor, i) => actor !== cut.actors[i]);
    if (propsChanged || actorsChanged) replacements.set(source, { ...source,
      ...(propsChanged ? { props: [...ownProps, ...carried] } : {}), ...(actorsChanged ? { actors } : {}) });
  }
  const effectivePlan = replacements.size ? { ...plan, beats: plan.beats.map(beat => beat.cuts
    ? { ...beat, cuts: beat.cuts.map(cut => replacements.get(cut) ?? cut) }
    : replacements.get(beat) ?? beat) } : plan;
  return { effectivePlan, inheritedByCut };
}

/** Compile in episode order. Each scene gets the normal compiler and contributes its closing marks, even if unflagged. */
export async function compileContinuityEpisode(plans, { compile, castingLock, ...sceneOptions } = {}) {
  const locations = new Map(), results = [];
  const identity = propIdentity(sceneOptions.catalog), matches = (a, b) => sameProp(a, b, identity);
  for (const plan of plans) {
    const run = async effective => {
      const result = await (compile ? compile(effective, plan) : buildScene(effective, { ...sceneOptions, includeStageIR: true }));
      if (!result.stageIR) throw Error(`Continuity Engine: cảnh "${plan.id}" cần Stage IR để ghi bố trí cuối`);
      return result;
    };
    const original = await run(plan);
    let effectivePlan = plan, result = original;
    const excluded = new Map();
    if (plan.stage?.continuity === EPISODE_CONTINUITY && locations.size) {
      const readings = sceneCuts(plan, { ...sceneOptions, stageIR: original.stageIR });
      const opening = openingReadings(readings)[0];
      const previous = opening && locations.get(opening.location);
      if (previous) while (true) {
        const next = proposeContinuity(plan, readings, previous, excluded, matches);
        effectivePlan = next.effectivePlan;
        result = effectivePlan === plan ? original : await run(effectivePlan);
        const failures = placementFallbacks(plan, readings, original, result, next.inheritedByCut, previous, matches);
        const remaining = failures.filter(row => !excluded.has(row.who));
        if (!remaining.length) break;
        for (const row of remaining) excluded.set(row.who, row);
      }
    }
    const fallbacks = [...excluded.values()];
    if (fallbacks.length) result = { ...result, warnings: [...result.warnings, ...fallbacks.map(({ who, cut, reason }) =>
      `[CONTINUITY_PLACEMENT] ${plan.id}/${cut}: giữ vị trí gốc của ${who} vì ${reason}.`)] };
    recordLocations(effectivePlan, sceneCuts(effectivePlan, { ...sceneOptions, stageIR: result.stageIR }), locations, {
      castingLock, registry: sceneOptions.registry,
    });
    if (!compile && !sceneOptions.includeStageIR) {
      const { stageIR: capturedStage, ...compiled } = result;
      results.push({ plan, effectivePlan, result: compiled, ...(fallbacks.length ? { fallbacks } : {}) });
    } else results.push({ plan, effectivePlan, result, ...(fallbacks.length ? { fallbacks } : {}) });
  }
  return results;
}
