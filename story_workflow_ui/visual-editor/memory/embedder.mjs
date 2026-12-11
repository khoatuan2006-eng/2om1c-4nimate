// Pluggable text embedders for the Knowledge RAG hybrid score. OFF by default:
// the Gemini embedder is only created with --embed plus GEMINI_API_KEY; tests use the deterministic hash embedder.
import { fail } from '../pipeline/common.mjs';

/** Validate the {name, dims, embed(texts) → number[][]} shape. */
export function createEmbedder(impl) {
  if (!impl || typeof impl.embed !== 'function') fail('embedder cần hàm embed(texts)', { code: 'INVALID_EMBEDDER' });
  return { name: impl.name ?? 'custom', dims: impl.dims ?? null, embed: texts => impl.embed(texts) };
}

const fold = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

/** Offline, deterministic bag-of-words hashing embedder (tests, dry runs). Similar wording → similar vectors. */
export function createHashEmbedder({ dims = 256 } = {}) {
  const vec = text => {
    const v = new Array(dims).fill(0);
    for (const w of fold(text).split(/[^a-z0-9]+/).filter(t => t.length > 1)) {
      let h = 2166136261;
      for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w.charCodeAt(i), 16777619) >>> 0;
      v[h % dims] += 1;
    }
    const n = Math.hypot(...v) || 1;
    return v.map(x => +(x / n).toFixed(5));
  };
  return createEmbedder({ name: 'hash', dims, embed: async texts => texts.map(vec) });
}

/** Gemini text embeddings (batchEmbedContents). Key travels in the x-goog-api-key header, never the URL. */
export function createGeminiEmbedder({ apiKey = process.env.GEMINI_API_KEY, model = 'text-embedding-004', fetchImpl = globalThis.fetch, batchSize = 64 } = {}) {
  if (!apiKey) fail('Thiếu GEMINI_API_KEY cho embedder "gemini"', { code: 'MISSING_API_KEY' });
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:batchEmbedContents`;
  return createEmbedder({
    name: `gemini:${model}`,
    async embed(texts) {
      const out = [];
      for (let i = 0; i < texts.length; i += batchSize) {
        const chunk = texts.slice(i, i + batchSize);
        const res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({ requests: chunk.map(text => ({ model: `models/${model}`, content: { parts: [{ text: String(text).slice(0, 8000) }] } })) }),
          signal: AbortSignal.timeout(60000),
        });
        const data = await res.json();
        if (!res.ok) fail(`Gemini embed HTTP ${res.status}: ${data?.error?.message ?? ''}`, { code: 'PROVIDER_HTTP' });
        for (const e of data.embeddings ?? []) out.push(e.values);
      }
      return out;
    },
  });
}

/** --embed resolves to Gemini (needs a key); --embed=hash to the offline embedder; nothing → null (lexical only). */
export function resolveEmbedder(flag, opts = {}) {
  if (!flag) return null;
  if (flag === 'hash') return createHashEmbedder(opts);
  return createGeminiEmbedder(opts);
}
