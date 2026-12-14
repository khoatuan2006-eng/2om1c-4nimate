// Repair guidance for structure errors: a direction that does not compose/validate/compile hides every rule check
// (C12, C2, …), so the repair has to fix the DSL first. The repair prompt carries no brief, so the allowed fields and
// values are spelled out here, taken from the compiler's own lists (they cannot drift from what the compiler accepts).
import { ACTOR_KEYS, BEAT_KEYS, CUT_KEYS } from '../scene-compiler/validate.mjs';
import { DEFAULT_STAGE, MOTION_PRESETS } from '../scene-compiler/constants.mjs';
import { ACT_FIELDS, DSL_BEAT_FIELDS, DSL_CUT_FIELDS, DSL_FORBIDDEN_FIELDS, isDslStage } from '../pipeline/direction-dsl.mjs';
import { RECIPE_KEYS, RECIPE_NAMES } from '../pipeline/shot-recipes.mjs';
import { structureGuardMessage } from '../pipeline/structured-errors.mjs';

const STRUCTURE_PATTERNS = [
  /^Kế hoạch cảnh: \[/,                         // validatePlanAll (UNKNOWN_FIELD, INVALID_VALUE, INVALID_PLAN)
  /trường lạ/,                                  // any unknown field (direction, stage, beat, cut, actor)
  /^stage[.:\s]/,
  /chưa được đạo diễn/,
  /không được tự đặt "/,
  /khai báo hai lần/,
  /không thuộc cảnh/,
  /thứ tự beat trong file đạo diễn/,
  /chưa có trong casting-lock/,
  /^biên dịch hỏng/,
  /^không dựng được kế hoạch/,
  /dàn cảnh ở stage và thay đổi bằng act/,
  /dùng stage và act\/move\/exit/,
  /^beat [\w-]+(?:\[\d+\])?\.(?:act|move|exit|on|at|with)\b/,
  /thuộc cấp beat, thay cho cuts/,               // recipe/with written inside a cut
  /^beat [\w-]+: (?:recipe|with\.|dùng recipe|[a-z_]+ cần)/, // recipe expansion
  /(?:pose|face) "[^"]*" không có ở /,           // resource check: a name the character does not have
  /đạo cụ "[^"]*" chưa có trong casting-lock/,
  /bối cảnh "[^"]*" chưa có trong casting-lock/,
];

const text = e => String(e?.message ?? e ?? '');
/** A structure error: the direction did not become a valid, compilable plan (no rule was checked yet). */
export const isStructureError = e => STRUCTURE_PATTERNS.some(re => re.test(text(e)));

const DSL_ONLY = ['act', 'move', 'exit', 'on'];

/** The act shape, with a cut built from the file's own aliases: the most common structure error in stage-DSL files. */
function actShapeLines(direction) {
  const cast = Object.keys(direction?.stage?.blocking ?? {});
  const [a = 'hero', b = 'rival'] = cast;
  const example = { _intent: 'Trung cảnh, ' + a + ' nói với ' + b, shot: 'medium', on: a, act: { [a]: { pose: '<pose của ' + a + '>', face: '<face của ' + a + '>', faceTo: b }, [b]: { faceTo: a } } };
  return [
    `- \`act\` = đối tượng {alias: giá trị}; giá trị là chuỗi "pose" / "pose / face", HOẶC đối tượng chỉ gồm ${ACT_FIELDS.join(', ')}. Hướng nhìn: \`faceTo: "<alias người khác trên sân khấu>"\` HOẶC \`look: "left"|"right"\`, không cả hai. Lời thoại thuộc \`speech\` của cut, không đặt trong act; tên pose/face lấy trong POSE_FACE_PALETTE.`,
    `- Một cut hợp lệ tối thiểu: ${JSON.stringify(example)}`,
  ].join('\n');
}
const BEAT_INDEX_RE = /^beats\[(\d+)\]/;
/** Structured errors for the prompt; a plan path `beats[N]…` also gets the direction's `ref`, the key a patch needs.
 *  A stage-DSL field in an actors[] file gets the real fix (the compiler's did-you-mean would say "action"). */
export function structureErrorsForPrompt(guardErrors, currentDirection) {
  const staged = Boolean(currentDirection && isDslStage(currentDirection));
  return (guardErrors ?? []).map(e => {
    let s = structureGuardMessage(e);
    if (!s || typeof s !== 'object') return s;
    const m = typeof s.path === 'string' ? BEAT_INDEX_RE.exec(s.path) : null;
    const ref = m ? currentDirection?.beats?.[Number(m[1])]?.ref : undefined;
    if (ref && !s.ref) s = { ...s, ref };
    const field = s.code === 'UNKNOWN_FIELD' ? /trường lạ: ([\w.-]+)/.exec(String(s.message ?? ''))?.[1] : null;
    if (field && DSL_ONLY.includes(field) && !staged) s = { ...s, message: String(s.message).replace(/ \(ý bạn là [^)]*\)/, ''), fix: `bỏ "${field}" ("remove":["${field}"]) và viết thay đổi vào actors[] của beat/cut đó (pose, face, faceTo, motion, at)` };
    return s;
  });
}

