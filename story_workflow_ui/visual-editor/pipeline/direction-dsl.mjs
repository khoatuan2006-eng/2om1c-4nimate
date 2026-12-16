import { extractQuotedDialogueSegments } from '../fx-presets.mjs';
import { loadSemanticRegistry, locationStageFor, propMetaFor } from '../semantic-catalog.mjs';
import { DEFAULT_STAGE, MOTION_PRESETS, PROP_MOTION_PRESETS, Z } from '../scene-compiler/constants.mjs';
import { depthBand, nearestStageX, resolveBlocking, walkableRanges } from '../scene-compiler/placement.mjs';
import { leavesStage, motionChainSpans, motionEndX, walkExitX } from '../scene-compiler/motions.mjs';
import { ATTACH_KEYS, ATTACH_OFFSET_MAX, ATTACH_PIVOTS, PROP_ANCHOR_POINTS } from '../scene-compiler/attachment.mjs';
import { ANCHOR_POINTS } from '../pose-anchors.mjs';
import { expandRecipes, lockedHeight, RECIPE_KEYS, SHOT_RECIPES, THROW_RESULTS, throwProp } from './shot-recipes.mjs';

import {
  ACT_FIELDS, BLOCKING_OBJECT_KEYS, OTHERS_VALUES, PROP_FLIGHT_KEYS, RELATIVE_GAPS, RELATIVE_KEYS, RELATIVE_SIDES, DSL_BEAT_FIELDS, DSL_CUT_FIELDS, DSL_FORBIDDEN_FIELDS, L1_STAGE_KEYS, MOVE_OBJECT_KEYS, STAGE_KEYS,
  STAGE_PROP_LIST_SLOTS,
  forbiddenFieldMessage, misplacedRecipeMessage, normalizeDslEnums,
} from './dsl-spec.mjs';

export { RELATIVE_GAPS, RELATIVE_KEYS, RELATIVE_SIDES };
const RELATIVE_BLOCKING_KEYS = Object.freeze([...RELATIVE_KEYS, 'depth', 'stageDepth']);
// The DSL's field lists live in dsl-spec.mjs (one place for the compiler, the schema, the brief and the repair hints).
export { ACT_FIELDS, DSL_BEAT_FIELDS, DSL_CUT_FIELDS, DSL_FORBIDDEN_FIELDS };
const DEPTH_LEVELS = Object.freeze(['near', 'mid', 'far']);
const ACTOR_MOTION_KEYS = Object.freeze(['type', 'at', 'frames', 'toX', 'fromYOffset', 'distance', 'toDepth']);
const CHAIN_STEP_KEYS = Object.freeze(['type', 'at', 'frames', 'toX', 'fromYOffset', 'distance']);
const STAGE_PROP_OBJECT_KEYS = Object.freeze(['prop', 'id', 'item', 'at', 'y', 'height', 'z', 'depth', 'flip', 'enter', 'exit', 'motion', 'path', 'trail', 'attach', 'ambientGrade', 'contactShadow', 'wound']);
const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const sides = ['left', 'right'];
const first = palette => Object.keys(palette ?? {})[0];
const bounded = (n, min, max) => Math.max(min, Math.min(max, Math.round(n)));
const validUnitDepth = v => Number.isFinite(v) && v >= 0 && v <= 1;

/** Distinguish DSL scene-level stage ({ location, blocking, props, placement?, layout? }) from L1 stage flags. */
export function isDslStage(raw) {
  if (!isRecord(raw) || !Object.hasOwn(raw, 'stage')) return false;
  if (!isRecord(raw.stage)) return true;
  if ('location' in raw.stage || 'blocking' in raw.stage || 'props' in raw.stage) return true;
  return raw.location === undefined;
}

/** Validate L1 stage flags ({ placement?, layout?, continuity? }) and return canonical plan.stage. */
export function validateStageFlags(stage) {
  const errors = [];
  if (!isRecord(stage)) {
    return { planStage: undefined, errors: ['stage phải là object'] };
  }
  for (const key of Object.keys(stage)) {
    if (!L1_STAGE_KEYS.includes(key)) errors.push(`stage.${key}: trường lạ`);
  }
  if (stage.placement !== undefined && stage.placement !== 'depth') {
    errors.push('stage.placement: chỉ nhận "depth"');
  }
  if (stage.layout !== undefined && stage.layout !== 'solve') {
    errors.push('stage.layout: chỉ nhận "solve"');
  }
  if (stage.continuity !== undefined && stage.continuity !== 'episode') {
    errors.push('stage.continuity: chỉ nhận "episode"');
  }
  const planStage = {};
  if (stage.placement === 'depth') planStage.placement = 'depth';
  if (stage.continuity === 'episode') planStage.continuity = 'episode';
  if (stage.layout === 'solve') planStage.layout = 'solve';
  return {
    planStage: Object.keys(planStage).length ? planStage : undefined,
    errors,
  };
}

function validateWalkSpec(spec, type, where, errors) {
  if (spec?.toX !== undefined && (!String(type).startsWith('walk-in-') || !Number.isFinite(spec.toX) || spec.toX < -600 || spec.toX > 2520)) {
    errors.push(`${where}.toX: cần là preset walk-in-* và tọa độ trong [-600, 2520]`);
  }
  if (spec?.fromYOffset !== undefined && (!Number.isFinite(spec.toX) || !Number.isFinite(spec.fromYOffset) || spec.fromYOffset < -300 || spec.fromYOffset > 450)) {
    errors.push(`${where}.fromYOffset: cần dùng cùng toX và trong [-300, 450]`);
  }
}

