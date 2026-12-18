// What a director call gives back, read safely: the JSON the model wrote, a repair PATCH checked before it is applied,
// and the choice between the model's own direction and the engine's deterministic fix of it.
//
// - JSON: the existing parser (extractJsonObject) is tried first. Only a syntax slip that cannot change meaning is
//   repaired: a trailing comma outside a string, before } or ]. Nothing else is guessed: no dialogue is edited, no beat
//   added, a cut-off answer is not closed. What cannot be read is BAD_LLM_JSON with where it broke and status
//   "unscored" (never a pass). A caller may re-ask the model with the diagnosis (nextJsonReask/withJsonReask below):
//   cut at the output-token limit → resend more compactly; JSON that does not parse → resend valid JSON; at most
//   MAX_JSON_REASKS of each kind per round, and the unreadable text is never sent back.
// - PATCH: every patch is checked against the direction it applies to (ref, cutIndex, the targets of set/remove, the
//   level of each field). A patch aimed at a cut that does not exist is not applied (it never lands on the beat), a
//   remove of a field that is not there says where the field really is, and a patch that changes nothing is reported.
// - Auto-fix: a fix made by code is kept only when it makes the direction better without losing anything.
import { fail } from '../pipeline/common.mjs';
import { misplacedFieldLevel } from '../../../studio/src/scene-compiler/plan-fields.mjs';
import { RECIPE_KEYS } from '../pipeline/shot-recipes.mjs';

const isPlainObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => isPlainObject(o) && Object.hasOwn(o, k);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── JSON ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

const FENCE_RE = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i;
/** The text the parser reads: the model's answer without a ```json fence (as extractJsonObject reads it). */
export const jsonCandidate = text => { const raw = String(text ?? '').trim(); const m = FENCE_RE.exec(raw); return (m ? m[1] : raw).trim(); };

/** Walks the text as JSON does (strings and escapes respected). Returns the trailing commas found outside strings, the
 *  text without them, and whether the text ends inside a string or an open object/array (cut off). */
export function scanJsonText(text) {
  const s = String(text ?? '');
  let out = '', inString = false, escaped = false, depth = 0;
  const trailingCommas = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; out += ch; continue; }
    if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') depth--;
    if (ch === ',') {
      let j = i + 1;
      while (j < s.length && /\s/.test(s[j])) j++;
      if (s[j] === '}' || s[j] === ']') { trailingCommas.push(i); continue; }
    }
    out += ch;
  }
  return { text: out, trailingCommas, truncated: inString || depth > 0 };
}

/** Where JSON.parse stopped: {position, line, column} from its message, or nulls when it does not say. */
export function jsonErrorPosition(candidate, err) {
  const m = /position (\d+)/.exec(String(err?.message ?? ''));
  if (!m) return { position: null, line: null, column: null };
  const position = Number(m[1]);
  const before = String(candidate).slice(0, position).split('\n');
  return { position, line: before.length, column: before.at(-1).length + 1 };
}

/**
 * Director answers only: parse with the existing parser (`primary`, extractJsonObject), else repair trailing commas,
 * else throw BAD_LLM_JSON with position, `truncated` and status "unscored". Returns { json, recovered: [] | [{kind, at}] }.
 */
export function parseDirectorJson(text, primary) {
  if (isPlainObject(text)) return { json: text, recovered: [] };
  try {
    return { json: primary(text), recovered: [] };
  } catch (err) {
    if (err?.code !== 'BAD_LLM_JSON') throw err;
    const candidate = jsonCandidate(text);
    const scan = scanJsonText(candidate);
    if (scan.trailingCommas.length && !scan.truncated) {
      try {
        const json = JSON.parse(scan.text);
        if (isPlainObject(json)) return { json, recovered: [{ kind: 'trailing-comma', at: scan.trailingCommas }] };
      } catch { /* not only a trailing comma: report the original error below */ }
    }
    let parseErr = null;
    try { JSON.parse(candidate); } catch (e) { parseErr = e; }
    const where = jsonErrorPosition(candidate, parseErr);
    const at = where.position === null ? '' : ` (vị trí ${where.position}, dòng ${where.line}, cột ${where.column})`;
    // V8 quotes the answer in some messages ('Unexpected token …, "<text>" is not valid JSON'): the quote is dropped, so
    // the answer's text never reaches a log, a report or a re-ask
    const why = parseErr ? String(parseErr.message).replace(/,\s*"[\s\S]*" is not valid JSON$/, ' (JSON không hợp lệ)') : 'JSON phải là object';
    fail(`LLM không trả JSON hợp lệ${scan.truncated ? ', JSON bị cắt giữa chừng' : ''}${at}: ${why}`, {
      code: 'BAD_LLM_JSON', details: { ...where, truncated: scan.truncated, status: 'unscored', length: candidate.length },
    });
  }
}

