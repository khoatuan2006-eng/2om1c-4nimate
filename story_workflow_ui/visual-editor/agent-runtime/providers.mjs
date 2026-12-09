// Pluggable LLM + Vision provider adapters (Gemini, OpenAI-compatible, Mock) with Model Routing and Patch Mode.
// Caching: no explicit cache API is used. The director system instruction = fixed rules + the static ontology guide,
// byte-identical across scenes, so provider-side implicit prefix caching (Gemini 2.5 / OpenAI) can apply.
import { fail, fetchWithRetry } from '../pipeline/common.mjs';
import { structureGuardMessages } from '../pipeline/structured-errors.mjs';
import { directorPatchSchema, geminiSchemaConfig, isSchemaRejection, openAIResponseFormat, reviewerOutputSchema } from './output-schemas.mjs';

/** Pick the response schema for a director call: full-scene schema, or its PATCH variant on repair rounds. */
export function directorSchemaFor(input, isRepair) {
  if (!input?.outputSchema) return null;
  return isRepair ? (input.patchSchema ?? directorPatchSchema(input.outputSchema)) : input.outputSchema;
}

/** Send with a response schema while the provider accepts it; if the API rejects the schema itself (HTTP 400),
 *  turn schemas off for this provider and resend once without one. Returns the call result + `structured`. */
async function sendWithSchema(state, schema, send) {
  const use = Boolean(schema) && state.enabled;
  try {
    return { ...(await send(use ? schema : null)), structured: use ? 'schema' : 'off' };
  } catch (err) {
    if (!use || err?.code !== 'SCHEMA_REJECTED') throw err;
    state.enabled = false;
    state.rejection = err.message;
    return { ...(await send(null)), structured: 'fallback' };
  }
}

export const DIRECTOR_SYSTEM_PROMPT = [
  'Bạn là Đạo diễn hình ảnh Studio 3022. Chỉ trả về DUY NHẤT một JSON object hợp lệ.',
  'Quy tắc bất biến:',
  '- Giữ nguyên version, scene, planId, beats[].ref; không tự gõ quote/frames/id trong beat; không dùng repeat/repeats/loop.',
  '- Mọi cut bắt buộc có _intent >= 8 ký tự riêng biệt; giữ persistStage:true, flatCamera:true, lockedStage:true.',
  '- Nếu nhận chế độ PATCH, chỉ trả JSON tối giản {"sceneSet"?:{...},"patches":[{"ref":"b1","cutIndex":0,"set":{...},"remove"?:[...]}]} thay vì viết lại toàn bộ file.',
].join('\n');

export const REVIEWER_SYSTEM_PROMPT = [
  'Bạn là Reviewer Thị giác Độc lập (Luật A4 — KHÔNG phải đạo diễn cảnh).',
  'Đối chiếu ảnh board Tier-2 đính kèm với Review Packet và trả về DUY NHẤT một JSON object:',
  '{"version":1,"scene":"<sceneKey>","documentRevision":<int>,"reviewer":"vision-reviewer","verdict":"pass"|"revise","checklist":[bool,bool,bool,bool],"defects":[{"cutId":"b1.1","ruleId":"C4","severity":"blocker"|"major"|"minor","observed":">=6 chars","fixHint":">=6 chars"}]}',
  'Nếu còn blocker hoặc checklist có false, bắt buộc verdict="revise" và liệt kê đủ defects[]. Không đặt reviewer="director".',
].join('\n');

/** Director system instruction: fixed rules + optional static guide (rules §3 + ontology menu §3b). */
export const directorSystemPrompt = ({ systemGuide } = {}) => systemGuide ? `${DIRECTOR_SYSTEM_PROMPT}

# Hướng dẫn cố định (giống nhau cho mọi cảnh)
${systemGuide}` : DIRECTOR_SYSTEM_PROMPT;