function validateMotionField(motion, where, { depthEnabled = false } = {}, errors) {
  if (Array.isArray(motion)) {
    if (!motion.length) {
      errors.push(`${where}: chuỗi motion cần ít nhất 1 bước`);
      return false;
    }
    let ok = true;
    for (const [i, step] of motion.entries()) {
      const sw = `${where}[${i}]`;
      if (typeof step === 'string') {
        if (step !== 'stop' && !MOTION_PRESETS.includes(step)) {
          errors.push(`${sw}: preset "${step}" không hợp lệ`);
          ok = false;
        }
        continue;
      }
      if (!isRecord(step)) {
        errors.push(`${sw}: bước motion phải là chuỗi hoặc object`);
        ok = false;
        continue;
      }
      if (step.toDepth !== undefined) {
        errors.push(`${sw}.toDepth: không dùng toDepth trong chuỗi motion (dùng path.depth hoặc motion/move đi bộ đơn)`);
        ok = false;
      }
      for (const k of Object.keys(step)) {
        if (!ACTOR_MOTION_KEYS.includes(k)) { errors.push(`${sw}.${k}: trường lạ`); ok = false; }
        else if (!CHAIN_STEP_KEYS.includes(k) && k !== 'toDepth') { errors.push(`${sw}.${k}: trường lạ`); ok = false; }
      }
      const validType = typeof step.type === 'string' && (step.type === 'stop' || MOTION_PRESETS.includes(step.type));
      if (!validType) {
        errors.push(`${sw}.type: "${step.type ?? ''}" không hợp lệ (dùng "stop" hoặc preset motion)`);
        ok = false;
      }
      if (step.at !== undefined && (!Number.isInteger(step.at) || step.at < 0)) {
        errors.push(`${sw}.at: cần số nguyên >= 0`);
        ok = false;
      }
      if (step.frames !== undefined && (!Number.isInteger(step.frames) || step.frames < 1)) {
        errors.push(`${sw}.frames: cần số nguyên >= 1`);
        ok = false;
      }
      if (step.distance !== undefined && !Number.isFinite(step.distance)) {
        errors.push(`${sw}.distance: cần số hợp lệ`);
        ok = false;
      }
      if (validType) validateWalkSpec(step, step.type, sw, errors);
    }
    if (ok) {
      let prevEnd = 0;
      for (const [i, span] of motionChainSpans(motion).entries()) {
        if (span.from < prevEnd) {
          errors.push(`${where}[${i}]: thời gian chồng lên bước trước (frame ${span.from} < ${prevEnd})`);
          ok = false;
        }
        prevEnd = span.to;
      }
    }
    return ok;
  }
  if (typeof motion === 'string') {
    if (!MOTION_PRESETS.includes(motion)) {
      errors.push(`${where}: motion "${motion}" phải thuộc ${MOTION_PRESETS.join('/')}`);
      return false;
    }
    return true;
  }
  if (isRecord(motion)) {
    const before = errors.length;
    for (const k of Object.keys(motion)) {
      if (!ACTOR_MOTION_KEYS.includes(k)) errors.push(`${where}.${k}: trường lạ`);
    }
    const validType = typeof motion.type === 'string' && MOTION_PRESETS.includes(motion.type);
    if (!validType) {
      errors.push(`${where}.type: "${motion.type ?? ''}" phải thuộc ${MOTION_PRESETS.join('/')}`);
    }
    if (motion.at !== undefined && (!Number.isInteger(motion.at) || motion.at < 0)) {
      errors.push(`${where}.at: cần số nguyên >= 0`);
    }
    if (motion.frames !== undefined && (!Number.isInteger(motion.frames) || motion.frames < 1)) {
      errors.push(`${where}.frames: cần số nguyên >= 1`);
    }
    if (motion.distance !== undefined && !Number.isFinite(motion.distance)) {
      errors.push(`${where}.distance: cần số hợp lệ`);
    }
    if (motion.toDepth !== undefined) {
      if (!depthEnabled) errors.push(`${where}.toDepth: cần stage.placement="depth"`);
      else if (validType && !motion.type.startsWith('walk-in-')) errors.push(`${where}.toDepth: chỉ dùng với preset walk-in-*`);
      else if (!validUnitDepth(motion.toDepth)) errors.push(`${where}.toDepth: cần số trong [0, 1]`);
    }
    if (validType) validateWalkSpec(motion, motion.type, where, errors);
    return errors.length === before;
  }
  errors.push(`${where}: motion phải là tên preset, object hoặc mảng bước`);
  return false;
}

function validatePathField(path, where, { allowDepth = false } = {}, errors) {
  if (!Array.isArray(path) || path.length < 2) {
    errors.push(`${where}: path cần ít nhất 2 điểm {x, y, at}`);
    return false;
  }
  const before = errors.length;
  let prevAt = -1;
  for (const [i, pt] of path.entries()) {
    const pw = `${where}[${i}]`;
    if (!isRecord(pt)) { errors.push(`${pw}: điểm path phải là object`); continue; }
    for (const k of Object.keys(pt)) {
      if (k === 'depth') {
        if (!allowDepth) errors.push(`${pw}.depth: cần stage.placement="depth" (không dùng depth trên path đạo cụ hoặc khi tắt depth)`);
      } else if (!['x', 'y', 'at'].includes(k)) {
        errors.push(`${pw}.${k}: trường lạ`);
      }
    }
    if (pt.depth !== undefined && allowDepth && !validUnitDepth(pt.depth)) {
      errors.push(`${pw}.depth: cần số trong [0, 1]`);
    }
    const needY = !(allowDepth && pt.depth !== undefined && pt.y === undefined);
    if (!Number.isFinite(pt.x) || Math.abs(pt.x) > 100000) errors.push(`${pw}.x: cần tọa độ sân khấu hợp lệ`);
    if (needY && (!Number.isFinite(pt.y) || Math.abs(pt.y) > 100000)) errors.push(`${pw}.y: cần tọa độ y hợp lệ`);
    else if (pt.y !== undefined && (!Number.isFinite(pt.y) || Math.abs(pt.y) > 100000)) errors.push(`${pw}.y: cần tọa độ y hợp lệ`);
    if (!Number.isInteger(pt.at) || pt.at < 0 || pt.at <= prevAt) {
      errors.push(`${pw}.at: cần số nguyên >= 0 và tăng dần theo điểm`);
    }
    prevAt = Number.isInteger(pt.at) ? pt.at : prevAt;
  }
  return errors.length === before;
}

function validatePropItem(p, where, { actors, knownPropIds, slots }, errors) {
  if (!isRecord(p)) { errors.push(`${where}: đạo cụ phải là object`); return; }
  const selfId = p.id ?? (p.prop ? `${p.prop}:${p.item ?? 0}` : undefined);
  if (p.path !== undefined) {
    if (p.motion !== undefined) errors.push(`${where}.path: không dùng cùng motion`);
    if (p.enter === 'drop-in') errors.push(`${where}.path: không dùng cùng enter "drop-in"`);
    validatePathField(p.path, `${where}.path`, { allowDepth: false }, errors);
  }
  if (p.motion !== undefined) {
    const mt = typeof p.motion === 'string' ? p.motion : p.motion?.type;
    if (!PROP_MOTION_PRESETS.includes(mt)) errors.push(`${where}.motion: phải thuộc ${PROP_MOTION_PRESETS.join('/')}`);
  }
  if (p.depth !== undefined && !DEPTH_LEVELS.includes(p.depth)) {
    errors.push(`${where}.depth: chỉ nhận ${DEPTH_LEVELS.join('/')}`);
  }
  if (p.at !== undefined && (typeof p.at === 'string' ? !Object.hasOwn(slots, p.at) : !Number.isFinite(p.at))) {
    errors.push(`${where}.at: vị trí "${p.at}" không hợp lệ`);
  }
  if (p.attach === undefined) return;
  const a = p.attach;
  const aw = `${where}.attach`;
  if (!isRecord(a)) { errors.push(`${aw}: phải là object`); return; }
  for (const k of Object.keys(a)) if (!ATTACH_KEYS.includes(k)) errors.push(`${aw}.${k}: trường lạ`);
  if ((a.who === undefined) === (a.prop === undefined)) {
    errors.push(`${aw}: cần đúng một trong who hoặc prop`);
  }
  if (a.who !== undefined && !actors.has(a.who)) {
    errors.push(`${aw}.who: nhân vật "${a.who}" chưa có trên sân khấu hoặc đã rời cảnh`);
  }
  if (a.prop !== undefined) {
    if (typeof a.prop !== 'string' || !a.prop.trim()) errors.push(`${aw}.prop: cần id đạo cụ cha`);
    else if (a.prop === selfId || a.prop === p.id) errors.push(`${aw}.prop: không thể gắn đạo cụ vào chính nó ("${a.prop}")`);
    else if (knownPropIds && !knownPropIds.has(a.prop)) errors.push(`${aw}.prop: không tìm thấy đạo cụ cha "${a.prop}"`);
  }
  const allowedPoints = a.prop === undefined ? ANCHOR_POINTS : PROP_ANCHOR_POINTS;
  if (a.points !== undefined) {
    if (a.prop !== undefined || a.point !== undefined || !Array.isArray(a.points) || a.points.length !== 2 ||
        a.points[0] === a.points[1] || !a.points.every(pt => allowedPoints.includes(pt))) {
      errors.push(`${aw}.points: cần hai điểm neo khác nhau trong ${ANCHOR_POINTS.join('/')} (không dùng cùng point hoặc attach.prop)`);
    }
    if (a.dx !== undefined || a.dy !== undefined || a.pivot !== undefined) {
      errors.push(`${aw}.points: không dùng cùng dx/dy/pivot`);
    }
    if (a.grips !== undefined && (!Array.isArray(a.grips) || a.grips.length !== 2 ||
        !a.grips.every(t => Number.isFinite(t) && t >= 0 && t <= 1) || a.grips[0] >= a.grips[1])) {
      errors.push(`${aw}.grips: cần hai tỉ lệ tăng dần trong [0, 1]`);
    }
  } else {
    if (!allowedPoints.includes(a.point)) {
      errors.push(`${aw}.point: phải thuộc ${allowedPoints.join('/')}`);
    }
    if (a.grips !== undefined) errors.push(`${aw}.grips: chỉ dùng khi có points`);
  }
  for (const k of ['dx', 'dy']) {
    if (a[k] !== undefined && (!Number.isFinite(a[k]) || Math.abs(a[k]) > ATTACH_OFFSET_MAX)) {
      errors.push(`${aw}.${k}: cần trong [-${ATTACH_OFFSET_MAX}, ${ATTACH_OFFSET_MAX}]`);
    }
  }
  if (a.pivot !== undefined && !ATTACH_PIVOTS.includes(a.pivot)) {
    errors.push(`${aw}.pivot: chỉ nhận ${ATTACH_PIVOTS.join('|')}`);
  }
  if (p.at !== undefined || p.y !== undefined) errors.push(`${where}: đạo cụ có attach thì bỏ at/y`);
  if (p.motion !== undefined) errors.push(`${where}: đạo cụ có attach không dùng motion`);
  if (p.path !== undefined) errors.push(`${where}: đạo cụ có attach không dùng path`);
}