// ── PATCH ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Merge plain objects recursively; arrays and scalars replace; null deletes the key (sceneSet). */
export function mergePatch(target, patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete target[k];
    else if (isPlainObject(v) && isPlainObject(target[k])) mergePatch(target[k], v);
    else target[k] = v;
  }
  return target;
}

const issue = (severity, code, message, at = {}) => ({ severity, code, message, ...at });
const label = (ref, cutIndex) => cutIndex === undefined ? `beat ${ref}` : `cut ${ref}[${cutIndex}]`;

/** Where a field really is when a remove did not find it at the level the patch named. */
function whereFieldIs(direction, beat, field) {
  const spots = [];
  if (has(beat, field)) spots.push(`beat ${beat.ref}`);
  (Array.isArray(beat?.cuts) ? beat.cuts : []).forEach((c, i) => { if (has(c, field)) spots.push(`cut ${beat.ref}[${i}]`); });
  if (has(direction, field)) spots.push('gốc direction');
  return spots;
}

/**
 * Checks a repair payload against `direction` and applies what is safe. Never mutates `direction`.
 * Returns { mode: 'full'|'patch'|'invalid', direction, issues, applied, skipped, changed, ok }:
 *  - 'full': the model sent a whole direction (beats[] and no patches[]): it replaces the current one (compatibility).
 *  - an error issue means part of the payload was not applied (unknown ref, a cut that does not exist, bad shape) or
 *    the patch changed nothing; a warning means it was applied but will not do what it says (a remove that finds
 *    nothing, a field at the wrong level, recipe and cuts on one beat).
 */
