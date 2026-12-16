// Director Intelligence — the data contracts, written once. Every module of this folder reads its closed lists from here.
//
// Three layers of evidence are kept apart on purpose (a JSON that says "grab" is not a picture of a grab):
//   intent    — what the story asks (an ActionIntent document, labeled by hand or extracted by a model)
//   direction — what the director's JSON declares, read through the real DSL compiler (direction-view.mjs)
//   visual    — what the rendered frames show, from Team Local's observations (visual-adapter in this file)
// No validator here depends on zod or any package outside node: the module runs on a machine with no node_modules.

export const SCHEMA_VERSION = 1;

/** Coverage status of one intent at one layer. */
export const STATUS = Object.freeze({
  COVERED: 'COVERED',               // the layer shows the intent (exactly, or by an accepted equivalent: see `match`)
  PARTIAL: 'PARTIAL',               // part of it is there (approached but still far; object shown but not handed over)
  MISSING: 'MISSING',               // nothing in the layer shows it, and the capabilities to show it exist
  BLOCKED: 'BLOCKED',               // the layer cannot show it: no pose/asset/DSL capability exists (not the director's fault)
  UNVERIFIED: 'UNVERIFIED',         // no evidence was available to judge (visual layer without observations)
  NOT_APPLICABLE: 'NOT_APPLICABLE', // the story line is figurative, remembered, imagined, future or reported: nothing to stage
});
export const STATUSES = Object.freeze(Object.values(STATUS));

/** Who can fix an issue. The director is never asked to fix what belongs to the engine or to resources. */
export const OWNERS = Object.freeze(['director', 'engine', 'resource', 'review', 'unknown']);
export const SEVERITIES = Object.freeze(['error', 'warning', 'info']);

/** Intent kinds (the groups of the spec). */
export const INTENT_KINDS = Object.freeze(['movement', 'interaction', 'object', 'expression', 'attention', 'reaction', 'state', 'dialogue', 'effect']);
/** How the story line holds the action: only `actual` asks for something on screen. */
export const INTENT_MODES = Object.freeze(['actual', 'figurative', 'flashback', 'hypothetical', 'future', 'reported', 'internal']);
export const IMPORTANCE = Object.freeze(['required', 'optional']);

/**
 * Semantic issue codes. S-codes do not collide with the ontology rule codes (A1–G*, W*): those are letter + number
 * groups for render rules; S is new and only this folder emits it.
 */
export const ISSUE_CODES = Object.freeze({
  S01: 'Thiếu hành động bắt buộc',
  S02: 'Sai nhân vật thực hiện hành động',
  S03: 'Sai đối tượng nhận hành động',
  S04: 'Thiếu tương tác cần thiết',
  S05: 'Thiếu thay đổi trạng thái',
  S06: 'Thiếu phản ứng quan trọng',
  S07: 'Sai thứ tự hành động',
  S08: 'Direction dùng thứ DSL/kho không có',
  S09: 'Thiếu tài nguyên hoặc năng lực engine để thực hiện',
  S10: 'Hành động đã khai báo nhưng chưa có bằng chứng hình ảnh',
});

// ── small validation helpers (no dependencies) ──
const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = v => typeof v === 'string' && v.trim().length > 0;
export { isRecord, isText };

/**
 * Validate an ActionIntent document:
 *   { schemaVersion: 1, sceneId, source: 'labeled'|'model'|..., beats: [{ beatId, intents: [ActionIntent] }] }
 * ActionIntent: { id, actor, action, kind?, target?, targetPart?, object?, objectProp?, garmentProp?, emotion?,
 *   importance, mode, requiresContact?, after?, evidenceQuote, note? }
 * `evidenceQuote` must be a verbatim substring of the beat's quote: an extractor (model or person) cannot invent a line.
 * `actions` is the vocabulary (action-intent.mjs ACTIONS) so this file has no import cycle.
 */
