import { createEmptyWorldState, isOffFrame, transitionWorldState } from '../../../projects/src/production/world-state.mjs';
import { expandBeatCuts } from '../../../studio/src/scene-compiler/beats.mjs';
import { createStageResolver } from '../../../studio/src/scene-compiler/context.mjs';
import { actorMotionSpec, applyPropMotion, leavesStage, motionEndX } from '../../../studio/src/scene-compiler/motions.mjs';
import { matchCatalogItem, propMetaFor } from '../../../assets/src/semantic-catalog.mjs';

export const propId = p => p.id ?? `${p.prop}:${p.item ?? 0}`;
export const departures = cut => [cut.leave ?? []].flat();
export const isFlashback = cut => ['flashback', 'flashback-cold'].includes(cut.mood);
export const stageView = (plan, cut) => plan.lockedStage === true || !['ots', 'reverse'].includes(cut.angle);
export const stageX = (at, stage) => typeof at === 'number' ? at : stage.slots[at ?? 'center'];
const normalized = value => value.normalize('NFC').trim().toLowerCase();
const motionTypes = actor => [actor.motion ?? []].flat().map(spec => actorMotionSpec(spec)?.type);
export const enters = actor => Boolean(actor.enter || motionTypes(actor).some(type => /^(?:walk-in-|slide-in-|drop-in$)/.test(type ?? '')));

export function isWound(prop) {
  // Existing plans already use attached blood/wound assets without the optional marker.
  return Boolean(prop.attach?.who && (prop.wound ?? /\b(?:blood|wound|injury)\b|vết (?:thương|máu)|血迹|伤口/iu.test(`${prop.id ?? ''} ${prop.prop}`)));
}

/** Preserve the background item in the location identity and the authored cut shape for edits. */
export function sceneCuts(plan, { stageIR, catalog, registry, stage } = {}) {
  const result = [], stageFor = createStageResolver(registry, stage);
  for (const beat of plan.beats) {
    const cuts = expandBeatCuts({ ...beat, frames: beat.frames ?? 6 * (beat.cuts?.length || 1) });
    for (const [index, cut] of cuts.entries()) {
      const ir = stageIR?.cuts[result.length];
      const source = beat.cuts?.[index] ?? beat;
      const loc = cut.location ?? plan.location;
      const ref = typeof loc === 'string' ? loc : loc.asset;
      const asset = catalog?.find(a => a.type === 'backgrounds' && (a.id === ref || normalized(a.name) === normalized(ref)));
      const item = typeof loc === 'string' ? undefined : loc.item;
      const layers = asset && Object.values(asset.groups).find(group => group.length);
      const view = layers && item !== undefined ? matchCatalogItem(layers, item).item : undefined;
      const location = `${asset?.id ?? ref}:${view?.id ?? item ?? layers?.[0]?.id ?? 0}`;
      result.push({ beat, source, index, cut, ir, location, stage: stageFor(ir?.location ?? asset?.name ?? ref), label: beat.cuts ? `${beat.id}.${index + 1}` : beat.id });
    }
  }
  return result;
}

export function openingReadings(readings) {
  const normal = readings.filter(({ cut }) => !isFlashback(cut));
  const change = normal.findIndex(({ cut, index, beat, location }) =>
    location !== normal[0].location || cut.cutTransition || (index === 0 && beat.cutTransition));
  return change === -1 ? normal : normal.slice(0, change);
}

export function actorStart(actor, reading, before) {
  return reading.ir?.actors.find(a => a.who === actor.who)?.x ??
    (actor.path?.[0]?.at === 0 ? actor.path[0].x : undefined) ??
    ((actor.at === 'keep' || actor.at === undefined) ? before?.x : undefined) ?? stageX(actor.at === 'keep' ? undefined : actor.at, reading.stage);
}

export function actorEnd(actor, reading, start) {
  return actor.path?.at(-1)?.x ?? motionEndX(start, actor.motion, actor.flip ?? actor.look === 'left', reading.cut.frames);
}

function endingProp(prop, reading, registry) {
  const { cut, ir, stage } = reading;
  const { motion, path, enter, exit, trail, ...saved } = prop;
  if (prop.attach) return saved;
  const mark = ir?.props.find(p => p.id === propId(prop));
  const x = mark?.x ?? stageX(prop.at, stage);
  const y = mark?.y ?? prop.y ?? propMetaFor(prop.prop, registry)?.defaultY ?? stage.groundY;
  if (path) return { ...saved, at: path.at(-1).x, y: path.at(-1).y };
  if (!motion || motion === 'none') return { ...saved, at: x, y };
  const layer = { base: { x, y }, keys: {} };
  applyPropMotion(layer, motion, 0, cut.frames, x, y, stage.groundY);
  return { ...saved, at: layer.keys.x?.at(-1)?.value ?? x, y: layer.keys.y?.at(-1)?.value ?? y };
}

