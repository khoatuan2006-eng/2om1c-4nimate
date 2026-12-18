import { isOffFrame } from '../../../projects/src/production/world-state.mjs';
import { actorEnd, actorStart, departures, enters, isFlashback, isWound, openingReadings, recordLocations, sceneCuts, stageView } from './world.mjs';
import { authoredProps, propIdentity, sameProp, substitutesProp } from './props.mjs';

const POSITION_JUMP_PX = 300; // Same threshold as the World State W3 stage jump.
const AXIS_GAP_PX = 60;
const MOVEMENT_PX = 24;
const travelling = /^(?:dash-|run-|walk-in-|slide-in-|leap-out-|step-in$)/;
const actorSpec = spec => typeof spec === 'string' ? spec : spec.type;
const motionSpecs = actor => [actor.motion ?? []].flat();
const transition = ({ cut, beat, index }) => cut.cutTransition || (index === 0 && beat.cutTransition);
function reverseLook(cut) {
  const speaker = cut.speech?.who ?? cut.speaker;
  const actor = cut.actors.find(a => a.who === speaker) ?? (cut.actors.length === 1 ? cut.actors[0] : undefined);
  if (actor?.faceTo && actor.look) return { who: actor.who, peer: actor.faceTo, look: actor.look };
}

function movement(actor, reading, x) {
  if (actor.path) {
    const start = actor.path[0].at === 0 ? actor.path[0].x : x;
    const dx = actor.path.at(-1).x - start;
    return Math.abs(dx) >= MOVEMENT_PX ? Math.sign(dx) : 0;
  }
  const steps = motionSpecs(actor).map(actorSpec).filter(type => travelling.test(type));
  if (!steps.length) return 0;
  const directions = new Set(steps.filter(type => /-(?:left|right)$/.test(type)).map(type => {
    const fromSide = /^(?:walk-in|slide-in)-/.test(type);
    return (type.endsWith('-right') ? 1 : -1) * (fromSide ? -1 : 1);
  }));
  if (directions.size === 1) return [...directions][0];
  if (directions.size > 1) return 0; // A visible turn within this cut establishes the new direction.
  const dx = actorEnd(actor, reading, x) - x;
  return Math.abs(dx) >= MOVEMENT_PX ? Math.sign(dx) : 0;
}

function checkCuts(plan, readings, report) {
  let previous;
  const marks = new Map(), run = new Map();
  for (const reading of readings) {
    const { cut, ir, location, label } = reading;
    if (previous?.location !== location || transition(reading) || isFlashback(cut) || previous?.flashback) {
      previous = undefined;
      marks.clear();
      run.clear();
    }
    for (const who of departures(cut)) { marks.delete(who); run.delete(who); }
    const view = new Map(), movementByWho = new Map();
    for (const actor of cut.actors) {
      const prior = plan.persistStage || actor.at === 'keep' ? marks.get(actor.who) : undefined;
      const x = actorStart(actor, reading, prior);
      const end = actorEnd(actor, reading, x);
      const visible = !ir || ir.actors.some(a => a.who === actor.who);
      if (visible) view.set(actor.who, { x, end });
      const direction = movement(actor, reading, x);
      if (visible && direction) movementByWho.set(actor.who, direction);
      if (stageView(plan, cut)) marks.set(actor.who, { x: end, end });
    }
    for (const actor of ir?.actors ?? []) if (!view.has(actor.who)) view.set(actor.who, { x: actor.x, end: actor.x });
    const reverse = reverseLook(cut);
    const complementary = previous?.reverse;
    const angled = !stageView(plan, cut) || ['reverse', 'ots'].includes(cut.angle);
    if (previous && !cut.focusProp && !previous.insert && !isFlashback(cut)) {
      const shared = [...view.keys()].filter(who => previous.view.has(who)).sort();
      for (const [i, who] of shared.entries()) for (const peer of shared.slice(i + 1)) {
        const before = previous.view.get(who).end - previous.view.get(peer).end;
        const after = view.get(who).x - view.get(peer).x;
        if (before * after < 0 && Math.min(Math.abs(before), Math.abs(after)) >= AXIS_GAP_PX) {
          report('AXIS_180', label, `${previous.label} → ${label}: ${who}/${peer} đảo thứ tự màn hình (chênh x ${Math.round(before)} → ${Math.round(after)} px) mà chưa thấy đổi trục trong khung.`);
        }
      }
      if (shared.length < 2 && reverse && complementary && (angled || previous.angled) &&
          reverse.peer === complementary.who && complementary.peer === reverse.who && reverse.look === complementary.look) {
        report('AXIS_180', label, `${previous.label} → ${label}: ${complementary.who}/${reverse.who} đối thoại qua hai góc nhưng cùng nhìn ${reverse.look === 'left' ? 'trái' : 'phải'}.`);
      }
    }
    // A neutral wide shot, a prop insert or an explicit edit transition can re-establish screen direction.
    if ((!movementByWho.size && cut.shot === 'wide' && stageView(plan, cut) && !cut.solo) || cut.focusProp || isFlashback(cut)) run.clear();
    for (const [who, direction] of movementByWho) {
      const old = run.get(who);
      const human = sign => sign > 0 ? 'trái → phải' : 'phải → trái';
      if (old && old.direction !== direction) report('SCREEN_DIRECTION', label, `${old.label} → ${label}: ${who} đổi hướng ${human(old.direction)} thành ${human(direction)}.`);
      run.set(who, { direction, label });
    }
    previous = { location, label, view, reverse, angled, insert: Boolean(cut.focusProp), flashback: isFlashback(cut) };
  }
}

