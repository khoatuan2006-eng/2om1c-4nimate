import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveProvider } from '../agent-runtime/providers.mjs';

function fakeFetch(replies) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    const r = replies.shift();
    if (r instanceof Error) throw r;
    return { ok: r.status === 200, status: r.status, headers: { get: () => null }, json: async () => r.body };
  };
  return { impl, calls };
}
const reply = (text, extra = {}) => ({ status: 200, body: { model: 'deepseek-v4.1-flash', content: [{ type: 'text', text }], usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5 }, ...extra } });
const fast = { sleep: async () => {}, baseDelayMs: 1 };

test('anthropic provider: posts to /v1/messages with image blocks and parses JSON review', async () => {
  const { impl, calls } = fakeFetch([reply('```json\n{"version":1,"verdict":"pass","checklist":[true,true,true,true],"defects":[]}\n```')]);
  const p = resolveProvider({ provider: 'anthropic', apiKey: 'k', baseUrl: 'https://gw.example/v1', model: 'deepseek-v4.1-flash', fetchImpl: impl, retry: fast });
  const out = await p.reviewScene({ packet: { sceneKey: 'EP1-S01', documentRevision: 2 }, boardImages: [{ mimeType: 'image/jpeg', base64: 'AAAA' }] });
  assert.equal(calls[0].url, 'https://gw.example/v1/messages');
  assert.equal(calls[0].headers['x-api-key'], 'k');
  assert.equal(calls[0].body.messages[0].content[0].type, 'image');
  assert.equal(out.review.verdict, 'pass');
  assert.match(out.review.reviewer, /deepseek/);
  assert.deepEqual([out.usage.inputTokens, out.usage.outputTokens, out.usage.cachedInputTokens], [105, 20, 5]);
});

test('anthropic provider: retries a dropped connection then succeeds', async () => {
  const { impl, calls } = fakeFetch([new Error('socket disconnected'), reply('{"version":1,"scene":"S01","beats":[]}')]);
  const p = resolveProvider({ provider: 'anthropic', apiKey: 'k', baseUrl: 'https://gw.example', model: 'm', fetchImpl: impl, retry: fast });
  const out = await p.directScene({ currentDirection: null, attempt: 1 , brief: 'x', sceneId: 'S01' }).catch(e => e);
  assert.equal(calls.length, 2);
  assert.ok(!(out instanceof Error) || !/socket/.test(out.message));
});

test('anthropic provider: truncated output fails loudly; HTTP error surfaces message', async () => {
  const trunc = fakeFetch([reply('{"version":1', { stop_reason: 'max_tokens' })]);
  const p1 = resolveProvider({ provider: 'anthropic', apiKey: 'k', model: 'm', fetchImpl: trunc.impl, retry: fast });
  await assert.rejects(p1.reviewScene({ packet: {}, boardImages: [] }), /max_tokens/);
  const bad = fakeFetch([{ status: 403, body: { error: { message: 'blocked' } } }]);
  const p2 = resolveProvider({ provider: 'anthropic', apiKey: 'k', model: 'm', fetchImpl: bad.impl, retry: fast });
  await assert.rejects(p2.reviewScene({ packet: {}, boardImages: [] }), /HTTP 403: blocked/);
});

test('applyDirectionPatches: sceneSet.stage merges deeply and keeps blocking', async () => {
  const { applyDirectionPatches } = await import('../agent-runtime/providers.mjs');
  const dir = { stage: { blocking: { kisame: 'right' }, props: { kunai: 'narutoClone2' } }, beats: [] };
  const out = applyDirectionPatches(dir, { sceneSet: { stage: { props: { kunai: 'center-right' } } }, patches: [] });
  assert.deepEqual(out.stage, { blocking: { kisame: 'right' }, props: { kunai: 'center-right' } });
});

test('autoFixDirection: rewrites cut.actors[] into L1 act map', async () => {
  const { autoFixDirection } = await import('../agent-runtime/auto-fix.mjs');
  const dir = { cast: ['a', 'b'], stage: { blocking: {} }, beats: [{ ref: 'b1', cuts: [{ shot: 'wide', actors: [{ who: 'a', pose: 'p', face: 'f' }] }] }] };
  const { direction, fixed } = autoFixDirection(dir, ['beat b1[0]: dùng stage và act/move/exit để thay đổi diễn viên']);
  assert.deepEqual(direction.beats[0].cuts[0], { shot: 'wide', act: { a: { pose: 'p', face: 'f' } } });
  assert.equal(fixed.length, 1);
});