/** Shape errors of a relation {near, side?, gap?} (empty when valid). `who` may not be its own anchor. */
function relationErrors(rel, where, who) {
  const errors = [];
  for (const k of Object.keys(rel)) if (!RELATIVE_KEYS.includes(k)) errors.push(`${where}.${k}: trường lạ (quan hệ chỉ nhận ${RELATIVE_KEYS.join(', ')})`);
  if (typeof rel.near !== 'string' || !rel.near) errors.push(`${where}.near: cần alias nhân vật làm mốc`);
  else if (rel.near === who) errors.push(`${where}.near: không đặt ${who} cạnh chính mình`);
  if (rel.side !== undefined && !RELATIVE_SIDES.includes(rel.side)) errors.push(`${where}.side: chỉ nhận ${RELATIVE_SIDES.join('/')}`);
  if (rel.gap !== undefined && !Object.hasOwn(RELATIVE_GAPS, rel.gap)) errors.push(`${where}.gap: chỉ nhận ${Object.keys(RELATIVE_GAPS).join('/')}`);
  return errors;
}

/**
 * x for an actor standing `gap` from an anchor at anchorX. side "auto" takes `preferred` (or the side facing stage
 * centre) unless that spot is taken by someone in `others` and the other side is free. Clamped to the walkable ranges.
 */
export function relativeX({ anchorX, side = 'auto', gap = 'talk', preferred, others = [], ranges }) {
  const d = RELATIVE_GAPS[gap] ?? RELATIVE_GAPS.talk;
  const spot = s => anchorX + (s === 'left' ? -d : d);
  const free = s => others.every(x => Math.abs(x - spot(s)) >= RELATIVE_GAPS.touch - 25);
  let chosen = side;
  if (side === 'auto') {
    const first = preferred ?? (anchorX <= 960 ? 'right' : 'left'), second = first === 'left' ? 'right' : 'left';
    chosen = !free(first) && free(second) ? second : first;
    // the walkable edge leaves no room on that side: take the other one
    if (nearestStageX(spot(chosen), ranges) !== spot(chosen) && nearestStageX(spot(second === chosen ? first : second), ranges) === spot(second === chosen ? first : second)) chosen = chosen === first ? second : first;
  }
  return { x: nearestStageX(spot(chosen), ranges), side: chosen };
}

/**
 * A prop fired by one actor at another ({prop, from, toward, result?, size?}) becomes the same flight the
 * projectile_throw recipe builds: it leaves in front of the thrower at chest height and lands on (or past) the target,
 * arcing over anyone on the same plane in between. Returns the plan prop, or null after pushing the error.
 */
function lowerPropFlight(p, where, actors, errors, inFrame = null) {
  const shape = [];
  for (const k of ['at', 'y', 'motion', 'path', 'attach']) if (p[k] !== undefined) shape.push(`${where}.${k}: vật bay có from thì bỏ ${k} (engine tự tính đường bay)`);
  if (!actors.has(p.from)) shape.push(`${where}.from: "${p.from}" không có trên sân khấu (có: ${[...actors.keys()].join(', ')})`);
  if (!actors.has(p.toward)) shape.push(`${where}.toward: cần alias người bị nhắm đang trên sân khấu (có: ${[...actors.keys()].filter(a => a !== p.from).join(', ')})`);
  else if (p.toward === p.from) shape.push(`${where}.toward: trùng người phát`);
  if (p.result !== undefined && !THROW_RESULTS.includes(p.result)) shape.push(`${where}.result: chỉ nhận ${THROW_RESULTS.join('/')}`);
  if (p.size !== undefined && (!Number.isFinite(p.size) || p.size < 40 || p.size > 600)) shape.push(`${where}.size: cần số trong [40, 600]`);
  if (shape.length) { errors.push(...shape); return null; }
  const band = a => a.stageDepth !== undefined ? depthBand(a.stageDepth) : (a.depth ?? 'near');
  const a = actors.get(p.from), t = actors.get(p.toward);
  // others:"out" leaves bystanders outside this frame, so they cannot block the flight
  const between = [...actors].filter(([w, o]) => w !== p.from && w !== p.toward && band(o) === band(a) && (!inFrame || inFrame.has(w))).map(([who, o]) => ({ who, x: o.x, h: lockedHeight(band(o)) }));
  const { from: _f, toward: _t, result, size, ...rest } = p;
  const thrown = throwProp({ prop: p.prop, id: p.id, from: { x: a.x, h: lockedHeight(band(a)) }, to: { x: t.x, h: lockedHeight(band(t)), who: p.toward }, result, size: size ?? 240, between });
  if (thrown.error) {
    const j = v => JSON.stringify(v);
    const fix = !thrown.over?.length && /cao quá khung/.test(thrown.error)
      ? `cho vật nhỏ lại: ${j({ size: Math.max(40, Math.round((size ?? 240) / 2)) })}`
      : thrown.over?.length
      ? `thêm vào cut này ${j({ on: [p.from, p.toward], others: 'out' })} để ${thrown.over.join(', ')} ra khỏi khung, hoặc ở cut trước ${j({ move: { [thrown.over[0]]: { to: { near: p.toward, gap: 'far' } } } })}`
      : `ở cut trước (hoặc stage.blocking nếu là cut đầu) cho người ném lùi ra: ${j({ move: { [p.from]: { to: { near: p.toward, gap: 'far' } } } })}`;
    errors.push(`${where}: ${p.from} → ${p.toward} ${thrown.error}${thrown.over?.length ? ` (${thrown.over.join(', ')} chắn đường)` : ''} — giữ from/toward, đừng gõ tọa độ tay; sửa bằng ${fix}`);
    return null;
  }
  // anything but a miss ends at the target or on the ground there: it vanishes on impact and flashes (see cut loop)
  const vanish = (result ?? 'hit') !== 'miss';
  return { ...thrown.prop, ...rest, id: p.id ?? thrown.prop.id, ...(vanish ? { motion: { ...thrown.prop.motion, vanish: true } } : {}) };
}

