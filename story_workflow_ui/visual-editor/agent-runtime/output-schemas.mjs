// Structured outputs: JSON Schemas the providers send with each request so the model decodes into the right shape.
//   • Director (full scene / repair patch): built per scene from the ontology (shot, angle, camera, motion, slot,
//     depth, sfx, bgm, ambience) + the casting lock (cast aliases, locations, props) + the
//     scene's beat refs. Object keys are closed to the validator's own key lists; rare effect fields stay free-form.
//   • Reviewer: a small, fully closed schema (every key required) that OpenAI can enforce in strict mode.
// A schema is a decoding aid, not a replacement for validatePlanAll / Auto-Guard / visual QA: those still run.
import { rules, terms } from '../ontology/index.mjs';
import { RECIPE_NAMES, EMOTIONS, THROW_RESULTS } from '../pipeline/shot-recipes.mjs';
import { ACT_FIELDS, RELATIVE_GAPS, RELATIVE_SIDES } from '../pipeline/direction-dsl.mjs';
import { ANCHOR_POINTS } from '../pose-anchors.mjs';
import { ATTACH_KEYS, ATTACH_PIVOTS, PROP_ANCHOR_POINTS } from '../scene-compiler/attachment.mjs';
import { ACTOR_KEYS, BEAT_KEYS, CUT_KEYS, PROP_KEYS, SPEECH_KEYS } from '../scene-compiler/validate.mjs';

/** Enums longer than this become plain strings (provider schema size limits; the guard still checks the value). */
export const MAX_ENUM_VALUES = 150;
const DIRECTION_TOP_KEYS = Object.freeze(['version', 'scene', '_understanding', 'planId', 'title', 'location', 'stage', 'captionStyle', 'persistStage', 'flatCamera', 'lockedStage', 'camera', 'transitions', 'bgm', 'ambience', 'ambientGrade', 'cast', 'beats']);
const FORBIDDEN_BEAT_KEYS = new Set(['id', 'quote', 'frames']);
export const MIN_INTENT_CHARS = 8;

const ANY = Object.freeze({});
const uniq = values => [...new Set(values.filter(v => typeof v === 'string' && v))];
const str = (values = [], extra = {}) => {
  const list = uniq(values);
  return list.length && list.length <= MAX_ENUM_VALUES ? { type: 'string', enum: list, ...extra } : { type: 'string', ...extra };
};
const OBJ = Object.freeze({ type: 'object' });
const closed = (keys, typed = {}, required = []) => ({
  type: 'object',
  properties: Object.fromEntries(keys.map(k => [k, typed[k] ?? ANY])),
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});