/** Parse JSON from plain or ```json fenced LLM output. */
export function extractJsonObject(text) {
  if (text && typeof text === 'object' && !Array.isArray(text)) return text;
  const raw = String(text ?? '').trim();
  const fenced = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(raw);
  const candidate = (fenced ? fenced[1] : raw).trim();
  try {
    const parsed = JSON.parse(candidate);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('JSON phải là object');
    }
    return parsed;
  } catch (err) {
    fail(`LLM không trả JSON hợp lệ: ${err.message}`, { code: 'BAD_LLM_JSON', details: { raw: raw.slice(0, 300) } });
  }
}

/** Strip read-only helper notes (`_quote`, `_durationSec`, `_speechNote`) while preserving `_intent` for compact prompts. */
export function compactDirectionForPrompt(direction) {
  if (!direction || typeof direction !== 'object') return direction;
  const { _note, ...rest } = direction;
  return {
    ...rest,
    ...(Array.isArray(direction.beats) ? {
      beats: direction.beats.map(({ _quote, _durationSec, _speechNote, ...beat }) => beat),
    } : {}),
  };
}

/** Strip redundant fields (stats detail, board paths, checklist/rubric which go in their own prompt blocks) before the Vision Reviewer. */
export function compactPacketForPrompt(packet) {
  if (!packet || typeof packet !== 'object') return packet;
  const { checklist, rubric, boards, pixelFindings, stats, ...rest } = packet;
  const compactStats = stats ? { durationFrames: stats.durationFrames, beats: stats.beats, cuts: stats.cuts } : undefined;
  return { ...rest, ...(compactStats ? { stats: compactStats } : {}) };
}

/** Apply minimal `{ sceneSet, patches }` onto `direction`, with safe full-object fallback if LLM returned a full `beats[]` doc. */
export function applyDirectionPatches(direction, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return direction;
  if (Array.isArray(payload.beats) && !Array.isArray(payload.patches)) return payload;

  const next = structuredClone(direction ?? {});
  if (payload.sceneSet && typeof payload.sceneSet === 'object' && !Array.isArray(payload.sceneSet)) {
    Object.assign(next, payload.sceneSet);
  }
  for (const p of payload.patches ?? []) {
    if (!p || typeof p !== 'object') continue;
    const beat = (next.beats ?? []).find(b => b.ref === p.ref);
    if (!beat) continue;
    const target = p.cutIndex !== undefined && Array.isArray(beat.cuts) ? beat.cuts[p.cutIndex] : beat;
    if (!target || typeof target !== 'object') continue;
    if (p.set && typeof p.set === 'object' && !Array.isArray(p.set)) Object.assign(target, p.set);
    for (const k of p.remove ?? []) delete target[k];
  }
  return next;
}

export function buildDirectorPrompt({ briefMarkdown, currentDirection, guardErrors = [] }) {
  const parts = [
    'Xuất JSON đầy đủ cho scenes/<sceneId>.json theo hồ sơ sau:',
    briefMarkdown,
  ];
  if (currentDirection) {
    parts.push('', 'CURRENT_JSON:' + JSON.stringify(compactDirectionForPrompt(currentDirection)));
  }
  if (guardErrors.length) {
    parts.push('', 'GUARD_ERRORS:' + JSON.stringify(structureGuardMessages(guardErrors)));
  }
  return parts.join('\n');
}

export function buildDirectorRepairPrompt({ currentDirection, guardErrors = [], reviewDefects = [] }) {
  const parts = [
    'CHẾ ĐỘ PATCH: chỉ sửa đúng phần lỗi bên dưới và trả JSON {"sceneSet"?:{...},"patches":[{"ref":"b1","cutIndex":0,"set":{...},"remove"?:[...]}]}.',
    'CURRENT_JSON:' + JSON.stringify(compactDirectionForPrompt(currentDirection)),
  ];
  if (guardErrors.length) parts.push('GUARD_ERRORS:' + JSON.stringify(structureGuardMessages(guardErrors)));
  if (reviewDefects.length) parts.push('REVIEW_DEFECTS:' + JSON.stringify(reviewDefects));
  return parts.join('\n');
}

