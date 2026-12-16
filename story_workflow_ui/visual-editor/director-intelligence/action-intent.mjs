// Action Intent: what the story asks each character to do, beat by beat, in a closed vocabulary.
//
// The vocabulary is small on purpose: each action names something the coverage step knows how to look for in a
// direction (a move, a contact, a pose, a prop changing hands, a face, a line). Verbs that the picture does not need to
// show ("thought", "decided") are not actions; the extractor leaves them out or marks them optional.
//
// Extraction is a model's job, not a regex's: extractIntents() builds a short instruction plus a JSON schema, calls an
// injected `model` function, and validates the answer (every evidenceQuote must be a verbatim substring of the beat).
// Offline (tests, bench) the intents come from labeled fixtures; no paid API is ever called by this folder.
import { INTENT_MODES, IMPORTANCE, SCHEMA_VERSION, validateIntentDocument, isRecord } from './contracts.mjs';
import { EMOTIONS } from './capabilities.mjs';

/**
 * The action vocabulary. kind = the spec's group; needsTarget = the action is about another character;
 * contact = the bodies must touch; fields = extra fields the action uses.
 */
export const ACTIONS = Object.freeze({
  // movement
  approach: { kind: 'movement', needsTarget: true, hint: 'đi/bước tới gần một người' },
  retreat: { kind: 'movement', hint: 'lùi ra, rời khỏi người khác, quay về chỗ cũ (target = người bị rời xa, nếu có)' },
  enter: { kind: 'movement', hint: 'bước vào khung/cảnh' },
  exit: { kind: 'movement', hint: 'rời khỏi khung/cảnh' },
  // interaction (body to body)
  grab: { kind: 'interaction', needsTarget: true, contact: true, fields: ['targetPart'], hint: 'túm, nắm, giữ người khác (targetPart: collar, arm, hand, shoulder…)' },
  release: { kind: 'interaction', needsTarget: true, hint: 'buông người đang bị nắm' },
  push: { kind: 'interaction', needsTarget: true, contact: true, hint: 'đẩy người khác' },
  pull: { kind: 'interaction', needsTarget: true, contact: true, hint: 'kéo người khác' },
  hit: { kind: 'interaction', needsTarget: true, contact: true, hint: 'đánh, đấm, đá trúng người khác' },
  // object
  give: { kind: 'object', needsTarget: true, fields: ['object', 'objectProp'], hint: 'đưa/trao vật cho người khác' },
  hold: { kind: 'object', fields: ['object', 'objectProp'], hint: 'cầm, mang một vật' },
  use: { kind: 'object', fields: ['object', 'objectProp'], hint: 'dùng một vật (lau bằng khăn, uống chén rượu…)' },
  // expression / attention / reaction
  expression: { kind: 'expression', fields: ['emotion'], hint: 'nét mặt/cảm xúc phải thấy được (emotion trong danh sách)' },
  look_at: { kind: 'attention', needsTarget: true, hint: 'nhìn chằm chằm, quay sang nhìn người khác' },
  reaction: { kind: 'reaction', fields: ['emotion'], hint: 'phản ứng bằng cơ thể/nét mặt trước điều vừa xảy ra (giật mình, né, gật…)' },
  // state change (of the body or what it wears)
  remove_garment: { kind: 'state', fields: ['object', 'garmentProp'], hint: 'cởi/bỏ áo, mũ, áo tơi…' },
  put_on: { kind: 'state', fields: ['object', 'garmentProp'], hint: 'mặc/đội/đeo vào' },
  unzip: { kind: 'state', fields: ['object'], hint: 'kéo khóa/mở áo để lộ bên trong' },
  sit: { kind: 'state', hint: 'ngồi xuống' },
  stand_up: { kind: 'state', hint: 'đứng dậy' },
  kneel: { kind: 'state', hint: 'quỳ' },
  // dialogue / effect
  speak: { kind: 'dialogue', hint: 'nói lời thoại trong ngoặc kép của beat' },
  effect: { kind: 'effect', fields: ['effect'], hint: 'hiệu ứng thấy được (nổ, khói, mưa…)' },
});
export const ACTION_NAMES = Object.freeze(Object.keys(ACTIONS));

export const kindOf = action => ACTIONS[action]?.kind ?? null;
export const needsContact = intent => intent.requiresContact ?? Boolean(ACTIONS[intent.action]?.contact);

