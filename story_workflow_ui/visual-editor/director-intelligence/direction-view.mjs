// Read a direction the way the compiler reads it, and keep only what the semantic checks need: per cut, who is on
// stage, where (start/end x on the stage line), pose, face, facing, transient emote/motion, who speaks, which props are
// where and on whom. Nothing here re-implements the DSL: staged directions go through expandStagedDirection, recipes
// through expandRecipes, cuts through expandBeatCuts, positions through rule-guards walkStage.
import { expandStagedDirection, isDslStage } from '../pipeline/direction-dsl.mjs';
import { expandRecipes } from '../pipeline/shot-recipes.mjs';
import { expandBeatCuts } from '../scene-compiler/beats.mjs';
import { walkStage } from '../pipeline/rule-guards.mjs';
import { MOTION_PRESETS } from '../scene-compiler/constants.mjs';
import { EMOTE_NAMES } from '../fx-presets.mjs';

const EXIT_MOTIONS = Object.freeze(['run-left', 'run-right', 'leap-out-left', 'leap-out-right']);
/** A run or leap leaves the scene only when it ends outside the visible stage (a run with a distance stops on stage). */
const STAGE_EDGE_PX = Object.freeze([100, 1820]);
const ENTER_MOTIONS = Object.freeze(['walk-in-left', 'walk-in-right', 'slide-in-left', 'slide-in-right', 'drop-in']);
const motionType = m => typeof m === 'string' ? m : m?.type;

/**
 * @param direction  staged DSL direction, legacy direction (actors[] per cut, may use recipes) or a compiled plan
 * @param ctx        { castingLock, quotes: {beatId: quote}, frames: {beatId: n} | fn, sceneId, episode }
 */