/** Per-scene JSON Schema for the director's full direction file (scenes/<id>.json). */
export function directorOutputSchema({ sceneId, storyBeats, castingLock = {} }) {
  const scene = storyBeats?.scenes?.find(s => s.id === sceneId);
  const beatIds = (scene?.beats ?? []).map(b => b.id);
  const cast = castingLock.cast ?? {};
  const aliases = Object.keys(cast);
  const locations = Object.keys(castingLock.locations ?? {});
  const props = Object.keys(castingLock.props ?? {});
  const slot = str(terms('slot')), side = str(['left', 'right']), depthTerm = str(terms('depth'));
  const aliasMap = (keys, item) => keys.length ? closed(keys, Object.fromEntries(keys.map(k => [k, item]))) : OBJ;
  const blockingMark = str([...terms('slot'), ...props.flatMap(p => [`under:${p}`, `behind:${p}`])]);
  // Director Tools v2: a relation to another actor; the engine computes x (place_relative / move_to)
  const relation = (extra = {}) => closed(['near', 'side', 'gap', ...Object.keys(extra)], {
    near: str(aliases), side: str(RELATIVE_SIDES), gap: str(Object.keys(RELATIVE_GAPS)), ...extra,
  }, ['near']);
  const blockingEntry = {
    anyOf: [
      blockingMark,
      relation({ depth: depthTerm, stageDepth: { type: 'number', minimum: 0, maximum: 1 } }),
      closed(['at', 'depth', 'stageDepth'], {
        at: blockingMark,
        depth: depthTerm,
        stageDepth: { type: 'number', minimum: 0, maximum: 1 },
      }, ['at']),
    ],
  };
  const dslStage = closed(['location', 'blocking', 'props', 'placement', 'layout'], {
    location: str(locations),
    blocking: aliasMap(aliases, blockingEntry),
    props: aliasMap(props, { anyOf: [slot, OBJ] }),
    placement: str(['depth']),
    layout: str(['solve']),
  }, ['location', 'blocking']);
  const stageFlags = closed(['placement', 'layout', 'continuity'], {
    placement: str(['depth']),
    layout: str(['solve']),
    continuity: str(['episode']),
  });
  const stage = { anyOf: [dslStage, stageFlags] };

  const sfxName = str(terms('sfx'));
  const sfx = { anyOf: [sfxName, { type: 'array', maxItems: 4, items: { anyOf: [sfxName, closed(['preset', 'at', 'volume'], { preset: sfxName, at: { type: 'number' }, volume: { type: 'number' } }, ['preset'])] } }] };
  const camera = { anyOf: [str(terms('camera')), OBJ] };
  const motionStepType = str(['stop', ...terms('motion')]);
  const motionScalarObj = closed(['type', 'at', 'frames', 'toX', 'fromYOffset', 'distance', 'toDepth'], {
    type: str(terms('motion')),
    at: { type: 'integer', minimum: 0 },
    frames: { type: 'integer', minimum: 1 },
    toX: { type: 'number' },
    fromYOffset: { type: 'number' },
    distance: { type: 'number' },
    toDepth: { type: 'number', minimum: 0, maximum: 1 },
  }, ['type']);
  const motionStepObj = closed(['type', 'at', 'frames', 'toX', 'fromYOffset', 'distance'], {
    type: motionStepType,
    at: { type: 'integer', minimum: 0 },
    frames: { type: 'integer', minimum: 1 },
    toX: { type: 'number' },
    fromYOffset: { type: 'number' },
    distance: { type: 'number' },
  }, ['type']);
  const motion = { anyOf: [str(terms('motion')), motionScalarObj, { type: 'array', minItems: 1, items: { anyOf: [motionStepType, motionStepObj] } }] };
  const actorPath = {
    type: 'array',
    minItems: 2,
    items: closed(['x', 'y', 'depth', 'at'], {
      x: { type: 'number' },
      y: { type: 'number' },
      depth: { type: 'number', minimum: 0, maximum: 1 },
      at: { type: 'integer', minimum: 0 },
    }, ['x', 'at']),
  };
  const propPath = {
    type: 'array',
    minItems: 2,
    items: closed(['x', 'y', 'at'], {
      x: { type: 'number' },
      y: { type: 'number' },
      at: { type: 'integer', minimum: 0 },
    }, ['x', 'y', 'at']),
  };
  const at = { anyOf: [str([...terms('slot'), 'keep']), { type: 'number' }] };
  const location = { anyOf: [str(locations), OBJ] };
  const audio = cls => ({ anyOf: [str([...terms(cls), 'auto']), OBJ, { type: 'array', items: { type: 'object', properties: { preset: str([...terms(cls), 'off']), at: { type: 'string' } }, required: ['preset'] } }] });
  // pose/face stay free strings: palettes are a curated subset of each asset and the guard only warns outside them
  const pose = { type: 'string' }, face = { type: 'string' };

  const actor = closed(ACTOR_KEYS, {
    who: str(aliases), pose, face, at, depth: depthTerm, stageDepth: { type: 'number', minimum: 0, maximum: 1 }, motion, path: actorPath,
    flip: { type: 'boolean' }, look: side, framing: str(['full', 'bust', 'portrait']),
    faceSteps: { type: 'array', items: closed(['atRatio', 'face', 'pose', 'emote'], { atRatio: { type: 'number' }, face, pose }) },
  }, ['who']);
  const prop = closed(PROP_KEYS, {
    prop: str(props), at, depth: depthTerm, path: propPath,
    motion: { anyOf: [str(terms('propMotion')), OBJ] },
    attach: closed(ATTACH_KEYS, {
      who: str(aliases),
      prop: { type: 'string' },
      point: str([...ANCHOR_POINTS, ...PROP_ANCHOR_POINTS]),
      points: { type: 'array', minItems: 2, maxItems: 2, items: str(ANCHOR_POINTS) },
      grips: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number', minimum: 0, maximum: 1 } },
      dx: { type: 'number' },
      dy: { type: 'number' },
      pivot: str(ATTACH_PIVOTS),
    }),
  }, ['prop']);
  const speech = { anyOf: [closed(SPEECH_KEYS, { text: { type: 'string' }, fromQuote: { type: 'boolean' } }), { type: 'boolean' }] };
  const visual = {
    _intent: { type: 'string', minLength: MIN_INTENT_CHARS },
    ratio: { anyOf: [{ type: 'number', exclusiveMinimum: 0 }, { type: 'string', enum: ['auto'] }] },
    shot: str([...terms('shot'), 'two-shot']), angle: str(terms('angle')), camera, sfx, speech, location,
    actors: { type: 'array', items: actor },
    props: { type: 'array', items: prop },
    solo: { type: 'boolean' },
  };
  const target = str([...aliases, ...props]);
  const cut = closed(['_intent', ...CUT_KEYS, 'on', 'act', 'move', 'exit', 'at'], {
    ...visual,
    on: { anyOf: [target, { type: 'array', minItems: 1, items: target }] },
    act: aliasMap(aliases, {
      anyOf: [
        str(),
        closed(ACT_FIELDS, {
          pose, face, look: side, faceTo: str(aliases),
          depth: depthTerm, stageDepth: { type: 'number', minimum: 0, maximum: 1 },
          motion, path: actorPath,
        }),
      ],
    }),
    move: aliasMap(aliases, {
      anyOf: [
        slot,
        closed(['to', 'toDepth', 'frames'], {
          to: { anyOf: [slot, relation()] },
          toDepth: { type: 'number', minimum: 0, maximum: 1 },
          frames: { type: 'integer', minimum: 1 },
        }),
      ],
    }),
    exit: aliasMap(aliases, side), at: aliasMap(aliases, { type: 'number' }),
  }, ['_intent']);
  const beatKeys = ['ref', '_intent', '_quote', '_durationSec', '_speechNote', 'recipe', 'with', 'poses', 'ratios', 'cutAtWords', ...BEAT_KEYS.filter(k => !FORBIDDEN_BEAT_KEYS.has(k))];
  const aliasStr = aliases.length ? str(aliases) : { type: 'string' };
  const recipeWith = { type: 'object', properties: { speaker: aliasStr, listener: aliasStr, reactor: aliasStr, who: aliasStr, caster: aliasStr, victim: aliasStr, attacker: aliasStr, target: aliasStr, thrower: aliasStr, defender: aliasStr, prop: { type: 'string' }, propB: { type: 'string' }, result: str(THROW_RESULTS), size: { type: 'number' }, exit: side, emotion: str(EMOTIONS), staging: str(['depth']), others: { type: 'array', items: aliasStr }, table: { type: 'string' }, speech: { type: 'boolean' }, lines: { type: 'array', items: aliasStr } } };
  const beat = closed(beatKeys, { ...visual, ref: str(beatIds), cuts: { type: 'array', minItems: 1, items: cut }, recipe: str(RECIPE_NAMES), with: recipeWith, poses: OBJ, ratios: { type: 'array', items: { type: 'number' } }, cutAtWords: { type: 'array', items: { type: 'string' } } }, ['ref']);

  return {
    title: `scene_direction_${sceneId}`,
    ...closed(DIRECTION_TOP_KEYS, {
      version: { type: 'integer', enum: [1] },
      scene: { type: 'string', enum: [sceneId] },
      planId: { type: 'string' },
      title: { type: 'string' },
      location, stage, _understanding: str(),
      persistStage: { type: 'boolean' }, flatCamera: { type: 'boolean' }, lockedStage: { type: 'boolean' },
      camera,
      bgm: audio('bgm'), ambience: audio('ambience'),
      cast: { type: 'array', items: str(aliases) },
      beats: { type: 'array', items: beat, ...(beatIds.length ? { minItems: beatIds.length, maxItems: beatIds.length } : {}) },
    }, ['version', 'scene', 'beats']),
  };
}

