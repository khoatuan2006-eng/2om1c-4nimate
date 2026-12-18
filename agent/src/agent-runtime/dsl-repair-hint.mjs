// Repair guidance for structure errors: a direction that does not compose/validate/compile hides every rule check
// (C12, C2, …), so the repair has to fix the DSL first. The repair prompt carries no brief, so the allowed fields and
// values are spelled out here, taken from the compiler's own lists (they cannot drift from what the compiler accepts).
import {
  ACTOR_KEYS,
  BEAT_KEYS,
  CUT_KEYS,
  PLAN_KEYS,
  misplacedFieldLevel,
} from '../../../studio/src/scene-compiler/plan-fields.mjs';
import { DEFAULT_STAGE, MOTION_PRESETS } from '../../../studio/src/scene-compiler/constants.mjs';
import { isDslStage } from '../pipeline/direction-dsl.mjs';
import {
  ACT_FIELDS,
  DSL_BEAT_KEYS,
  DSL_CUT_FIELDS,
  DSL_CUT_KEYS,
  DSL_SCENE_FIELDS,
  DSL_FORBIDDEN_FIELDS,
  DSL_FORBIDDEN_INSTEAD,
  FORBIDDEN_FIELD_MARK,
  RECIPE_KEYS,
  RECIPE_LEVEL_RULE,
  RECIPE_MISPLACED_MARK,
  dslCutExample,
  recipeBeatExample,
} from '../pipeline/dsl-spec.mjs';
import { RECIPE_NAMES } from '../pipeline/shot-recipes.mjs';
import { structureGuardMessage } from '../pipeline/structured-errors.mjs';

const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const STRUCTURE_PATTERNS = [
  /^Kế hoạch cảnh: \[/, // validatePlanAll (UNKNOWN_FIELD, INVALID_VALUE, INVALID_PLAN)
  /trường lạ/, // any unknown field (direction, stage, beat, cut, actor)
  /^stage[.:\s]/,
  /chưa được đạo diễn/,
  /không được tự đặt "/,
  /khai báo hai lần/,
  /không thuộc cảnh/,
  /thứ tự beat trong file đạo diễn/,
  /chưa có trong casting-lock/,
  /^biên dịch hỏng/,
  /^không dựng được kế hoạch/,
  new RegExp(escapeRe(FORBIDDEN_FIELD_MARK)), // actors/location/solo/leave in a staged beat or cut
  /^beat [\w-]+(?:\[\d+\])?\.(?:act|move|exit|on|at|with)\b/,
  new RegExp(escapeRe(RECIPE_MISPLACED_MARK)), // recipe/with written inside a cut
  /^beat [\w-]+: (?:recipe|with\.|dùng recipe|[a-z_]+ cần)/, // recipe expansion
  /(?:pose|face) "[^"]*" không có ở /, // resource check: a name the character does not have
  /đạo cụ "[^"]*" chưa có trong casting-lock/,
  /bối cảnh "[^"]*" chưa có trong casting-lock/,
];

const text = (e) => String(e?.message ?? e ?? '');
/** A structure error: the direction did not become a valid, compilable plan (no rule was checked yet). */
export const isStructureError = (e) => STRUCTURE_PATTERNS.some((re) => re.test(text(e)));

const DSL_ONLY = DSL_CUT_FIELDS; // fields only a staged cut has (on, act, move, exit, at)