export function viewDirection(direction, { castingLock = {}, quotes = {}, frames = {}, sceneId = 'S01', episode = 'ep01' } = {}) {
  const errors = [], warnings = [];
  if (!direction || typeof direction !== 'object' || !Array.isArray(direction.beats)) {
    return { ok: false, form: 'invalid', errors: ['direction không có beats[]'], warnings, cuts: [], beats: new Map(), cast: [], resourceMisuse: [] };
  }
  const storyBeats = { episode, scenes: [{ id: direction.scene ?? sceneId, beats: Object.entries(quotes).map(([id, quote]) => ({ id, quote })) }] };
  let doc = direction, form = 'plan';
  if (isDslStage(direction)) {
    form = 'dsl';
    const r = expandStagedDirection(direction, { castingLock, storyBeats, sceneId: direction.scene ?? sceneId });
    errors.push(...(r.errors ?? [])); warnings.push(...(r.warnings ?? []));
    doc = r.direction ?? { beats: [] };
  } else if (direction.beats.some(b => b?.recipe)) {
    form = 'legacy';
    const r = expandRecipes(direction, { castingLock, storyBeats });
    errors.push(...(r.errors ?? []));
    doc = r.direction ?? direction;
  } else if (direction.beats.some(b => b?.ref !== undefined)) form = 'legacy';

  const frameOf = id => (typeof frames === 'function' ? frames(id) : frames?.[id]) ?? 120;
  const flat = [];
  for (const b of doc.beats ?? []) {
    const id = b.ref ?? b.id;
    if (!id) continue;
    const beat = { ...b, id, frames: b.frames ?? frameOf(id) };
    try {
      for (const cut of expandBeatCuts(beat)) flat.push({ beat, cut, label: `beat ${id}[${cut.index}]` });
    } catch (e) { errors.push(`beat ${id}: không tách được cut (${e.message})`); }
  }
  const plan = { ...doc, persistStage: doc.persistStage ?? true };
  const cuts = [], propState = new Map(), seen = new Set();
  const castAll = Object.keys(castingLock.cast ?? {});
  try {
    walkStage(plan, flat, ({ beat, cut, label, present }) => {
      const listed = new Map((cut.actors ?? []).map(a => [a.who, a]));
      const actors = {};
      for (const [who, p] of present) {
        const a = p.actor ?? {};
        const own = listed.get(who);
        actors[who] = {
          who, x0: p.startX, x1: p.endX, h: p.h, moving: Boolean(p.moving), listed: Boolean(own), depth: p.depth ?? 'near',
          pose: a.pose, face: a.face, faceTo: a.faceTo, look: a.look ?? (a.flip ? 'left' : undefined),
          emote: own ? (typeof own.emote === 'string' ? own.emote : own.emote?.type) : undefined,
          motion: own ? motionType(own.motion) : undefined,
          entered: !seen.has(who) || ENTER_MOTIONS.includes(own ? motionType(own.motion) : undefined),
        };
        seen.add(who);
      }
      for (const id of [].concat(cut.leaveProps ?? [])) propState.delete(id);
      for (const p of cut.props ?? []) {
        const id = p.id ?? p.prop;
        if (!id) continue;
        const prev = propState.get(id);
        propState.set(id, { id, prop: p.prop ?? prev?.prop ?? id, attachWho: p.attach?.who ?? (p.attach ? null : undefined), at: p.at ?? prev?.at, listedHere: true, firstSeen: prev ? prev.firstSeen : cuts.length });
      }
      const props = {};
      for (const [id, s] of propState) props[id] = { ...s, listedHere: (cut.props ?? []).some(p => (p.id ?? p.prop) === id) };
      const speech = [].concat(cut.speech ?? []).filter(s => s && typeof s === 'object');
      const speakers = [...new Set([...speech.map(s => s.who).filter(Boolean), ...(cut.speaker ? [cut.speaker] : [])])];
      cuts.push({
        beatId: beat.id, index: cut.index, global: cuts.length, label, shot: cut.shot, frames: cut.frames,
        focus: [].concat(cut.focus ?? []), focusProp: cut.focusProp, speakers, actors, props,
        leave: [].concat(cut.leave ?? []),
        exits: Object.values(actors).filter(a => EXIT_MOTIONS.includes(a.motion) && (a.motion.startsWith('leap-out') || a.x1 < STAGE_EDGE_PX[0] || a.x1 > STAGE_EDGE_PX[1])).map(a => a.who),
        fx: { particles: cut.particles, mood: cut.mood, lighting: cut.lighting, fx: cut.fx ?? [] },
      });
    });
  } catch (e) { errors.push(`không dựng được sân khấu: ${e.message}`); }

  // things the direction asks for that do not exist (S08): poses/faces outside the actor's palette, unknown presets
  const resourceMisuse = [];
  for (const c of cuts) for (const a of Object.values(c.actors)) {
    if (!a.listed) continue;
    const entry = castingLock.cast?.[a.who];
    if (castAll.length && !entry) { resourceMisuse.push({ label: c.label, beatId: c.beatId, who: a.who, field: 'who', value: a.who }); continue; }
    const names = p => p ? (Array.isArray(p) ? p : Object.keys(p)) : null;
    const poses = names(entry?.posePalette) ?? names(entry?.inventory?.poses);
    const faces = names(entry?.facePalette) ?? names(entry?.inventory?.faces);
    if (poses && a.pose && !poses.includes(a.pose)) resourceMisuse.push({ label: c.label, beatId: c.beatId, who: a.who, field: 'pose', value: a.pose });
    if (faces && a.face && !faces.includes(a.face)) resourceMisuse.push({ label: c.label, beatId: c.beatId, who: a.who, field: 'face', value: a.face });
    if (a.emote && !EMOTE_NAMES.includes(a.emote)) resourceMisuse.push({ label: c.label, beatId: c.beatId, who: a.who, field: 'emote', value: a.emote });
    if (a.motion && !MOTION_PRESETS.includes(a.motion)) resourceMisuse.push({ label: c.label, beatId: c.beatId, who: a.who, field: 'motion', value: a.motion });
  }
  for (const c of cuts) for (const p of Object.values(c.props)) {
    if (p.listedHere && castingLock.props && !Object.hasOwn(castingLock.props, p.prop) && !resourceMisuse.some(m => m.field === 'prop' && m.value === p.prop)) resourceMisuse.push({ label: c.label, beatId: c.beatId, who: null, field: 'prop', value: p.prop });
  }

  const beats = new Map();
  for (const c of cuts) {
    if (!beats.has(c.beatId)) beats.set(c.beatId, []);
    beats.get(c.beatId).push(c);
  }
  return { ok: !errors.length, form, errors, warnings, cuts, beats, cast: [...new Set(cuts.flatMap(c => Object.keys(c.actors)))], resourceMisuse, direction: doc };
}

/** Distance between two actors at the end of a cut (null when one is absent or on another depth plane). */
export function gapAtEnd(cut, a, b) {
  const p = cut?.actors?.[a], q = cut?.actors?.[b];
  if (!p || !q) return null;
  return Math.abs(p.x1 - q.x1);
}
export function gapAtStart(cut, a, b) {
  const p = cut?.actors?.[a], q = cut?.actors?.[b];
  if (!p || !q) return null;
  return Math.abs(p.x0 - q.x0);
}
/** Is `a` facing `b` in this cut (faceTo, or a look toward b's side)? */
export function facing(cut, a, b) {
  const p = cut?.actors?.[a], q = cut?.actors?.[b];
  if (!p || !q) return false;
  if (p.faceTo === b) return true;
  if (p.faceTo && p.faceTo !== b) return false;
  const side = q.x1 > p.x1 ? 'right' : q.x1 < p.x1 ? 'left' : null;
  return Boolean(side && p.look === side);
}
