// Declarative scene-plan schema validation.
import { TIMING_MODES, MAX_PAUSE_FRAMES } from '../audio/timing-resolver.mjs';
import { SWARM_AIMED, SWARM_MODES } from '../composition/bug-swarm.mjs';
import {
  AURA_NAMES,
  AURA_STYLES,
  LINE_NAMES,
  FLASH_NAMES,
  MOOD_NAMES,
  PARTICLE_NAMES,
  IMPACT_NAMES,
  SFX_STYLE_NAMES,
  CUT_TRANSITION_NAMES,
  FILM_BURN_NAMES,
  PANEL_STYLE_NAMES,
  BGM_PRESET_NAMES,
  SFX_PRESET_NAMES,
  IMPACT_FRAME_NAMES,
  TRAIL_COLOR_NAMES,
  LIGHTING_NAMES,
  CAPTION_STYLE_NAMES,
  EMOTE_NAMES,
  SPEECH_VARIANT_NAMES,
  CAMERA_ANGLE_NAMES,
  FOREGROUND_NAMES,
  EYE_CUT_STYLES,
  REACTION_CORNER_CORNERS,
  REACTION_CORNER_STYLES,
  IDLE_NAMES,
  ambientGradeError,
  TITLE_CARD_STYLES,
  TITLE_CARD_THEME_NAMES,
  TITLE_CARD_CREST_NAMES,
  SLASH_WAVE_STYLES,
  SLASH_WAVE_COLOR_NAMES,
  BEAT_PULSE_STYLES,
  SIGNATURE_FX_NAMES,
} from '../composition/fx-presets.mjs';
import {
  MOTION_PRESETS,
  PROP_MOTION_PRESETS,
  BACKDROP_NAMES,
  ACTION_MARK_NAMES,
  MANGA_PANEL_SIDES,
  MANGA_PANEL_ENTERS,
  POP_TEXT_COLORS,
  LOTTIE_FX_NAMES,
  DEFAULT_STAGE,
} from './constants.mjs';
import { parseCamera } from './camera.mjs';
import { validateAttach } from './attachment.mjs';
import { expandBeatCuts } from './beats.mjs';
import { migrateScenePlan } from './migrations.mjs';
import { actorMotionSpec, motionChainSpans } from './motions.mjs';
import { depthPlacementOn, validStageDepth } from './placement.mjs';
import { didYouMean } from './suggestions.mjs';

import {
  ACTOR_KEYS,
  BEAT_KEYS,
  CUT_KEYS,
  PLAN_KEYS,
  PROP_KEYS,
  SPEECH_KEYS,
  misplacedFieldLevel,
} from './plan-fields.mjs';

// Preserve the validator's original public exports.
export { ACTOR_KEYS, BEAT_KEYS, CUT_KEYS, PLAN_KEYS, PROP_KEYS, SPEECH_KEYS, misplacedFieldLevel };

const LEVEL_NAMES = Object.freeze({ plan: 'cảnh', beat: 'beat', cut: 'cut' });
const id = /^[a-zA-Z0-9_-]{1,40}$/;
const PREFIX = 'Kế hoạch cảnh: ';
const fail = (message) => {
  throw Error(PREFIX + message);
};
const keys = (object, allowed, where) => {
  for (const key of Object.keys(object))
    if (!allowed.includes(key)) {
      const level = misplacedFieldLevel(key, where);
      if (level)
        fail(`${where} có trường lạ: ${key} (trường cấp ${LEVEL_NAMES[level]}, không đặt trong ${where})`);
      const near = didYouMean(key, allowed, { max: 1 })[0];
      fail(where + ' có trường lạ: ' + key + (near ? ` (ý bạn là "${near}"?)` : ''));
    }
};