/** The act shape, with a cut built from the file's own aliases: the most common structure error in stage-DSL files. */
function actShapeLines(direction) {
  const cast = Object.keys(direction?.stage?.blocking ?? {});
  const [a = '<alias A>', b = '<alias B>'] = cast;
  const example = dslCutExample({ a, b });
  return [
    `- \`act\` = đối tượng {alias: giá trị}; giá trị là chuỗi "pose" / "pose / face", HOẶC đối tượng chỉ gồm ${ACT_FIELDS.join(', ')}. Hướng nhìn: \`faceTo: "<alias người khác trên sân khấu>"\` HOẶC \`look: "left"|"right"\`, không cả hai. Lời thoại thuộc \`speech\` của cut, không đặt trong act; tên pose/face lấy trong POSE_FACE_PALETTE.`,
    `- Một cut hợp lệ tối thiểu: ${JSON.stringify(example)}`,
  ].join('\n');
}
// ── where an error lives in the JSON the model wrote (never in the compiled plan, whose cuts a recipe may have made) ──
const PLAN_PATH_RE = /^beats\[(\d+)\](?:\.cuts\[(\d+)\])?(?:\.([\w-]+))?/;
const GUARD_PATH_RE = /^beat ([\w-]+)(?:\[(\d+)\])?/;
const NESTED_UNKNOWN_RE = /^(?:beat|cut) [\w-]+(?:\.cuts\[\d+\])?\.([\w-]+) có trường lạ: ([\w-]+)/;
const PLAN_FIELD_RE = /^(?:beat|cut) [\w-]+(?:\.cuts\[\d+\])?: ([\w-]+)\b/;
const DID_YOU_MEAN_RE = / \(ý bạn là "[^"]*"\?\)/;
/** Scene flags: fields that only exist once, at the root of the direction (never in a beat or a cut). */
export const SCENE_ONLY_FIELDS = Object.freeze(
  PLAN_KEYS.filter(
    (k) => !BEAT_KEYS.includes(k) && !CUT_KEYS.includes(k) && !['version', 'id', 'beats'].includes(k),
  ),
);
const has = (o, k) => Boolean(o) && typeof o === 'object' && !Array.isArray(o) && Object.hasOwn(o, k);
const json = (v) => JSON.stringify(v);
const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const deepEqual = (a, b) =>
  json(a) === json(b) ||
  (isPlainObject(a) &&
    isPlainObject(b) &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((k) => deepEqual(a[k], b[k])));
const isRecipeBeat = (beat) => typeof beat?.recipe === 'string' && !Array.isArray(beat?.cuts);
const knownElsewhere = (field) =>
  SCENE_ONLY_FIELDS.includes(field) ||
  BEAT_KEYS.includes(field) ||
  CUT_KEYS.includes(field) ||
  RECIPE_KEYS.includes(field) ||
  DSL_CUT_FIELDS.includes(field);

/**
 * Locate an error in the authored JSON: {ref, cutIndex?, level, source?}. level is 'beat', 'cut' (a cut that exists in the
 * JSON, cutIndex may be 0), 'recipe-cut' (a cut the recipe generated: there is no such cut to patch) or null (unknown).
 * A plan index is only trusted when the JSON beat has that cut and the field is in it.
 */
export function locateInDirection(s, direction) {
  const beats = Array.isArray(direction?.beats) ? direction.beats : [];
  const path = typeof s?.path === 'string' ? s.path : '';
  const plan = PLAN_PATH_RE.exec(path),
    guard = plan ? null : GUARD_PATH_RE.exec(path);
  if (!plan && !guard) return null;
  const named = /(?:^|\s)beat ([\w-]+)/.exec(String(s.message ?? ''))?.[1];
  const ref = guard ? guard[1] : beats.some((b) => b?.ref === named) ? named : beats[Number(plan[1])]?.ref;
  const beat = beats.find((b) => b?.ref === ref);
  if (!beat) return ref ? { ref, level: null } : null;
  const cutAt = plan ? plan[2] : guard[2];
  const nested = NESTED_UNKNOWN_RE.exec(String(s.message ?? ''));
  const planField = PLAN_FIELD_RE.exec(String(s.message ?? ''))?.[1];
  const field = nested
    ? nested[1]
    : (s.field ??
      (s.code === 'UNKNOWN_FIELD'
        ? /trường lạ: ([\w-]+)/.exec(String(s.message ?? ''))?.[1]
        : (plan?.[3] ??
          (BEAT_KEYS.includes(planField) || CUT_KEYS.includes(planField) ? planField : undefined))));
  const cuts = Array.isArray(beat.cuts) ? beat.cuts : null;
  if (isRecipeBeat(beat)) {
    if (cutAt === undefined && (!field || has(beat, field))) return { ref, level: 'beat', field };
    const source = field && has(beat.set, field) ? 'set' : field && has(beat, field) ? 'beat' : 'recipe';
    return {
      ref,
      level: cutAt === undefined ? 'beat' : 'recipe-cut',
      field,
      source,
      recipe: beat.recipe,
      ...(nested ? { inner: nested[2] } : {}),
    };
  }
  if (cutAt !== undefined && cuts?.[Number(cutAt)] && (!field || has(cuts[Number(cutAt)], field)))
    return { ref, cutIndex: Number(cutAt), level: 'cut', field };
  if (field && has(beat, field)) return { ref, level: 'beat', field };
  if (field && cuts) {
    const holders = cuts.map((c, i) => (has(c, field) ? i : -1)).filter((i) => i >= 0);
    if (holders.length === 1) return { ref, cutIndex: holders[0], level: 'cut', field };
  }
  return { ref, level: cutAt === undefined || !cuts ? 'beat' : null, field };
}

