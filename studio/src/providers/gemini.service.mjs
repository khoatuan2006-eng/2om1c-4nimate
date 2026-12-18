import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const defaultModel = 'gemini-3.5-flash-lite';

export function getEffectiveApiKey() {
  // Keep the existing file-first order, without caching credentials in a worker.
  const file = process.env.KEYS_FILE_PATH ?? join(homedir(), '.doyin', 'keys.txt');
  try {
    const key = readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find((s) => s.length > 5 && !s.startsWith('#'));
    if (key) return key;
  } catch {
    /* Environment-only installs have no key file. */
  }
  return process.env.GEMINI_API_KEY?.trim() || '';
}

export function parseStructuredOutput(text) {
  if (!text?.trim()) throw Error('Gemini trả về phản hồi rỗng');
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (match) return JSON.parse(match[0]);
    throw Error('Phản hồi Gemini không chứa JSON.');
  }
}

async function generate(model, parts, systemInstruction, schema) {
  const key = getEffectiveApiKey();
  if (!key) throw Error('Chưa cấu hình GEMINI_API_KEY.');
  const endpoint =
    'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model) +
    ':generateContent';
  const body = JSON.stringify({
    contents: [{ role: 'user', parts }],
    ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      ...(schema ? { responseJsonSchema: schema } : {}),
    },
  });
  const send = () =>
    fetch(endpoint, {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(45000),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    });
  let response = await send();
  if (response.status === 429) {
    const payload = await response.json().catch(() => ({}));
    const info = payload.error?.details?.find((d) => d['@type']?.includes('RetryInfo'));
    await delay(1000 * Math.min(35, Math.max(3, parseInt(info?.retryDelay, 10) || 10)));
    response = await send();
  }
  if (!response.ok) throw Error('Gemini HTTP ' + response.status);
  const data = await response.json();
  return parseStructuredOutput(data.candidates?.[0]?.content?.parts?.[0]?.text);
}

export function callGeminiWorker(prompt, systemInstruction = '', model = defaultModel) {
  return generate(model, [{ text: prompt }], systemInstruction);
}

export function callGeminiVisionWorker(
  prompt,
  images,
  mimeType = 'image/png',
  model = defaultModel,
  options = {},
) {
  const list = Array.isArray(images) ? images : [{ base64: images, mimeType }];
  const parts = list.map((img) => ({
    ...(img.videoMetadata ? { videoMetadata: img.videoMetadata } : {}),
    inlineData: {
      mimeType: img.mimeType || 'image/jpeg',
      data: typeof img === 'string' ? img : img.base64 || img.data || '',
    },
  }));
  return generate(model, [{ text: prompt }, ...parts], null, options.responseJsonSchema);
}