/** Repair-round (PATCH mode) schema derived from the full direction schema: {sceneSet?, patches:[{ref, cutIndex?, set?, remove?}]}. */
export function directorPatchSchema(fullSchema) {
  const top = fullSchema?.properties ?? {};
  const beat = top.beats?.items?.properties ?? {};
  const cut = beat.cuts?.items?.properties ?? {};
  const settable = { ...cut, ...beat };
  delete settable.ref; delete settable.cuts;
  const sceneSetKeys = Object.keys(top).filter(k => !['version', 'scene', 'beats'].includes(k));
  return {
    title: `${fullSchema?.title ?? 'scene_direction'}_patch`,
    type: 'object',
    properties: {
      sceneSet: { type: 'object', properties: Object.fromEntries(sceneSetKeys.map(k => [k, top[k]])), additionalProperties: false },
      patches: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            ref: beat.ref ?? { type: 'string' },
            cutIndex: { type: 'integer', minimum: 0 },
            set: { type: 'object', properties: settable, additionalProperties: false },
            remove: { type: 'array', items: str(Object.keys(settable).filter(k => k !== '_intent')) },
          },
          required: ['ref'],
          additionalProperties: false,
        },
      },
    },
    required: ['patches'],
    additionalProperties: false,
  };
}

/** Vision reviewer schema: closed, every key required (valid for OpenAI strict mode and Gemini). */
export function reviewerOutputSchema({ sceneKey, documentRevision } = {}) {
  const codes = rules().map(r => r.code);
  const defect = {
    type: 'object',
    properties: {
      cutId: { type: 'string' },
      ruleId: codes.length ? { type: 'string', enum: codes } : { type: 'string' },
      severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
      observed: { type: 'string' },
      fixHint: { type: 'string' },
    },
    required: ['cutId', 'ruleId', 'severity', 'observed', 'fixHint'],
    additionalProperties: false,
  };
  return {
    title: 'scene_review',
    type: 'object',
    properties: {
      version: { type: 'integer', enum: [1] },
      scene: sceneKey ? { type: 'string', enum: [String(sceneKey)] } : { type: 'string' },
      documentRevision: Number.isInteger(documentRevision) ? { type: 'integer', enum: [documentRevision] } : { type: 'integer' },
      reviewer: { type: 'string' },
      verdict: { type: 'string', enum: ['pass', 'revise'] },
      checklist: { type: 'array', items: { type: 'boolean' } },
      defects: { type: 'array', items: defect },
      // What the reviewer actually saw in each cut image (P0: a review must prove every cut was looked at).
      storyCoverage: { type: 'array', items: { type: 'object', properties: { actionId: { type: 'string' }, cutId: { anyOf: [{ type: 'string' }, { type: 'null' }] }, how: { type: 'string' } }, required: ['actionId', 'cutId', 'how'], additionalProperties: false } },
      observations: { type: 'array', items: { type: 'object', properties: { cutId: { type: 'string' }, seen: { type: 'string' } }, required: ['cutId', 'seen'], additionalProperties: false } },
    },
    required: ['version', 'scene', 'documentRevision', 'reviewer', 'verdict', 'checklist', 'defects', 'observations', 'storyCoverage'],
    additionalProperties: false,
  };
}