/** Reviewer prompt: numbered checklist (answer checklist[i] for item i), frame rubric from the ontology,
 *  pixel-check findings, per-cut image order, and the validator errors of the previous attempt if any. */
export function buildReviewerPrompt({ packet, boardImages = [], validationErrors = [] }) {
  const parts = [];
  const checklist = packet?.checklist ?? [];
  if (checklist.length) parts.push('CHECKLIST (trả checklist[i] = true/false theo đúng thứ tự):\n' + checklist.map((c, i) => `${i}. ${c}`).join('\n'));
  if (packet?.rubric?.length) parts.push('RUBRIC (mã luật đo từ khung hình — dùng làm ruleId của defects):\n' + packet.rubric.map(r => `- [${r.code}] ${r.title}`).join('\n'));
  if (packet?.pixelFindings?.length) parts.push('PIXEL_FINDINGS (kiểm máy, cần xác nhận bằng mắt):' + JSON.stringify(packet.pixelFindings));
  const labelled = boardImages.filter(img => img.cutId);
  if (labelled.length) parts.push('IMAGES (theo thứ tự đính kèm): ' + labelled.map((img, i) => `#${i + 1}=${img.cutId}`).join(', '));
  if (validationErrors.length) parts.push('PREVIOUS_REVIEW_INVALID (sửa các lỗi này trong JSON mới):' + JSON.stringify(validationErrors));
  parts.push('REVIEW_PACKET:' + JSON.stringify(compactPacketForPrompt(packet)));
  return parts.join('\n\n');
}

