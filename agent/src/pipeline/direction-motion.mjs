import { STILL_RATIO_MIN, STILL_MIN_CUTS, LOOP_KEYS } from './direction-rules.mjs';
import { assetNameOf } from './direction-plan.mjs';
import { locationStageFor, propMetaFor } from '../../../assets/src/semantic-catalog.mjs';
import { DEFAULT_STAGE, propsOverFeet, propOverFeetMessage, expandBeatCuts } from '../../../studio/src/scene-plan.mjs';
import { Z } from '../../../studio/src/scene-compiler/constants.mjs';
import { stableStringify } from './common.mjs';


const MOVEMENT_FIELDS = ['eyeCut', 'reactionCorner', 'focusRack', 'cameraShake', 'shake', 'lines', 'particles', 'swarm', 'impact', 'lightning'];
export function hasMovement(cut, beat, plan) {
  const cam = cut.camera ?? beat.camera ?? plan.camera, camType = typeof cam === 'string' ? cam : cam?.type;
  if (camType && camType !== 'off') return true;
  if (MOVEMENT_FIELDS.some(f => cut[f] !== undefined && cut[f] !== false)) return true;
  if ((cut.actors ?? []).some(a => (a.motion && a.motion !== 'none') || a.faceSteps?.length)) return true;
  return (cut.props ?? []).some(p => p.motion && p.motion !== 'none');
}
/** A cut that visibly moves on screen: camera move, camera shake, a moving prop, SFX lettering or speed lines. */
export function cutHasScreenMotion(cut, beat = {}, plan = {}) {
  const cam = cut.camera ?? beat.camera ?? plan.camera, camType = typeof cam === 'string' ? cam : cam?.type;
  if (camType && camType !== 'off') return true;
  const on = v => v !== undefined && v !== null && v !== false && !(Array.isArray(v) && !v.length);
  if (on(cut.cameraShake) || on(cut.sfxText) || on(cut.lines)) return true;
  return (cut.props ?? []).some(p => p.motion && p.motion !== 'none');
}

/** Scene-level "frozen frame" check: too few cuts carry any on-screen motion. flat: [{beat, cut}]. */
export function stillSceneWarning(flat, plan = {}, { minRatio = STILL_RATIO_MIN, minCuts = STILL_MIN_CUTS } = {}) {
  if (flat.length < minCuts) return null;
  const moving = flat.filter(({ beat, cut }) => cutHasScreenMotion(cut, beat, plan)).length, ratio = moving / flat.length;
  if (ratio >= minRatio) return null;
  return `[still] chỉ ${moving}/${flat.length} cut (${Math.round(ratio * 100)}%) có camera/cameraShake/prop.motion/sfxText/lines (< ${Math.round(minRatio * 100)}%) — cảnh dễ "đứng hình"; thêm camera move, rung máy, chữ SFX hoặc speed lines ở các cut nhấn`;
}

/**
 * Plan-time estimate of compiled stage positions (feet line, height, z) to catch free-standing props painted over
 * the feet of actors standing level with/in front of them. Mirrors scene-plan.mjs placement for full framing;
 * reverse/OTS cuts and unlocked close shots are reframed by the compiler and skipped. Returns warning strings.
 */