/** Request body fragments per provider. `strict` only where the schema is fully closed with every key required. */
export const geminiSchemaConfig = schema => schema ? { responseJsonSchema: stripTitle(schema) } : {};
export const openAIResponseFormat = (schema, { strict = false } = {}) => schema
  ? { type: 'json_schema', json_schema: { name: safeName(schema.title), schema: stripTitle(schema), strict } }
  : { type: 'json_object' };
const safeName = t => String(t ?? 'output').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
function stripTitle(schema) { const { title, ...rest } = schema; return rest; }

/** True when an HTTP error says the provider refused the schema itself (then retry once without it). */
export const isSchemaRejection = (status, message) => status === 400 && /schema|response_format|responseJsonSchema|json_schema|additionalProperties|enum/i.test(String(message ?? ''));

/** Minimal validator for the keyword subset these schemas use. Returns [{path, message}] (empty = valid). */
export function validateAgainstSchema(value, schema, path = '$') {
  if (!schema || schema === true || !Object.keys(schema).length) return [];
  if (schema.anyOf) {
    const branches = schema.anyOf.map(s => validateAgainstSchema(value, s, path));
    return branches.some(b => !b.length) ? [] : branches.sort((a, b) => a.length - b.length)[0];
  }
  const errs = [];
  const typeOk = t => t === 'null' ? value === null : t === 'integer' ? Number.isInteger(value) : t === 'number' ? typeof value === 'number' && Number.isFinite(value)
    : t === 'array' ? Array.isArray(value) : t === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value) : typeof value === t;
  if (schema.type && !typeOk(schema.type)) return [{ path, message: `phải là ${schema.type}` }];
  if (schema.enum && !schema.enum.includes(value)) errs.push({ path, message: `"${value}" không thuộc enum (${schema.enum.slice(0, 8).join(', ')}${schema.enum.length > 8 ? ', …' : ''})` });
  if (typeof value === 'string' && schema.minLength && value.trim().length < schema.minLength) errs.push({ path, message: `ngắn hơn ${schema.minLength} ký tự` });
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errs.push({ path, message: `< ${schema.minimum}` });
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) errs.push({ path, message: `phải > ${schema.exclusiveMinimum}` });
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errs.push({ path, message: `cần ≥ ${schema.minItems} phần tử` });
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errs.push({ path, message: `cần ≤ ${schema.maxItems} phần tử` });
    if (schema.items) value.forEach((v, i) => errs.push(...validateAgainstSchema(v, schema.items, `${path}[${i}]`)));
  } else if (value && typeof value === 'object') {
    for (const k of schema.required ?? []) if (!(k in value)) errs.push({ path, message: `thiếu "${k}"` });
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties?.[k]) errs.push(...validateAgainstSchema(v, schema.properties[k], `${path}.${k}`));
      else if (schema.additionalProperties === false) errs.push({ path: `${path}.${k}`, message: 'trường không có trong schema' });
    }
  }
  return errs;
}