const target = (loc) => (loc.level === 'cut' ? { ref: loc.ref, cutIndex: loc.cutIndex } : { ref: loc.ref });
const where = (loc) => (loc.level === 'cut' ? `cut ${loc.ref}[${loc.cutIndex}]` : `beat ${loc.ref}`);
const nodeOf = (direction, loc) => {
  const b = direction?.beats?.find((x) => x?.ref === loc.ref);
  return loc.level === 'cut' ? b?.cuts?.[loc.cutIndex] : b;
};

/** What a nested `stage` holds beyond the root stage (staged files) or the actors of the same beat/cut (actors[] files). */
export function nestedStageExtra(nested, direction, container) {
  if (!isPlainObject(nested)) return ['stage không phải object'];
  const root = isPlainObject(direction?.stage) ? direction.stage : null;
  const extra = [];
  for (const [k, v] of Object.entries(nested)) {
    if (k === 'location') {
      const here = root?.location ?? direction?.location ?? container?.location;
      if (!deepEqual(v, here))
        extra.push(
          `location "${typeof v === 'string' ? v : json(v)}" khác bối cảnh của cảnh${here ? ` ("${typeof here === 'string' ? here : json(here)}")` : ''}`,
        );
    } else if (k === 'blocking' || k === 'props') {
      if (!isPlainObject(v)) {
        extra.push(`${k} không phải object`);
        continue;
      }
      for (const [alias, spot] of Object.entries(v)) {
        if (root && isPlainObject(root[k]) && has(root[k], alias)) {
          if (!deepEqual(root[k][alias], spot))
            extra.push(`${k}.${alias} = ${json(spot)} khác stage gốc (${json(root[k][alias])})`);
          continue;
        }
        if (!root && k === 'blocking') {
          const a = (container?.actors ?? []).find((x) => x?.who === alias);
          if (a && deepEqual(a.at, spot)) continue;
          extra.push(
            a
              ? `blocking.${alias} = ${json(spot)} khác at của ${alias} (${json(a.at)})`
              : `blocking.${alias} không có trong actors`,
          );
          continue;
        }
        extra.push(`${k}.${alias} chưa có ở stage gốc`);
      }
    } else extra.push(`trường "${k}"`);
  }
  return extra;
}

/** The repair for a `stage` written inside a beat or cut: drop it when it repeats what is set, else say where each part goes. */
function nestedStageFix(direction, loc) {
  const node = nodeOf(direction, loc);
  const extra = nestedStageExtra(node?.stage, direction, node);
  const drop = { ...target(loc), remove: ['stage'] };
  if (!extra.length)
    return { fix: `"stage" trong ${where(loc)} chỉ lặp lại bố trí đã có: bỏ nó`, patch: drop };
  const staged = isDslStage(direction ?? {});
  const how = staged
    ? 'stage chỉ khai một lần ở gốc; đổi chỗ trong một cut bằng move: {alias: "<chỗ>"}, đổi bố trí ban đầu bằng {"sceneSet":{"stage":{"blocking":{…}}}}'
    : 'actors[] file: đổi chỗ bằng "at" trong actors của beat/cut đó; bối cảnh khai ở "location"';
  return {
    fix: `"stage" trong ${where(loc)} có thông tin riêng (${extra.join('; ')}), xóa thẳng sẽ mất nó: ${how}, rồi bỏ "stage" ở đây (${json(drop)})`,
    patch: null,
  };
}

/** Recipe and cuts are two ways to write one beat: keep one, drop the other's fields (only those the beat has). */
function recipeOrCutsOptions(beat, ref) {
  const recipeFields = RECIPE_KEYS.filter((k) => has(beat, k));
  return [
    { keep: 'recipe', patch: { ref, remove: ['cuts'] } },
    { keep: 'cuts', patch: { ref, remove: recipeFields.length ? recipeFields : ['recipe'] } },
  ];
}