export function propOverFeetWarnings({ plan, flat, castingLock, registry }) {
  const warnings = [], seen = new Set(), locked = plan.lockedStage === true;
  const propNameOf = asset => Object.values(castingLock?.props ?? {}).find(e => e.asset === asset)?.assetName ?? asset;
  const locNameOf = asset => assetNameOf(Object.keys(castingLock?.locations ?? {}).find(k => castingLock.locations[k].asset === asset) ?? asset, castingLock ?? {});
  let segLoc, stageActors = new Map(), stageProps = new Map();
  for (const { beat, cut, label } of flat) {
    const loc = (cut.location ?? beat.location)?.asset ?? plan.location?.asset;
    if (loc !== segLoc) { segLoc = loc; stageActors = new Map(); stageProps = new Map(); }
    for (const w of [].concat(cut.leave ?? [])) stageActors.delete(w);
    for (const id of [].concat(cut.leaveProps ?? [])) stageProps.delete(id);
    const reframed = cut.angle === 'reverse' || cut.angle === 'ots';
    const carry = plan.persistStage && !cut.solo && !reframed;
    const actors = new Map(carry ? stageActors : []);
    for (const a of cut.actors ?? []) {
      const prev = stageActors.get(a.who) ?? {};
      const merged = { ...prev, ...a, at: a.at === undefined || a.at === 'keep' ? prev.at : a.at };
      actors.set(a.who, merged);
      if (!reframed) stageActors.set(a.who, merged);
    }
    const props = new Map(carry ? stageProps : []);
    for (const p of cut.props ?? []) { const k = p.id ?? `${p.prop}:${p.item ?? 0}`; props.set(k, p); if (!reframed) stageProps.set(k, p); }
    if (reframed || (!locked && cut.shot === 'close')) continue;
    const locStage = locationStageFor(locNameOf(loc), registry) ?? {};
    const S = { ...DEFAULT_STAGE, ...locStage, shots: { ...DEFAULT_STAGE.shots, ...locStage.shots }, slots: { ...DEFAULT_STAGE.slots, ...locStage.slots }, depth: { ...DEFAULT_STAGE.depth, ...locStage.depth } };
    const baseH = locked ? (S.actorHeight ?? Math.round(S.shots.medium / 1.15)) : S.shots[cut.shot ?? 'medium'];
    const placedActors = [];
    for (const a of actors.values()) {
      if (a.framing && a.framing !== 'full') continue;
      const x = typeof a.at === 'number' ? a.at : S.slots[a.at ?? 'center'];
      if (!Number.isFinite(x)) continue;
      const depth = a.depth ?? 'near';
      const z = Z.ACTOR_BASE + (depth === 'far' ? Z.ACTOR_DEPTH_OFFSET.far : depth === 'mid' ? Z.ACTOR_DEPTH_OFFSET.mid : Z.ACTOR_DEPTH_OFFSET.near);
      placedActors.push({ who: a.who, x, y: S.groundY + (a.yOffset ?? 0), h: a.height ?? Math.round(baseH * (S.depth[depth] ?? 1) * (a.scale ?? 1)), z });
    }
    for (const [id, p] of props) {
      if (p.attach) continue;
      const meta = propMetaFor(propNameOf(p.prop), registry);
      const x = typeof p.at === 'number' ? p.at : S.slots[p.at ?? 'center'];
      const z = p.z ?? meta?.defaultZ ?? (placedActors.some(a => Math.abs(a.x - x) < 210) ? Z.PROP_BEHIND_CAST : Z.PROP_FREE);
      for (const hit of propsOverFeet([{ id, x, y: p.y ?? meta?.defaultY ?? S.groundY, h: p.height ?? meta?.defaultHeight ?? 280, z }], placedActors)) {
        const key = hit.prop + '>' + hit.who;
        if (!seen.has(key)) { seen.add(key); warnings.push(propOverFeetMessage(label, hit)); }
      }
    }
  }
  return warnings;
}
const SIGNATURE_IGNORE = ['ratio', 'frames', 'index', 'speech', 'panel', 'speaker', 'sfxText', 'highlightColor'];
export const cutSignature = cut => stableStringify(Object.fromEntries(Object.entries(cut).filter(([k]) => !SIGNATURE_IGNORE.includes(k))));
export const containsLoopKey = value => {
  if (Array.isArray(value)) return value.some(containsLoopKey);
  if (value && typeof value === 'object') return Object.entries(value).some(([k, v]) => LOOP_KEYS.includes(k) || containsLoopKey(v));
  return false;
};

/** Pure estimate of how many authoring ops the compiler will emit (Studio caps one batch at 200). */
export function estimateAuthoringOps(plan, timedBeats = plan.beats) {
  let ops = 0, segmentKey = null, stage = new Set(), stageProps = new Set();
  const planLoc = plan.location?.asset;
  for (const beat of timedBeats) {
    for (const cut of expandBeatCuts(beat)) {
      const loc = (cut.location ?? beat.location)?.asset ?? planLoc;
      if (loc !== segmentKey) { segmentKey = loc; ops++; stage = new Set(); stageProps = new Set(); }
      const explicit = new Set((cut.actors ?? []).map(a => a.who));
      for (const w of [].concat(cut.leave ?? [])) stage.delete(w);
      for (const id of [].concat(cut.leaveProps ?? [])) stageProps.delete(id);
      const carried = plan.persistStage && !cut.solo && cut.angle !== 'reverse' ? [...stage].filter(w => !explicit.has(w)) : [];
      ops += carried.length;
      for (const a of cut.actors ?? []) {
        ops += 1 + (a.faceSteps?.length ?? 0);
        if (a.enter === 'pop-in' || a.enter === 'fade-in') ops++;
        if (a.exit) ops++;
        if (cut.shake) ops += 1 + (a.faceSteps?.length ?? 0);
        stage.add(a.who);
      }
      if (cut.eyeCut?.face !== undefined) ops++;
      if (cut.reactionCorner && (cut.reactionCorner.face !== undefined || cut.reactionCorner.pose !== undefined)) ops++;
      const explicitProps = (cut.props ?? []);
      for (const p of explicitProps) { ops += 1 + ((p.enter && p.enter !== 'drop-in') || p.exit ? 1 : 0); stageProps.add(p.id ?? `${p.prop}:${p.item ?? 0}`); }
      if (plan.persistStage && !cut.solo && cut.angle !== 'reverse') ops += [...stageProps].filter(k => !explicitProps.some(p => (p.id ?? `${p.prop}:${p.item ?? 0}`) === k)).length;
      ops += (cut.fx?.length ?? 0);
    }
  }
  return ops;
}