/** Provider-side simplification ladder. The full schema stays the local contract (validateAgainstSchema, evals);
 *  serving constrained decoders get a lighter copy. Measured on Gemini 3.5 Flash (2026-12): every beat field is
 *  accepted alone, but a beat with ~50 optional fields nesting cuts → actors is "too many states for serving".
 *    level 0 — unchanged
 *    level 1 — enums > 40 values become strings; no length/size/number bounds
 *    level 2 — also enums > 12 become strings
 *    level 3 — core only: objects list just their required keys + CORE_KEYS and stay open for the rare effect
 *              fields (additionalProperties allowed), anyOf collapsed to its first branch
 *  The guard + validatePlanAll still check every dropped constraint after decoding. */
export const SCHEMA_LEVELS = 4;
export const CORE_KEYS = Object.freeze(['ref', '_intent', 'recipe', 'with', 'poses', 'ratio', 'shot', 'angle', 'camera', 'location', 'speech', 'sfx', 'actors', 'props', 'cuts', 'stage', 'blocking', 'on', 'act', 'move', 'exit', 'at',
  'who', 'pose', 'face', 'at', 'depth', 'motion', 'flip', 'look', 'prop', 'text',
  'version', 'scene', 'cast', 'beats', 'bgm', 'ambience', 'title', 'patches', 'sceneSet', 'set', 'remove', 'cutIndex']);
const BOUND_KEYS = ['minLength', 'maxLength', 'minItems', 'maxItems', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'];
export function compactSchema(schema, level = 0) {
  if (!level || !schema || typeof schema !== 'object') return schema;
  const maxEnum = level === 1 ? 40 : 12;
  const walk = node => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    if (level >= 3 && node.anyOf) return walk(node.anyOf[0]);
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      if (BOUND_KEYS.includes(k)) continue;
      if (k === 'enum' && Array.isArray(v) && v.length > maxEnum) continue;
      if (k === 'additionalProperties' && level >= 3) continue;
      if (k === 'properties') {
        const keep = level >= 3 ? Object.entries(v).filter(([p]) => CORE_KEYS.includes(p) || (node.required ?? []).includes(p)) : Object.entries(v);
        out[k] = Object.fromEntries(keep.map(([p, sub]) => [p, walk(sub)]));
      } else out[k] = walk(v);
    }
    return out;
  };
  return walk(schema);
}