/** JSON schema of the model's answer (draft 2020-12 subset; a structured-output provider can take it as is). */
export function intentJsonSchema({ cast = [], props = [] } = {}) {
  const castEnum = cast.length ? { enum: cast } : { type: 'string' };
  return {
    type: 'object', additionalProperties: false, required: ['beats'],
    properties: {
      beats: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false, required: ['beatId', 'intents'],
          properties: {
            beatId: { type: 'string' },
            intents: {
              type: 'array',
              items: {
                type: 'object', additionalProperties: false,
                required: ['id', 'actor', 'action', 'importance', 'mode', 'evidenceQuote'],
                properties: {
                  id: { type: 'string' }, actor: castEnum, action: { enum: ACTION_NAMES },
                  target: castEnum, targetPart: { type: 'string' }, object: { type: 'string' },
                  objectProp: props.length ? { enum: props } : { type: 'string' },
                  garmentProp: props.length ? { enum: props } : { type: 'string' },
                  emotion: { enum: EMOTIONS }, importance: { enum: IMPORTANCE }, mode: { enum: INTENT_MODES },
                  requiresContact: { type: 'boolean' }, after: { type: 'string' }, evidenceQuote: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
  };
}

/** The short instruction for the extractor model (Vietnamese, like the rest of the director prompts). */
export function intentInstructions({ cast = {}, props = {} } = {}) {
  const castLine = Object.entries(cast).map(([alias, name]) => `${alias} = ${name}`).join('; ');
  const propLine = Object.entries(props).map(([id, name]) => `${id} = ${name}`).join('; ');
  return [
    'Đọc từng beat và liệt kê những hành động mà HÌNH phải cho thấy. Trả JSON đúng schema.',
    `Nhân vật (dùng alias): ${castLine || '(không có)'}.`,
    propLine ? `Đạo cụ có sẵn (objectProp/garmentProp chỉ dùng id này, vật không có trong danh sách thì chỉ ghi object): ${propLine}.` : '',
    `action thuộc: ${ACTION_NAMES.map(a => `${a} (${ACTIONS[a].hint})`).join('; ')}.`,
    'mode: actual nếu việc xảy ra trong cảnh; figurative nếu là ẩn dụ; flashback nếu là hồi tưởng; hypothetical nếu là giả định hay câu hỏi tu từ; future nếu là hứa hẹn/kế hoạch; reported nếu chỉ được kể lại; internal nếu là suy nghĩ trong đầu.',
    'importance: required nếu thiếu nó người xem không hiểu chuyện; optional nếu chỉ làm cảnh sinh động. Không phải động từ nào cũng là hành động bắt buộc.',
    'after: id hành động phải xảy ra trước (ví dụ túm cổ áo sau khi bước tới). requiresContact: true nếu hai cơ thể phải chạm nhau.',
    'evidenceQuote: chép NGUYÊN VĂN đoạn ngắn trong beat làm bằng chứng. Không bịa hành động không có trong truyện.',
    'Lời thoại trong ngoặc kép là action speak của người nói.',
  ].filter(Boolean).join('\n');
}

/**
 * Extract intents with an injected model. `model({instructions, schema, input})` returns the parsed JSON or a JSON
 * string. Nothing here knows a provider; the caller chooses (Local: DeepSeek; tests: a stub).
 * Returns { doc, ok, errors } — a document that fails validation is returned with ok=false, never patched silently.
 */
export async function extractIntents({ sceneId, quotes, castingLock = {}, cast = null, model }) {
  if (typeof model !== 'function') throw new TypeError('extractIntents cần model({instructions, schema, input})');
  const aliases = cast ?? Object.keys(castingLock.cast ?? {});
  const castNames = Object.fromEntries(aliases.map(a => [a, castingLock.cast?.[a]?.name ?? a]));
  const propNames = Object.fromEntries(Object.entries(castingLock.props ?? {}).map(([id, p]) => [id, p?.assetName ?? id]));
  const instructions = intentInstructions({ cast: castNames, props: propNames });
  const schema = intentJsonSchema({ cast: aliases, props: Object.keys(propNames) });
  const input = Object.entries(quotes).map(([beatId, quote]) => ({ beatId, quote }));
  let answer = await model({ instructions, schema, input });
  if (typeof answer === 'string') {
    try { answer = JSON.parse(answer); } catch (e) { return { doc: null, ok: false, errors: [`model trả JSON hỏng: ${e.message}`] }; }
  }
  if (!isRecord(answer)) return { doc: null, ok: false, errors: ['model không trả object'] };
  const doc = { schemaVersion: SCHEMA_VERSION, sceneId, source: 'model', beats: answer.beats ?? [] };
  const v = validateIntentDocument(doc, { quotes, cast: aliases, actions: ACTIONS });
  return { doc, ok: v.ok, errors: v.errors };
}

/** All intents of a document as one flat list, each with its beatId. */
export function flattenIntents(doc) {
  return (doc?.beats ?? []).flatMap(b => (b.intents ?? []).map(i => ({ ...i, beatId: b.beatId, kind: i.kind ?? kindOf(i.action) })));
}

/** Validate a labeled fixture against the scene (same rules as a model answer). */
export function checkIntentDocument(doc, { quotes, cast }) {
  return validateIntentDocument(doc, { quotes, cast, actions: ACTIONS });
}
