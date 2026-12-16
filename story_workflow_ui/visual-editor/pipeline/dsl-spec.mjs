// The director's stage DSL, written down once. Every other place that teaches or checks the DSL reads it from here:
//   • the compiler (direction-dsl.mjs) — which fields a staged scene, beat, cut and act may have
//   • the output schema (agent-runtime/output-schemas.mjs) — the closed JSON Schema sent to the model
//   • the brief (stage4-direct.mjs) — the sample direction and the field lines of the guide
//   • the repair prompt (providers.mjs REPAIR_RULES, dsl-repair-hint.mjs) — field lists, examples, patch shapes
//   • the deterministic fix (agent-runtime/auto-fix.mjs) — where an actors[] field goes when a cut is rewritten
// Change the DSL here; dsl-spec.test.mjs fails when one of those places drifts from it.
//
// The DSL in one paragraph: the scene sets its stage once, `stage: {location, blocking: {alias: slot}, props?: {alias:
// slot | {at, …}}}`. Each
// beat has EITHER `cuts: [...]` OR a recipe (`recipe` + `with`), never both. A cut picks a `shot` and its subject `on`,
// and names only what changes: `act: {alias: "pose / face" | {pose, face, faceTo, …}}`, `move: {alias: slot}`,
// `exit: {alias: side}`. The compiler places everyone, keeps their state from cut to cut and writes the plan's actors.
// The older actors[] form (no stage, every cut lists actors: [{who, at, …}]) still compiles for files written before;
// it is never taught to the model.
import { ACTOR_KEYS, BEAT_KEYS, CUT_KEYS } from '../scene-compiler/validate.mjs';
import { terms } from '../ontology/index.mjs';

/** Fields of one actor's change in a cut: `act: {alias: {…}}`. */
export const ACT_FIELDS = Object.freeze(['pose', 'face', 'look', 'faceTo', 'emote', 'depth', 'stageDepth', 'motion', 'path']);
/** Act fields that hold for that cut only; the rest (pose, face, look, faceTo, depth, stageDepth) carry to later cuts. */
export const ACT_TRANSIENT_FIELDS = Object.freeze(['emote', 'motion', 'path']);
/** Cut fields only the stage DSL has (the rest of a staged cut is the plan's own cut fields, minus DSL_FORBIDDEN_FIELDS). */
export const DSL_CUT_FIELDS = Object.freeze(['on', 'act', 'move', 'exit', 'at', 'others']);
/** `others: "out"` takes everyone not named in `on` out of this cut's frame (they keep their stage place). */
export const OTHERS_VALUES = Object.freeze(['keep', 'out']);
/** Plan fields a staged beat or cut must not carry: the cast is set in stage and changed with act/move/exit. */
export const DSL_FORBIDDEN_FIELDS = Object.freeze(['actors', 'location', 'solo', 'leave']);
/** What to write instead of each forbidden field (said once, used by the guide, the repair hint and the compiler errors). */
export const DSL_FORBIDDEN_INSTEAD = Object.freeze({
  actors: 'act: {alias: {pose, face, faceTo, …}} cho người đổi tư thế, move: {alias: "<chỗ>"} cho người đi chỗ khác',
  location: 'stage.location ở gốc (một bối cảnh cho cả cảnh)',
  solo: 'on: "<alias>" với shot cận (máy quay chọn người, sân khấu giữ nguyên)',
  leave: 'exit: {alias: "left"|"right"} (người đi ra khỏi khung, compiler tự gỡ)',
});
/** Beat fields of a staged beat besides its cuts (a beat has either cuts or a recipe: RECIPE_KEYS). */
export const DSL_BEAT_FIELDS = Object.freeze(['ref', 'cuts', 'speech', 'panel']);
/** The recipe alternative to `cuts` on a beat. */
export const RECIPE_KEYS = Object.freeze(['recipe', 'with', 'poses', 'ratios', 'set']);
/** Keys of `stage` at the root of a staged direction. */
export const STAGE_KEYS = Object.freeze(['location', 'blocking', 'props', 'placement', 'layout']);
/** Stage flags of an unstaged (actors[]) plan: `stage: {placement?, layout?, continuity?}`. */
export const L1_STAGE_KEYS = Object.freeze(['placement', 'layout', 'continuity']);
/** A props LIST (`"props": ["diceTable", "sakeCup"]`) is not the DSL, but what it means is plain, so the compiler reads
 *  it as the alias map and warns: each prop without a place of its own gets the next of these slots that no one in
 *  stage.blocking stands on. The schema and the brief still teach the map only. */