function initialStage(stage, casting, registry, errors) {
  const location = casting.locations?.[stage.location];
  if (!location) errors.push(`stage.location "${stage.location}" chưa có trong casting-lock (có: ${Object.keys(casting.locations ?? {}).join(', ') || 'không có'})`);
  if (stage.placement !== undefined && stage.placement !== 'depth') errors.push('stage.placement: chỉ nhận "depth"');
  if (stage.layout !== undefined && stage.layout !== 'solve') errors.push('stage.layout: chỉ nhận "solve"');
  const depthEnabled = stage.placement === 'depth';
  const geometry = locationStageFor(location?.assetName ?? location?.asset, registry) ?? {};
  const slots = { ...DEFAULT_STAGE.slots, ...geometry.slots };
  const ranges = walkableRanges(geometry);
  const ground = geometry.groundY ?? DEFAULT_STAGE.groundY;
  const props = new Map();
  const deferredProps = [];
  for (const [id, spec] of Object.entries(stage.props ?? {})) {
    const entry = casting.props?.[id];
    if (!entry?.asset) {
      errors.push(`stage.props.${id}: alias đạo cụ chưa có trong casting-lock (có: ${Object.keys(casting.props ?? {}).join(', ') || 'không có'}) — bỏ bằng "sceneSet":{"stage":{"props":{"${id}":null}}} hoặc đổi sang alias có thật`);
      continue;
    }
    if (typeof spec === 'string') {
      if (!Object.hasOwn(slots, spec)) {
        errors.push(`stage.props.${id}: vị trí "${spec}" không hợp lệ`);
        continue;
      }
      const meta = propMetaFor(entry.assetName ?? entry.asset, registry);
      props.set(id, { prop: id, id, at: slots[spec], y: meta?.defaultY ?? ground, height: meta?.defaultHeight ?? 280, z: meta?.defaultZ ?? Z.PROP_BEHIND_CAST });
      continue;
    }
    if (!isRecord(spec)) {
      errors.push(`stage.props.${id}: cần tên slot hoặc object cấu hình đạo cụ`);
      continue;
    }
    for (const k of Object.keys(spec)) if (!STAGE_PROP_OBJECT_KEYS.includes(k)) errors.push(`stage.props.${id}.${k}: trường lạ`);
    const meta = propMetaFor(entry.assetName ?? entry.asset, registry);
    const hasAttach = spec.attach !== undefined;
    const baseAt = spec.at === undefined ? undefined : (typeof spec.at === 'string' && Object.hasOwn(slots, spec.at) ? slots[spec.at] : spec.at);
    if (!hasAttach && spec.at === undefined && spec.path === undefined) {
      errors.push(`stage.props.${id}: cần at, attach hoặc path`);
      continue;
    }
    const built = {
      ...spec,
      prop: spec.prop ?? id,
      id: spec.id ?? id,
      ...(baseAt !== undefined ? { at: baseAt } : (!hasAttach && spec.path ? { at: spec.path[0]?.x } : {})),
      ...(!hasAttach && spec.y === undefined ? { y: meta?.defaultY ?? ground } : {}),
      height: spec.height ?? meta?.defaultHeight ?? 280,
      ...(!hasAttach ? { z: spec.z ?? meta?.defaultZ ?? Z.PROP_BEHIND_CAST } : (spec.z !== undefined ? { z: spec.z } : {})),
    };
    deferredProps.push([id, built]);
  }
  const actors = new Map(), entries = [], relatives = [];
  for (const [who, markSpec] of Object.entries(stage.blocking ?? {})) {
    const entry = casting.cast?.[who];
    if (!entry?.asset) {
      errors.push(`stage.blocking.${who}: alias nhân vật chưa có trong casting-lock (có: ${Object.keys(casting.cast ?? {}).join(', ') || 'không có'})`);
      continue;
    }
    let mark = markSpec, depth, stageDepth;
    if (isRecord(markSpec) && markSpec.near !== undefined) {
      const where = `stage.blocking.${who}`;
      if (markSpec.at !== undefined) errors.push(`${where}: dùng at HOẶC near, không cả hai`);
      for (const k of Object.keys(markSpec)) if (!RELATIVE_BLOCKING_KEYS.includes(k) && k !== 'at') errors.push(`${where}.${k}: trường lạ`);
      const { depth: d, stageDepth: sd, at: _at, ...rel } = markSpec;
      const shape = relationErrors(rel, where, who);
      if (d !== undefined && !DEPTH_LEVELS.includes(d)) shape.push(`${where}.depth: chỉ nhận ${DEPTH_LEVELS.join('/')}`);
      if (sd !== undefined && (!depthEnabled || !validUnitDepth(sd))) shape.push(`${where}.stageDepth: ${depthEnabled ? 'cần số trong [0, 1]' : 'cần stage.placement="depth"'}`);
      errors.push(...shape);
      if (shape.length) continue;
      relatives.push({ who, ...rel });
      actors.set(who, {
        pose: first(entry.posePalette) ?? entry.inventory?.poses?.[0] ?? 1,
        face: entry.omitFace ? undefined : first(entry.facePalette),
        yOffset: 0,
        ...(d !== undefined ? { depth: d } : {}),
        ...(sd !== undefined ? { stageDepth: sd } : {}),
      });
      continue;
    }
    if (isRecord(markSpec)) {
      for (const k of Object.keys(markSpec)) {
        if (!BLOCKING_OBJECT_KEYS.includes(k)) errors.push(`stage.blocking.${who}.${k}: trường lạ`);
      }
      mark = markSpec.at;
      depth = markSpec.depth;
      stageDepth = markSpec.stageDepth;
      if (depth !== undefined && !DEPTH_LEVELS.includes(depth)) {
        errors.push(`stage.blocking.${who}.depth: chỉ nhận ${DEPTH_LEVELS.join('/')}`);
      }
      if (stageDepth !== undefined) {
        if (!depthEnabled) errors.push(`stage.blocking.${who}.stageDepth: cần stage.placement="depth"`);
        else if (!validUnitDepth(stageDepth)) errors.push(`stage.blocking.${who}.stageDepth: cần số trong [0, 1]`);
      }
    }
    if (typeof mark !== 'string') {
      errors.push(`stage.blocking.${who}: cần vị trí sân khấu hoặc {at, depth?, stageDepth?}`);
      continue;
    }
    const [relation, id] = mark.split(':');
    const prop = mark === `${relation}:${id}` && ['under', 'behind'].includes(relation) ? props.get(id) : undefined;
    if (!Object.hasOwn(slots, mark) && !prop) {
      errors.push(`stage.blocking.${who}: "${mark}" cần là vị trí hoặc under:/behind: kèm alias trong stage.props`);
      continue;
    }
    const x = prop ? prop.at : slots[mark];
    const yOffset = prop
      ? bounded(prop.y - ground + (relation === 'under' ? prop.height * 0.36 : -prop.height * 0.22), -300, 450)
      : 0;
    if (prop) prop.z = Math.max(Z.FRONT_PROP_MIN, prop.z);
    entries.push({ who, x, pinned: Boolean(prop) });
    actors.set(who, {
      pose: first(entry.posePalette) ?? entry.inventory?.poses?.[0] ?? 1,
      face: entry.omitFace ? undefined : first(entry.facePalette),
      yOffset, behindProp: relation === 'behind' ? id : undefined,
      ...(depth !== undefined ? { depth } : {}),
      ...(stageDepth !== undefined ? { stageDepth } : {}),
    });
  }
  const knownStageProps = new Set([...props.keys(), ...deferredProps.map(([id]) => id)]);
  const orderedDeferred = [
    ...deferredProps.filter(([, built]) => built.attach === undefined),
    ...deferredProps.filter(([, built]) => built.attach !== undefined),
  ];
  for (const [id, built] of orderedDeferred) {
    validatePropItem(built, `stage.props.${id}`, { actors, knownPropIds: knownStageProps, slots }, errors);
    props.set(id, built);
  }
  // place_relative: resolve each relation once its anchor has a mark (chains allowed, cycles refused)
  const wanted = new Map(entries.map(e => [e.who, e.x]));
  let pending = relatives.filter(r => {
    if (stage.blocking[r.near] === undefined) { errors.push(`stage.blocking.${r.who}.near: "${r.near}" không có trong stage.blocking`); actors.delete(r.who); return false; }
    return true;
  });
  while (pending.length) {
    const ready = pending.filter(r => wanted.has(r.near));
    if (!ready.length) {
      for (const r of pending) { errors.push(`stage.blocking.${r.who}.near: vòng tham chiếu hoặc mốc "${r.near}" chưa đặt được`); actors.delete(r.who); }
      break;
    }
    for (const r of ready) {
      const { x } = relativeX({ anchorX: wanted.get(r.near), side: r.side, gap: r.gap, others: [...wanted].filter(([w]) => w !== r.near).map(([, v]) => v), ranges });
      if (x === undefined) { errors.push(`stage.blocking.${r.who}: không còn chỗ đi bộ được cạnh ${r.near}`); actors.delete(r.who); continue; }
      wanted.set(r.who, x);
      entries.push({ who: r.who, x, pinned: false });
    }
    pending = pending.filter(r => !ready.includes(r));
  }
  const positions = resolveBlocking(entries, ranges);
  if (!positions) errors.push('stage.blocking: không đủ chỗ hợp lệ giữa walkableX, vùng cấm và các vị trí cạnh đạo cụ');
  if (positions?.size) {
    const xs = [...positions.values()], middle = (Math.min(...xs) + Math.max(...xs)) / 2;
    for (const [who, actor] of actors) {
      actor.x = positions.get(who);
      actor.look = actor.x <= middle ? 'right' : 'left';
    }
    // a relation is a pair that plays to each other: both turn in, unless the anchor already faces someone
    for (const r of relatives) {
      const a = actors.get(r.who), b = actors.get(r.near);
      if (!a || !b || a.x === undefined) continue;
      a.faceTo = r.near; delete a.look;
      if (!b.faceTo && !relatives.some(o => o.who === r.near)) { b.faceTo = r.who; delete b.look; }
    }
  }
  return { actors, props, ranges, slots, depthEnabled };
}