export function forgetProp(props, id) {
  if (!props.delete(id)) return;
  for (const [child, prop] of props) if (prop.attach?.prop === id) forgetProp(props, child);
}

/** Save the last live mark per location visited. Sidecars retain height/anchor specs that WorldState v1 does not store. */
export function recordLocations(plan, readings, locations, { castingLock, registry } = {}) {
  let location, actors, props, actorMarks, propMarks;
  const save = () => {
    if (location === undefined) return;
    // WorldState owns cast identity and the persisted positions. The full prop spec stays available for recompilation.
    const propsForWorld = [...props.values()].map(prop => prop.attach?.who && !prop.attach.point
      ? { ...prop, attach: { ...prop.attach, point: prop.attach.points[0] } } : prop);
    const state = transitionWorldState(createEmptyWorldState(), {
      id: plan.id, location, cast: plan.cast, _staging: true,
      beats: [{ id: 'end', frames: 6, actors: [...actors.values()], props: propsForWorld }],
    }, { castingLock });
    locations.set(location, { state, props, actors, actorMarks, propMarks, scene: plan.id });
  };
  for (const reading of readings) {
    const { cut, ir } = reading;
    if (isFlashback(cut)) continue;
    if (reading.location !== location) {
      save();
      location = reading.location;
      actors = new Map();
      props = new Map();
      actorMarks = new Map();
      propMarks = new Map();
    }
    const leave = new Set(departures(cut));
    const stageable = stageView(plan, cut);
    if (!plan.persistStage && stageable && !cut.solo && !cut.focusProp) {
      // An insert cannot establish that everything off screen has disappeared.
      for (const who of actors.keys()) if (!cut.actors.some(actor => actor.who === who)) actors.delete(who);
      for (const id of props.keys()) if (!cut.props.some(prop => propId(prop) === id)) forgetProp(props, id);
    }
    for (const who of leave) actors.delete(who);
    for (const id of cut.leaveProps ?? []) forgetProp(props, id);
    for (const actor of cut.actors) {
      const previous = actors.get(actor.who);
      const visible = ir?.actors.find(a => a.who === actor.who);
      // Reverse/OTS may place the portrait on the opposite part of the screen without changing its stage mark.
      const start = actorStart(actor, stageable ? reading : { ...reading, ir: undefined }, previous && { x: previous.at });
      const x = actorEnd(actor, reading, start);
      if (actor.exit || isOffFrame(x) || leavesStage(actor.motion, x)) {
        actors.delete(actor.who);
        actorMarks.delete(actor.who);
        leave.add(actor.who);
        continue;
      }
      const pathEnd = actor.path?.at(-1);
      const yOffset = (actor.yOffset ?? 0) + (pathEnd && visible && pathEnd.depth === undefined ? pathEnd.y - visible.y : 0) - (actor.motion?.fromYOffset ?? 0);
      actors.set(actor.who, {
        who: actor.who, asset: plan.cast[actor.who]?.asset,
        pose: actor.faceSteps?.at(-1)?.pose ?? actor.pose, face: actor.faceSteps?.at(-1)?.face ?? actor.face,
        at: !stageable && previous && !actor.path && !actor.motion ? previous.at : x, yOffset,
        depth: visible?.depth ?? actor.depth ?? previous?.depth ?? 'near',
        stageDepth: pathEnd?.depth ?? actor.motion?.toDepth ?? actor.stageDepth,
        look: actor.look ?? previous?.look, behindProp: actor.behindProp,
      });
      if (visible && stageable) actorMarks.set(actor.who, { ...visible, x, y: pathEnd?.y ?? visible.y });
      leave.delete(actor.who);
    }
    for (const prop of cut.props) {
      const id = propId(prop);
      if (prop.exit || leave.has(prop.attach?.who)) { forgetProp(props, id); continue; }
      const saved = endingProp(prop, reading, registry);
      if (typeof saved.at === 'number' && isOffFrame(saved.at)) { forgetProp(props, id); continue; }
      if (!prop.attach?.who || actors.has(prop.attach.who)) {
        props.set(id, saved);
        const mark = ir?.props.find(p => p.id === id);
        if (mark) propMarks.set(id, { ...mark, x: saved.at ?? mark.x, y: saved.y ?? mark.y });
      }
    }
    for (const [id, prop] of props) if (leave.has(prop.attach?.who)) forgetProp(props, id);
  }
  save();
}