export const STAGE_PROP_LIST_SLOTS = Object.freeze(['center', 'center-left', 'center-right', 'left', 'right', 'far-left', 'far-right']);
export const BLOCKING_OBJECT_KEYS = Object.freeze(['at', 'depth', 'stageDepth']);
export const MOVE_OBJECT_KEYS = Object.freeze(['to', 'toDepth', 'frames']);
/**
 * Director Tools v2 (place_relative / move_to): a mark given as a relation to another actor instead of a stage slot,
 * `{near, side?, gap?}`. The engine turns it into x so the model never computes coordinates. Gaps are centre-to-centre
 * world px at the locked stage height (~650 px figures): touch ≈ arm's reach (grab, hand over), talk = conversation.
 */
export const RELATIVE_GAPS = Object.freeze({ touch: 200, talk: 320, far: 640 });
export const RELATIVE_SIDES = Object.freeze(['left', 'right', 'auto']);
export const RELATIVE_KEYS = Object.freeze(['near', 'side', 'gap']);
/** A flying prop fired by an actor at another: `{prop, from, toward, result?, size?}`. The engine computes start (in
 *  front of the thrower at chest height), direction, end and the arc over anyone in between (throwProp). */
export const PROP_FLIGHT_KEYS = Object.freeze(['from', 'toward', 'result', 'size']);
/** Notes for the author: kept in the file, dropped before compiling. */
export const AUTHOR_NOTE_FIELDS = Object.freeze(['_intent', '_quote', '_durationSec', '_speechNote']);
/** Beat fields taken from story-beats and the timing lock, never written by the director. */
export const NOT_AUTHORED_FIELDS = Object.freeze(['id', 'quote', 'frames']);
/** Root fields of a staged direction. location, cast and the stage flags are not among them: the compiler sets
 *  location from stage.location, the cast from stage.blocking, and persistStage/flatCamera/lockedStage to true. */
export const DSL_SCENE_FIELDS = Object.freeze(['version', 'scene', '_understanding', 'planId', 'title', 'stage', 'captionStyle', 'camera', 'transitions', 'bgm', 'ambience', 'ambientGrade', 'beats']);
export const DSL_SCENE_SET_BY_COMPILER = Object.freeze(['location', 'cast', 'persistStage', 'flatCamera', 'lockedStage']);

const forbidden = new Set(DSL_FORBIDDEN_FIELDS);
const uniq = list => Object.freeze([...new Set(list)]);
/** Every field a staged beat with cuts may carry (author notes, ref, cuts, speech, panel, then the plan's beat fields). */
export const DSL_BEAT_KEYS = uniq(['ref', ...AUTHOR_NOTE_FIELDS, 'cutAtWords', ...DSL_BEAT_FIELDS,
  ...BEAT_KEYS.filter(k => !NOT_AUTHORED_FIELDS.includes(k) && !forbidden.has(k))]);
/** Every field a staged beat written as a recipe may carry: the same, with the recipe keys in place of cuts. */
export const DSL_RECIPE_BEAT_KEYS = uniq([...DSL_BEAT_KEYS.filter(k => k !== 'cuts'), ...RECIPE_KEYS]);
/** Plan cut fields a staged cut writes another way: the camera's subject is `on` (the compiler sets focus/focusProp). */
export const DSL_CUT_WRITTEN_AS = Object.freeze({ focus: 'on', focusProp: 'on' });
/** Every field a staged cut may carry. */
export const DSL_CUT_KEYS = uniq(['_intent', ...DSL_CUT_FIELDS, ...CUT_KEYS.filter(k => !forbidden.has(k) && !Object.hasOwn(DSL_CUT_WRITTEN_AS, k))]);