function checkOpening(plan, readings, locations, lastScene, report, identity) {
  const opening = openingReadings(readings);
  const prior = opening.length && locations.get(opening[0].location);
  if (!prior) return;
  const actors = new Map(), propExits = new Set(), actorExits = new Set();
  const presentProps = authoredProps(opening);
  let wide;
  for (const reading of opening) {
    const { cut } = reading;
    for (const id of cut.leaveProps ?? []) propExits.add(id);
    for (const who of departures(cut)) actorExits.add(who);
    if (cut.focusProp || !stageView(plan, cut)) continue;
    if (!cut.solo && cut.shot !== 'close' && !wide) wide = reading;
    for (const actor of cut.actors) if (!actors.has(actor.who)) actors.set(actor.who, { actor, reading });
  }
  for (const [id, prop] of prior.props) {
    const holder = prop.attach?.who;
    if (!prior.state.props[id]?.present || propExits.has(id) || actorExits.has(holder) ||
        presentProps.some(({ prop: current, mark }) => sameProp(prop, current, identity) || substitutesProp(prior.propMarks.get(id), mark))) continue;
    const seen = holder ? actors.get(holder)?.reading : wide;
    if (seen) report(isWound(prop) ? 'WOUND_LOST' : 'PROP_LOST', seen.label, `${prior.scene} → ${plan.id}: ${holder ? `${holder} mất ` : 'Thiếu '}${id} trên cùng bối cảnh, chưa khai leaveProps.`);
  }
  if (prior.scene !== lastScene) return;
  for (const [who, { actor, reading }] of actors) {
    const before = Object.hasOwn(prior.state.actors, who) ? prior.state.actors[who] : undefined;
    if (!before?.present || before.x === null || isOffFrame(before.x) || enters(actor) || actor.path || actorExits.has(who) || motionSpecs(actor).some(spec => travelling.test(actorSpec(spec)))) continue;
    const after = actorStart(actor, reading, before);
    const distance = Math.round(Math.abs(after - before.x));
    if (distance >= POSITION_JUMP_PX) report('POSITION_JUMP', reading.label, `${prior.scene} → ${plan.id}: ${who} nhảy ${distance} px (x=${Math.round(before.x)} → ${Math.round(after)}).`);
  }
}

/** Report observed discontinuities in one ordered episode. Optional Stage IR supplies solved coordinates. */
export function continuityChecks(plans, { stageIRByScene = new Map(), catalog, castingLock, registry } = {}) {
  const issues = [], locations = new Map();
  const identity = propIdentity(catalog);
  let lastScene;
  for (const plan of plans) {
    const report = (code, cut, message) => issues.push({ code, scene: plan.id, cut, message });
    const readings = sceneCuts(plan, { stageIR: stageIRByScene.get(plan.id), catalog, registry });
    checkCuts(plan, readings, report);
    checkOpening(plan, readings, locations, lastScene, report, identity);
    if (readings.some(({ cut }) => !isFlashback(cut))) {
      recordLocations(plan, readings, locations, { castingLock, registry });
      lastScene = plan.id;
    }
  }
  return issues;
}