export function createGeminiProvider({
  apiKey = process.env.GEMINI_API_KEY,
  model = 'gemini-2.5-pro',
  repairModel = 'gemini-2.5-flash',
  reviewerModel = 'gemini-2.5-flash',
  fetchImpl = globalThis.fetch,
  retry = {},
  structuredOutput = true,
} = {}) {
  const schemaState = { enabled: Boolean(structuredOutput), rejection: null };
  if (!apiKey) fail('Thiếu GEMINI_API_KEY cho provider "gemini"', { code: 'MISSING_API_KEY' });

  async function callGemini({ activeModel, systemPrompt, parts, schema = null }) {
    // key in the x-goog-api-key header (never in the URL, which ends up in logs/proxies)
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent`;
    const t0 = Date.now();
    let attempts = 0;
    const res = await fetchWithRetry(fetchImpl, endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.3, ...geminiSchemaConfig(schema) },
      }),
    }, { ...retry, onRetry: () => { attempts++; } });
    const data = await res.json();
    if (!res.ok) {
      const message = data?.error?.message ?? JSON.stringify(data).slice(0, 200);
      fail(`Gemini HTTP ${res.status}: ${message}`, { code: schema && isSchemaRejection(res.status, message) ? 'SCHEMA_REJECTED' : 'PROVIDER_HTTP' });
    }
    const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text ?? '').join('') ?? '';
    const usageMeta = data?.usageMetadata ?? {};
    return {
      json: extractJsonObject(text),
      usage: {
        inputTokens: usageMeta.promptTokenCount ?? 0,
        outputTokens: usageMeta.candidatesTokenCount ?? 0,
        cachedInputTokens: usageMeta.cachedContentTokenCount ?? 0,
        thoughtsTokens: usageMeta.thoughtsTokenCount ?? 0, // billed as output, not included in candidatesTokenCount
      },
      durationMs: Date.now() - t0,
      attempts: attempts + 1,
      model: activeModel,
    };
  }

  return {
    name: 'gemini',
    model,
    repairModel,
    reviewerModel,
    async directScene(input) {
      const isRepair = Boolean(input.currentDirection && ((input.attempt ?? 1) >= 2 || (input.round ?? 1) >= 2));
      const activeModel = isRepair ? repairModel : model;
      const prompt = isRepair ? buildDirectorRepairPrompt(input) : buildDirectorPrompt(input);
      const res = await sendWithSchema(schemaState, directorSchemaFor(input, isRepair), schema => callGemini({ activeModel, systemPrompt: directorSystemPrompt(input), parts: [{ text: prompt }], schema }));
      const direction = isRepair ? applyDirectionPatches(input.currentDirection, res.json) : res.json;
      return { direction, usage: res.usage, durationMs: res.durationMs, attempts: res.attempts, model: res.model, structured: res.structured };
    },
    async reviewScene({ packet, boardImages = [], validationErrors = [] }) {
      const parts = [{ text: buildReviewerPrompt({ packet, boardImages, validationErrors }) }];
      for (const img of boardImages) {
        parts.push({ inlineData: { mimeType: img.mimeType ?? 'image/jpeg', data: img.base64 } });
      }
      const res = await sendWithSchema(schemaState, reviewerOutputSchema({ sceneKey: packet?.sceneKey ?? packet?.sceneId, documentRevision: packet?.documentRevision }), schema => callGemini({ activeModel: reviewerModel, systemPrompt: REVIEWER_SYSTEM_PROMPT, parts, schema }));
      const review = res.json;
      if (!review.reviewer) review.reviewer = `vision-reviewer:${reviewerModel}`;
      return { review, usage: res.usage, durationMs: res.durationMs, attempts: res.attempts, model: res.model, structured: res.structured };
    },
  };
}

export function createOpenAICompatibleProvider({
  apiKey = process.env.OPENAI_API_KEY,
  baseUrl = process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1',
  model = 'gpt-4.1',
  repairModel = 'gpt-4.1-mini',
  reviewerModel = 'gpt-4.1-mini',
  fetchImpl = globalThis.fetch,
  retry = {},
  structuredOutput = true,
} = {}) {
  const schemaState = { enabled: Boolean(structuredOutput), rejection: null };
  if (!apiKey) fail('Thiếu OPENAI_API_KEY cho provider "openai"', { code: 'MISSING_API_KEY' });
  const endpoint = `${String(baseUrl).replace(/\/$/, '')}/chat/completions`;

  async function callChat({ activeModel, systemPrompt, content, schema = null, strict = false }) {
    const t0 = Date.now();
    let attempts = 0;
    const res = await fetchWithRetry(fetchImpl, endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: activeModel,
        response_format: openAIResponseFormat(schema, { strict }),
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content },
        ],
      }),
    }, { ...retry, onRetry: () => { attempts++; } });
    const data = await res.json();
    if (!res.ok) {
      const message = data?.error?.message ?? JSON.stringify(data).slice(0, 200);
      fail(`OpenAI-compatible HTTP ${res.status}: ${message}`, { code: schema && isSchemaRejection(res.status, message) ? 'SCHEMA_REJECTED' : 'PROVIDER_HTTP' });
    }
    const text = data?.choices?.[0]?.message?.content ?? '';
    const usage = data?.usage ?? {};
    return {
      json: extractJsonObject(text),
      usage: {
        inputTokens: usage.prompt_tokens ?? 0,
        outputTokens: usage.completion_tokens ?? 0, // already includes reasoning tokens
        cachedInputTokens: usage.prompt_tokens_details?.cached_tokens ?? 0,
        thoughtsTokens: 0,
      },
      durationMs: Date.now() - t0,
      attempts: attempts + 1,
      model: activeModel,
    };
  }

  return {
    name: 'openai',
    model,
    repairModel,
    reviewerModel,
    async directScene(input) {
      const isRepair = Boolean(input.currentDirection && ((input.attempt ?? 1) >= 2 || (input.round ?? 1) >= 2));
      const activeModel = isRepair ? repairModel : model;
      const prompt = isRepair ? buildDirectorRepairPrompt(input) : buildDirectorPrompt(input);
      // director schema keeps rare effect fields open and keys optional, so it cannot use strict mode
      const res = await sendWithSchema(schemaState, directorSchemaFor(input, isRepair), schema => callChat({ activeModel, systemPrompt: directorSystemPrompt(input), content: [{ type: 'text', text: prompt }], schema }));
      const direction = isRepair ? applyDirectionPatches(input.currentDirection, res.json) : res.json;
      return { direction, usage: res.usage, durationMs: res.durationMs, attempts: res.attempts, model: res.model, structured: res.structured };
    },
    async reviewScene({ packet, boardImages = [], validationErrors = [] }) {
      const content = [{ type: 'text', text: buildReviewerPrompt({ packet, boardImages, validationErrors }) }];
      for (const img of boardImages) {
        content.push({ type: 'image_url', image_url: { url: `data:${img.mimeType ?? 'image/jpeg'};base64,${img.base64}` } });
      }
      const res = await sendWithSchema(schemaState, reviewerOutputSchema({ sceneKey: packet?.sceneKey ?? packet?.sceneId, documentRevision: packet?.documentRevision }), schema => callChat({ activeModel: reviewerModel, systemPrompt: REVIEWER_SYSTEM_PROMPT, content, schema, strict: true }));
      const review = res.json;
      if (!review.reviewer) review.reviewer = `vision-reviewer:${reviewerModel}`;
      return { review, usage: res.usage, durationMs: res.durationMs, attempts: res.attempts, model: res.model, structured: res.structured };
    },
  };
}

export function createMockProvider({ onDirect, onReview, model = 'mock-agent' } = {}) {
  return {
    name: 'mock',
    model,
    async directScene(input) {
      const out = onDirect ? await onDirect(input) : input.currentDirection;
      const direction = out?.direction ?? out;
      return {
        direction,
        usage: out?.usage ?? { inputTokens: 400, outputTokens: 250 },
        durationMs: 1,
        model,
      };
    },
    async reviewScene(input) {
      const out = onReview
        ? await onReview(input)
        : {
          version: 1,
          scene: input.packet.sceneKey ?? input.packet.sceneId,
          documentRevision: input.packet.documentRevision,
          reviewer: 'mock-vision-reviewer',
          verdict: 'pass',
          checklist: [true, true, true, true],
          defects: [],
        };
      const review = out?.review ?? out;
      return {
        review,
        usage: out?.usage ?? { inputTokens: 600, outputTokens: 150 },
        durationMs: 1,
        model,
      };
    },
  };
}

export function resolveProvider({
  provider = 'mock',
  apiKey,
  baseUrl,
  model,
  directorModel,
  repairModel,
  reviewerModel,
  fetchImpl,
  retry,
  structuredOutput,
} = {}) {
  const key = String(provider).toLowerCase();
  const dirM = directorModel ?? model;
  if (key === 'mock') return createMockProvider({ ...(dirM ? { model: dirM } : {}) });
  if (key === 'gemini') {
    return createGeminiProvider({
      apiKey,
      ...(dirM ? { model: dirM } : {}),
      ...(repairModel ? { repairModel } : {}),
      ...(reviewerModel ? { reviewerModel } : {}),
      fetchImpl,
      ...(retry ? { retry } : {}),
      ...(structuredOutput !== undefined ? { structuredOutput } : {}),
    });
  }
  if (key === 'openai' || key === 'openai-compatible') {
    return createOpenAICompatibleProvider({
      apiKey,
      baseUrl,
      ...(dirM ? { model: dirM } : {}),
      ...(repairModel ? { repairModel } : {}),
      ...(reviewerModel ? { reviewerModel } : {}),
      fetchImpl,
      ...(retry ? { retry } : {}),
      ...(structuredOutput !== undefined ? { structuredOutput } : {}),
    });
  }
  fail(`Provider "${provider}" không hỗ trợ (chọn: mock, gemini, openai)`, { code: 'UNKNOWN_PROVIDER' });
}