/**
 * Where a field of the older actors[] form goes in the DSL, for every key the plan's actor has (ACTOR_KEYS):
 *   'act'      → the same field in act.<who>
 *   'key'      → the alias itself (who)
 *   'blocking' → the stage position (at): set once in stage.blocking, changed with move
 *   null       → the DSL has no such field; the compiler draws it from the stage and the cut (speaking from speech,
 *                yOffset/behindProp from blocking "under:"/"behind:") or does without it
 */
export function actorFieldInDsl(field) {
  if (ACT_FIELDS.includes(field)) return 'act';
  if (field === 'who') return 'key';
  if (field === 'at') return 'blocking';
  return null;
}
/** ACTOR_KEYS the DSL cannot express (auto-fix drops these when it rewrites actors[] into act, and says which). */
export const ACTOR_FIELDS_WITHOUT_DSL = Object.freeze(ACTOR_KEYS.filter(k => actorFieldInDsl(k) === null));

/** The one wording of "recipe belongs to the beat" (the guide, the recipe menu, compiler errors and repair hints). */
export const RECIPE_LEVEL_RULE = 'recipe/with thuộc cấp beat, thay cho cuts, không bao giờ trong một cut';
/** The compiler error for recipe keys written inside a cut; RECIPE_MISPLACED_MARK finds it again in a message. */
export const RECIPE_MISPLACED_MARK = 'thuộc cấp beat, thay cho cuts';
export const misplacedRecipeMessage = (label, fields, ref) =>
  `${label}: ${fields.join('/')} ${RECIPE_MISPLACED_MARK} — viết {"ref":"${ref}","recipe":"<tên>","with":{…}} và bỏ "cuts" của beat này`;
/** A forbidden field in a staged beat or cut, with what to write instead; FORBIDDEN_FIELD_MARK finds it again. */
export const FORBIDDEN_FIELD_MARK = 'dùng stage và act/move/exit để thay đổi diễn viên';
export const forbiddenFieldMessage = (label, fields) =>
  `${label}: ${FORBIDDEN_FIELD_MARK} — ${fields.map(f => `bỏ "${f}", thay bằng ${DSL_FORBIDDEN_INSTEAD[f]}`).join('; ')}`;

/** A recipe beat, the shape the guide and the repair hint show. */
export const recipeBeatExample = (ref = 'b4', recipe = 'walk_out', withRoles = { who: '<alias>', exit: 'left' }) =>
  ({ ref, recipe, with: withRoles, _intent: '<ý đồ của beat>' });

/**
 * A minimal valid cut for two people on stage: shot + on + act. Built from the file's own aliases and palettes when
 * given, so the example a repair sees compiles as written.
 */
export function dslCutExample({ a = '<alias A>', b = '<alias B>', poseA = `<pose của ${a}>`, faceA = `<face của ${a}>`, omitFaceA = false } = {}) {
  return {
    _intent: `Trung cảnh, ${a} nói với ${b}`,
    shot: 'medium',
    on: a,
    act: { [a]: { pose: poseA, ...(omitFaceA ? {} : { face: faceA }), faceTo: b }, [b]: { faceTo: a } },
  };
}

/** One beat id per cut slot of the sample (first two story beats, or one beat with two cuts). */
const pick = (list, i) => list[Math.min(i, list.length - 1)];

/**
 * The sample direction of the brief, in the DSL only. `cast` is [{who, pose?, face?, faces?, omitFace?}] in casting
 * order (first two are used), `beatIds` the scene's beat ids in story order. dsl-spec.test compiles it.
 */
