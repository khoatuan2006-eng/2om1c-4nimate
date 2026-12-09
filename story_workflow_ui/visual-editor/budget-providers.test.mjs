import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BudgetTracker, DEFAULT_MODEL_RATES, estimateCostUsd, loadModelRates } from './agent-runtime/budget.mjs';
import { createGeminiProvider, createOpenAICompatibleProvider } from './agent-runtime/providers.mjs';
import { fetchWithRetry, retryAsync } from './pipeline/common.mjs';

test('budget: CLI caps beat saved caps, saved counters are kept', () => {
  const saved = new BudgetTracker({ maxCostUsd: 1, maxTotalCalls: 5 });
  saved.recordCall({ role: 'director', model: 'gpt-4.1', inputTokens: 1000, outputTokens: 100 });
  const resumed = BudgetTracker.fromJSON(saved.toJSON(), { maxCostUsd: 10 });
  assert.equal(resumed.maxCostUsd, 10);
  assert.equal(resumed.maxTotalCalls, 5, 'unspecified cap comes from the saved run');
  assert.equal(resumed.totalCalls, 1);
  assert.equal(new BudgetTracker({}).maxCostUsd, 5, 'defaults when nothing is given');
});

test('budget: reservations stop parallel workers from overshooting together', () => {
  const b = new BudgetTracker({ maxCostUsd: 0.05, maxTotalCalls: 10 });
  const t1 = b.reserve({ model: 'gemini-2.5-pro', inputTokens: 10000, outputTokens: 2000 }); // ~$0.0325
  assert.throws(() => b.reserve({ model: 'gemini-2.5-pro', inputTokens: 10000, outputTokens: 2000 }), e => e.code === 'BUDGET_EXCEEDED');
  b.settle(t1, { role: 'director', model: 'gemini-2.5-pro', inputTokens: 2000, outputTokens: 500 });
  assert.equal(b.reservedCalls, 0);
  const t2 = b.reserve({ model: 'gemini-2.5-pro', inputTokens: 10000, outputTokens: 2000 });
  b.release(t2);
  assert.equal(b.totalCalls, 1, 'a released reservation records nothing');
  const calls = new BudgetTracker({ maxTotalCalls: 2 });
  calls.reserve({}); calls.reserve({});
  assert.throws(() => calls.reserve({}), e => e.details.reason === 'maxTotalCalls');
});

test('budget: cached input is cheaper, thinking tokens bill as output, rates load from JSON', () => {
  const plain = estimateCostUsd('gemini-2.5-pro', { inputTokens: 1_000_000, outputTokens: 0 });
  const cached = estimateCostUsd('gemini-2.5-pro', { inputTokens: 1_000_000, cachedInputTokens: 800_000, outputTokens: 0 });
  assert.equal(plain, 1.25);
  assert.ok(cached < plain && cached > 0.4);
  assert.equal(estimateCostUsd('gemini-2.5-flash', { outputTokens: 1_000_000, thoughtsTokens: 1_000_000 }), 5);
  const dir = mkdtempSync(join(tmpdir(), 'rates-'));
  try {
    const file = join(dir, 'rates.json');
    writeFileSync(file, JSON.stringify({ rates: { 'new-model': { inputPer1M: 3, outputPer1M: 9 }, broken: { inputPer1M: 'x' } } }));
    const rates = loadModelRates(file);
    assert.equal(rates['new-model'].cachedInputPer1M, 0.75);
    assert.equal(rates.broken, undefined);
    assert.deepEqual(rates['gpt-4.1'], DEFAULT_MODEL_RATES['gpt-4.1']);
    assert.deepEqual(loadModelRates(join(dir, 'missing.json'))['mock-agent'], DEFAULT_MODEL_RATES['mock-agent']);
    const b = new BudgetTracker({ rates });
    assert.equal(b.recordCall({ model: 'new-model', inputTokens: 1_000_000 }).costUsd, 3);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('retry: transient HTTP (429/503) is retried with Retry-After, permanent errors are not', async () => {
  const waits = [];
  let n = 0;
  const res = await fetchWithRetry(async () => (++n < 3 ? new Response('{}', { status: n === 1 ? 429 : 503, headers: { 'retry-after': '2' } }) : new Response('{"ok":1}', { status: 200 })), 'http://x', {}, { sleep: async ms => waits.push(ms) });
  assert.equal(res.status, 200);
  assert.deepEqual(waits, [2000, 2000]);
  let m = 0;
  const bad = await fetchWithRetry(async () => { m++; return new Response('{}', { status: 400 }); }, 'http://x', {}, { sleep: async () => {} });
  assert.equal(bad.status, 400); assert.equal(m, 1);
  const last = await fetchWithRetry(async () => new Response('{}', { status: 503 }), 'http://x', {}, { attempts: 2, sleep: async () => {} });
  assert.equal(last.status, 503, 'after the last attempt the real response comes back');
  await assert.rejects(fetchWithRetry(async () => { throw new TypeError('fetch failed'); }, 'http://x', {}, { attempts: 2, sleep: async () => {} }), e => e.code === 'PROVIDER_NETWORK');
  assert.equal(await retryAsync(async a => a, { attempts: 1 }), 1);
});

test('providers: Gemini key in header, thoughts/cached tokens and retry attempts reported', async () => {
  const seen = [];
  let k = 0;
  const gem = createGeminiProvider({
    apiKey: 'secret', retry: { sleep: async () => {} },
    fetchImpl: async (url, init) => {
      seen.push({ url, headers: init.headers, signal: init.signal });
      if (++k === 1) return new Response('{"error":{"message":"busy"}}', { status: 429 });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"version":1,"beats":[]}' }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200, thoughtsTokenCount: 300, cachedContentTokenCount: 600 } }));
    },
  });
  const out = await gem.directScene({ briefMarkdown: 'b', systemGuide: 'g' });
  assert.ok(!seen[0].url.includes('secret') && !seen[0].url.includes('key='));
  assert.equal(seen[0].headers['x-goog-api-key'], 'secret');
  assert.ok(seen[0].signal, 'request carries a timeout signal');
  assert.deepEqual(out.usage, { inputTokens: 1000, outputTokens: 200, cachedInputTokens: 600, thoughtsTokens: 300 });
  assert.equal(out.attempts, 2);
  const oai = createOpenAICompatibleProvider({ apiKey: 'k', fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"version":1}' } }], usage: { prompt_tokens: 50, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 32 } } })) });
  assert.equal((await oai.directScene({ briefMarkdown: 'b' })).usage.cachedInputTokens, 32);
});