// collect mode: validatePlanAll runs every section and records failures instead of stopping at the first one
let collector = null;
const section = (path, container, fn) => {
  if (!collector) return fn();
  try {
    fn();
  } catch (e) {
    collector.push(structuredError(e, path, container));
  }
};
/** Turn a thrown validation error into {code, path, message, fix}; enum errors get a did-you-mean from the offending value. */
function structuredError(e, path, container) {
  const message = String(e?.message ?? e).replace(PREFIX, '');
  const misplaced = message.match(
    /có trường lạ: ([^\s(]+) \(trường cấp (cảnh|beat|cut), không đặt trong (beat|cut)\)/,
  );
  if (misplaced) {
    const [, key, level, here] = misplaced;
    const fix =
      level === 'cảnh'
        ? `bỏ "${key}" khỏi ${here} này ("remove":["${key}"]); cờ/trường cấp cảnh chỉ khai một lần ở gốc direction`
        : `bỏ "${key}" khỏi ${here} này ("remove":["${key}"]) và đặt nó ở ${level}`;
    return {
      code: 'UNKNOWN_FIELD',
      path,
      message,
      fix,
      field: key,
      level: level === 'cảnh' ? 'scene' : level,
    };
  }
  const unknown = message.match(/có trường lạ: ([^\s(]+)(?: \(ý bạn là "([^"]+)"\?\))?/);
  if (unknown)
    return {
      code: 'UNKNOWN_FIELD',
      path,
      message,
      fix: unknown[2] ? `đổi "${unknown[1]}" thành "${unknown[2]}"` : `bỏ trường "${unknown[1]}"`,
    };
  const enumHit = message.match(/(?:^|[\s.:])([a-zA-Z]+(?:\.[a-zA-Z]+)*) phải (?:thuộc|là) ([^\s(]+)/);
  if (enumHit && container && typeof container === 'object') {
    const field = enumHit[1].split('.'),
      options = enumHit[2].split('/').filter(Boolean);
    let value = container;
    for (const f of field) value = value && typeof value === 'object' ? value[f] : undefined;
    if (value && typeof value === 'object') value = value.type ?? value.preset ?? value.style;
    const near =
      typeof value === 'string' && options.length > 1 ? didYouMean(value, options, { max: 1 })[0] : undefined;
    return {
      code: 'INVALID_VALUE',
      path: `${path}.${enumHit[1]}`,
      message,
      fix: near
        ? `đổi "${value}" thành "${near}"`
        : `chọn một trong: ${options.slice(0, 12).join(', ')}${options.length > 12 ? ', …' : ''}`,
    };
  }
  return { code: 'INVALID_PLAN', path, message, fix: null };
}

/** Collect-all validation: every independent section is checked; returns structured errors (never throws on bad input). */
export function validatePlanAll(plan) {
  collector = [];
  let warnings = [];
  try {
    ({ warnings } = prepareScenePlan(plan));
  } catch (e) {
    collector.push(structuredError(e, 'plan', plan));
  } finally {
    var errors = collector;
    collector = null;
  }
  return { ok: errors.length === 0, errors, ...(warnings.length ? { warnings } : {}) };
}

function validateActorPolish(a, where) {
  const gradeError = ambientGradeError(a.ambientGrade);
  if (gradeError) fail(where + ': actor.' + gradeError);
  if (a.contactShadow !== undefined && typeof a.contactShadow !== 'boolean')
    fail(where + ': actor.contactShadow phải là boolean');
  if (a.idle !== undefined && !IDLE_NAMES.includes(a.idle))
    fail(where + ': actor.idle phải thuộc ' + IDLE_NAMES.join('/'));
  if (a.posePop !== undefined && typeof a.posePop !== 'boolean')
    fail(where + ': actor.posePop phải là boolean');
  if (a.enterSfx !== undefined && !SFX_PRESET_NAMES.includes(a.enterSfx))
    fail(where + ': actor.enterSfx phải thuộc ' + SFX_PRESET_NAMES.join('/'));
  if (a.faceSteps !== undefined) {
    if (!Array.isArray(a.faceSteps) || !a.faceSteps.length || a.faceSteps.length > 4)
      fail(where + ': ' + a.who + '.faceSteps cần 1–4 bước');
    let prev = 0;
    a.faceSteps.forEach((step, si) => {
      const w = `${where}.${a.who}.faceSteps[${si}]`;
      if (!step || typeof step !== 'object' || Array.isArray(step)) fail(w + ' không hợp lệ');
      keys(step, ['atRatio', 'face', 'pose', 'emote'], w);
      if (!Number.isFinite(step.atRatio) || step.atRatio <= 0.05 || step.atRatio >= 0.95)
        fail(w + ': atRatio cần trong (0.05, 0.95)');
      if (step.atRatio <= prev) fail(w + ': atRatio phải tăng dần');
      prev = step.atRatio;
      if (step.face === undefined && step.pose === undefined) fail(w + ': cần face hoặc pose');
      if (step.emote !== undefined && !EMOTE_NAMES.includes(step.emote))
        fail(w + ': emote phải thuộc ' + EMOTE_NAMES.join('/'));
    });
  }
}

function validateWalkMotion(spec, type, where) {
  if (
    spec?.toX !== undefined &&
    (!type.startsWith('walk-in-') || !Number.isFinite(spec.toX) || spec.toX < -600 || spec.toX > 2520)
  )
    fail(where + '.toX cần là đích đi bộ trong [-600, 2520]');
  if (
    spec?.fromYOffset !== undefined &&
    (!Number.isFinite(spec.toX) ||
      !Number.isFinite(spec.fromYOffset) ||
      spec.fromYOffset < -300 ||
      spec.fromYOffset > 450)
  )
    fail(where + '.fromYOffset cần trong [-300, 450] và dùng cùng toX');
}

function validateMotionChain(chain, cutFrames, where) {
  if (!chain.length) fail(where + ' cần ít nhất 1 bước');
  for (const [i, step] of chain.entries()) {
    const location = `${where}[${i}]`;
    const spec = actorMotionSpec(step);
    if (!spec || typeof spec !== 'object' || Array.isArray(spec))
      fail(location + ': bước motion không hợp lệ');
    if (spec.type !== 'stop' && !MOTION_PRESETS.includes(spec.type))
      fail(`${location}: type "${spec.type ?? ''}" không hợp lệ`);
    if (spec.at !== undefined && (!Number.isInteger(spec.at) || spec.at < 0))
      fail(location + ': at phải là số nguyên không âm');
    if (spec.frames !== undefined && (!Number.isInteger(spec.frames) || spec.frames < 1))
      fail(location + ': frames phải là số nguyên dương');
    if (spec.toDepth !== undefined)
      fail(location + ': toDepth dùng với motion đi bộ đơn hoặc dùng path.depth');
    validateWalkMotion(spec, spec.type, location);
  }
  let end = 0;
  for (const [i, span] of motionChainSpans(chain, cutFrames).entries()) {
    const location = `${where}[${i}]`;
    if (span.from < end) fail(`${location}: thời gian chồng lên bước trước (frame ${span.from} < ${end})`);
    if (cutFrames !== undefined && span.to > cutFrames)
      fail(`${location}: bước kết thúc ở frame ${span.to}, vượt ${cutFrames} frame của cut`);
    end = span.to;
  }
}

function validatePath(subject, cutFrames, where, allowDepth = false) {
  const { path } = subject;
  if (subject.motion !== undefined) fail(where + ': path không dùng cùng motion');
  if (!Array.isArray(path) || path.length < 2) fail(where + ': path cần ít nhất 2 điểm {x, y, at}');
  let previous = -1;
  for (const [i, point] of path.entries()) {
    const at = `${where}.path[${i}]`;
    if (!point || typeof point !== 'object' || Array.isArray(point)) fail(at + ' phải là {x, y, at}');
    keys(point, allowDepth ? ['x', 'y', 'at', 'depth'] : ['x', 'y', 'at'], at);
    if (point.depth !== undefined && !validStageDepth(point.depth))
      fail(at + ': depth cần là số trong [0, 1]');
    const coords = point.depth !== undefined && point.y === undefined ? [point.x] : [point.x, point.y];
    if (!coords.every((v) => Number.isFinite(v) && Math.abs(v) <= 100000))
      fail(at + ': x và y cần là tọa độ sân khấu hợp lệ');
    if (!Number.isInteger(point.at) || point.at < 0 || point.at <= previous)
      fail(at + ': at cần là frame nguyên không âm và tăng dần');
    if (cutFrames !== undefined && point.at >= cutFrames)
      fail(`${at}: at ${point.at} vượt phạm vi 0–${cutFrames - 1} của cut`);
    previous = point.at;
  }
}

function validateActorsAndFx(container, plan, where, cutFrames) {
  if (container.angle !== undefined && !CAMERA_ANGLE_NAMES.includes(container.angle))
    fail(where + ': angle phải thuộc ' + CAMERA_ANGLE_NAMES.join('/'));
  if (
    container.signatureFx &&
    typeof container.signatureFx === 'object' &&
    container.signatureFx.who !== undefined &&
    !(container.signatureFx.who in plan.cast)
  ) {
    fail(where + ': signatureFx.who "' + container.signatureFx.who + '" không có trong cast');
  }
  if (container.speaker !== undefined && !(container.speaker in plan.cast))
    fail(where + ': speaker "' + container.speaker + '" không có trong cast');
  if (container.speech !== undefined) {
    if (typeof container.speech === 'string') {
      if (!container.speech.trim()) fail(where + ': speech rỗng');
    } else if (container.speech && typeof container.speech === 'object' && !Array.isArray(container.speech)) {
      keys(container.speech, SPEECH_KEYS, where + '.speech');
      if (
        container.speech.highlightWords !== undefined &&
        typeof container.speech.highlightWords !== 'boolean'
      )
        fail(where + ': speech.highlightWords phải là boolean');
      if (container.speech.who !== undefined && !(container.speech.who in plan.cast))
        fail(where + '.speech: who "' + container.speech.who + '" không có trong cast');
      if (
        container.speech.prop !== undefined &&
        (typeof container.speech.prop !== 'string' || !container.speech.prop.trim())
      )
        fail(where + '.speech: prop không hợp lệ');
      if (container.speech.fromQuote !== undefined && typeof container.speech.fromQuote !== 'boolean')
        fail(where + ': speech.fromQuote phải là boolean');
      if (container.speech.color !== undefined && typeof container.speech.color !== 'string')
        fail(where + ': speech.color không hợp lệ');
      const hasChunks = Array.isArray(container.speech.chunks) && container.speech.chunks.length > 0;
      if (
        !hasChunks &&
        container.speech.fromQuote !== true &&
        (typeof container.speech.text !== 'string' || !container.speech.text.trim())
      )
        fail(where + ': speech thiếu text');
      if (
        container.speech.chunks !== undefined &&
        (!Array.isArray(container.speech.chunks) ||
          !container.speech.chunks.length ||
          container.speech.chunks.length > 16 ||
          container.speech.chunks.some((c) => typeof c !== 'string' || !c.trim()))
      )
        fail(where + ': speech.chunks cần 1–16 chuỗi không rỗng');
      if (container.speech.variant !== undefined && !SPEECH_VARIANT_NAMES.includes(container.speech.variant))
        fail(where + ': speech.variant phải thuộc ' + SPEECH_VARIANT_NAMES.join('/'));
      if (
        container.speech.maxChars !== undefined &&
        (!Number.isInteger(container.speech.maxChars) ||
          container.speech.maxChars < 24 ||
          container.speech.maxChars > 140)
      )
        fail(where + ': speech.maxChars 24–140');
      if (container.speech.side !== undefined && !['left', 'right', 'center'].includes(container.speech.side))
        fail(where + ': speech.side left/right/center');
    } else fail(where + ': speech không hợp lệ');
  }
  const whoSeen = new Set();
  for (const a of container.actors ?? []) {
    if (whoSeen.has(a.who))
      fail(where + ': ' + a.who + ' xuất hiện hai lần (mỗi nhân vật một layer mỗi nhịp hình)');
    whoSeen.add(a.who);
    keys(a, ACTOR_KEYS, 'actor');
    if (
      a.clipBottom !== undefined &&
      (!Number.isFinite(a.clipBottom) || a.clipBottom <= 0 || a.clipBottom > 0.85)
    )
      fail(where + ': actor.clipBottom cần trong (0, 0.85]');
    if (a.behindProp !== undefined) {
      if (typeof a.behindProp === 'string') {
        if (!a.behindProp.trim()) fail(where + ': actor.behindProp rỗng');
      } else if (a.behindProp && typeof a.behindProp === 'object' && !Array.isArray(a.behindProp)) {
        keys(a.behindProp, ['prop', 'margin'], where + '.actor.behindProp');
        if (typeof a.behindProp.prop !== 'string' || !a.behindProp.prop.trim())
          fail(where + ': actor.behindProp.prop không hợp lệ');
        if (
          a.behindProp.margin !== undefined &&
          (!Number.isFinite(a.behindProp.margin) || a.behindProp.margin < 0 || a.behindProp.margin > 300)
        )
          fail(where + ': actor.behindProp.margin [0, 300]');
      } else fail(where + ': actor.behindProp không hợp lệ');
    }
    validateActorPolish(a, where);
    if (!(a.who in plan.cast)) fail(where + ': who "' + a.who + '" không có trong cast');
    if (a.pose === undefined) fail(where + ': ' + a.who + ' thiếu pose');
    if (
      a.speaking !== undefined &&
      typeof a.speaking !== 'boolean' &&
      !['calm', 'excited'].includes(a.speaking)
    )
      fail(where + ': actor.speaking phải là boolean hoặc calm/excited');
    if (
      a.silhouette !== undefined &&
      typeof a.silhouette !== 'boolean' &&
      !['black', 'crimson'].includes(a.silhouette)
    )
      fail(where + ': actor.silhouette phải là boolean hoặc black/crimson');
    if (a.rotate !== undefined && (!Number.isFinite(a.rotate) || a.rotate < -45 || a.rotate > 45))
      fail(where + ': actor.rotate cần trong [-45, 45]');
    if (a.actionMark !== undefined) {
      if (typeof a.actionMark === 'string') {
        if (!ACTION_MARK_NAMES.includes(a.actionMark))
          fail(where + ': actionMark phải thuộc ' + ACTION_MARK_NAMES.join('/'));
      } else if (a.actionMark && typeof a.actionMark === 'object' && !Array.isArray(a.actionMark)) {
        keys(a.actionMark, ['type', 'side', 'frames'], where + '.actionMark');
        if (!ACTION_MARK_NAMES.includes(a.actionMark.type))
          fail(where + ': actionMark.type phải thuộc ' + ACTION_MARK_NAMES.join('/'));
        if (a.actionMark.side !== undefined && !['left', 'right', 'auto'].includes(a.actionMark.side))
          fail(where + ': actionMark.side left/right/auto');
        if (
          a.actionMark.frames !== undefined &&
          (!Number.isInteger(a.actionMark.frames) || a.actionMark.frames < 4 || a.actionMark.frames > 180)
        )
          fail(where + ': actionMark.frames 4–180');
      } else fail(where + ': actionMark không hợp lệ');
    }
    if (a.emote !== undefined) {
      if (typeof a.emote === 'string') {
        if (!EMOTE_NAMES.includes(a.emote)) fail(where + ': emote phải thuộc ' + EMOTE_NAMES.join('/'));
      } else if (a.emote && typeof a.emote === 'object' && !Array.isArray(a.emote)) {
        keys(a.emote, ['type', 'at', 'frames', 'side'], where + '.emote');
        if (!EMOTE_NAMES.includes(a.emote.type))
          fail(where + ': emote.type phải thuộc ' + EMOTE_NAMES.join('/'));
        if (a.emote.side !== undefined && !['left', 'right', 'auto'].includes(a.emote.side))
          fail(where + ': emote.side left/right/auto');
        if (a.emote.at !== undefined && (!Number.isInteger(a.emote.at) || a.emote.at < 0))
          fail(where + ': emote.at >= 0');
        if (
          a.emote.frames !== undefined &&
          (!Number.isInteger(a.emote.frames) || a.emote.frames < 4 || a.emote.frames > 600)
        )
          fail(where + ': emote.frames 4–600');
      } else fail(where + ': emote không hợp lệ');
    }
    if (a.scale !== undefined && (!Number.isFinite(a.scale) || a.scale < 0.4 || a.scale > 2.0))
      fail(where + ': actor.scale cần trong [0.4, 2.0]');
    if (a.framing !== undefined && !['full', 'bust', 'portrait'].includes(a.framing))
      fail(where + ': actor.framing phải là full, bust hoặc portrait');
    if (a.yOffset !== undefined && (!Number.isFinite(a.yOffset) || a.yOffset < -300 || a.yOffset > 450))
      fail(where + ': actor.yOffset cần trong [-300, 450]');
    if (a.aura !== undefined) {
      const at = typeof a.aura === 'string' ? a.aura : a.aura?.type;
      if (!AURA_NAMES.includes(at)) fail(where + ': aura phải thuộc ' + AURA_NAMES.join('/'));
      if (a.aura && typeof a.aura === 'object' && !Array.isArray(a.aura)) {
        keys(a.aura, ['type', 'intensity', 'style'], where + '.aura');
        if (a.aura.style !== undefined && !AURA_STYLES.includes(a.aura.style))
          fail(where + ': aura.style phải thuộc ' + AURA_STYLES.join('/'));
        if (
          a.aura.intensity !== undefined &&
          (!Number.isFinite(a.aura.intensity) || a.aura.intensity <= 0 || a.aura.intensity > 2)
        )
          fail(where + ': aura.intensity (0, 2]');
      }
    }
    if (a.trail !== undefined && a.trail !== true) {
      if (typeof a.trail === 'string') {
        if (!TRAIL_COLOR_NAMES.includes(a.trail))
          fail(where + ': trail màu phải thuộc ' + TRAIL_COLOR_NAMES.join('/'));
      } else if (a.trail && typeof a.trail === 'object' && !Array.isArray(a.trail)) {
        keys(a.trail, ['color', 'copies', 'step'], where + '.trail');
        if (
          a.trail.copies !== undefined &&
          (!Number.isInteger(a.trail.copies) || a.trail.copies < 1 || a.trail.copies > 5)
        )
          fail(where + ': trail.copies 1–5');
        if (
          a.trail.step !== undefined &&
          (!Number.isInteger(a.trail.step) || a.trail.step < 1 || a.trail.step > 6)
        )
          fail(where + ': trail.step 1–6');
      } else fail(where + ': trail không hợp lệ');
    }
    const depthPlacement = depthPlacementOn(plan);
    if (a.stageDepth !== undefined && (!depthPlacement || !validStageDepth(a.stageDepth)))
      fail(where + ': actor.stageDepth cần stage.placement "depth" và giá trị trong [0, 1]');
    if (a.path !== undefined) validatePath(a, cutFrames, `${where}: actor "${a.who}"`, depthPlacement);
    if (Array.isArray(a.motion)) {
      validateMotionChain(a.motion, cutFrames, `${where}: actor "${a.who}".motion`);
    } else if (a.motion !== undefined) {
      const mt = actorMotionSpec(a.motion)?.type;
      if (!MOTION_PRESETS.includes(mt)) fail(where + ': motion phải thuộc ' + MOTION_PRESETS.join('/'));
      validateWalkMotion(a.motion, mt, where + ': motion');
      if (
        a.motion?.toDepth !== undefined &&
        (!depthPlacement || !mt.startsWith('walk-in-') || !validStageDepth(a.motion.toDepth))
      ) {
        fail(where + ': motion.toDepth cần stage.placement "depth", preset đi bộ và giá trị trong [0, 1]');
      }
    }
    if (
      (typeof a.at === 'string' && a.at !== 'keep' && !(a.at in DEFAULT_STAGE.slots)) ||
      (a.at !== undefined && typeof a.at !== 'string' && !Number.isFinite(a.at))
    )
      fail(where + ': at không hợp lệ');
    if (a.depth !== undefined && !(a.depth in DEFAULT_STAGE.depth)) fail(where + ': depth near/mid/far');
    if (a.look !== undefined && !['left', 'right'].includes(a.look)) fail(where + ': look left/right');
    if (a.faceTo !== undefined && !(a.faceTo in plan.cast))
      fail(where + ': faceTo "' + a.faceTo + '" không có trong cast');
    if (
      (a.enter !== undefined && !['pop-in', 'fade-in'].includes(a.enter)) ||
      (a.exit !== undefined && a.exit !== 'fade-out')
    )
      fail(where + ': enter pop-in|fade-in, exit fade-out');
  }
  for (const p of container.props ?? []) {
    keys(p, PROP_KEYS, 'prop');
    if (!p.prop) fail(where + ': prop thiếu tên prop');
    if (p.attach !== undefined) validateAttach(p, plan, where, { fail, keys });
    if (p.wound !== undefined && (typeof p.wound !== 'boolean' || (p.wound && !p.attach?.who)))
      fail(where + ': prop.wound cần giá trị boolean và phải gắn vào nhân vật khi bật');
    if (p.path !== undefined) {
      if (p.enter === 'drop-in') fail(where + ': prop.path không dùng cùng enter drop-in');
      validatePath(p, cutFrames, `${where}: prop "${p.id ?? p.prop}"`);
    }
    if (
      (typeof p.at === 'string' && !(p.at in DEFAULT_STAGE.slots)) ||
      (p.at !== undefined && typeof p.at !== 'string' && !Number.isFinite(p.at))
    )
      fail(where + ': prop.at không hợp lệ');
    if (p.enter !== undefined && !['pop-in', 'fade-in', 'drop-in'].includes(p.enter))
      fail(where + ': prop.enter phải là pop-in|fade-in|drop-in');
    if (p.exit !== undefined && p.exit !== 'fade-out') fail(where + ': prop.exit phải là fade-out');
    if (p.depth !== undefined && !(p.depth in DEFAULT_STAGE.depth)) fail(where + ': prop.depth near/mid/far');
    const propGradeError = ambientGradeError(p.ambientGrade);
    if (propGradeError) fail(where + ': prop.' + propGradeError);
    if (p.contactShadow !== undefined && typeof p.contactShadow !== 'boolean')
      fail(where + ': prop.contactShadow phải là boolean');
    if (p.motion !== undefined) {
      if (typeof p.motion === 'string') {
        if (!PROP_MOTION_PRESETS.includes(p.motion))
          fail(where + ': prop.motion phải thuộc ' + PROP_MOTION_PRESETS.join('/'));
      } else if (p.motion && typeof p.motion === 'object' && !Array.isArray(p.motion)) {
        keys(
          p.motion,
          [
            'type',
            'toX',
            'toY',
            'arcHeight',
            'spin',
            'at',
            'frames',
            'bounce',
            'groundY',
            'bounceX',
            'endRotation',
            'distance',
          ],
          where + '.prop.motion',
        );
        if (!PROP_MOTION_PRESETS.includes(p.motion.type))
          fail(where + ': prop.motion.type phải thuộc ' + PROP_MOTION_PRESETS.join('/'));
        if (
          p.motion.toX !== undefined &&
          (!Number.isFinite(p.motion.toX) || p.motion.toX < -500 || p.motion.toX > 2420)
        )
          fail(where + ': prop.motion.toX cần trong [-500, 2420]');
        if (
          p.motion.toY !== undefined &&
          (!Number.isFinite(p.motion.toY) || p.motion.toY < -400 || p.motion.toY > 1480)
        )
          fail(where + ': prop.motion.toY cần trong [-400, 1480]');
        if (
          p.motion.arcHeight !== undefined &&
          (!Number.isFinite(p.motion.arcHeight) || p.motion.arcHeight < -500 || p.motion.arcHeight > 500)
        )
          fail(where + ': prop.motion.arcHeight cần trong [-500, 500]');
        if (
          p.motion.spin !== undefined &&
          (!Number.isFinite(p.motion.spin) || p.motion.spin < -2160 || p.motion.spin > 2160)
        )
          fail(where + ': prop.motion.spin cần trong [-2160, 2160]');
        if (p.motion.at !== undefined && (!Number.isInteger(p.motion.at) || p.motion.at < 0))
          fail(where + ': prop.motion.at >= 0');
        if (
          p.motion.frames !== undefined &&
          (!Number.isInteger(p.motion.frames) || p.motion.frames < 4 || p.motion.frames > 300)
        )
          fail(where + ': prop.motion.frames 4–300');
        if (p.motion.bounce !== undefined && typeof p.motion.bounce !== 'boolean')
          fail(where + ': prop.motion.bounce phải là boolean');
        if (
          p.motion.groundY !== undefined &&
          (!Number.isFinite(p.motion.groundY) || p.motion.groundY < 200 || p.motion.groundY > 1200)
        )
          fail(where + ': prop.motion.groundY cần trong [200, 1200]');
        if (
          p.motion.bounceX !== undefined &&
          (!Number.isFinite(p.motion.bounceX) || p.motion.bounceX < -1000 || p.motion.bounceX > 1000)
        )
          fail(where + ': prop.motion.bounceX cần trong [-1000, 1000]');
        if (
          p.motion.endRotation !== undefined &&
          (!Number.isFinite(p.motion.endRotation) ||
            p.motion.endRotation < -2160 ||
            p.motion.endRotation > 2160)
        )
          fail(where + ': prop.motion.endRotation cần trong [-2160, 2160]');
        if (
          p.motion.distance !== undefined &&
          (!Number.isFinite(p.motion.distance) || p.motion.distance < -1800 || p.motion.distance > 1800)
        )
          fail(where + ': prop.motion.distance cần trong [-1800, 1800]');
      } else fail(where + ': prop.motion không hợp lệ');
    }
    if (p.trail !== undefined && p.trail !== true) {
      if (typeof p.trail === 'string') {
        if (!TRAIL_COLOR_NAMES.includes(p.trail))
          fail(where + ': prop.trail màu phải thuộc ' + TRAIL_COLOR_NAMES.join('/'));
      } else if (p.trail && typeof p.trail === 'object' && !Array.isArray(p.trail)) {
        keys(p.trail, ['color', 'copies', 'step'], where + '.prop.trail');
        if (p.trail.color !== undefined && !TRAIL_COLOR_NAMES.includes(p.trail.color))
          fail(where + ': prop.trail.color phải thuộc ' + TRAIL_COLOR_NAMES.join('/'));
        if (
          p.trail.copies !== undefined &&
          (!Number.isInteger(p.trail.copies) || p.trail.copies < 1 || p.trail.copies > 5)
        )
          fail(where + ': prop.trail.copies 1–5');
        if (
          p.trail.step !== undefined &&
          (!Number.isInteger(p.trail.step) || p.trail.step < 1 || p.trail.step > 6)
        )
          fail(where + ': prop.trail.step 1–6');
      } else fail(where + ': prop.trail không hợp lệ');
    }
  }
  if (container.focus !== undefined) {
    const list = Array.isArray(container.focus) ? container.focus : [container.focus];
    if (!list.length) fail(where + ': focus rỗng');
    for (const w of list) if (!(w in plan.cast)) fail(where + ': focus "' + w + '" không có trong cast');
  }
  if (
    container.focusProp !== undefined &&
    (typeof container.focusProp !== 'string' || !container.focusProp.trim())
  )
    fail(where + ': focusProp phải là id đạo cụ');
  if (container.leave !== undefined) {
    const list = Array.isArray(container.leave) ? container.leave : [container.leave];
    for (const w of list) if (!(w in plan.cast)) fail(where + ': leave "' + w + '" không có trong cast');
  }
  if (container.leaveProps !== undefined && !Array.isArray(container.leaveProps))
    fail(where + ': leaveProps phải là mảng');
  if (container.solo !== undefined && typeof container.solo !== 'boolean')
    fail(where + ': solo phải là boolean');
  if (container.panel !== undefined) {
    if (typeof container.panel === 'string') {
      if (!container.panel.trim()) fail(where + ': panel rỗng');
    } else if (container.panel && typeof container.panel === 'object' && !Array.isArray(container.panel)) {
      keys(
        container.panel,
        ['title', 'text', 'side', 'style', 'speaker', 'variant', 'maxChars', 'chunks'],
        where + '.panel',
      );
      const hasChunks = Array.isArray(container.panel.chunks) && container.panel.chunks.length > 0;
      if (!hasChunks && (typeof container.panel.text !== 'string' || !container.panel.text.trim()))
        fail(where + ': panel thiếu text');
      if (
        container.panel.chunks !== undefined &&
        (!Array.isArray(container.panel.chunks) ||
          !container.panel.chunks.length ||
          container.panel.chunks.length > 16 ||
          container.panel.chunks.some((c) => typeof c !== 'string' || !c.trim()))
      )
        fail(where + ': panel.chunks cần 1–16 chuỗi');
      if (container.panel.side !== undefined && !['left', 'right', 'center'].includes(container.panel.side))
        fail(where + ': panel.side left/right/center');
      if (container.panel.style !== undefined && !PANEL_STYLE_NAMES.includes(container.panel.style))
        fail(where + ': panel.style ' + PANEL_STYLE_NAMES.join('/'));
      if (container.panel.speaker !== undefined && !(container.panel.speaker in plan.cast))
        fail(where + ': panel.speaker "' + container.panel.speaker + '" không có trong cast');
      if (container.panel.variant !== undefined && !SPEECH_VARIANT_NAMES.includes(container.panel.variant))
        fail(where + ': panel.variant phải thuộc ' + SPEECH_VARIANT_NAMES.join('/'));
      if (
        container.panel.maxChars !== undefined &&
        (!Number.isInteger(container.panel.maxChars) ||
          container.panel.maxChars < 24 ||
          container.panel.maxChars > 140)
      )
        fail(where + ': panel.maxChars 24–140');
    } else fail(where + ': panel không hợp lệ');
  }
  for (const fx of container.fx ?? []) {
    keys(fx, ['effect', 'at', 'frames', 'placement', 'layer'], 'fx');
    if (!fx.effect) fail(where + ': fx thiếu effect');
    if (fx.layer !== undefined && !['behind', 'front'].includes(fx.layer))
      fail(where + ': fx.layer behind/front');
  }
}

function validateCutPolish(container, plan, where) {
  if (Array.isArray(container.swarm) && (!container.swarm.length || container.swarm.length > 3))
    fail(where + ': swarm nhận 1–3 đàn');
  for (const sw of container.swarm === undefined ? [] : [container.swarm].flat()) {
    const num = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
    if (!sw || typeof sw !== 'object' || Array.isArray(sw))
      fail(where + ': swarm phải là {mode, who | x,y, …}');
    keys(sw, ['mode', 'who', 'x', 'y', 'targets', 'count', 'size', 'progress', 'layer'], where + '.swarm');
    if (!SWARM_MODES.includes(sw.mode)) fail(where + ': swarm.mode phải thuộc ' + SWARM_MODES.join('/'));
    if (sw.who !== undefined ? !(sw.who in plan.cast) : !(num(sw.x, -400, 2320) && num(sw.y, -400, 1480)))
      fail(where + ': swarm cần who (trong cast) hoặc x,y');
    if (
      sw.targets !== undefined &&
      !(
        Array.isArray(sw.targets) &&
        sw.targets.length >= 1 &&
        sw.targets.length <= 8 &&
        sw.targets.every(
          (t) => Array.isArray(t) && t.length === 2 && num(t[0], -600, 2520) && num(t[1], -600, 1680),
        )
      )
    )
      fail(where + ': swarm.targets cần 1–8 điểm [x,y]');
    if (SWARM_AIMED.includes(sw.mode) && sw.targets?.length !== 1)
      fail(where + `: swarm ${sw.mode} cần targets đúng 1 điểm [x,y]`);
    if (sw.count !== undefined && !num(sw.count, 40, 8000)) fail(where + ': swarm.count [40, 8000]');
    if (sw.size !== undefined && !num(sw.size, 0.3, 3)) fail(where + ': swarm.size [0.3, 3]');
    if (
      sw.progress !== undefined &&
      !(
        Array.isArray(sw.progress) &&
        sw.progress.length === 2 &&
        num(sw.progress[0], 0, 1) &&
        num(sw.progress[1], 0, 1) &&
        sw.progress[0] < sw.progress[1]
      )
    )
      fail(where + ': swarm.progress [đầu, cuối] trong 0..1');
    if (sw.layer !== undefined && !['front', 'behind'].includes(sw.layer))
      fail(where + ': swarm.layer front/behind');
  }
  if (container.eyeCut !== undefined) {
    const e = container.eyeCut;
    if (!e || typeof e !== 'object' || Array.isArray(e)) fail(where + ': eyeCut không hợp lệ');
    keys(e, ['who', 'face', 'side', 'style', 'atRatio', 'durationFrames'], where + '.eyeCut');
    if (!(e.who in plan.cast)) fail(where + ': eyeCut.who "' + e.who + '" không có trong cast');
    if (e.side !== undefined && !['top', 'bottom'].includes(e.side)) fail(where + ': eyeCut.side top/bottom');
    if (e.style !== undefined && !EYE_CUT_STYLES.includes(e.style))
      fail(where + ': eyeCut.style phải thuộc ' + EYE_CUT_STYLES.join('/'));
    if (e.atRatio !== undefined && (!Number.isFinite(e.atRatio) || e.atRatio < 0 || e.atRatio >= 0.95))
      fail(where + ': eyeCut.atRatio cần trong [0, 0.95)');
    if (
      e.durationFrames !== undefined &&
      (!Number.isInteger(e.durationFrames) || e.durationFrames < 12 || e.durationFrames > 60)
    )
      fail(where + ': eyeCut.durationFrames 12–60');
  }
  if (container.reactionCorner !== undefined) {
    const rc = container.reactionCorner;
    if (!rc || typeof rc !== 'object' || Array.isArray(rc)) fail(where + ': reactionCorner không hợp lệ');
    keys(
      rc,
      ['who', 'face', 'pose', 'corner', 'style', 'accent', 'label', 'flipX', 'atRatio', 'durationFrames'],
      where + '.reactionCorner',
    );
    if (!(rc.who in plan.cast)) fail(where + ': reactionCorner.who "' + rc.who + '" không có trong cast');
    if (rc.corner !== undefined && !REACTION_CORNER_CORNERS.includes(rc.corner))
      fail(where + ': reactionCorner.corner phải thuộc ' + REACTION_CORNER_CORNERS.join('/'));
    if (rc.style !== undefined && !REACTION_CORNER_STYLES.includes(rc.style))
      fail(where + ': reactionCorner.style phải thuộc ' + REACTION_CORNER_STYLES.join('/'));
    if (
      rc.accent !== undefined &&
      (typeof rc.accent !== 'string' || !rc.accent.trim() || /[;{}<>"'`]/.test(rc.accent))
    )
      fail(where + ': reactionCorner.accent phải là màu CSS hợp lệ');
    if (rc.label !== undefined && (typeof rc.label !== 'string' || rc.label.trim().length > 24))
      fail(where + ': reactionCorner.label chuỗi tối đa 24 ký tự');
    if (rc.flipX !== undefined && typeof rc.flipX !== 'boolean')
      fail(where + ': reactionCorner.flipX phải là boolean');
    if (rc.atRatio !== undefined && (!Number.isFinite(rc.atRatio) || rc.atRatio < 0 || rc.atRatio >= 0.95))
      fail(where + ': reactionCorner.atRatio cần trong [0, 0.95)');
    if (
      rc.durationFrames !== undefined &&
      (!Number.isInteger(rc.durationFrames) || rc.durationFrames < 12 || rc.durationFrames > 120)
    )
      fail(where + ': reactionCorner.durationFrames 12–120');
  }
  if (container.focusRack !== undefined) {
    const r = container.focusRack;
    if (!r || typeof r !== 'object' || Array.isArray(r)) fail(where + ': focusRack không hợp lệ');
    keys(r, ['from', 'to', 'atRatio', 'spanFrames'], where + '.focusRack');
    for (const side of ['from', 'to']) {
      if (!Array.isArray(r[side]) || !r[side].length)
        fail(where + ': focusRack.' + side + ' cần mảng alias không rỗng');
      for (const w of r[side])
        if (!(w in plan.cast)) fail(where + ': focusRack.' + side + ' "' + w + '" không có trong cast');
    }
    if (r.from.some((w) => r.to.includes(w)))
      fail(where + ': focusRack.from và focusRack.to không được trùng nhân vật');
    if (r.atRatio !== undefined && (!Number.isFinite(r.atRatio) || r.atRatio < 0 || r.atRatio >= 0.95))
      fail(where + ': focusRack.atRatio cần trong [0, 0.95)');
    if (
      r.spanFrames !== undefined &&
      (!Number.isInteger(r.spanFrames) || r.spanFrames < 6 || r.spanFrames > 60)
    )
      fail(where + ': focusRack.spanFrames 6–60');
    if (container.focus !== undefined)
      fail(where + ': focusRack không dùng chung focus (focusRack tự điều khiển độ mờ)');
  }
  if (container.mangaPanels !== undefined) {
    if (
      !Array.isArray(container.mangaPanels) ||
      !container.mangaPanels.length ||
      container.mangaPanels.length > 3
    )
      fail(where + ': mangaPanels nhận mảng 1–3 ô');
    container.mangaPanels.forEach((mp, mi) => {
      const mw = `${where}.mangaPanels[${mi}]`;
      if (!mp || typeof mp !== 'object' || Array.isArray(mp)) fail(mw + ' không hợp lệ');
      keys(
        mp,
        [
          'who',
          'pose',
          'face',
          'label',
          'badge',
          'side',
          'slant',
          'backdrop',
          'enter',
          'atRatio',
          'durationFrames',
          'strike',
          'flipX',
        ],
        mw,
      );
      if (!(mp.who in plan.cast)) fail(mw + ': who "' + mp.who + '" không có trong cast');
      if (mp.side !== undefined && !MANGA_PANEL_SIDES.includes(mp.side))
        fail(mw + ': side phải thuộc ' + MANGA_PANEL_SIDES.join('/'));
      if (mp.enter !== undefined && !MANGA_PANEL_ENTERS.includes(mp.enter))
        fail(mw + ': enter phải thuộc ' + MANGA_PANEL_ENTERS.join('/'));
      if (mp.backdrop !== undefined && !BACKDROP_NAMES.includes(mp.backdrop))
        fail(mw + ': backdrop phải thuộc ' + BACKDROP_NAMES.join('/'));
      if (mp.atRatio !== undefined && (!Number.isFinite(mp.atRatio) || mp.atRatio < 0 || mp.atRatio >= 0.95))
        fail(mw + ': atRatio [0, 0.95)');
      if (
        mp.durationFrames !== undefined &&
        (!Number.isInteger(mp.durationFrames) || mp.durationFrames < 8 || mp.durationFrames > 360)
      )
        fail(mw + ': durationFrames 8–360');
      if (mp.slant !== undefined && (!Number.isFinite(mp.slant) || mp.slant < -25 || mp.slant > 25))
        fail(mw + ': slant [-25, 25]');
    });
  }
}

function validateVisualFx(container, where) {
  const cutGradeError = ambientGradeError(container.ambientGrade);
  if (cutGradeError) fail(where + ': ' + cutGradeError);
  if (container.contactShadow !== undefined && typeof container.contactShadow !== 'boolean')
    fail(where + ': contactShadow phải là boolean');
  if (container.foreground !== undefined && container.foreground !== false) {
    const fgName =
      typeof container.foreground === 'string' ? container.foreground : container.foreground?.preset;
    if (!FOREGROUND_NAMES.includes(fgName))
      fail(where + ': foreground phải là false hoặc thuộc ' + FOREGROUND_NAMES.join('/'));
    if (typeof container.foreground === 'object') {
      keys(container.foreground, ['preset', 'opacity'], where + '.foreground');
      const o = container.foreground.opacity;
      if (o !== undefined && (!Number.isFinite(o) || o <= 0 || o > 1))
        fail(where + ': foreground.opacity (0, 1]');
    }
  }
  if (container.lines !== undefined) {
    const t = typeof container.lines === 'string' ? container.lines : container.lines?.type;
    if (!LINE_NAMES.includes(t)) fail(where + ': lines phải thuộc ' + LINE_NAMES.join('/'));
  }
  if (container.backdrop !== undefined) {
    const bp = typeof container.backdrop === 'string' ? container.backdrop : container.backdrop?.preset;
    if (!BACKDROP_NAMES.includes(bp)) fail(where + ': backdrop phải thuộc ' + BACKDROP_NAMES.join('/'));
  }
  if (container.hitstop !== undefined && container.hitstop !== true) {
    const hs = container.hitstop;
    if (!hs || typeof hs !== 'object' || Array.isArray(hs)) fail(where + ': hitstop không hợp lệ');
    keys(hs, ['atRatio', 'frames', 'zoom', 'flash', 'shake'], where + '.hitstop');
    if (hs.atRatio !== undefined && (!Number.isFinite(hs.atRatio) || hs.atRatio < 0 || hs.atRatio >= 0.95))
      fail(where + ': hitstop.atRatio [0, 0.95)');
    if (hs.frames !== undefined && (!Number.isInteger(hs.frames) || hs.frames < 2 || hs.frames > 8))
      fail(where + ': hitstop.frames 2–8');
    if (hs.zoom !== undefined && (!Number.isFinite(hs.zoom) || hs.zoom < 1 || hs.zoom > 1.35))
      fail(where + ': hitstop.zoom 1–1.35');
    if (hs.flash !== undefined && !['white', 'bw', 'crimson', 'none'].includes(hs.flash))
      fail(where + ': hitstop.flash white/bw/crimson/none');
    if (hs.shake !== undefined && (!Number.isFinite(hs.shake) || hs.shake < 0 || hs.shake > 60))
      fail(where + ': hitstop.shake 0–60');
  }
  if (container.popText !== undefined) {
    const pt = typeof container.popText === 'string' ? { text: container.popText } : container.popText;
    if (!pt || typeof pt !== 'object' || Array.isArray(pt) || typeof pt.text !== 'string' || !pt.text.trim())
      fail(where + ': popText thiếu text');
    if (typeof container.popText === 'object') {
      keys(pt, ['text', 'subtext', 'color', 'at', 'rotate', 'atRatio', 'frames'], where + '.popText');
      if (pt.color !== undefined && !POP_TEXT_COLORS.includes(pt.color))
        fail(where + ': popText.color ' + POP_TEXT_COLORS.join('/'));
      if (
        pt.at !== undefined &&
        !['top-left', 'top-right', 'center', 'bottom-left', 'bottom-right'].includes(pt.at)
      )
        fail(where + ': popText.at không hợp lệ');
      if (pt.rotate !== undefined && (!Number.isFinite(pt.rotate) || pt.rotate < -25 || pt.rotate > 25))
        fail(where + ': popText.rotate [-25, 25]');
    }
  }
  if (container.lottieFx !== undefined) {
    const lf = typeof container.lottieFx === 'string' ? container.lottieFx : container.lottieFx?.preset;
    if (!LOTTIE_FX_NAMES.includes(lf)) fail(where + ': lottieFx phải thuộc ' + LOTTIE_FX_NAMES.join('/'));
  }
  if (container.flash !== undefined && container.flash !== true) {
    const c = typeof container.flash === 'string' ? container.flash : (container.flash?.color ?? 'white');
    if (!FLASH_NAMES.includes(c)) fail(where + ': flash color phải thuộc ' + FLASH_NAMES.join('/'));
  }
  if (container.mood !== undefined) {
    const mt = typeof container.mood === 'string' ? container.mood : container.mood?.type;
    if (!MOOD_NAMES.includes(mt)) fail(where + ': mood phải thuộc ' + MOOD_NAMES.join('/'));
  }
  if (container.particles !== undefined) {
    const pt = typeof container.particles === 'string' ? container.particles : container.particles?.type;
    if (!PARTICLE_NAMES.includes(pt)) fail(where + ': particles phải thuộc ' + PARTICLE_NAMES.join('/'));
    if (typeof container.particles === 'object' && !Array.isArray(container.particles))
      keys(container.particles, ['type', 'x', 'y', 'opacity'], where + '.particles');
  }
  if (container.impact !== undefined && container.impact !== true) {
    const c = typeof container.impact === 'string' ? container.impact : (container.impact?.color ?? 'white');
    if (!IMPACT_NAMES.includes(c)) fail(where + ': impact color phải thuộc ' + IMPACT_NAMES.join('/'));
  }
  if (container.signatureFx !== undefined) {
    const s =
      typeof container.signatureFx === 'string' ? { type: container.signatureFx } : container.signatureFx;
    if (!s || typeof s !== 'object' || Array.isArray(s)) fail(where + ': signatureFx không hợp lệ');
    if (typeof container.signatureFx === 'object')
      keys(
        s,
        ['type', 'who', 'at', 'frames', 'intensity', 'x', 'y', 'color', 'text', 'z'],
        where + '.signatureFx',
      );
    if (!SIGNATURE_FX_NAMES.includes(s.type))
      fail(where + ': signatureFx phải thuộc ' + SIGNATURE_FX_NAMES.join('/'));
    if (s.at !== undefined && (!Number.isInteger(s.at) || s.at < 0)) fail(where + ': signatureFx.at >= 0');
    if (s.frames !== undefined && (!Number.isInteger(s.frames) || s.frames < 4 || s.frames > 360))
      fail(where + ': signatureFx.frames 4–360');
    if (s.intensity !== undefined && (!Number.isFinite(s.intensity) || s.intensity <= 0 || s.intensity > 3))
      fail(where + ': signatureFx.intensity (0, 3]');
  }
  if (container.clips !== undefined) {
    if (!Array.isArray(container.clips) || !container.clips.length || container.clips.length > 4)
      fail(where + ': clips nhận mảng 1–4 video/GIF');
    container.clips.forEach((c, ci) => {
      const cw = `${where}.clips[${ci}]`;
      if (!c || typeof c !== 'object' || Array.isArray(c)) fail(cw + ' không hợp lệ');
      keys(
        c,
        [
          'id',
          'src',
          'from',
          'to',
          'at',
          'frames',
          'startFrom',
          'playbackRate',
          'volume',
          'muted',
          'loop',
          'mode',
          'side',
          'width',
          'height',
          'x',
          'y',
          'fit',
          'blendMode',
          'opacity',
          'border',
          'z',
          'label',
        ],
        cw,
      );
      if (
        typeof c.src !== 'string' ||
        c.src.includes('..') ||
        !/^(?:clips|video|media|library-assets)\/[a-zA-Z0-9._/-]+\.(?:mp4|webm|mov|gif|webp)$/i.test(c.src)
      ) {
        fail(
          cw +
            ': clip.src phải là đường dẫn tương đối trong clips/|video/|media/|library-assets/ (.mp4/.webm/.mov/.gif/.webp)',
        );
      }
      if (c.mode !== undefined && !['fullscreen', 'pip', 'overlay'].includes(c.mode))
        fail(cw + ': clip.mode fullscreen/pip/overlay');
      if (c.fit !== undefined && !['cover', 'contain'].includes(c.fit)) fail(cw + ': clip.fit cover/contain');
      if (
        c.blendMode !== undefined &&
        !['normal', 'screen', 'add', 'multiply', 'lighten'].includes(c.blendMode)
      )
        fail(cw + ': clip.blendMode không hợp lệ');
      if (
        c.side !== undefined &&
        !['left', 'right', 'center', 'top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(c.side)
      )
        fail(cw + ': clip.side không hợp lệ');
      if (c.opacity !== undefined && (!Number.isFinite(c.opacity) || c.opacity < 0 || c.opacity > 1))
        fail(cw + ': clip.opacity [0, 1]');
      if (
        c.playbackRate !== undefined &&
        (!Number.isFinite(c.playbackRate) || c.playbackRate < 0.25 || c.playbackRate > 4)
      )
        fail(cw + ': clip.playbackRate [0.25, 4]');
      if (c.volume !== undefined && (!Number.isFinite(c.volume) || c.volume < 0 || c.volume > 1))
        fail(cw + ': clip.volume [0, 1]');
      if (c.at !== undefined && (!Number.isInteger(c.at) || c.at < 0)) fail(cw + ': clip.at >= 0');
      if (c.frames !== undefined && (!Number.isInteger(c.frames) || c.frames < 4 || c.frames > 1800))
        fail(cw + ': clip.frames 4–1800');
      if (c.startFrom !== undefined && (!Number.isInteger(c.startFrom) || c.startFrom < 0))
        fail(cw + ': clip.startFrom >= 0');
    });
  }
  if (container.lightning !== undefined && container.lightning !== true) {
    if (!container.lightning || typeof container.lightning !== 'object' || Array.isArray(container.lightning))
      fail(where + ': lightning không hợp lệ');
    keys(container.lightning, ['x', 'color', 'frames'], where + '.lightning');
  }
  if (container.sfxText !== undefined) {
    if (typeof container.sfxText === 'string') {
      if (!container.sfxText.trim()) fail(where + ': sfxText rỗng');
    } else if (
      container.sfxText &&
      typeof container.sfxText === 'object' &&
      !Array.isArray(container.sfxText)
    ) {
      keys(container.sfxText, ['text', 'style', 'at', 'start', 'frames', 'rotate'], where + '.sfxText');
      if (typeof container.sfxText.text !== 'string' || !container.sfxText.text.trim())
        fail(where + ': sfxText thiếu text');
      if (container.sfxText.style !== undefined && !SFX_STYLE_NAMES.includes(container.sfxText.style))
        fail(where + ': sfxText.style phải thuộc ' + SFX_STYLE_NAMES.join('/'));
      if (
        container.sfxText.at !== undefined &&
        !['left', 'right', 'center', 'top-left', 'top-right'].includes(container.sfxText.at)
      )
        fail(where + ': sfxText.at không hợp lệ');
    } else fail(where + ': sfxText không hợp lệ');
  }
  if (container.cutTransition !== undefined) {
    if (typeof container.cutTransition === 'string') {
      if (!CUT_TRANSITION_NAMES.includes(container.cutTransition))
        fail(where + ': cutTransition phải thuộc ' + CUT_TRANSITION_NAMES.join('/'));
    } else if (
      container.cutTransition &&
      typeof container.cutTransition === 'object' &&
      !Array.isArray(container.cutTransition)
    ) {
      keys(container.cutTransition, ['type', 'frames', 'color', 'sfx'], where + '.cutTransition');
      if (
        container.cutTransition.sfx !== undefined &&
        !SFX_PRESET_NAMES.includes(container.cutTransition.sfx)
      )
        fail(where + ': cutTransition.sfx phải thuộc ' + SFX_PRESET_NAMES.join('/'));
      if (!CUT_TRANSITION_NAMES.includes(container.cutTransition.type))
        fail(where + ': cutTransition.type phải thuộc ' + CUT_TRANSITION_NAMES.join('/'));
      if (
        container.cutTransition.frames !== undefined &&
        (!Number.isInteger(container.cutTransition.frames) ||
          container.cutTransition.frames < 3 ||
          container.cutTransition.frames > 60)
      )
        fail(where + ': cutTransition.frames 3–60');
    } else fail(where + ': cutTransition không hợp lệ');
  }
  if (container.filmBurn !== undefined && container.filmBurn !== true) {
    if (typeof container.filmBurn === 'string') {
      if (!FILM_BURN_NAMES.includes(container.filmBurn))
        fail(where + ': filmBurn phải thuộc ' + FILM_BURN_NAMES.join('/'));
    } else if (
      container.filmBurn &&
      typeof container.filmBurn === 'object' &&
      !Array.isArray(container.filmBurn)
    ) {
      keys(container.filmBurn, ['preset', 'opacity'], where + '.filmBurn');
      if (container.filmBurn.preset !== undefined && !FILM_BURN_NAMES.includes(container.filmBurn.preset))
        fail(where + ': filmBurn.preset phải thuộc ' + FILM_BURN_NAMES.join('/'));
      if (
        container.filmBurn.opacity !== undefined &&
        (!Number.isFinite(container.filmBurn.opacity) ||
          container.filmBurn.opacity <= 0 ||
          container.filmBurn.opacity > 1)
      )
        fail(where + ': filmBurn.opacity (0, 1]');
    } else fail(where + ': filmBurn không hợp lệ');
  }
  if (container.halftone !== undefined && container.halftone !== true) {
    if (!container.halftone || typeof container.halftone !== 'object' || Array.isArray(container.halftone))
      fail(where + ': halftone không hợp lệ');
    keys(container.halftone, ['opacity'], where + '.halftone');
    if (
      container.halftone.opacity !== undefined &&
      (!Number.isFinite(container.halftone.opacity) ||
        container.halftone.opacity <= 0 ||
        container.halftone.opacity > 1)
    )
      fail(where + ': halftone.opacity (0, 1]');
  }
  if (container.letterbox !== undefined && container.letterbox !== true) {
    if (!container.letterbox || typeof container.letterbox !== 'object' || Array.isArray(container.letterbox))
      fail(where + ': letterbox không hợp lệ');
    keys(container.letterbox, ['height', 'hold'], where + '.letterbox');
    if (container.letterbox.hold !== undefined && typeof container.letterbox.hold !== 'boolean')
      fail(where + ': letterbox.hold phải là boolean');
    if (
      container.letterbox.height !== undefined &&
      (!Number.isFinite(container.letterbox.height) ||
        container.letterbox.height <= 0 ||
        container.letterbox.height > 20)
    )
      fail(where + ': letterbox.height (0, 20]');
  }
  if (container.portalGlow !== undefined && container.portalGlow !== true) {
    if (
      !container.portalGlow ||
      typeof container.portalGlow !== 'object' ||
      Array.isArray(container.portalGlow)
    )
      fail(where + ': portalGlow không hợp lệ');
    keys(container.portalGlow, ['x', 'y', 'color', 'size', 'opacity'], where + '.portalGlow');
  }
  if (container.dof !== undefined && container.dof !== true && !['soft', 'strong'].includes(container.dof)) {
    if (!container.dof || typeof container.dof !== 'object' || Array.isArray(container.dof))
      fail(where + ': dof phải là true/soft/strong hoặc object');
    keys(container.dof, ['blur', 'dim', 'shadow'], where + '.dof');
    if (
      container.dof.blur !== undefined &&
      (!Number.isFinite(container.dof.blur) || container.dof.blur < 0 || container.dof.blur > 20)
    )
      fail(where + ': dof.blur [0, 20]');
  }
  if (container.sfx !== undefined) {
    const checkOne = (item, w) => {
      if (typeof item === 'string') {
        if (!SFX_PRESET_NAMES.includes(item)) fail(w + ': sfx phải thuộc ' + SFX_PRESET_NAMES.join('/'));
        return;
      }
      if (!item || typeof item !== 'object' || Array.isArray(item)) fail(w + ': sfx không hợp lệ');
      keys(item, ['preset', 'at', 'volume'], w);
      if (!SFX_PRESET_NAMES.includes(item.preset))
        fail(w + ': sfx.preset phải thuộc ' + SFX_PRESET_NAMES.join('/'));
      if (item.at !== undefined && (!Number.isInteger(item.at) || item.at < 0)) fail(w + ': sfx.at >= 0');
      if (
        item.volume !== undefined &&
        (!Number.isFinite(item.volume) || item.volume <= 0 || item.volume > 1.5)
      )
        fail(w + ': sfx.volume (0, 1.5]');
    };
    if (Array.isArray(container.sfx)) {
      if (!container.sfx.length || container.sfx.length > 4) fail(where + ': sfx[] cần 1–4 item');
      container.sfx.forEach((it, idx) => checkOne(it, `${where}.sfx[${idx}]`));
    } else checkOne(container.sfx, where + '.sfx');
  }
  if (container.impactFrame !== undefined && container.impactFrame !== true) {
    if (typeof container.impactFrame === 'string') {
      if (!IMPACT_FRAME_NAMES.includes(container.impactFrame))
        fail(where + ': impactFrame phải thuộc ' + IMPACT_FRAME_NAMES.join('/'));
    } else if (
      container.impactFrame &&
      typeof container.impactFrame === 'object' &&
      !Array.isArray(container.impactFrame)
    ) {
      keys(container.impactFrame, ['at', 'frames', 'style'], where + '.impactFrame');
      if (
        container.impactFrame.style !== undefined &&
        !IMPACT_FRAME_NAMES.includes(container.impactFrame.style)
      )
        fail(where + ': impactFrame.style ' + IMPACT_FRAME_NAMES.join('/'));
      if (
        container.impactFrame.frames !== undefined &&
        (!Number.isInteger(container.impactFrame.frames) ||
          container.impactFrame.frames < 1 ||
          container.impactFrame.frames > 6)
      )
        fail(where + ': impactFrame.frames 1–6');
      if (
        container.impactFrame.at !== undefined &&
        (!Number.isInteger(container.impactFrame.at) || container.impactFrame.at < 0)
      )
        fail(where + ': impactFrame.at >= 0');
    } else fail(where + ': impactFrame không hợp lệ');
  }
  if (container.lighting !== undefined) {
    if (typeof container.lighting === 'string') {
      if (!LIGHTING_NAMES.includes(container.lighting))
        fail(where + ': lighting phải thuộc ' + LIGHTING_NAMES.join('/'));
    } else if (
      container.lighting &&
      typeof container.lighting === 'object' &&
      !Array.isArray(container.lighting)
    ) {
      keys(
        container.lighting,
        ['type', 'x', 'y', 'radius', 'color', 'intensity', 'darkness'],
        where + '.lighting',
      );
      if (!LIGHTING_NAMES.includes(container.lighting.type))
        fail(where + ': lighting.type phải thuộc ' + LIGHTING_NAMES.join('/'));
      if (
        container.lighting.intensity !== undefined &&
        (!Number.isFinite(container.lighting.intensity) ||
          container.lighting.intensity <= 0 ||
          container.lighting.intensity > 2)
      )
        fail(where + ': lighting.intensity (0, 2]');
      if (
        container.lighting.darkness !== undefined &&
        (!Number.isFinite(container.lighting.darkness) ||
          container.lighting.darkness < 0 ||
          container.lighting.darkness > 1)
      )
        fail(where + ': lighting.darkness [0, 1]');
    } else fail(where + ': lighting không hợp lệ');
  }
  if (container.splitPanel !== undefined && container.splitPanel !== true) {
    if (
      !container.splitPanel ||
      typeof container.splitPanel !== 'object' ||
      Array.isArray(container.splitPanel)
    )
      fail(where + ': splitPanel không hợp lệ');
    keys(
      container.splitPanel,
      ['slant', 'gutter', 'leftTint', 'rightTint', 'borderColor', 'accentColor', 'jagged'],
      where + '.splitPanel',
    );
    if (
      container.splitPanel.slant !== undefined &&
      (!Number.isFinite(container.splitPanel.slant) ||
        container.splitPanel.slant < 0 ||
        container.splitPanel.slant > 20)
    )
      fail(where + ': splitPanel.slant [0, 20]');
    if (
      container.splitPanel.gutter !== undefined &&
      (!Number.isFinite(container.splitPanel.gutter) ||
        container.splitPanel.gutter < 4 ||
        container.splitPanel.gutter > 30)
    )
      fail(where + ': splitPanel.gutter [4, 30]');
    if (container.splitPanel.jagged !== undefined && typeof container.splitPanel.jagged !== 'boolean')
      fail(where + ': splitPanel.jagged phải là boolean');
  }
  if (container.titleCard !== undefined) {
    const tc = container.titleCard;
    if (!tc || typeof tc !== 'object' || Array.isArray(tc)) fail(where + ': titleCard không hợp lệ');
    keys(
      tc,
      ['style', 'title', 'subtitle', 'kicker', 'theme', 'side', 'y', 'crest', 'at', 'frames'],
      where + '.titleCard',
    );
    if (typeof tc.title !== 'string' || !tc.title.trim()) fail(where + ': titleCard thiếu title');
    if (tc.style !== undefined && !TITLE_CARD_STYLES.includes(tc.style))
      fail(where + ': titleCard.style phải thuộc ' + TITLE_CARD_STYLES.join('/'));
    if (tc.subtitle !== undefined && typeof tc.subtitle !== 'string')
      fail(where + ': titleCard.subtitle phải là chuỗi');
    if (tc.kicker !== undefined && typeof tc.kicker !== 'string')
      fail(where + ': titleCard.kicker phải là chuỗi');
    if (tc.theme !== undefined && !TITLE_CARD_THEME_NAMES.includes(tc.theme))
      fail(where + ': titleCard.theme phải thuộc ' + TITLE_CARD_THEME_NAMES.join('/'));
    if (tc.side !== undefined && !['left', 'right', 'center'].includes(tc.side))
      fail(where + ': titleCard.side left/right/center');
    if (tc.y !== undefined && (!Number.isFinite(tc.y) || tc.y < 60 || tc.y > 980))
      fail(where + ': titleCard.y [60, 980]');
    if (tc.crest !== undefined && !TITLE_CARD_CREST_NAMES.includes(tc.crest))
      fail(where + ': titleCard.crest phải thuộc ' + TITLE_CARD_CREST_NAMES.join('/'));
    if (tc.at !== undefined && (!Number.isInteger(tc.at) || tc.at < 0)) fail(where + ': titleCard.at >= 0');
    if (tc.frames !== undefined && (!Number.isInteger(tc.frames) || tc.frames < 6 || tc.frames > 600))
      fail(where + ': titleCard.frames 6–600');
  }
  if (container.slashWave !== undefined) {
    if (typeof container.slashWave === 'string') {
      if (!SLASH_WAVE_STYLES.includes(container.slashWave))
        fail(where + ': slashWave phải thuộc ' + SLASH_WAVE_STYLES.join('/'));
    } else if (
      container.slashWave &&
      typeof container.slashWave === 'object' &&
      !Array.isArray(container.slashWave)
    ) {
      keys(container.slashWave, ['style', 'color', 'x', 'y', 'at', 'frames', 'angle'], where + '.slashWave');
      if (container.slashWave.style !== undefined && !SLASH_WAVE_STYLES.includes(container.slashWave.style))
        fail(where + ': slashWave.style phải thuộc ' + SLASH_WAVE_STYLES.join('/'));
      if (
        container.slashWave.color !== undefined &&
        !SLASH_WAVE_COLOR_NAMES.includes(container.slashWave.color)
      )
        fail(where + ': slashWave.color phải thuộc ' + SLASH_WAVE_COLOR_NAMES.join('/'));
      if (container.slashWave.x !== undefined && !Number.isFinite(container.slashWave.x))
        fail(where + ': slashWave.x phải là số');
      if (container.slashWave.y !== undefined && !Number.isFinite(container.slashWave.y))
        fail(where + ': slashWave.y phải là số');
      if (
        container.slashWave.at !== undefined &&
        (!Number.isInteger(container.slashWave.at) || container.slashWave.at < 0)
      )
        fail(where + ': slashWave.at >= 0');
      if (
        container.slashWave.frames !== undefined &&
        (!Number.isInteger(container.slashWave.frames) ||
          container.slashWave.frames < 4 ||
          container.slashWave.frames > 90)
      )
        fail(where + ': slashWave.frames 4–90');
      if (
        container.slashWave.angle !== undefined &&
        (!Number.isFinite(container.slashWave.angle) ||
          container.slashWave.angle < -180 ||
          container.slashWave.angle > 180)
      )
        fail(where + ': slashWave.angle [-180, 180]');
    } else fail(where + ': slashWave không hợp lệ');
  }
  if (container.beatPulse !== undefined && container.beatPulse !== true) {
    if (typeof container.beatPulse === 'string') {
      if (!SLASH_WAVE_COLOR_NAMES.includes(container.beatPulse))
        fail(where + ': beatPulse color phải thuộc ' + SLASH_WAVE_COLOR_NAMES.join('/'));
    } else if (
      container.beatPulse &&
      typeof container.beatPulse === 'object' &&
      !Array.isArray(container.beatPulse)
    ) {
      keys(container.beatPulse, ['color', 'interval', 'intensity', 'style'], where + '.beatPulse');
      if (
        container.beatPulse.color !== undefined &&
        !SLASH_WAVE_COLOR_NAMES.includes(container.beatPulse.color)
      )
        fail(where + ': beatPulse.color phải thuộc ' + SLASH_WAVE_COLOR_NAMES.join('/'));
      if (
        container.beatPulse.interval !== undefined &&
        (!Number.isInteger(container.beatPulse.interval) ||
          container.beatPulse.interval < 4 ||
          container.beatPulse.interval > 60)
      )
        fail(where + ': beatPulse.interval 4–60');
      if (
        container.beatPulse.intensity !== undefined &&
        (!Number.isFinite(container.beatPulse.intensity) ||
          container.beatPulse.intensity <= 0 ||
          container.beatPulse.intensity > 1.5)
      )
        fail(where + ': beatPulse.intensity (0, 1.5]');
      if (container.beatPulse.style !== undefined && !BEAT_PULSE_STYLES.includes(container.beatPulse.style))
        fail(where + ': beatPulse.style phải thuộc ' + BEAT_PULSE_STYLES.join('/'));
    } else fail(where + ': beatPulse không hợp lệ');
  }
  if (container.beatPunch !== undefined) {
    const bp = container.beatPunch,
      limits = { zoom: 0.4, shake: 60, tilt: 4, rgb: 30, flash: 0.5 };
    if (!bp || typeof bp !== 'object' || Array.isArray(bp))
      fail(where + ': beatPunch cần {hits: [khung | [khung, lực], …]}');
    keys(bp, ['hits', ...Object.keys(limits)], where + '.beatPunch');
    if (!Array.isArray(bp.hits) || !bp.hits.length || bp.hits.length > 32)
      fail(where + ': beatPunch.hits cần 1–32 cú');
    for (const h of bp.hits) {
      const [at, power] = Array.isArray(h) ? h : [h, 1];
      if (!Number.isInteger(at) || at < 0 || !Number.isFinite(power) || power <= 0 || power > 1.5)
        fail(where + ': beatPunch.hits mỗi cú là khung >= 0 hoặc [khung, lực (0, 1.5]]');
    }
    for (const [name, max] of Object.entries(limits))
      if (bp[name] !== undefined && (!Number.isFinite(bp[name]) || bp[name] < 0 || bp[name] > max))
        fail(where + `: beatPunch.${name} [0, ${max}]`);
  }
}

export function validatePlan(input) {
  prepareScenePlan(input);
  return input;
}

export function prepareScenePlan(input) {
  const migrated = migrateScenePlan(input);
  const { plan } = migrated;
  const captionKeys =
    input.version === 1 ? ['captionStyle', 'hideSubtitles'] : ['captions', 'captionStyle', 'hideSubtitles'];
  section('plan', input, () => keys(input, [...PLAN_KEYS, ...captionKeys], 'kế hoạch'));
  section('plan.stage', plan.stage, () => {
    if (plan.stage === undefined) return;
    if (!plan.stage || typeof plan.stage !== 'object' || Array.isArray(plan.stage))
      fail('stage phải là object');
    keys(plan.stage, ['placement', 'continuity', 'layout', 'camera'], 'stage');
    if (
      plan.stage.placement === undefined &&
      plan.stage.continuity === undefined &&
      plan.stage.layout === undefined &&
      plan.stage.camera === undefined
    ) {
      fail('stage.placement phải là "depth"');
    }
    if (plan.stage.placement !== undefined && plan.stage.placement !== 'depth')
      fail('stage.placement phải là "depth"');
    if (plan.stage.continuity !== undefined && plan.stage.continuity !== 'episode')
      fail('stage.continuity phải là "episode"');
    if (plan.stage.layout !== undefined && plan.stage.layout !== 'solve')
      fail('stage.layout phải là "solve"');
    if (plan.stage.camera !== undefined && plan.stage.camera !== 'grammar')
      fail('stage.camera phải là "grammar"');
  });
  section('plan', input, () => {
    if (plan.captions === undefined) return;
    if (!plan.captions || typeof plan.captions !== 'object' || Array.isArray(plan.captions))
      fail('captions cần {style, hidden}');
    keys(plan.captions, ['style', 'hidden'], 'captions');
    if (plan.captions.style !== undefined && !CAPTION_STYLE_NAMES.includes(plan.captions.style)) {
      fail(
        (input.captionStyle !== undefined ? 'captionStyle' : 'captions.style') +
          ' phải thuộc ' +
          CAPTION_STYLE_NAMES.join('/'),
      );
    }
    if (plan.captions.hidden !== undefined && typeof plan.captions.hidden !== 'boolean') {
      fail((input.hideSubtitles !== undefined ? 'hideSubtitles' : 'captions.hidden') + ' phải là boolean');
    }
  });
  section('plan', plan, () => {
    const planGradeError = ambientGradeError(plan.ambientGrade);
    if (planGradeError) fail(planGradeError);
    if (!id.test(plan.id ?? '')) fail('id không hợp lệ');
    if (plan.persistStage !== undefined && typeof plan.persistStage !== 'boolean')
      fail('persistStage phải là boolean');
    if (plan.lockedStage !== undefined && typeof plan.lockedStage !== 'boolean')
      fail('lockedStage phải là boolean');
    if (
      plan.stageContinuity !== undefined &&
      (typeof plan.stageContinuity !== 'boolean' ||
        (plan.stageContinuity && (!plan.lockedStage || !plan.persistStage)))
    )
      fail('stageContinuity cần lockedStage và persistStage');
    if (plan.flatCamera !== undefined && typeof plan.flatCamera !== 'boolean')
      fail('flatCamera phải là boolean');
  });
  section('plan.location', plan, () => {
    if (!plan.location?.asset) fail('thiếu location.asset');
    keys(plan.location, ['asset', 'item'], 'location');
  });
  section('plan.timing', plan, () => {
    if (plan.timing !== undefined) {
      if (!plan.timing || typeof plan.timing !== 'object' || Array.isArray(plan.timing))
        fail('timing không hợp lệ');
      keys(plan.timing, ['mode', 'voiceId', 'padFrames', 'fps', 'speed', 'lockFile'], 'timing');
      if (plan.timing.mode !== undefined && !TIMING_MODES.includes(plan.timing.mode))
        fail('timing.mode phải là draft, auto-tts hoặc timing-lock');
      if (
        plan.timing.speed !== undefined &&
        (!Number.isFinite(plan.timing.speed) || plan.timing.speed < 0.5 || plan.timing.speed > 2.0)
      )
        fail('timing.speed 0.5–2.0');
      if (
        plan.timing.mode === 'timing-lock' &&
        (typeof plan.timing.lockFile !== 'string' || !plan.timing.lockFile.trim())
      )
        fail('timing.mode timing-lock cần timing.lockFile (đường dẫn timing-lock.json)');
      if (plan.timing.lockFile !== undefined && typeof plan.timing.lockFile !== 'string')
        fail('timing.lockFile phải là chuỗi');
      if (
        plan.timing.padFrames !== undefined &&
        (!Number.isInteger(plan.timing.padFrames) || plan.timing.padFrames < 0 || plan.timing.padFrames > 120)
      )
        fail('timing.padFrames 0–120');
    }
  });
  section('plan.camera', plan, () => parseCamera(plan.camera, 'kế hoạch'));
  const validateTrack = (track, label, ambienceOnly) => {
    if (track === undefined) return;
    if (Array.isArray(track)) {
      if (!track.length || track.length > 12) fail(label + '[] cần 1–12 đoạn');
      const order = new Map();
      let n = 0,
        last = 0;
      for (const b of plan.beats) {
        order.set(b.id, n);
        (b.cuts ?? [b]).forEach((_, i) => order.set(`${b.id}.${i + 1}`, n++));
      }
      track.forEach((s, i) => {
        const w = `${label}[${i}]`;
        if (!s || typeof s !== 'object' || Array.isArray(s)) fail(w + ' phải là {at, preset, ...}');
        const { at, ...rest } = s;
        if (i === 0 && at !== undefined) fail(w + ': đoạn đầu luôn bắt đầu từ đầu cảnh, bỏ "at"');
        if (i > 0) {
          if (!order.has(at))
            fail(w + `.at phải là beat hoặc cut có trong kế hoạch ("b4", "b4.2"), nhận "${at}"`);
          if (order.get(at) <= last) fail(w + '.at phải tăng dần theo thời gian');
          last = order.get(at);
        }
        if (rest.preset === 'off') keys(rest, ['preset'], w);
        else validateTrack(rest, w, ambienceOnly);
      });
      return;
    }
    const presetOf = typeof track === 'string' ? track : track?.preset;
    if (!BGM_PRESET_NAMES.includes(presetOf)) fail(label + ' phải thuộc ' + BGM_PRESET_NAMES.join('/'));
    if (ambienceOnly && !String(presetOf).startsWith('ambience-'))
      fail(
        label +
          ' phải là preset ambience-* (' +
          BGM_PRESET_NAMES.filter((n) => n.startsWith('ambience-')).join('/') +
          ')',
      );
    if (typeof track === 'string') return;
    if (!track || typeof track !== 'object' || Array.isArray(track)) fail(label + ' không hợp lệ');
    keys(track, ['preset', 'volume', 'duckVolume', 'fadeIn', 'fadeOut', 'startFrom'], label);
    if (
      track.volume !== undefined &&
      (!Number.isFinite(track.volume) || track.volume < 0 || track.volume > 1)
    )
      fail(label + '.volume [0, 1]');
    if (
      track.duckVolume !== undefined &&
      (!Number.isFinite(track.duckVolume) || track.duckVolume < 0 || track.duckVolume > 1)
    )
      fail(label + '.duckVolume [0, 1]');
    if (
      track.fadeIn !== undefined &&
      (!Number.isInteger(track.fadeIn) || track.fadeIn < 0 || track.fadeIn > 180)
    )
      fail(label + '.fadeIn 0–180');
    if (
      track.fadeOut !== undefined &&
      (!Number.isInteger(track.fadeOut) || track.fadeOut < 0 || track.fadeOut > 180)
    )
      fail(label + '.fadeOut 0–180');
    if (
      track.startFrom !== undefined &&
      (!Number.isInteger(track.startFrom) || track.startFrom < 0 || track.startFrom > 18000)
    )
      fail(label + '.startFrom 0–18000');
  };
  section('plan.cast', plan, () => {
    if (!plan.cast || typeof plan.cast !== 'object' || Array.isArray(plan.cast)) fail('thiếu cast');
    for (const [alias, c] of Object.entries(plan.cast)) {
      if (!id.test(alias) || !c?.asset) fail('cast.' + alias + ' cần asset');
      keys(c, ['asset', 'faceStyle', 'scale', 'name', 'color'], 'cast.' + alias);
      if (c.faceStyle !== undefined && !['bean', 'detailed', 'generic'].includes(c.faceStyle))
        fail('cast.' + alias + '.faceStyle không hợp lệ');
      if (c.scale !== undefined && (!Number.isFinite(c.scale) || c.scale < 0.4 || c.scale > 2.0))
        fail('cast.' + alias + '.scale cần trong [0.4, 2.0]');
      if (c.name !== undefined && (typeof c.name !== 'string' || !c.name.trim()))
        fail('cast.' + alias + '.name không hợp lệ');
      if (c.color !== undefined && typeof c.color !== 'string') fail('cast.' + alias + '.color không hợp lệ');
    }
  });
  if (!Array.isArray(plan.beats) || !plan.beats.length || plan.beats.length > 60) fail('cần 1–60 beat');
  section('plan.bgm', plan, () => validateTrack(plan.bgm, 'bgm', false));
  section('plan.ambience', plan, () => validateTrack(plan.ambience, 'ambience', true));
  const seen = new Set();
  const timingMode = plan.timing?.mode;
  for (const [bi, beat] of plan.beats.entries()) {
    const bp = `beats[${bi}]`;
    section(bp, beat, () => {
      keys(beat, BEAT_KEYS, 'beat');
      if (beat.framing !== undefined && !['full', 'bust', 'portrait'].includes(beat.framing))
        fail('beat ' + beat.id + ': framing phải là full, bust hoặc portrait');
      if (!id.test(beat.id ?? '') || seen.has(beat.id)) fail('beat id trùng/không hợp lệ: ' + beat.id);
      seen.add(beat.id);
      if (typeof beat.quote !== 'string' || !beat.quote.trim()) fail('beat ' + beat.id + ' thiếu quote');
      if (beat.highlightColor !== undefined && typeof beat.highlightColor !== 'string')
        fail('beat ' + beat.id + ': highlightColor không hợp lệ');
      if (beat.frames !== undefined || !timingMode) {
        if (!Number.isInteger(beat.frames) || beat.frames < 6 || beat.frames > 3600)
          fail('beat ' + beat.id + ': frames 6–3600');
      }
      if (beat.shot !== undefined && !(beat.shot in DEFAULT_STAGE.shots))
        fail('beat ' + beat.id + ': shot ' + Object.keys(DEFAULT_STAGE.shots).join('/'));
      if (beat.location !== undefined) {
        if (!beat.location?.asset) fail('beat ' + beat.id + ': location thiếu asset');
        keys(beat.location, ['asset', 'item'], 'beat ' + beat.id + '.location');
      }
    });
    section(bp, beat, () => validateVisualFx(beat, 'beat ' + beat.id));
    section(bp, beat, () => parseCamera(beat.camera, 'beat ' + beat.id));
    const beatFrames = Number.isInteger(beat.frames) && beat.frames >= 6 ? beat.frames : undefined;
    section(bp, beat, () => validateActorsAndFx(beat, plan, 'beat ' + beat.id, beatFrames));
    section(bp, beat, () => validateCutPolish(beat, plan, 'beat ' + beat.id));
    section(bp, beat, () => {
      for (const pk of ['pauseBefore', 'pauseAfter'])
        if (
          beat[pk] !== undefined &&
          (!Number.isInteger(beat[pk]) || beat[pk] < 0 || beat[pk] > MAX_PAUSE_FRAMES)
        )
          fail('beat ' + beat.id + ': ' + pk + ' cần số nguyên 0–' + MAX_PAUSE_FRAMES);
    });
    if (beat.cuts !== undefined) {
      if (!Array.isArray(beat.cuts) || !beat.cuts.length || beat.cuts.length > 8)
        fail('beat ' + beat.id + ': cuts cần 1–8 nhịp hình');
      const validRatios = beat.cuts.every(
        (cut) =>
          cut &&
          (cut.ratio === undefined || cut.ratio === 'auto' || (Number.isFinite(cut.ratio) && cut.ratio > 0)),
      );
      const cutTimings = beatFrames !== undefined && validRatios ? expandBeatCuts(beat) : undefined;
      beat.cuts.forEach((cut, ci) => {
        const where = `beat ${beat.id}.cuts[${ci}]`,
          cp = `${bp}.cuts[${ci}]`;
        section(cp, cut, () => {
          keys(cut, CUT_KEYS, 'cut');
          if (cut.framing !== undefined && !['full', 'bust', 'portrait'].includes(cut.framing))
            fail(where + ': framing phải là full, bust hoặc portrait');
          if (
            cut.ratio !== undefined &&
            cut.ratio !== 'auto' &&
            (!Number.isFinite(cut.ratio) || cut.ratio <= 0)
          )
            fail(where + ': ratio phải > 0 hoặc "auto"');
          if (cut.shot !== undefined && !(cut.shot in DEFAULT_STAGE.shots))
            fail(where + ': shot ' + Object.keys(DEFAULT_STAGE.shots).join('/'));
          if (cut.location !== undefined) {
            if (!cut.location?.asset) fail(where + ': location thiếu asset');
            keys(cut.location, ['asset', 'item'], where + '.location');
          }
        });
        section(cp, cut, () => validateVisualFx(cut, where));
        section(cp, cut, () => parseCamera(cut.camera, where));
        section(cp, cut, () => validateActorsAndFx(cut, plan, where, cutTimings?.[ci].frames));
        section(cp, cut, () => validateCutPolish(cut, plan, where));
      });
    }
  }
  return migrated;
}