export function dslSampleDirection({ sceneId = '<sceneId>', planId, title, location = '<khóa bối cảnh>', beatIds = ['b1'], cast = [] } = {}) {
  const [first = { who: '<alias A>' }, second] = cast;
  const a = first.who, b = second?.who;
  const look = (actor, extra = {}) => ({
    ...(actor.pose ? { pose: actor.pose } : {}),
    ...(actor.face && !actor.omitFace ? { face: actor.face } : {}),
    ...extra,
  });
  const blocking = { [a]: 'left', ...(b ? { [b]: 'right' } : {}) };
  const opening = {
    _intent: 'Cảnh rộng thiết lập không khí, camera trôi chậm',
    ratio: 0.5, shot: 'wide', camera: 'drift',
    ...(b ? { on: [a, b], act: { [a]: look(first, { faceTo: b }), [b]: look(second, { faceTo: a }) } } : { on: a, act: { [a]: look(first) } }),
  };
  const laterFace = first.omitFace ? undefined : (first.faces?.[1] ?? first.face);
  const close = {
    _intent: `Cận ${a} nhấn cảm xúc ở câu then chốt`,
    ratio: 0.5, shot: 'close', camera: 'push-in', on: a,
    ...(laterFace ? { act: { [a]: { face: laterFace } } } : {}),
  };
  const beats = beatIds.length >= 2
    ? [{ ref: pick(beatIds, 0), cuts: [{ ...opening, ratio: 1 }] }, { ref: pick(beatIds, 1), cuts: [{ ...close, ratio: 1 }] }]
    : [{ ref: pick(beatIds, 0), cuts: [opening, close] }];
  return {
    version: 1, scene: sceneId, ...(planId ? { planId } : {}), ...(title ? { title } : {}),
    stage: { location, blocking },
    beats,
  };
}

/**
 * Director Tools as ready-to-copy JSON for THIS scene's real aliases (brief §2h). The static guide only lists the
 * fields; a model copies a worked line, so every tool gets one, written with names it can use as they are.
 */
export function directorToolExamples({ a = 'a', b = 'b', prop = '<đạo cụ chiêu>' } = {}) {
  const j = v => '`' + JSON.stringify(v) + '`';
  return [
    '', '## 2h. Công cụ đạo diễn: viết QUAN HỆ, engine tự tính tọa độ', '',
    'Ưu tiên các dòng dưới thay cho số `at`/`y`/`toX` tự gõ. Chép đúng dạng, đổi alias khi cần.', '',
    `- Đứng cạnh người khác: ${j({ blocking: { [b]: { near: a, gap: 'talk' } } })} — gap ${Object.keys(RELATIVE_GAPS).join('/')} (touch = chạm, túm, trao đồ; talk = đối thoại; far = cách xa). Hai người tự quay mặt vào nhau.`,
    `- Lao/đi tới một người: ${j({ move: { [a]: { to: { near: b, gap: 'touch' } } } })} — đi tới phía mình đang đến, cut sau tự nhìn ${b}.`,
    `- Chiêu/vật bay từ người này tới người kia: ${j({ props: [{ prop, from: a, toward: b }] })} — rời tay ở ngang ngực ${a}, vòng qua người đứng giữa, trúng ${b}; thêm \`result\` ${'hit|miss|dodge|blocked'}, \`size\`. KHÔNG kèm at/y/motion.`,
    `- Chỉ giữ người cần thấy trong khung: ${j({ on: [a], others: 'out' })} — người khác ra khỏi khung ở cut này, vẫn giữ chỗ cho cut sau.`,
    `- Hiệu ứng kho phát từ tay: ${j({ fx: [{ effect: '<hiệu ứng kho>', from: { who: a, point: 'hand' }, toward: b }] })}.`,
  ];
}

/** The short form of DSL_FORBIDDEN_INSTEAD, for the guide line. */
export const DSL_FORBIDDEN_SHORT = Object.freeze({ actors: 'act/move', location: 'stage.location', solo: 'on', leave: 'exit' });

/** The guide's field lines (one per level), generated from the lists above. With the recipe menu in the brief the
 *  beat line points to it instead of repeating the recipe example. */