export function validateIntentDocument(doc, { quotes = null, cast = null, actions = null } = {}) {
  const errors = [];
  if (!isRecord(doc)) return { ok: false, errors: ['intent document phải là object'] };
  if (doc.schemaVersion !== SCHEMA_VERSION) errors.push(`schemaVersion phải là ${SCHEMA_VERSION}`);
  if (!isText(doc.sceneId)) errors.push('sceneId thiếu');
  if (!Array.isArray(doc.beats)) return { ok: false, errors: [...errors, 'beats phải là mảng'] };
  const ids = new Set();
  for (const [bi, beat] of doc.beats.entries()) {
    const where = `beats[${bi}]`;
    if (!isRecord(beat) || !isText(beat.beatId)) { errors.push(`${where}: cần beatId`); continue; }
    if (quotes && !Object.hasOwn(quotes, beat.beatId)) errors.push(`${where}: beat "${beat.beatId}" không có trong cảnh`);
    if (!Array.isArray(beat.intents)) { errors.push(`${where}.intents phải là mảng`); continue; }
    const local = new Set(beat.intents.map(i => i?.id));
    for (const [ii, it] of beat.intents.entries()) {
      const w = `${beat.beatId}.intents[${ii}]`;
      if (!isRecord(it)) { errors.push(`${w}: không phải object`); continue; }
      if (!isText(it.id)) errors.push(`${w}: thiếu id`);
      else if (ids.has(it.id)) errors.push(`${w}: id "${it.id}" trùng`); else ids.add(it.id);
      if (!isText(it.actor)) errors.push(`${w}: thiếu actor`);
      else if (cast && !cast.includes(it.actor)) errors.push(`${w}: actor "${it.actor}" không có trong casting (${cast.join(', ')})`);
      if (it.target !== undefined && cast && isText(it.target) && !cast.includes(it.target)) errors.push(`${w}: target "${it.target}" không có trong casting`);
      if (actions && !Object.hasOwn(actions, it.action)) errors.push(`${w}: action "${it.action}" không thuộc danh sách (${Object.keys(actions).join(', ')})`);
      if (actions && Object.hasOwn(actions, it.action) && it.kind !== undefined && it.kind !== actions[it.action].kind) errors.push(`${w}: kind "${it.kind}" không khớp action ${it.action} (${actions[it.action].kind})`);
      if (actions?.[it.action]?.needsTarget && !isText(it.target)) errors.push(`${w}: action ${it.action} cần target`);
      if (!IMPORTANCE.includes(it.importance)) errors.push(`${w}: importance phải là ${IMPORTANCE.join('|')}`);
      if (!INTENT_MODES.includes(it.mode)) errors.push(`${w}: mode phải là ${INTENT_MODES.join('|')}`);
      if (it.after !== undefined && !local.has(it.after)) errors.push(`${w}: after "${it.after}" không phải intent cùng beat`);
      if (!isText(it.evidenceQuote)) errors.push(`${w}: thiếu evidenceQuote (trích nguyên văn đoạn truyện)`);
      else if (quotes?.[beat.beatId] !== undefined && !String(quotes[beat.beatId]).includes(it.evidenceQuote)) errors.push(`${w}: evidenceQuote "${it.evidenceQuote.slice(0, 40)}" không có nguyên văn trong quote của ${beat.beatId}`);
    }
  }
  return { ok: !errors.length, errors };
}

// ── Visual observations: the contract with Team Local ──

/** Observation kinds this folder can use, and what `value` means for each. */
export const OBSERVATION_KINDS = Object.freeze({
  distance: 'khoảng cách giữa hai subject (value số, unit frame_width | px)',
  contact: 'hai subject chạm nhau (value boolean)',
  presence: 'subject có trên khung (value boolean)',
  pose: 'tên pose đang hiển thị của subject[0] (value string)',
  face: 'tên nét mặt đang hiển thị của subject[0] (value string)',
  facing: 'subject[0] quay về phía subject[1] (value boolean)',
  prop_holder: 'đạo cụ subjects[0] đang gắn vào nhân vật subjects[1] (value boolean)',
  speech: 'bong bóng thoại của subject[0] hiển thị (value boolean)',
});
export const OBSERVATION_UNITS = Object.freeze(['frame_width', 'px', 'body_height', 'bool', 'name']);

/**
 * Validate a visual observation document (proposed contract, INTEGRATION.md):
 *   { schemaVersion: 1, sceneId, frameWidth?, observations: [{ beatId, cutId?, frame?, subjects: [..], kind, value,
 *     unit?, source, evidence? }] }
 */
