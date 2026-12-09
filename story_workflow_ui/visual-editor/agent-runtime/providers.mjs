// Pluggable LLM + Vision provider adapters (Gemini, OpenAI-compatible, Mock) with Prompt Caching, Model Routing, and Patch Mode.
import { fail } from '../pipeline/common.mjs';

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

/** Strip redundant fields from review-packet before serializing to Vision Reviewer. */
export function compactPacketForPrompt(packet) {
  if (!packet || typeof packet !== 'object') return packet;
  const { checklist, stats, ...rest } = packet;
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
    parts.push('', 'GUARD_ERRORS:' + JSON.stringify(guardErrors));
  }
  return parts.join('\n');
}

export function buildDirectorRepairPrompt({ currentDirection, guardErrors = [], reviewDefects = [] }) {
  const parts = [
    'CHẾ ĐỘ PATCH: chỉ sửa đúng phần lỗi bên dưới và trả JSON {"sceneSet"?:{...},"patches":[{"ref":"b1","cutIndex":0,"set":{...},"remove"?:[...]}]}.',
    'CURRENT_JSON:' + JSON.stringify(compactDirectionForPrompt(currentDirection)),
  ];
  if (guardErrors.length) parts.push('GUARD_ERRORS:' + JSON.stringify(guardErrors));
  if (reviewDefects.length) parts.push('REVIEW_DEFECTS:' + JSON.stringify(reviewDefects));
  return parts.join('\n');
}

export function buildReviewerPrompt({ packet }) {
  return 'REVIEW_PACKET:' + JSON.stringify(compactPacketForPrompt(packet));
}

export function createGeminiProvider({
  apiKey = process.env.GEMINI_API_KEY,
  model = 'gemini-2.5-pro',
  repairModel = 'gemini-2.5-flash',
  reviewerModel = 'gemini-2.5-flash',
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!apiKey) fail('Thiếu GEMINI_API_KEY cho provider "gemini"', { code: 'MISSING_API_KEY' });

  async function callGemini({ activeModel, systemPrompt, parts }) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const t0 = Date.now();
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
      }),
    });
    const data = await res.json();
    if (!res.ok) fail(`Gemini HTTP ${res.status}: ${data?.error?.message ?? JSON.stringify(data).slice(0, 200)}`, { code: 'PROVIDER_HTTP' });
    const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text ?? '').join('') ?? '';
    const usageMeta = data?.usageMetadata ?? {};
    return {
      json: extractJsonObject(text),
      usage: { inputTokens: usageMeta.promptTokenCount ?? 0, outputTokens: usageMeta.candidatesTokenCount ?? 0 },
      durationMs: Date.now() - t0,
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
      const res = await callGemini({ activeModel, systemPrompt: DIRECTOR_SYSTEM_PROMPT, parts: [{ text: prompt }] });
      const direction = isRepair ? applyDirectionPatches(input.currentDirection, res.json) : res.json;
      return { direction, usage: res.usage, durationMs: res.durationMs, model: res.model };
    },
    async reviewScene({ packet, boardImages = [] }) {
      const parts = [{ text: buildReviewerPrompt({ packet }) }];
      for (const img of boardImages) {
        parts.push({ inlineData: { mimeType: img.mimeType ?? 'image/jpeg', data: img.base64 } });
      }
      const res = await callGemini({ activeModel: reviewerModel, systemPrompt: REVIEWER_SYSTEM_PROMPT, parts });
      const review = res.json;
      if (!review.reviewer) review.reviewer = `vision-reviewer:${reviewerModel}`;
      return { review, usage: res.usage, durationMs: res.durationMs, model: res.model };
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
} = {}) {
  if (!apiKey) fail('Thiếu OPENAI_API_KEY cho provider "openai"', { code: 'MISSING_API_KEY' });
  const endpoint = `${String(baseUrl).replace(/\/$/, '')}/chat/completions`;

  async function callChat({ activeModel, systemPrompt, content }) {
    const t0 = Date.now();
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: activeModel,
        response_format: { type: 'json_object' },
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content },
        ],
      }),
    });
    const data = await res.json();
    if (!res.ok) fail(`OpenAI-compatible HTTP ${res.status}: ${data?.error?.message ?? JSON.stringify(data).slice(0, 200)}`, { code: 'PROVIDER_HTTP' });
    const text = data?.choices?.[0]?.message?.content ?? '';
    const usage = data?.usage ?? {};
    return {
      json: extractJsonObject(text),
      usage: { inputTokens: usage.prompt_tokens ?? 0, outputTokens: usage.completion_tokens ?? 0 },
      durationMs: Date.now() - t0,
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
      const res = await callChat({ activeModel, systemPrompt: DIRECTOR_SYSTEM_PROMPT, content: [{ type: 'text', text: prompt }] });
      const direction = isRepair ? applyDirectionPatches(input.currentDirection, res.json) : res.json;
      return { direction, usage: res.usage, durationMs: res.durationMs, model: res.model };
    },
    async reviewScene({ packet, boardImages = [] }) {
      const content = [{ type: 'text', text: buildReviewerPrompt({ packet }) }];
      for (const img of boardImages) {
        content.push({ type: 'image_url', image_url: { url: `data:${img.mimeType ?? 'image/jpeg'};base64,${img.base64}` } });
      }
      const res = await callChat({ activeModel: reviewerModel, systemPrompt: REVIEWER_SYSTEM_PROMPT, content });
      const review = res.json;
      if (!review.reviewer) review.reviewer = `vision-reviewer:${reviewerModel}`;
      return { review, usage: res.usage, durationMs: res.durationMs, model: res.model };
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
    });
  }
  fail(`Provider "${provider}" không hỗ trợ (chọn: mock, gemini, openai)`, { code: 'UNKNOWN_PROVIDER' });
}