/** Why an act value is rejected (null when its shape is valid): each cause named, since a model repairs from this text. */
function actShapeError(value, act, actors, who) {
  if (typeof value === 'string') return act ? null : `chuỗi "${value}" phải là "pose" hoặc "pose / face" (một dấu /)`;
  if (!isRecord(act) || !Object.keys(act).length) return `cần chuỗi "pose / face" hoặc đối tượng, không phải ${JSON.stringify(value)}`;
  const extra = Object.keys(act).filter(k => !ACT_FIELDS.includes(k));
  if (extra.length) return `trường lạ trong act: ${extra.join(', ')} (act chỉ nhận ${ACT_FIELDS.join(', ')}; lời thoại đặt ở speech của beat hoặc cut, không đặt trong act)`;
  if (act.look !== undefined && act.faceTo !== undefined) return 'chỉ dùng một hướng nhìn: look HOẶC faceTo, không cả hai';
  if (act.look !== undefined && !sides.includes(act.look)) return `look "${act.look}" chỉ nhận left/right; nhìn một người thì dùng faceTo: "<alias>"`;
  if (act.faceTo !== undefined && !actors.has(act.faceTo)) return `faceTo "${act.faceTo}" phải là alias của một người khác đang trên sân khấu (có: ${[...actors.keys()].filter(a => a !== who).join(', ') || 'không ai'})`;
  return null;
}

/** A minimal valid act for `who`: its current pose/face, turned to the first other actor on stage. */
function actExample(state, actors, who) {
  const other = [...actors.keys()].find(a => a !== who);
  return JSON.stringify({ [who]: { ...(state.pose ? { pose: state.pose } : {}), ...(state.face ? { face: state.face } : {}), ...(other ? { faceTo: other } : {}) } });
}

function changeAct(state, value, actors, where, errors, { depthEnabled = false, who } = {}) {
  const parts = typeof value === 'string' ? value.split('/').map(s => s.trim()) : [];
  const act = typeof value === 'string'
    ? (parts.length <= 2 && parts.every(Boolean) ? { pose: parts[0], ...(parts[1] ? { face: parts[1] } : {}) } : null)
    : value;
  const shapeError = actShapeError(value, act, actors, who);
  if (shapeError) {
    errors.push(`${where}: ${shapeError} — vd "act": ${actExample(state, actors, who)} hoặc "act": {"${who}": "pose / face"}`);
    return {};
  }
  if (act.depth !== undefined && !DEPTH_LEVELS.includes(act.depth)) {
    errors.push(`${where}.depth: chỉ nhận ${DEPTH_LEVELS.join('/')}`);
  }
  if (act.stageDepth !== undefined) {
    if (!depthEnabled) errors.push(`${where}.stageDepth: cần stage.placement="depth"`);
    else if (!validUnitDepth(act.stageDepth)) errors.push(`${where}.stageDepth: cần số trong [0, 1]`);
  }
  if (act.motion !== undefined && act.path !== undefined) {
    errors.push(`${where}: không dùng đồng thời motion và path`);
  }
  if (act.motion !== undefined) validateMotionField(act.motion, `${where}.motion`, { depthEnabled }, errors);
  if (act.path !== undefined) validatePathField(act.path, `${where}.path`, { allowDepth: depthEnabled }, errors);
  const { emote, motion, path, ...lasting } = act;
  if (lasting.look !== undefined) delete state.faceTo;
  if (lasting.faceTo !== undefined) delete state.look;
  if (lasting.depth !== undefined && lasting.stageDepth === undefined) delete state.stageDepth;
  Object.assign(state, lasting);
  return {
    ...(emote !== undefined ? { emote } : {}),
    ...(motion !== undefined ? { motion } : {}),
    ...(path !== undefined ? { path } : {}),
  };
}

function castMap(value, actors, where, errors, failed = new Set()) {
  if (value === undefined) return [];
  if (!isRecord(value)) { errors.push(`${where}: cần đối tượng với khóa là alias nhân vật`); return []; }
  return Object.entries(value).filter(([who]) => {
    if (actors.has(who)) return true;
    // an alias whose stage blocking already failed has its own error: saying it again on every cut only buries it
    if (!failed.has(who)) errors.push(`${where}.${who}: nhân vật chưa có trên sân khấu hoặc đã rời cảnh (có: ${[...actors.keys()].join(', ') || 'không ai'})`);
    return false;
  });
}

const kindOf = v => v === null ? 'null' : Array.isArray(v) ? 'mảng' : typeof v === 'object' ? 'object' : typeof v;
const preview = v => { const s = JSON.stringify(v) ?? String(v); return s.length > 80 ? `${s.slice(0, 77)}…` : s; };
const aliasOr = (table, i, fallback) => Object.keys(table ?? {})[i] ?? fallback;

/**
 * stage.props written as a list where the DSL has an alias map: `["diceTable", "sakeCup"]`, or items `{prop|id, at?, …}`.
 * What it means is plain, so it becomes `{alias: slot | {…}}`; an item with no place of its own takes the next slot of
 * STAGE_PROP_LIST_SLOTS that no one in `blocking` stands on. Returns {props, warning}, or {error} when an item names no
 * alias (then the intent is not plain and nothing is guessed).
 */