export function checkDirectionPatches(direction, payload) {
  if (!isPlainObject(payload)) return { mode: 'invalid', direction, issues: [issue('error', 'PATCH_PAYLOAD', 'bản vá không phải object JSON')], applied: 0, skipped: 0, changed: false, ok: false };
  if (Array.isArray(payload.beats) && !Array.isArray(payload.patches)) return { mode: 'full', direction: payload, issues: [], applied: 0, skipped: 0, changed: !same(payload, direction), ok: true };
  const next = structuredClone(direction ?? {});
  const issues = [];
  let applied = 0, skipped = 0;
  if (payload.sceneSet !== undefined) {
    if (isPlainObject(payload.sceneSet)) { if (Object.keys(payload.sceneSet).length) { mergePatch(next, payload.sceneSet); applied++; } } // deep: {stage:{props}} must not wipe stage.blocking
    else { issues.push(issue('error', 'PATCH_SCENESET', 'sceneSet phải là object')); skipped++; }
  }
  if (payload.patches !== undefined && !Array.isArray(payload.patches)) { issues.push(issue('error', 'PATCH_PAYLOAD', 'patches phải là mảng')); skipped++; }
  for (const [i, p] of (Array.isArray(payload.patches) ? payload.patches : []).entries()) {
    if (!isPlainObject(p)) { issues.push(issue('error', 'PATCH_INVALID', `patches[${i}] không phải object`, { patch: i })); skipped++; continue; }
    const beat = (Array.isArray(next.beats) ? next.beats : []).find(b => b?.ref === p.ref);
    if (!beat) { issues.push(issue('error', 'PATCH_UNKNOWN_REF', `patches[${i}]: không có beat "${p.ref}" trong JSON`, { patch: i, ref: p.ref ?? null })); skipped++; continue; }
    const hasCut = p.cutIndex !== undefined && p.cutIndex !== null;
    if (hasCut && !(Number.isInteger(p.cutIndex) && p.cutIndex >= 0)) { issues.push(issue('error', 'PATCH_BAD_CUT_INDEX', `patches[${i}]: cutIndex ${JSON.stringify(p.cutIndex)} không phải số nguyên ≥ 0`, { patch: i, ref: p.ref })); skipped++; continue; }
    if (hasCut && !(Array.isArray(beat.cuts) && p.cutIndex < beat.cuts.length)) {
      // never fall back to the beat: the model meant a cut, writing its fields on the beat changes another level
      const why = Array.isArray(beat.cuts) ? `beat ${p.ref} chỉ có ${beat.cuts.length} cut` : typeof beat.recipe === 'string' ? `beat ${p.ref} dùng recipe "${beat.recipe}", cut do recipe sinh ra không có trong JSON` : `beat ${p.ref} không có cuts`;
      issues.push(issue('error', 'PATCH_UNKNOWN_CUT', `patches[${i}]: cutIndex ${p.cutIndex} không tồn tại (${why}); bản vá không được áp`, { patch: i, ref: p.ref, cutIndex: p.cutIndex }));
      skipped++;
      continue;
    }
    const level = hasCut ? 'cut' : 'beat', target = hasCut ? beat.cuts[p.cutIndex] : beat, cutIndex = hasCut ? p.cutIndex : undefined;
    if (!isPlainObject(target)) { issues.push(issue('error', 'PATCH_INVALID', `patches[${i}]: ${label(p.ref, cutIndex)} không phải object`, { patch: i, ref: p.ref, cutIndex })); skipped++; continue; }
    const before = JSON.stringify(target);
    if (p.set !== undefined) {
      if (!isPlainObject(p.set)) issues.push(issue('error', 'PATCH_SET', `patches[${i}]: set phải là object`, { patch: i, ref: p.ref, cutIndex }));
      else {
        for (const field of Object.keys(p.set)) {
          // a scene flag in a beat/cut, or a beat-only field in a cut (a cut field on a beat without cuts is the
          // direction's single-cut shorthand, so it is not flagged here)
          const belongs = misplacedFieldLevel(field, level);
          if (belongs === 'plan' || (belongs === 'beat' && level === 'cut')) issues.push(issue('warning', 'PATCH_WRONG_LEVEL', `patches[${i}]: "${field}" thuộc cấp ${belongs === 'plan' ? 'cảnh (sceneSet)' : belongs}, không đặt ở ${label(p.ref, cutIndex)}`, { patch: i, ref: p.ref, cutIndex, field }));
        }
        Object.assign(target, p.set);
      }
    }
    if (p.remove !== undefined) {
      if (!Array.isArray(p.remove)) issues.push(issue('error', 'PATCH_REMOVE', `patches[${i}]: remove phải là mảng`, { patch: i, ref: p.ref, cutIndex }));
      else for (const field of p.remove) {
        if (has(target, field)) { delete target[field]; continue; }
        const spots = whereFieldIs(next, beat, field).filter(s => s !== label(p.ref, cutIndex));
        issues.push(spots.length
          ? issue('warning', 'PATCH_WRONG_LEVEL', `patches[${i}]: xóa "${field}" ở ${label(p.ref, cutIndex)} nhưng trường đó nằm ở ${spots.join(', ')}; không có gì bị xóa`, { patch: i, ref: p.ref, cutIndex, field, foundAt: spots })
          : issue('warning', 'PATCH_REMOVE_MISSING', `patches[${i}]: ${label(p.ref, cutIndex)} không có "${field}" để xóa`, { patch: i, ref: p.ref, cutIndex, field }));
      }
    }
    if (level === 'beat' && typeof beat.recipe === 'string' && Array.isArray(beat.cuts) && (has(p.set, 'cuts') || has(p.set, 'recipe'))) {
      const recipeFields = RECIPE_KEYS.filter(k => has(beat, k));
      issues.push(issue('warning', 'PATCH_RECIPE_AND_CUTS', `patches[${i}]: beat ${p.ref} còn cả recipe và cuts sau bản vá (bỏ ${JSON.stringify(recipeFields)} hoặc bỏ "cuts")`, { patch: i, ref: p.ref }));
    }
    if (JSON.stringify(target) !== before) applied++;
    else skipped++;
  }
  const changed = !same(next, direction ?? {});
  if (!changed) issues.push(issue('error', 'PATCH_NOOP', 'bản vá không làm thay đổi JSON nào: không phải một lần sửa'));
  return { mode: 'patch', direction: next, issues, applied, skipped, changed, ok: !issues.some(x => x.severity === 'error') };
}

/** A short, saveable summary of a patch check (no direction, no payload). */
export const patchCheckSummary = check => check && ({ mode: check.mode, ok: check.ok, changed: check.changed, applied: check.applied, skipped: check.skipped, issues: check.issues });

// ── auto-fix: keep the engine's fix only when it is better ────────────────────────────────────────────────────────────

/**
 * Decides between the model's direction (`before`) and the engine's fix of it (`after`), each {errors, compiled}.
 * Kept only when it is better and loses nothing: compiling where the model's did not; or, at the same validity, fewer
 * errors and no error that was not there before. A fix that breaks a compiled scene is never kept.
 */
export function acceptAutoFix(before, after) {
  const errs = r => r?.errors ?? [];
  if (before?.compiled && !after?.compiled) return { accepted: false, reason: 'bản sửa bằng code làm mất khả năng biên dịch' };
  if (!before?.compiled && after?.compiled) return { accepted: true, reason: 'bản sửa bằng code biên dịch được' };
  const added = errs(after).filter(e => !errs(before).includes(e));
  if (added.length) return { accepted: false, reason: `bản sửa bằng code sinh lỗi mới (${added.length})`, added: added.slice(0, 3) };
  if (errs(after).length >= errs(before).length) return { accepted: false, reason: 'bản sửa bằng code không giảm lỗi' };
  return { accepted: true, reason: `giảm lỗi ${errs(before).length} → ${errs(after).length}` };
}

