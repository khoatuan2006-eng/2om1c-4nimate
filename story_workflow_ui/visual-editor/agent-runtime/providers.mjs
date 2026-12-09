// Pluggable LLM + Vision provider adapters (Gemini, OpenAI-compatible, Mock) using Node built-in fetch.
import { fail } from '../pipeline/common.mjs';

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

export function buildDirectorPrompt({ briefMarkdown, currentDirection, guardErrors = [] }) {
  const parts = [
    'Bạn là Đạo diễn hình ảnh Studio 3022. Nhiệm vụ: trả về DUY NHẤT một JSON object hợp lệ theo đúng mẫu `scenes/<sceneId>.json` trong hồ sơ.',
    '- Giữ nguyên `version`, `scene`, `planId`, `beats[].ref` và mọi nguyên tắc Auto-Guard (`_intent` riêng >= 8 ký tự cho mọi cut, `persistStage: true`, `flatCamera: true`, `lockedStage: true`, không `repeat/loop`, không tự gõ `quote`/`frames`).',
    '- Nếu Mục `0. Phản hồi từ Reviewer Độc lập` có lỗi, ưu tiên sửa triệt để đúng từng `cutId`.',
    '',
    '=== HỒ SƠ ĐẠO DIỄN ===',
    briefMarkdown,
  ];
  if (currentDirection) {
    parts.push('', '=== BẢN NHÁP / ĐẠO DIỄN HIỆN TẠI ===', JSON.stringify(currentDirection, null, 2));
  }
  if (guardErrors.length) {
    parts.push('', '=== LỖI AUTO-GUARD CẦN SỬA NGAY ===', ...guardErrors.map(e => `- ${e}`));
  }
  return parts.join('\n');
}

export function buildReviewerPrompt({ packet }) {
  return [
    'Bạn là Reviewer Thị giác Độc lập (Luật A4 — KHÔNG phải đạo diễn cảnh).',
    'Hãy đối chiếu các ảnh board Tier-2 đính kèm với bảng cut trong Review Packet dưới đây và trả về DUY NHẤT một JSON object theo schema `scenes/<key>.review.json`:',
    '{',
    '  "version": 1,',
    `  "scene": ${JSON.stringify(packet.sceneKey ?? packet.sceneId)},`,
    `  "documentRevision": ${Number(packet.documentRevision ?? 0)},`,
    '  "reviewer": "vision-reviewer",',
    '  "verdict": "pass" | "revise",',
    '  "checklist": [boolean, boolean, boolean, boolean],',
    '  "defects": [ { "cutId": "b1.1", "ruleId": "C4", "severity": "blocker"|"major"|"minor", "observed": ">=6 chars", "fixHint": ">=6 chars" } ]',
    '}',
    '- Nếu còn bất kỳ lỗi blocker hoặc checklist có mục false, BẮT BUỘC đặt `verdict: "revise"` và liệt kê đầy đủ trong `defects[]`.',
    '- KHÔNG ghi `"reviewer": "director"` hoặc tự duyệt.',
    '',
    '=== REVIEW PACKET ===',
    JSON.stringify(packet, null, 2),
  ].join('\n');
}

export function createGeminiProvider({ apiKey = process.env.GEMINI_API_KEY, model = 'gemini-2.5-pro', fetchImpl = globalThis.fetch } = {}) {
  if (!apiKey) fail('Thiếu GEMINI_API_KEY cho provider "gemini"', { code: 'MISSING_API_KEY' });
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  async function callGemini(parts) {
    const t0 = Date.now();
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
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
      model,
    };
  }

  return {
    name: 'gemini',
    model,
    async directScene(input) {
      const res = await callGemini([{ text: buildDirectorPrompt(input) }]);
      return { direction: res.json, usage: res.usage, durationMs: res.durationMs, model: res.model };
    },
    async reviewScene({ packet, boardImages = [] }) {
      const parts = [{ text: buildReviewerPrompt({ packet }) }];
      for (const img of boardImages) {
        parts.push({ inlineData: { mimeType: img.mimeType ?? 'image/jpeg', data: img.base64 } });
      }
      const res = await callGemini(parts);
      const review = res.json;
      if (!review.reviewer) review.reviewer = `vision-reviewer:${model}`;
      return { review, usage: res.usage, durationMs: res.durationMs, model: res.model };
    },
  };
}

export function createOpenAICompatibleProvider({
  apiKey = process.env.OPENAI_API_KEY,
  baseUrl = process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1',
  model = 'gpt-4.1',
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!apiKey) fail('Thiếu OPENAI_API_KEY cho provider "openai"', { code: 'MISSING_API_KEY' });
  const endpoint = `${String(baseUrl).replace(/\/$/, '')}/chat/completions`;

  async function callChat(content) {
    const t0 = Date.now();
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        temperature: 0.3,
        messages: [{ role: 'user', content }],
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
      model,
    };
  }

  return {
    name: 'openai',
    model,
    async directScene(input) {
      const res = await callChat([{ type: 'text', text: buildDirectorPrompt(input) }]);
      return { direction: res.json, usage: res.usage, durationMs: res.durationMs, model: res.model };
    },
    async reviewScene({ packet, boardImages = [] }) {
      const content = [{ type: 'text', text: buildReviewerPrompt({ packet }) }];
      for (const img of boardImages) {
        content.push({ type: 'image_url', image_url: { url: `data:${img.mimeType ?? 'image/jpeg'};base64,${img.base64}` } });
      }
      const res = await callChat(content);
      const review = res.json;
      if (!review.reviewer) review.reviewer = `vision-reviewer:${model}`;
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

export function resolveProvider({ provider = 'mock', apiKey, baseUrl, model, fetchImpl } = {}) {
  const key = String(provider).toLowerCase();
  if (key === 'mock') return createMockProvider({ ...(model ? { model } : {}) });
  if (key === 'gemini') return createGeminiProvider({ apiKey, ...(model ? { model } : {}), fetchImpl });
  if (key === 'openai' || key === 'openai-compatible') {
    return createOpenAICompatibleProvider({ apiKey, baseUrl, ...(model ? { model } : {}), fetchImpl });
  }
  fail(`Provider "${provider}" không hỗ trợ (chọn: mock, gemini, openai)`, { code: 'UNKNOWN_PROVIDER' });
}