export function validateObservations(doc) {
  const errors = [];
  if (!isRecord(doc)) return { ok: false, errors: ['observation document phải là object'] };
  if (doc.schemaVersion !== SCHEMA_VERSION) errors.push(`schemaVersion phải là ${SCHEMA_VERSION}`);
  if (!Array.isArray(doc.observations)) return { ok: false, errors: [...errors, 'observations phải là mảng'] };
  for (const [i, o] of doc.observations.entries()) {
    const w = `observations[${i}]`;
    if (!isRecord(o)) { errors.push(`${w}: không phải object`); continue; }
    if (!isText(o.beatId)) errors.push(`${w}: thiếu beatId`);
    if (!Array.isArray(o.subjects) || !o.subjects.length || !o.subjects.every(isText)) errors.push(`${w}: subjects phải là mảng tên`);
    if (!Object.hasOwn(OBSERVATION_KINDS, o.kind)) errors.push(`${w}: kind "${o.kind}" không thuộc ${Object.keys(OBSERVATION_KINDS).join(', ')}`);
    if (o.unit !== undefined && !OBSERVATION_UNITS.includes(o.unit)) errors.push(`${w}: unit "${o.unit}" không thuộc ${OBSERVATION_UNITS.join(', ')}`);
    if (!isText(o.source)) errors.push(`${w}: thiếu source (geometry | vision-model | human)`);
    if (o.kind === 'distance' && !Number.isFinite(o.value)) errors.push(`${w}: distance cần value số`);
  }
  return { ok: !errors.length, errors };
}

/**
 * Adapter: turn what Team Local writes into the observation contract. Known shapes:
 *   - the contract itself (schemaVersion 1, observations[])
 *   - a staging-loop report.json (staging-loop/cli.mjs runStagingLoop): { scene, beats: [{ id, relations, before|after:
 *     { failed: [{ layer, code, value, limit }] }, placements: { id: { x, y, h } } }] }
 *     → per requested relation (contact / near / apart / faces) one observation whose value is "the check passed";
 *       per pair of placed actors one `distance` in body heights (|x_a − x_b| / mean h, the unit layer-audit uses).
 *     `which` picks the frame: 'before' (positions measured on the real render) or 'after' (the stage solver's
 *     proposal, not a render). Default 'before'. The source says which, so a solver proposal never reads as a render.
 * Unknown shapes return { doc: null, errors } — never an invented observation.
 */
export function adaptObservations(input, { sceneId = null, which = 'before', cast = null } = {}) {
  if (input === null || input === undefined) return { doc: null, errors: [] };
  if (isRecord(input) && Array.isArray(input.observations)) {
    const v = validateObservations(input);
    return v.ok ? { doc: input, errors: [] } : { doc: null, errors: v.errors };
  }
  if (isRecord(input) && Array.isArray(input.beats) && input.beats.some(b => isRecord(b?.[which]) || isRecord(b?.placements))) {
    const observations = [];
    const kindOf = { contact: 'contact', faces: 'facing', near: 'near', apart: 'apart' };
    const codeOf = { contact: 'CONTACT', faces: 'FACES', near: 'NEAR', apart: 'APART' };
    for (const b of input.beats) {
      const failed = b?.[which]?.failed ?? [];
      // 'before' = positions staging-loop read off the rendered frames; 'after' = its solver's proposal (not rendered yet)
      const source = `staging-loop/${which === 'after' ? 'solver-proposal' : 'positions-read-from-render'}`;
      for (const r of b.relations ?? []) {
        if (!kindOf[r.type] || !r.a || !r.b) continue;
        const miss = failed.find(f => f.code === codeOf[r.type] && String(f.layer) === `${r.a}+${r.b}`);
        observations.push({ beatId: b.id, subjects: [r.a, r.b], kind: kindOf[r.type] === 'near' || kindOf[r.type] === 'apart' ? 'distance_check' : kindOf[r.type], relation: r.type, value: !miss, unit: 'bool', source, evidence: miss ? `${miss.code} ${miss.value} (cần ${miss.limit})` : `${codeOf[r.type]} đạt` });
      }
      if (which === 'after' && isRecord(b.placements)) {
        const actors = Object.entries(b.placements).filter(([id, p]) => Number.isFinite(p?.x) && Number.isFinite(p?.h) && (!cast || cast.includes(id)));
        for (let i = 0; i < actors.length; i++) for (let j = i + 1; j < actors.length; j++) {
          const [a, pa] = actors[i], [c, pc] = actors[j];
          observations.push({ beatId: b.id, subjects: [a, c], kind: 'distance', value: +(Math.abs(pa.x - pc.x) / ((pa.h + pc.h) / 2)).toFixed(3), unit: 'body_height', source, evidence: 'placements' });
        }
      }
    }
    // relation kinds near/apart are kept for the record but carry no intent meaning on their own
    const doc = { schemaVersion: SCHEMA_VERSION, sceneId: input.sceneId ?? sceneId ?? input.scene ?? null, observations: observations.filter(o => o.kind !== 'distance_check') };
    const v = validateObservations(doc);
    return v.ok ? { doc, errors: [] } : { doc: null, errors: v.errors };
  }
  return { doc: null, errors: ['không nhận ra định dạng dữ liệu hình ảnh (cần observations[] theo INTEGRATION.md hoặc report.json của staging-loop)'] };
}