export function propsListToMap(list, blocking) {
  const taken = new Set(Object.values(isRecord(blocking) ? blocking : {}).map(m => (isRecord(m) ? m.at : m)));
  const free = STAGE_PROP_LIST_SLOTS.filter(slot => !taken.has(slot));
  const order = free.length ? free : STAGE_PROP_LIST_SLOTS;
  const props = {};
  let next = 0;
  for (const [i, item] of list.entries()) {
    const alias = typeof item === 'string' ? item : isRecord(item) ? (item.prop ?? item.id) : undefined;
    if (typeof alias !== 'string' || !alias.trim()) {
      return { error: `stage.props[${i}]: ${preview(item)} không phải alias đạo cụ` };
    }
    if (Object.hasOwn(props, alias)) continue;
    const slot = () => order[next++ % order.length];
    if (typeof item === 'string') { props[alias] = slot(); continue; }
    const { prop, ...spec } = item;
    if (spec.id === alias) delete spec.id;
    const placed = spec.at !== undefined || spec.attach !== undefined || spec.path !== undefined;
    props[alias] = placed ? spec : (Object.keys(spec).length ? { ...spec, at: slot() } : slot());
  }
  return { props, warning: `stage.props: viết dạng mảng, đã đọc thành ${preview(props)} — đổi chỗ trong object này nếu cần` };
}

/** Why `raw` is not a staged direction the compiler can read: one message per field, each with its path, what it got,
 *  what it needs and a short valid example built from the casting lock's own aliases. */
function stageShapeErrors(raw, stage, castingLock) {
  const a = aliasOr(castingLock.cast, 0, '<alias A>'), b = aliasOr(castingLock.cast, 1, '<alias B>');
  const named = [].concat(isRecord(stage) ? stage.props ?? [] : []).find(v => typeof v === 'string' && Object.hasOwn(castingLock.props ?? {}, v));
  const prop = named ?? aliasOr(castingLock.props, 0, '<alias đạo cụ>');
  const blocking = { [a]: 'left', [b]: 'right' };
  const errors = [];
  if (!isRecord(stage)) {
    errors.push(`stage: cần object {location, blocking, props?}, nhận được ${kindOf(stage)} — vd "stage": ${JSON.stringify({ location: aliasOr(castingLock.locations, 0, '<khóa bối cảnh>'), blocking })}`);
  } else {
    if (!isRecord(stage.blocking)) {
      errors.push(`stage.blocking: cần object {alias: "<chỗ>"}, nhận được ${kindOf(stage.blocking)}${stage.blocking === undefined ? '' : ` ${preview(stage.blocking)}`} — vd "blocking": ${JSON.stringify(blocking)}`);
    }
    if (stage.props !== undefined && !isRecord(stage.props)) {
      errors.push(`stage.props: cần object {alias: "<chỗ>" | {at, …}}, nhận được ${kindOf(stage.props)} ${preview(stage.props)} — vd "props": ${JSON.stringify({ [prop]: 'center' })}`);
    }
  }
  if (!Array.isArray(raw.beats)) {
    const inside = isRecord(stage) && stage.beats !== undefined ? ' (đang nằm trong stage: đưa ra gốc, cùng cấp với stage)' : '';
    errors.push(`beats: cần mảng beat ở gốc direction, nhận được ${kindOf(raw.beats)}${inside} — vd "beats": [{"ref":"b1","cuts":[…]}]`);
  }
  return errors;
}