const unknownFields = errors => errors.map(text).flatMap(m => [...m.matchAll(/trường lạ: ([\w.-]+)/g)].map(x => x[1]));

const NOT_AUTHORED = new Set(['id', 'quote', 'frames']);
/**
 * Where each field may go, straight from the compiler's own lists (validate.mjs, direction-dsl.mjs, shot-recipes.mjs),
 * so the reminder cannot drift from what the compiler accepts. `recipe` is a beat-level alternative to `cuts`.
 */
export function dslFieldLists(staged) {
  const forbidden = new Set(staged ? DSL_FORBIDDEN_FIELDS : []);
  const beat = staged
    ? ['_intent', ...DSL_BEAT_FIELDS, ...BEAT_KEYS.filter(k => !NOT_AUTHORED.has(k) && !forbidden.has(k) && !DSL_BEAT_FIELDS.includes(k))]
    : ['ref', '_intent', ...BEAT_KEYS.filter(k => !NOT_AUTHORED.has(k))];
  const cut = ['_intent', ...(staged ? DSL_CUT_FIELDS : []), ...CUT_KEYS.filter(k => !forbidden.has(k))];
  return { beat: [...new Set(beat)], recipe: [...RECIPE_KEYS], cut: [...new Set(cut)], actor: staged ? [] : [...ACTOR_KEYS], act: staged ? [...ACT_FIELDS] : [] };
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
      ? '- File dùng KIỂU SÂN KHẤU: `stage: {location, blocking: {alias: "left"}}`, mỗi beat có `cuts: [...]` HOẶC một recipe; mỗi cut chọn `shot` + `on`, đổi diễn viên bằng `act: {alias: {' + ACT_FIELDS.join(', ') + '}}`, `move: {alias: "right"}`, `exit: {alias: "left"}`. KHÔNG dùng ' + DSL_FORBIDDEN_FIELDS.map(k => '`' + k + '`').join('/') + ' trong beat hay cut.\n' + actShapeLines(currentDirection)
      : '- File dùng KIỂU actors[]: mỗi beat (hoặc từng phần tử `cuts[]`) có `actors: [{who, at, pose, face, faceTo, motion, …}]`. `act`/`move`/`exit`/`on` chỉ thuộc kiểu sân khấu (`stage.blocking`), ở đây phải viết thành trường của `actors[]` (vd `faceTo`, `pose`, `motion`).',
    `- Trường của beat: ${f.beat.join(', ')}.`,
    `- Recipe (${f.recipe.join(', ')}) chỉ đặt ở CẤP BEAT, thay cho \`cuts\` của beat đó, KHÔNG BAO GIỜ trong một cut: {"ref":"b2","recipe":"<${RECIPE_NAMES.slice(0, 3).join('|')}|…>","with":{…},"_intent":"…"}. Đổi một beat có cuts sang recipe: patch {"ref":"b2","set":{"recipe":"…","with":{…}},"remove":["cuts"]}.`,
    `- Trường của cut: ${f.cut.join(', ')}.`,
    ...(staged ? [] : [`- Trường của actor: ${f.actor.join(', ')}.`]),
    `- Giá trị: shot = ${Object.keys(DEFAULT_STAGE.shots).join('/')}${staged ? '/two-shot' : ''}; look = left/right (nhìn một người thì dùng faceTo: "<alias>"); motion = ${MOTION_PRESETS.join('/')}.`,
    '- Mã lỗi: UNKNOWN_FIELD → bỏ trường đó bằng "remove":["<trường>"] hoặc đổi theo fix; INVALID_VALUE → chọn đúng một giá trị trong danh sách; `ref` đi kèm lỗi "Kế hoạch cảnh" là beat cần patch.',
    '- Beat bị thiếu hoặc sai thứ tự không vá được bằng patches: gửi `sceneSet.beats` là CẢ mảng beats đầy đủ, đúng thứ tự truyện.',
    '- Tài nguyên không có (pose/face/đạo cụ/bối cảnh): chỉ dùng tên trong danh sách "có:" của lỗi hoặc POSE_FACE_PALETTE, không tự đặt tên. Cách vá: `actors` sửa bằng set CẢ mảng actors; đạo cụ của cut bằng set cả mảng `props` (hoặc "remove":["props"]); đạo cụ sân khấu bỏ bằng {"sceneSet":{"stage":{"props":{"<alias>":null}}}} (null là xóa); `act` của cut bằng set cả `act`.',
  ];
  const misplaced = unknownFields(structural).filter(f => DSL_ONLY.includes(f));
  if (misplaced.length && !staged) lines.push(`- ${[...new Set(misplaced)].map(f => `"${f}"`).join(', ')} báo "trường lạ" vì file không khai \`stage.blocking\`; đừng đổi thành "action" (trường đó không dàn diễn viên).`);
  return lines.join('\n');
}