// ── re-ask: an answer that could not be read gets a second chance, with the diagnosis ───────────────────────────────
// (after OpenWorker's engine: a reply cut at the output-token limit and a reply whose JSON does not parse need different
// cures, so the note says which one happened; the unreadable text itself is never sent back to the model.)

/** Re-asks allowed per kind of failure, per director round. */
export const MAX_JSON_REASKS = 2;

/** A provider stop reason that means "cut at the output-token limit": OpenAI-compatible/DeepSeek `length`,
 *  Anthropic `max_tokens`, Gemini `MAX_TOKENS`. */
export const isLengthStop = reason => ['length', 'max_tokens'].includes(String(reason ?? '').toLowerCase());

/** Which re-ask a failed director call can get: 'truncated' (the provider says the answer stopped at the output-token
 *  limit), 'malformed' (JSON that cannot be read), or null for any other failure (HTTP, timeout, budget: no re-ask). */
export function jsonFailureKind(err) {
  if (err?.code === 'PROVIDER_TRUNCATED') return 'truncated';
  if (err?.code === 'BAD_LLM_JSON') return isLengthStop(err.details?.finishReason) ? 'truncated' : 'malformed';
  return null;
}

/**
 * The next re-ask for a failed director call, or null when there is none: not a JSON failure, or `max` re-asks of that
 * kind already made in this round (`counts` is per round and is updated here). Carries only the diagnosis: kind, the
 * provider's stop reason and where the JSON broke. Never the answer's text.
 */
export function nextJsonReask(err, counts, max = MAX_JSON_REASKS) {
  const kind = jsonFailureKind(err);
  if (!kind || (counts[kind] ?? 0) >= max) return null;
  counts[kind] = (counts[kind] ?? 0) + 1;
  const d = err.details ?? {};
  return { kind, n: counts[kind], max, finishReason: d.finishReason ?? null, position: d.position ?? null, line: d.line ?? null, column: d.column ?? null, truncated: Boolean(d.truncated) };
}

/** The note appended to the director prompt on a re-ask: what went wrong and what to send instead. */
export function jsonReaskNote(reask, { isRepair = false } = {}) {
  if (!reask?.kind) return '';
  const head = `JSON_RESEND (hỏi lại lần ${reask.n}/${reask.max}):`;
  if (reask.kind === 'truncated') return [
    `${head} câu trả lời trước bị cắt vì chạm giới hạn token đầu ra${reask.finishReason ? ` (${reask.finishReason})` : ''}, nên không đọc được và không dùng được phần nào.`,
    'Gửi lại cùng nội dung nhưng GỌN hơn: JSON trên một dòng, không thụt lề, không _note, không giải thích, bỏ trường tuỳ chọn không cần, dùng recipe thay cho cuts viết tay khi được. Không lặp lại lập luận dài.',
    isRepair
      ? 'Ở chế độ PATCH: chỉ gửi patches cho đúng các lỗi, mỗi patch chỉ set trường cần đổi, không gửi lại cả file. Nếu vẫn dài, sửa trước các lỗi đầu danh sách; vòng sau sẽ sửa phần còn lại.'
      : 'Vẫn phải là MỘT JSON object đầy đủ cho cảnh, nhưng viết ngắn nhất có thể.',
  ].join('\n');
  const where = reask.position === null ? '' : ` ở vị trí ${reask.position} (dòng ${reask.line}, cột ${reask.column})`;
  return [
    `${head} câu trả lời trước không phải JSON hợp lệ (BAD_LLM_JSON${where}${reask.truncated ? ', kết thúc khi còn ngoặc/chuỗi chưa đóng' : ''}).`,
    `Gửi lại DUY NHẤT một JSON object hợp lệ đúng DSL ở trên (${isRepair ? 'chế độ PATCH: {"sceneSet"?:{...},"patches":[...]}' : 'object đầy đủ cho scenes/<sceneId>.json'}): mọi khoá và chuỗi trong dấu ngoặc kép, không dấu phẩy thừa, không chú thích, không văn bản ngoài JSON, đóng đủ mọi ngoặc.`,
  ].join('\n');
}

/** The director prompt with the re-ask note appended (unchanged when there is no re-ask). */
export const withJsonReask = (prompt, reask, opts) => reask?.kind ? `${prompt}\n\n${jsonReaskNote(reask, opts)}` : prompt;