/** Lower the scene-level stage and per-cut decisions to ScenePlan v1 fields. */
export function expandStagedDirection(raw, { castingLock = {}, storyBeats, sceneId, resolveSpeaker, registry = loadSemanticRegistry() } = {}) {
  // a value from a closed list written a little differently ("far right", "slow-drift") is read as the value it means;
  // one that means none or several stops below with the list (dsl-spec DSL_ENUM_FIELDS)
  const enums = isRecord(raw) ? normalizeDslEnums(raw) : { direction: raw, warnings: [], errors: [] };
  raw = enums.direction;
  let { stage, ...rest } = raw;
  const direction = { ...rest, scene: raw.scene ?? sceneId, version: raw.version ?? 1, location: stage?.location, lockedStage: true, persistStage: true, flatCamera: true, cast: [], beats: [] };
  const errors = [...enums.errors], warnings = [...enums.warnings], rawMarks = new Set();
  const result = { direction, errors, warnings, rawMarks, planStage: undefined };
  if (isRecord(stage) && Array.isArray(stage.props)) {
    const listed = propsListToMap(stage.props, stage.blocking);
    if (listed.error) errors.push(listed.error);
    else { stage = { ...stage, props: listed.props }; warnings.push(listed.warning); }
  }
  const shapeErrors = stageShapeErrors(raw, stage, castingLock);
  if (shapeErrors.length || errors.length) {
    errors.push(...shapeErrors);
    return result;
  }
  for (const key of Object.keys(stage)) if (!STAGE_KEYS.includes(key)) errors.push(`stage.${key}: trường lạ`);
  if (raw.location !== undefined && raw.location !== stage.location) errors.push('location phải khớp stage.location');
  const { actors, props, ranges, slots, depthEnabled } = initialStage(stage, castingLock, registry, errors);
  direction.cast = [...actors.keys()];
  if (stage.placement === 'depth' || stage.layout === 'solve') {
    result.planStage = {
      ...(stage.placement === 'depth' ? { placement: 'depth' } : {}),
      ...(stage.layout === 'solve' ? { layout: 'solve' } : {}),
    };
  }
  // stage errors (an unknown prop or alias, a bad slot) no longer stop here: the beats are checked too, so one repair
  // round sees every structural error at once instead of one layer per round. Aliases whose stage setup failed are
  // skipped quietly below (their own error is already listed).
  const failedActors = new Set(Object.keys(stage.blocking).filter(who => !actors.has(who)));
  const failedProps = new Set(Object.keys(stage.props ?? {}).filter(id => !props.has(id)));
  if (actors.size && [...actors.values()].some(a => !Number.isFinite(a.x))) return result; // no positions: nothing to lower
  const recipesByRef = new Map(raw.beats.filter(b => b?.recipe).map(b => [b.ref, b]));
  for (const b of recipesByRef.values()) {
    const prop = b.recipe === 'table_dialogue' ? props.get(b.with?.table) : undefined;
    if (prop) prop.z = Math.max(prop.z, Z.FRONT_PROP_MIN);
  }
  const recipes = expandRecipes({ ...direction, stage, beats: raw.beats }, { castingLock, storyBeats, staged: true });
  errors.push(...recipes.errors);
  if (recipes.direction.stage?.placement === 'depth') {
    result.planStage = { ...(result.planStage ?? {}), placement: 'depth' };
  }
  const effectiveDepth = depthEnabled || result.planStage?.placement === 'depth';
  const story = new Map((storyBeats?.scenes?.find(s => s.id === direction.scene)?.beats ?? []).map(b => [b.id, b]));
  const placed = new Set();
  const knownPropIds = new Set(props.keys());
  let pendingLeaves = [], firstCut = true;
  for (const beat of recipes.direction.beats) {
    if (!isRecord(beat) || !Array.isArray(beat.cuts) || !beat.cuts.length) {
      errors.push(`beat ${beat?.ref ?? '?'}: cần cuts hoặc recipe hợp lệ`);
      continue;
    }
    const { cuts, speech, panel, ...beatFields } = beat;
    const authoredRecipe = recipesByRef.get(beat.ref);
    for (const role of SHOT_RECIPES[authoredRecipe?.recipe]?.roles ?? []) {
      const who = authoredRecipe.with?.[role];
      if (who && !actors.has(who) && !failedActors.has(who)) errors.push(`beat ${beat.ref}.with.${role}: "${who}" đã rời sân khấu`);
    }
    const storyBeat = story.get(beat.ref);
    const quoted = extractQuotedDialogueSegments(storyBeat?.quote).filter(line => line.quoted);
    const lowered = { ...beatFields, cuts: [] };
    const beatForbidden = DSL_FORBIDDEN_FIELDS.filter(k => beat[k] !== undefined && beat[k] !== false);
    if (beatForbidden.length) errors.push(forbiddenFieldMessage(`beat ${beat.ref}`, beatForbidden));
    if (quoted.length && speech && !cuts.some(cut => cut?.speech !== undefined)) lowered.speech = speech;
    if (panel && (panel.style !== 'speech' || quoted.length)) lowered.panel = panel;
    if (!quoted.length && (speech || panel?.style === 'speech')) warnings.push(`beat ${beat.ref}: bỏ bong bóng trên lời dẫn`);
    if (quoted.length === 1 && speech === undefined && !cuts.some(cut => cut?.speech !== undefined || cut?.panel?.style === 'speech') && panel?.style !== 'speech') {
      const speaker = resolveSpeaker?.(storyBeat.speakerHint, castingLock);
      if (speaker?.type === 'cast' && actors.has(speaker.who)) lowered.speech = { who: speaker.who, fromQuote: true };
      if (speaker?.type === 'binding' && props.has(speaker.prop)) lowered.speech = { prop: speaker.prop, title: speaker.title, fromQuote: true };
    }
    for (const [i, cut] of cuts.entries()) {
      const label = `beat ${beat.ref}[${i}]`;
      if (!isRecord(cut)) { errors.push(`${label}: cut không hợp lệ`); continue; }
      const { on, act, move, exit, at, others, actors: recipeActors, solo, location, leave, ...visual } = cut;
      if (Array.isArray(visual.props)) visual.props = visual.props.map((p, pi) => {
        const loose = isRecord(p) && p.from === undefined ? PROP_FLIGHT_KEYS.filter(k => k !== 'from' && p[k] !== undefined) : [];
        if (loose.length) errors.push(`${label}.props[${pi}]: ${loose.join('/')} chỉ dùng cùng from (vật bay, engine tự tính đường bay) — thêm "from":"<người ném>" và bỏ at/y/motion, hoặc bỏ ${loose.join('/')}${loose.includes('size') ? ' (vật đặt tay dùng height)' : ''}`);
        return loose.length ? Object.fromEntries(Object.entries(p).filter(([k]) => !loose.includes(k))) : p;
      });
      if (Array.isArray(visual.props) && visual.props.some(p => isRecord(p) && p.from !== undefined)) {
        visual.props = visual.props.map((p, pi) => isRecord(p) && p.from !== undefined ? lowerPropFlight(p, `${label}.props[${pi}]`, actors, errors, others === 'out' && on !== undefined ? new Set([on].flat()) : null) : p).filter(Boolean);
        const hit = visual.props.find(p => p?.motion?.vanish === true);
        if (hit && visual.impact === undefined) visual.impact = { at: hit.motion.frames, x: hit.motion.toX, y: hit.motion.toY, color: 'white' };
      }
      if (others !== undefined && !OTHERS_VALUES.includes(others)) errors.push(`${label}.others: chỉ nhận ${OTHERS_VALUES.join('/')}`);
      if (others === 'out' && on === undefined) errors.push(`${label}.others: "out" cần on để biết ai ở lại trong khung`);
      const fromRecipe = Boolean(authoredRecipe);
      const misplacedRecipe = RECIPE_KEYS.filter(k => k in visual);
      if (misplacedRecipe.length) {
        errors.push(misplacedRecipeMessage(label, misplacedRecipe, beat.ref));
        for (const k of misplacedRecipe) delete visual[k];
      }
      const cutForbidden = [...(recipeActors && !fromRecipe ? ['actors'] : []), ...(location ? ['location'] : []), ...(solo ? ['solo'] : []), ...(leave ? ['leave'] : [])];
      if (cutForbidden.length) errors.push(forbiddenFieldMessage(label, cutForbidden));
      if (visual.ratio !== undefined && visual.ratio !== 'auto' && (!Number.isFinite(visual.ratio) || visual.ratio <= 0)) {
        errors.push(`${label}.ratio: phải là số > 0 hoặc "auto"`);
      }
      if (!quoted.length && (visual.speech || visual.panel?.style === 'speech')) warnings.push(`${label}: bỏ bong bóng trên lời dẫn`);
      if (!quoted.length || visual.speech === false) delete visual.speech;
      if (!quoted.length && visual.panel?.style === 'speech') delete visual.panel;
      const next = { ...visual, actors: [] };
      if (on !== undefined) {
        const targets = Array.isArray(on) ? on : [on];
        const cutPropIds = new Set((Array.isArray(visual.props) ? visual.props : []).filter(isRecord).flatMap(p => [p.id, p.prop]).filter(Boolean));
        if (targets.length === 1 && props.has(targets[0])) next.focusProp = targets[0];
        else if (targets.length && targets.every(who => actors.has(who)) && new Set(targets).size === targets.length) next.focus = Array.isArray(on) ? targets : targets[0];
        else if (targets.some(t => actors.has(t)) && targets.some(t => !actors.has(t) && (props.has(t) || cutPropIds.has(t)))) {
          const people = targets.filter(t => actors.has(t)), things = targets.filter(t => !actors.has(t));
          errors.push(`${label}.on: không trộn người và đạo cụ — on nhận MỘT nhóm người hoặc MỘT đạo cụ sân khấu. Viết "on": ${JSON.stringify(people.length === 1 ? people[0] : people)}; ${things.join(', ')} vẫn hiện trong khung vì nằm trong props`);
        } else if (targets.some(t => cutPropIds.has(t) && !props.has(t))) {
          errors.push(`${label}.on: "${targets.find(t => cutPropIds.has(t) && !props.has(t))}" là vật trong props của cut, on chỉ nhận người hoặc đạo cụ khai báo ở stage.props — đặt on vào người ném hoặc người bị trúng`);
        } else if (!targets.some(t => failedActors.has(t) || failedProps.has(t))) errors.push(`${label}.on: cần alias khác nhau của người đang trên sân khấu hoặc một đạo cụ (có: ${[...actors.keys(), ...props.keys()].join(', ')})`);
      }
      if (next.shot === 'two-shot') {
        if (!Array.isArray(next.focus) || next.focus.length !== 2) errors.push(`${label}: two-shot cần đúng hai diễn viên trong on`);
        next.shot = 'medium';
      }
      if (next.focus && [].concat(next.focus).some(who => !actors.has(who))) errors.push(`${label}: focus cần nhân vật đang có trên sân khấu`);
      if (pendingLeaves.length) next.leave = pendingLeaves;
      pendingLeaves = [];
      if (firstCut && props.size) next.props = [...props.values(), ...(visual.props ?? [])];
      firstCut = false;

      if (Array.isArray(visual.props)) {
        for (const p of visual.props) if (isRecord(p) && (p.id || p.prop)) knownPropIds.add(p.id ?? p.prop);
        for (const [pi, p] of visual.props.entries()) {
          validatePropItem(p, `${label}.props[${pi}]`, { actors, knownPropIds, slots }, errors);
        }
      }
      for (const lp of [].concat(visual.leaveProps ?? [])) knownPropIds.delete(lp);

      const actions = new Map(castMap(act, actors, `${label}.act`, errors, failedActors));
      const moves = new Map(castMap(move, actors, `${label}.move`, errors, failedActors));
      const exits = new Map(castMap(exit, actors, `${label}.exit`, errors, failedActors));
      const overrides = new Set();
      for (const [who, override] of castMap(at, actors, `${label}.at`, errors, failedActors)) {
        if (!Number.isFinite(override)) {
          errors.push(`${label}.at.${who}: cần tọa độ x dạng số`);
          continue;
        }
        const x = bounded(override, 0, 1920);
        actors.get(who).x = x;
        overrides.add(who);
        rawMarks.add(`${label}:${who}`);
        warnings.push(`${label}: [raw-at] ${who} dùng x=${x} thủ công${x !== override ? ` (yêu cầu ${override})` : ''}`);
      }
      const recipe = new Map((fromRecipe && Array.isArray(recipeActors) ? recipeActors : []).map(a => [a.who, a]));
      const endMarks = new Map();
      const endDepths = new Map();
      for (const [who, state] of actors) {
        const source = recipe.get(who) ?? {};
        for (const key of ['pose', 'face', 'depth']) if (source[key] !== undefined) state[key] = source[key];
        const transient = actions.has(who) ? changeAct(state, actions.get(who), actors, `${label}.act.${who}`, errors, { depthEnabled: effectiveDepth, who }) : {};
        const actor = {
          who, pose: state.pose, face: state.face, look: state.look, faceTo: state.faceTo, yOffset: state.yOffset, behindProp: state.behindProp,
          depth: source.depth ?? state.depth, stageDepth: state.stageDepth,
          at: !placed.has(who) || overrides.has(who) ? state.x : 'keep', emote: source.emote, motion: source.motion, ...transient,
        };
        if (state.faceTo && !actors.has(state.faceTo)) {
          delete actor.faceTo;
          actor.look = state.lastLook ?? 'right';
        }
        const peer = actors.get(actor.faceTo);
        state.lastLook = actor.look ?? (peer && peer.x < state.x ? 'left' : 'right');
        if (moves.has(who) && exits.has(who)) errors.push(`${label}: ${who} có cả move và exit`);
        if (moves.has(who) && (transient.motion !== undefined || transient.path !== undefined)) {
          errors.push(`${label}: ${who} không dùng đồng thời move và act.motion/act.path`);
        }
        if (moves.has(who)) {
          const mv = moves.get(who), range = ranges.find(([min, max]) => state.x >= min && state.x <= max);
          let slot, toDepth, frames;
          if (typeof mv === 'string') {
            slot = mv;
          } else if (isRecord(mv)) {
            for (const k of Object.keys(mv)) if (!MOVE_OBJECT_KEYS.includes(k)) errors.push(`${label}.move.${who}.${k}: trường lạ`);
            slot = mv.to;
            toDepth = mv.toDepth;
            frames = mv.frames;
            if (slot === undefined && toDepth === undefined) errors.push(`${label}.move.${who}: cần to hoặc toDepth`);
            if (toDepth !== undefined) {
              if (!effectiveDepth) errors.push(`${label}.move.${who}.toDepth: cần stage.placement="depth"`);
              else if (!validUnitDepth(toDepth)) errors.push(`${label}.move.${who}.toDepth: cần số trong [0, 1]`);
            }
            if (frames !== undefined && (!Number.isInteger(frames) || frames < 1)) errors.push(`${label}.move.${who}.frames: cần số nguyên >= 1`);
          } else {
            errors.push(`${label}.move.${who}: cần tên vị trí sân khấu hoặc {to?, toDepth?, frames?}`);
          }
          let relTarget = null;
          if (isRecord(slot)) {
            const shape = relationErrors(slot, `${label}.move.${who}.to`, who);
            if (!shape.length && !actors.has(slot.near)) shape.push(`${label}.move.${who}.to.near: "${slot.near}" không có trên sân khấu (có: ${[...actors.keys()].filter(a => a !== who).join(', ') || 'không ai'})`);
            errors.push(...shape);
            if (!shape.length) {
              const anchorX = actors.get(slot.near).x;
              if (moves.has(slot.near)) warnings.push(`${label}.move.${who}: ${slot.near} cũng di chuyển trong cut này — đích tính theo vị trí đầu cut của ${slot.near}`);
              const preferred = state.x < anchorX ? 'left' : state.x > anchorX ? 'right' : undefined;
              const rel = relativeX({ anchorX, side: slot.side, gap: slot.gap, preferred, others: [...actors].filter(([w]) => w !== who && w !== slot.near).map(([, v]) => v.x), ranges: range ? [range] : ranges });
              if (rel.x === undefined) errors.push(`${label}.move.${who}: không còn chỗ đi bộ được cạnh ${slot.near}`);
              else relTarget = { x: rel.x, near: slot.near };
            }
          }
          const x = relTarget ? relTarget.x : slot === undefined ? state.x : (typeof slot === 'string' && Object.hasOwn(slots, slot) ? nearestStageX(slots[slot], range ? [range] : ranges) : undefined);
          if (slot !== undefined && x === undefined && !isRecord(slot)) errors.push(`${label}.move.${who}: cần vị trí sân khấu hợp lệ`);
          else if (x !== undefined && (x !== state.x || toDepth !== undefined)) {
            const side = x < state.x ? 'left' : x > state.x ? 'right' : (state.lastLook ?? 'right');
            actor.motion = {
              type: `walk-in-${side}`,
              toX: x,
              fromYOffset: state.yOffset,
              ...(toDepth !== undefined ? { toDepth } : {}),
              ...(frames !== undefined ? { frames } : {}),
            };
            actor.look = side;
            delete actor.faceTo;
            delete actor.behindProp;
            state.yOffset = 0;
            delete state.behindProp;
            if (toDepth !== undefined) endDepths.set(who, toDepth);
          }
          if (relTarget) { state.faceTo = relTarget.near; delete state.look; }
          if (relTarget && x === state.x) { actor.faceTo = relTarget.near; delete actor.look; }
          if (typeof slot === 'string' && range && x !== undefined && (slots[slot] < range[0] || slots[slot] > range[1])) {
            warnings.push(`${label}.move.${who}: đích "${slot}" ngoài đoạn đi bộ hiện tại, dùng x=${x} trong [${range.join(', ')}]`);
          }
        }
        if (exits.has(who)) {
          const side = exits.get(who);
          if (!sides.includes(side)) errors.push(`${label}.exit.${who}: chọn left hoặc right`);
          else actor.motion = { type: `walk-in-${side}`, toX: walkExitX(side) };
        }
        if (Array.isArray(actor.path) && actor.path.length >= 2) {
          const lastPt = actor.path.at(-1);
          endMarks.set(who, lastPt.x);
          if (lastPt.depth !== undefined) endDepths.set(who, lastPt.depth);
        } else {
          const endX = motionEndX(state.x, actor.motion, state.lastLook === 'left');
          if (leavesStage(actor.motion, endX)) {
            const exitType = Array.isArray(actor.motion)
              ? [...actor.motion].reverse().find(s => leavesStage(s))?.type
              : actor.motion?.type;
            if (exitType) actor.look = exitType.endsWith('left') ? 'left' : 'right';
            delete actor.faceTo;
            pendingLeaves.push(who);
          }
          endMarks.set(who, endX);
        }
        placed.add(who);
        next.actors.push(Object.fromEntries(Object.entries(actor).filter(([, value]) => value !== undefined)));
      }
      // focus_on: everyone outside `on` is out of this frame and keeps their place for the next cut
      if (others === 'out' && next.focus !== undefined) {
        const keep = new Set([].concat(next.focus));
        next.actors = next.actors.filter(a => keep.has(a.who));
        next.solo = true;
      }
      for (const [who, x] of endMarks) actors.get(who).x = x;
      for (const [who, d] of endDepths) actors.get(who).stageDepth = d;
      for (const who of pendingLeaves) actors.delete(who);
      lowered.cuts.push(next);
    }
    direction.beats.push(lowered);
  }
  return result;
}