export function dslFieldLines({ recipeMenuShown = false } = {}) {
  const recipe = recipeMenuShown ? 'recipe (xem SHOT RECIPES)' : `recipe, vd \`${JSON.stringify(recipeBeatExample())}\`; ${RECIPE_LEVEL_RULE}`;
  return [
    `- Gốc file: \`stage\` + \`beats\`. KHÔNG viết ${DSL_SCENE_SET_BY_COMPILER.join('/')}: compiler đặt từ \`stage\`.`,
    `- \`stage\`: ${STAGE_KEYS.join(', ')}; \`blocking: {alias: "<chỗ>" | {${BLOCKING_OBJECT_KEYS.join(', ')}} | {near, gap: ${Object.keys(RELATIVE_GAPS).join('|')}}}\`.`,
    `- Beat: \`cuts: [...]\` HOẶC ${recipe}.`,
    `- Cut: \`shot\` + \`on\`, và chỉ khai thay đổi: \`act: {alias: "pose / face" | {${ACT_FIELDS.join(', ')}}}\`, \`move: {alias: "<chỗ>" | {${MOVE_OBJECT_KEYS.join(', ')}}}\` (to: chỗ | {near, gap}), \`exit: {alias: "left"|"right"}\`.`,
    `- KHÔNG viết ${DSL_FORBIDDEN_FIELDS.map(f => `\`${f}\``).join('/')} trong beat hay cut (thay bằng ${DSL_FORBIDDEN_FIELDS.map(f => DSL_FORBIDDEN_SHORT[f]).join(', ')}).`,
  ];
}

// ── Values from a closed list ──
// The model writes a value the DSL knows in a slightly different spelling ("far right", "Close", "slow-drift"). What it
// means is plain, so the compiler reads it as the listed value and says so; a spelling that could be two values is an
// error that lists them all. Every place the DSL takes a value from a list is written here once.

/** The lists a DSL value comes from. Same terms as the output schema (ontology), plus the DSL's own extras. */
export function dslEnumValues(list) {
  if (list === 'side') return ['left', 'right'];
  if (list === 'shot') return [...terms('shot'), 'two-shot'];
  return terms(list);
}
/** Where the stage DSL takes a value from a list: [path, list]. `*` is each key of an alias map, `name[]` each item of
 *  an array. A path whose value is an object (camera {type}, move {to}, blocking {at}) has its own `.field` entry. */
export const DSL_ENUM_FIELDS = Object.freeze([
  ['stage.blocking.*', 'slot'], ['stage.blocking.*.at', 'slot'], ['stage.blocking.*.depth', 'depth'],
  ['stage.props.*', 'slot'], ['stage.props.*.at', 'slot'],
  ['camera', 'camera'], ['camera.type', 'camera'],
  ...['beats[]', 'beats[].cuts[]'].flatMap(at => [
    [`${at}.shot`, 'shot'], [`${at}.angle`, 'angle'], [`${at}.camera`, 'camera'], [`${at}.camera.type`, 'camera'],
  ]),
  ['beats[].cuts[].move.*', 'slot'], ['beats[].cuts[].move.*.to', 'slot'],
  ['beats[].cuts[].exit.*', 'side'],
  // a look that names no side ("rival") is left to the act check, whose message points to faceTo with the actor's own example
  ['beats[].cuts[].act.*.look', 'side', 'act'], ['beats[].cuts[].act.*.depth', 'depth'],
  ['beats[].cuts[].act.*.motion', 'motion'], ['beats[].cuts[].act.*.motion.type', 'motion'],
  ['beats[].with.exit', 'side'],
].map(Object.freeze));
/** Marks a blocking value may carry besides a slot ("under:diceTable", "behind:diceTable"); only the word is read. */
const PROP_MARK = /^\s*(under|behind)\s*:\s*(\S+)\s*$/i;
/** The marker of the error a value outside its list gets, so a repair hint can find it again. */
export const DSL_ENUM_ERROR_MARK = 'không thuộc danh sách';

/** A spelling reduced to the DSL's form: lower case, camelCase split, spaces and underscores as hyphens. */
export const dslEnumForm = value => String(value).trim().replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
  .replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
const runIn = (tokens, run) => tokens.some((_, i) => run.every((t, k) => tokens[i + k] === t));

/**
 * Read one value against its list. {value} when it is listed as written; {value, read} when its spelling differs but it
 * means exactly one listed value (same words in the DSL's form; or the words of exactly one value inside it, "slow-drift"
 * → "drift"; or the start of exactly one value, "zoom" → "zoom-punch"); {candidates} when it matches none or several.
 */
export function readDslEnum(value, values) {
  if (typeof value !== 'string') return { value };
  if (values.includes(value)) return { value };
  const form = dslEnumForm(value);
  if (values.includes(form)) return { value: form, read: true };
  const tokens = form.split('-').filter(Boolean);
  if (!tokens.length) return { candidates: [] };
  let hits = values.filter(v => { const vt = v.split('-'); return runIn(tokens, vt) || (tokens.length < vt.length && tokens.every((t, i) => vt[i] === t)); });
  // the most specific reading: "far-right-side" holds both "far-right" and "right"; it means "far-right"
  hits = hits.filter(v => !hits.some(o => o !== v && runIn(o.split('-'), v.split('-'))));
  return hits.length === 1 ? { value: hits[0], read: true } : { candidates: hits };
}

function eachAt(node, segments, path, visit) {
  if (!segments.length) return visit(node, path);
  if (!node || typeof node !== 'object' || Array.isArray(node)) return;
  const [seg, ...rest] = segments;
  if (seg === '*') {
    for (const key of Object.keys(node)) rest.length ? eachAt(node[key], rest, `${path}.${key}`, visit) : visit(node[key], `${path}.${key}`, node, key);
    return;
  }
  if (seg.endsWith('[]')) {
    const key = seg.slice(0, -2), list = node[key];
    if (Array.isArray(list)) list.forEach((item, i) => eachAt(item, rest, `${path ? `${path}.` : ''}${key}[${i}]`, visit));
    return;
  }
  if (!Object.hasOwn(node, seg)) return;
  if (!rest.length) return visit(node[seg], path ? `${path}.${seg}` : seg, node, seg);
  eachAt(node[seg], rest, path ? `${path}.${seg}` : seg, visit);
}

/**
 * Every DSL_ENUM_FIELDS value of a staged direction read against its list. Returns a copy with each plain misspelling
 * replaced by the value it means, a warning per replacement (the value as written and as read), and an error per value
 * that means none or several listed values (with the whole list). Values that are not strings are left to the shape
 * checks; blocking may also be "under:<prop>"/"behind:<prop>".
 */
export function normalizeDslEnums(direction) {
  const out = structuredClone(direction), warnings = [], errors = [];
  for (const [pattern, list, checkedBy] of DSL_ENUM_FIELDS) {
    const values = dslEnumValues(list);
    eachAt(out, pattern.split('.'), '', (value, path, parent, key) => {
      if (typeof value !== 'string' || !parent) return;
      if (list === 'slot' && pattern.startsWith('stage.blocking')) {
        const mark = PROP_MARK.exec(value);
        if (mark) {
          const fixed = `${mark[1].toLowerCase()}:${mark[2]}`;
          if (fixed !== value) { parent[key] = fixed; warnings.push(`${path}: viết "${value}", đã đọc thành "${fixed}"`); }
          return;
        }
      }
      const read = readDslEnum(value, values);
      if (read.read) { parent[key] = read.value; warnings.push(`${path}: viết "${value}", đã đọc thành "${read.value}"`); return; }
      if (read.candidates && !checkedBy) {
        const near = read.candidates.length ? ` (có thể là: ${read.candidates.join(', ')})` : '';
        errors.push(`${path}: "${value}" ${DSL_ENUM_ERROR_MARK} ${list}${near} — chọn một trong: ${values.join(', ')}`);
      }
    });
  }
  return { direction: out, warnings, errors };
}