const SCENE_FLAGS = SCENE_ONLY_FIELDS.filter((k) => /Stage|Camera|Continuity/.test(k)); // persistStage, lockedStage, flatCamera, stageContinuity
const SCENE_FLAG_RE = new RegExp(`\\b(${SCENE_FLAGS.join('|')})\\b`);

/** Structured errors for the prompt, each placed in the JSON the model wrote: `ref` always, `cutIndex` only for a cut that
 *  exists in the JSON (0 included), never for a cut a recipe generated; a misplaced field gets no did-you-mean. */
export function structureErrorsForPrompt(guardErrors, currentDirection) {
  const staged = Boolean(currentDirection && isDslStage(currentDirection));
  const seen = new Set();
  return (guardErrors ?? [])
    .map((e) => {
      let s = structureGuardMessage(e);
      if (!s || typeof s !== 'object') return s;
      s = { ...s };
      delete s.cutIndex;
      const loc = currentDirection ? locateInDirection(s, currentDirection) : null;
      if (loc?.ref) s.ref = loc.ref;
      if (loc?.level) s.level = loc.level;
      if (loc?.level === 'cut') s.cutIndex = loc.cutIndex;
      const field =
        s.code === 'UNKNOWN_FIELD'
          ? (s.field ?? /trường lạ: ([\w-]+)/.exec(String(s.message ?? ''))?.[1])
          : null;
      const nested = NESTED_UNKNOWN_RE.exec(String(s.message ?? ''));
      if (field && DSL_ONLY.includes(field) && !staged && !nested) {
        s.message = String(s.message).replace(DID_YOU_MEAN_RE, '');
        s.fix = `bỏ "${field}" ("remove":["${field}"]) và viết thay đổi vào actors[] của beat/cut đó (pose, face, faceTo, motion, at)`;
      } else if (field && nested && (BEAT_KEYS.includes(field) || CUT_KEYS.includes(field))) {
        // e.g. camera.shot: shot is the shot size of a beat/cut, camera only takes a camera move
        s.message = String(s.message).replace(DID_YOU_MEAN_RE, '');
        s.fix = `"${field}" là trường của beat/cut, không đặt trong "${nested[1]}" (${nested[1]} chỉ nhận cấu hình của chính nó): bỏ "${field}" khỏi "${nested[1]}"`;
      } else if (
        field &&
        !nested &&
        (knownElsewhere(field) || misplacedFieldLevel(field, loc?.level === 'cut' ? 'cut' : 'beat'))
      ) {
        s.message = String(s.message).replace(DID_YOU_MEAN_RE, '');
        if (loc?.level === 'beat' || loc?.level === 'cut') {
          if (field === 'stage') Object.assign(s, nestedStageFix(currentDirection, loc));
          else {
            const sceneFlag = SCENE_ONLY_FIELDS.includes(field);
            s.patch = { ...target(loc), remove: [field] };
            s.fix = `bỏ "${field}" khỏi ${where(loc)} (${json(s.patch)})${sceneFlag ? `; "${field}" là cờ cấp cảnh, nếu cần thì đặt ở gốc bằng {"sceneSet":{"${field}":…}}, không trong beat hay cut` : ''}`;
          }
        }
      }
      if (loc?.level === 'recipe-cut') {
        const beat = currentDirection.beats.find((b) => b?.ref === loc.ref);
        const lead = `cut này do recipe "${loc.recipe}" của beat ${loc.ref} tự sinh, không có trong JSON: đừng gửi cutIndex, vá beat ${loc.ref}`;
        if (loc.source === 'set' && loc.field) {
          // a bad key inside an object of set (camera.shot) drops that key only; anything else drops the field
          const inner =
            loc.inner && isPlainObject(beat.set[loc.field])
              ? Object.fromEntries(Object.entries(beat.set[loc.field]).filter(([k]) => k !== loc.inner))
              : null;
          const rest = Object.fromEntries(
            Object.entries(beat.set).flatMap(([k, v]) =>
              k !== loc.field ? [[k, v]] : inner && Object.keys(inner).length ? [[k, inner]] : [],
            ),
          );
          s.patch = Object.keys(rest).length
            ? { ref: loc.ref, set: { set: rest } }
            : { ref: loc.ref, remove: ['set'] };
          s.fix = `${lead}: "${loc.field}" đến từ "set" của beat (áp vào mọi cut recipe sinh ra); ${inner ? `bỏ "${loc.inner}" khỏi set.${loc.field}` : 'bỏ nó khỏi set'} (${json(s.patch)})${s.fix ? `. Lỗi gốc: ${s.fix}` : ''}`;
        } else if (loc.source === 'beat' && loc.field) {
          s.patch = { ref: loc.ref, remove: [loc.field] };
          s.fix = `${lead}: bỏ "${loc.field}" ở beat (${json(s.patch)})`;
        } else {
          s.fix = `${lead}: đổi "with"/"recipe", hoặc bỏ recipe và tự viết "cuts" (${json(recipeOrCutsOptions(beat, loc.ref)[1].patch)} rồi set "cuts")`;
        }
      }
      if (/dùng recipe thì không tự viết cuts/.test(String(s.message ?? '')) && loc?.ref) {
        const beat = currentDirection.beats.find((b) => b?.ref === loc.ref);
        s.level = 'beat';
        delete s.cutIndex;
        s.options = recipeOrCutsOptions(beat, loc.ref);
        s.fix = `recipe và cuts là hai cách viết thay thế nhau cho một beat, chọn một: giữ recipe thì ${json(s.options[0].patch)}; giữ cuts tự viết (vd chia đoạn dài thành nhiều cut) thì ${json(s.options[1].patch)}`;
      }
      // a rule finding that suggests a scene flag (persistStage…) means the root of the direction, never a cut
      if (s.fix && !s.patch && SCENE_FLAG_RE.test(String(s.fix)) && !/sceneSet/.test(String(s.fix))) {
        const flag = SCENE_FLAG_RE.exec(String(s.fix))[1];
        s.fix = `${s.fix} ("${flag}" là cờ cấp cảnh: {"sceneSet":{"${flag}":…}}, không đặt trong beat hay cut)`;
      }
      return s;
    })
    .filter((s) => {
      // the same fault in every cut a recipe generated is one fix on the beat
      if (s?.level !== 'recipe-cut') return true;
      const key = json([s.code, s.ref, s.fix, String(s.message ?? '').replace(/cuts\[\d+\]/g, 'cuts[]')]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

const unknownFields = (errors) =>
  errors.map(text).flatMap((m) => [...m.matchAll(/trường lạ: ([\w.-]+)/g)].map((x) => x[1]));

const NOT_AUTHORED = new Set(['id', 'quote', 'frames']);
/**
 * Where each field may go, straight from the compiler's own lists (validate.mjs, direction-dsl.mjs, shot-recipes.mjs),
 * so the reminder cannot drift from what the compiler accepts. `recipe` is a beat-level alternative to `cuts`.
 */
export function dslFieldLists(staged) {
  // staged: the spec's own lists (the same the output schema is built from)
  if (staged)
    return {
      beat: [...DSL_BEAT_KEYS],
      recipe: [...RECIPE_KEYS],
      cut: [...DSL_CUT_KEYS],
      actor: [],
      act: [...ACT_FIELDS],
    };
  const beat = ['ref', '_intent', ...BEAT_KEYS.filter((k) => !NOT_AUTHORED.has(k))];
  const cut = ['_intent', ...CUT_KEYS];
  return {
    beat: [...new Set(beat)],
    recipe: [...RECIPE_KEYS],
    cut: [...new Set(cut)],
    actor: [...ACTOR_KEYS],
    act: [],
  };
}

/** The DSL reminder for a repair round with structure errors, or null when every error is a rule check. */
export function dslStructureHint(guardErrors, currentDirection) {
  const structural = (guardErrors ?? []).filter(isStructureError);
  if (!structural.length) return null;
  const staged = currentDirection && isDslStage(currentDirection);
  const f = dslFieldLists(Boolean(staged));
  const lines = [
    `DSL_STRUCTURE (${structural.length} lỗi cấu trúc: cảnh CHƯA biên dịch được nên các luật khác như C12, C2 chưa được kiểm; sửa hết các lỗi này trước, mỗi lỗi một patch, đừng đổi chỗ đang đúng):`,
    staged
      ? '- File dùng KIỂU SÂN KHẤU: `stage: {location, blocking: {alias: "left"}}`, mỗi beat có `cuts: [...]` HOẶC một recipe; mỗi cut chọn `shot` + `on`, đổi diễn viên bằng `act: {alias: {' +
        ACT_FIELDS.join(', ') +
        '}}`, `move: {alias: "right"}`, `exit: {alias: "left"}`. KHÔNG dùng ' +
        DSL_FORBIDDEN_FIELDS.map((k) => '`' + k + '` (thay bằng ' + DSL_FORBIDDEN_INSTEAD[k] + ')').join(
          ', ',
        ) +
        ' trong beat hay cut.\n' +
        actShapeLines(currentDirection)
      : '- File dùng KIỂU actors[]: mỗi beat (hoặc từng phần tử `cuts[]`) có `actors: [{who, at, pose, face, faceTo, motion, …}]`. `act`/`move`/`exit`/`on` chỉ thuộc kiểu sân khấu (`stage.blocking`), ở đây phải viết thành trường của `actors[]` (vd `faceTo`, `pose`, `motion`).',
    `- Trường của beat: ${f.beat.join(', ')}.`,
    `- Recipe (${f.recipe.join(', ')}) chỉ ở CẤP BEAT (${RECIPE_LEVEL_RULE}): ${JSON.stringify(recipeBeatExample('b2', `<${RECIPE_NAMES.slice(0, 3).join('|')}|…>`, { '<vai>': '<alias>' }))}. recipe và cuts thay thế nhau, không để cả hai: sang recipe thì {"ref":"b2","set":{"recipe":"…","with":{…}},"remove":["cuts"]} (giữ ref, _intent, speech); sang cuts tự viết (vd chia đoạn dài) thì {"ref":"b2","set":{"cuts":[…]},"remove":["recipe","with"]} (bỏ cả poses/ratios/set nếu có).`,
    `- Cấp của trường: cờ cấp cảnh (${(staged ? DSL_SCENE_FIELDS.filter((k) => !['version', 'scene', 'planId', '_understanding', 'beats'].includes(k)) : SCENE_ONLY_FIELDS).join(', ')}) chỉ ở gốc direction, sửa bằng "sceneSet", không bao giờ trong beat hay cut. Lỗi có "cutIndex" là cut có thật trong JSON (kể cả 0): patch kèm đúng cutIndex đó; lỗi không có cutIndex (kể cả cut do recipe tự sinh) thì patch beat bằng "ref", không tự thêm cutIndex.`,
    `- Trường của cut: ${f.cut.join(', ')}.`,
    ...(staged ? [] : [`- Trường của actor: ${f.actor.join(', ')}.`]),
    `- Giá trị: shot = ${Object.keys(DEFAULT_STAGE.shots).join('/')}${staged ? '/two-shot' : ''}; look = left/right (nhìn một người thì dùng faceTo: "<alias>"); motion = ${MOTION_PRESETS.join('/')}.`,
    '- Mã lỗi: UNKNOWN_FIELD → bỏ trường đó bằng "remove":["<trường>"] hoặc đổi theo fix; INVALID_VALUE → chọn đúng một giá trị trong danh sách; `ref` đi kèm lỗi "Kế hoạch cảnh" là beat cần patch.',
    '- Beat bị thiếu hoặc sai thứ tự không vá được bằng patches: gửi `sceneSet.beats` là CẢ mảng beats đầy đủ, đúng thứ tự truyện.',
    `- Tài nguyên không có (pose/face/đạo cụ/bối cảnh): chỉ dùng tên trong danh sách "có:" của lỗi hoặc POSE_FACE_PALETTE, không tự đặt tên. Cách vá: ${staged ? '`act` của cut bằng set cả `act`' : '`actors` sửa bằng set CẢ mảng actors'}; đạo cụ của cut bằng set cả mảng \`props\` (hoặc "remove":["props"]); đạo cụ sân khấu bỏ bằng {"sceneSet":{"stage":{"props":{"<alias>":null}}}} (null là xóa).`,
  ];
  const misplaced = unknownFields(structural).filter((f) => DSL_ONLY.includes(f));
  if (misplaced.length && !staged)
    lines.push(
      `- ${[...new Set(misplaced)].map((f) => `"${f}"`).join(', ')} báo "trường lạ" vì file không khai \`stage.blocking\`; đừng đổi thành "action" (trường đó không dàn diễn viên).`,
    );
  return lines.join('\n');
}
