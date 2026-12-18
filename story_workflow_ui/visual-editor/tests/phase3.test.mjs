import { scenePaths } from '../pipeline/scene-scope.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { StudioClient, episodePaths, readJson, writeJson } from '../pipeline/common.mjs';
import * as stage1 from '../pipeline/stage1-beats.mjs';
import * as stage2 from '../pipeline/stage2-casting.mjs';
import { buildTimingLock } from '../pipeline/stage3-timing.mjs';
import { BudgetTracker, estimateCostUsd } from '../agent-runtime/budget.mjs';
import { createGeminiProvider, createMockProvider, createOpenAICompatibleProvider, extractJsonObject, applyDirectionPatches } from '../agent-runtime/providers.mjs';
import { agentEventsPath, createSerialQueue, formatRunStatus, loadBoardImages, runAgentEpisode, runStatePath, runWithConcurrency } from '../agent-runtime/orchestrator.mjs';
import { readFileSync } from 'node:fs';
import { formatDoctorReport, runDoctor } from '../agent-runtime/doctor.mjs';

const quiet = () => { const lines = []; return { log: m => lines.push(String(m)), lines }; };

test('Phase 3.1 BudgetTracker estimates cost, serializes state, and enforces call/USD caps', () => {
  const cost = estimateCostUsd('gemini-2.5-pro', { inputTokens: 1_000_000, outputTokens: 500_000 });
  assert.equal(cost, 6.25);

  const tracker = new BudgetTracker({ maxCostUsd: 0.01, maxTotalCalls: 3 });
  tracker.assertWithinBudget();
  tracker.recordCall({ role: 'director', scene: 'S01', model: 'gemini-2.5-flash', inputTokens: 1000, outputTokens: 500 });
  const restored = BudgetTracker.fromJSON(tracker.toJSON());
  assert.equal(restored.totalCalls, 1);
  assert.ok(restored.estimatedCostUsd > 0);

  // Exceed USD cap
  restored.recordCall({ role: 'director', scene: 'S01', model: 'gemini-2.5-pro', inputTokens: 2000, outputTokens: 2000 });
  assert.throws(() => restored.assertWithinBudget(), err => err.code === 'BUDGET_EXCEEDED');

  // Exceed call cap
  const callCap = new BudgetTracker({ maxCostUsd: 10, maxTotalCalls: 1 });
  callCap.recordCall({ role: 'director', scene: 'S01', model: 'mock-agent', inputTokens: 100, outputTokens: 100 });
  assert.throws(() => callCap.assertWithinBudget(), err => err.code === 'BUDGET_EXCEEDED');
});

test('Phase 3.2 providers parse fenced JSON and format multimodal Gemini/OpenAI requests', async () => {
  assert.deepEqual(extractJsonObject('```json\n{"ok":true}\n```'), { ok: true });

  const calls = [];
  const gemini = createGeminiProvider({
    apiKey: 'test-gem-key',
    model: 'gemini-2.5-pro',
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push({ kind: 'gemini', url, body });
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ version: 1, scene: 'S01', documentRevision: 2, verdict: 'pass', checklist: [true, true, true, true], defects: [] }) }] } }],
        usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 45 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  const gemRes = await gemini.reviewScene({
    packet: { sceneKey: 'S01', documentRevision: 2, cuts: [] },
    boardImages: [{ mimeType: 'image/jpeg', base64: 'QUJD' }],
  });
  assert.equal(gemRes.usage.inputTokens, 120);
  assert.equal(gemRes.review.reviewer, 'vision-reviewer:gemini-flash-latest');
  assert.equal(calls[0].body.contents[0].parts[1].inlineData.data, 'QUJD');

  const openai = createOpenAICompatibleProvider({
    apiKey: 'test-oai-key',
    model: 'gpt-4.1',
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push({ kind: 'openai', url, body });
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ version: 1, scene: 'S01', beats: [] }) } }],
        usage: { prompt_tokens: 90, completion_tokens: 30 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  const oaiRes = await openai.directScene({ briefMarkdown: '# Brief', currentDirection: null, guardErrors: [] });
  assert.equal(oaiRes.direction.scene, 'S01');
  assert.equal(oaiRes.usage.outputTokens, 30);
});

test('Phase 3.3 orchestrator pauses at Human gates, self-heals guard & Vision QA loop one scene at a time, honors Detach Guard (409), and never exports', async () => {
  const root = mkdtempSync(join(tmpdir(), 'phase3-orch-'));
  const paths = scenePaths(episodePaths({ series: 'demo-series', episode: 'ep01', root }), 'S01');
  mkdirSync(paths.seriesDir, { recursive: true });
  writeFileSync(join(paths.seriesDir, 'source.txt'), [
    'Đoạn một Minh đứng ngoài phố.',
    'Đoạn hai Minh bước vào rừng đêm.',
  ].join('\n\n'));

  const h = c => c.repeat(64);
  const item = (id, name, extra = {}) => ({ id: h(id), name, width: 100, height: 100, bbox: [0, 0, 100, 100], ...extra });
  const catalog = [
    { id: 'eval/street', name: 'Đường phố', type: 'backgrounds', collection: 'eval', canvas: [1920, 1080], groups: { layers: [item('1', 'nền')] } },
    { id: 'eval/hero', name: 'Minh', type: 'characters', collection: 'eval', canvas: [900, 1200], groups: { poses: [item('2', '站立'), item('3', '双手抱胸')], faces: [item('4', '认真', { style: 'detailed' })] } },
  ];
  // a frame with real detail (horizontal gradient) so Stage 5 pixel-checks do not flag it as a blank render
  const gradient = Buffer.alloc(96 * 54 * 3); for (let i = 0; i < 96 * 54; i++) { const v = Math.round((i % 96) * 255 / 95); gradient.fill(v, i * 3, i * 3 + 3); }
  const png = await sharp(gradient, { raw: { width: 96, height: 54, channels: 3 } }).png().toBuffer();

  const studioCalls = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    studioCalls.push({ method: req.method, path: url.pathname });
    const send = (code, payload, type = 'application/json') => {
      res.writeHead(code, { 'Content-Type': type });
      res.end(type === 'application/json' ? JSON.stringify(payload) : payload);
    };
    if (url.pathname === '/api/library/catalog') return send(200, catalog);
    if (url.pathname === '/api/library/sheet' || url.pathname === '/api/library/combo') return send(200, png, 'image/png');
    if (url.pathname === '/api/psd-archive/search') return send(200, { items: [] });
    if (url.pathname === '/api/scene-plans/preview' && body.frames) {
      return send(200, { frames: body.frames.map(frame => ({ frame, pngBase64: png.toString('base64') })) });
    }
    if (url.pathname === '/api/projects' && req.method === 'POST') return send(201, { id: 'proj-3', title: body?.title ?? 'ep01', revision: 0, scenes: [] });
    if (url.pathname === '/api/scene-plans/apply') {
      if (body?.plan?.id === 'EP01-S02') return send(409, { error: 'SCENE_DETACHED', code: 'SCENE_DETACHED' });
      return send(201, { created: true, sceneId: body.plan.id, documentRevision: 5, projectRevision: 2, duration: 90, warnings: [] });
    }
    if (url.pathname === '/api/projects/proj-3') {
      return send(200, {
        id: 'proj-3', fps: 30,
        scenes: [{ id: 'EP01-S01', title: 'S01', duration: 90, shots: [{ from: 0, to: 90, label: 'b1.1' }], document: { revision: 5, beats: { items: [] } } }],
      });
    }
    const ev = /^\/api\/preview-evidence\/proj-3\/?([a-f0-9-]{36})?$/.exec(url.pathname);
    if (ev) {
      if (ev[1]) return send(200, png, 'image/png');
      return send(201, { fingerprint: 'f'.repeat(64), evidence: (body?.frames ?? [45]).map((frame, i) => ({ captureId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, frame })) });
    }
    return send(404, { error: 'not found ' + url.pathname });
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const studioUrl = `http://127.0.0.1:${server.address().port}`;
  const client = new StudioClient({ base: studioUrl, timeoutMs: 10000 });
  const out = quiet();

  try {
    // 1. Gate 1: pauses at awaiting-beat-approval
    const g1 = await runAgentEpisode({ series: 'demo-series', episode: 'ep01', root, source: 'source.txt', studio: studioUrl, noImages: true }, { client, log: out.log });
    assert.equal(g1.state, 'awaiting-beat-approval');
    assert.equal(g1.paused, true);

    // Approve stage 1 with 2 scenes (S01, S02)
    await stage1.main({ flags: { series: 'demo-series', episode: 'ep01', root, source: 'source.txt', 'max-paras': '1', scenes: '1-1,2-2', force: true } }, { log: out.log });
    await stage1.main({ flags: { series: 'demo-series', episode: 'ep01', root, approve: true } }, { log: out.log });

    // 2. Gate 2: pauses at awaiting-asset-approval
    const g2 = await runAgentEpisode({ series: 'demo-series', episode: 'ep01', root, studio: studioUrl, noImages: true }, { client, log: out.log });
    assert.equal(g2.state, 'awaiting-asset-approval');
    assert.equal(g2.paused, true);

    // Choose and lock casting
    const draft = readJson(paths.castingDraft);
    draft.entities.characters.minh = { ...(draft.entities.characters.minh ?? {}), asset: 'eval/hero', faceStyle: 'detailed', status: 'chosen' };
    draft.entities.locations.street = { asset: 'eval/street', status: 'chosen' };
    writeJson(paths.castingDraft, draft);
    await stage2.main({ flags: { series: 'demo-series', episode: 'ep01', root, lock: true, 'no-images': true }, getAll: () => [] }, { client, log: out.log });

    // 3. Run orchestrator with mock provider testing guard self-heal + vision loop + 409 detached
    const events0 = () => readFileSync(agentEventsPath(paths), 'utf8').trim().split(/\r?\n/).map(l => JSON.parse(l));
    const s1Briefs = [];
    let s1ReviewCount = 0;
    const provider = createMockProvider({
      onDirect: async ({ sceneId, currentDirection, round, attempt, briefMarkdown, outputSchema }) => {
        if (sceneId === 'S01') s1Briefs.push({ round, attempt, briefMarkdown, outputSchema });
        const doc = structuredClone(currentDirection);
        doc.location = 'street';
        doc.cast = ['minh'];
        doc.beats.forEach(b => {
          b.cuts = [{
            // Deliberately omit _intent on S01 round 1 attempt 1 to trigger Auto-Guard self-heal
            ...(sceneId === 'S01' && round === 1 && attempt === 1 ? {} : { _intent: `Ý đồ ${sceneId} r${round} a${attempt}` }),
            ratio: 1,
            shot: round === 1 ? 'wide' : 'close',
            camera: 'drift',
            actors: [{ who: 'minh', pose: round === 1 ? '站立' : '双手抱胸', face: '认真', at: 'left' }],
          }];
        });
        return { direction: doc, usage: { inputTokens: 500, outputTokens: 200 } };
      },
      onReview: async ({ sceneId, packet, boardImages }) => {
        assert.ok(boardImages.length >= 1, 'reviewer receives Tier-2 board image');
        if (sceneId === 'S01' && ++s1ReviewCount === 1) {
          return {
            version: 1, scene: 'S01', documentRevision: packet.documentRevision,
            reviewer: 'mock-vision-qa', verdict: 'revise',
            checklist: [true, false, true, true],
            defects: [{ cutId: 'b1.1', ruleId: 'C2', severity: 'blocker', observed: 'Cảnh quá xa chưa rõ biểu cảm', fixHint: 'Chuyển sang shot close' }],
          };
        }
        return {
          version: 1, scene: sceneId, documentRevision: packet.documentRevision,
          reviewer: 'mock-vision-qa', verdict: 'pass',
          checklist: [true, true, true, true], defects: [],
        };
      },
    });

    const firstRun = await runAgentEpisode(
      { series: 'demo-series', episode: 'ep01', root, studio: studioUrl, maxRepairRounds: 2, maxGuardRetries: 2 },
      { client, prepareAudio: async () => ({ publicPath: 'audio/p.mp3', sha256: 'c'.repeat(64), durationSec: 2.0 }), provider, log: out.log },
    );

    assert.equal(firstRun.state, 'awaiting-scene-approval');
    assert.equal(firstRun.scenes.S02, undefined);
    const second = { series: 'demo-series', episode: 'ep01', root, scene: 'S02', 'no-images': true };
    const deps = { client, log: out.log };
    await stage2.main({ flags: second, getAll: () => [] }, deps);
    const secondPaths = scenePaths(paths, 'S02');
    const draft2 = readJson(secondPaths.castingDraft);
    draft2.entities.characters.minh = draft.entities.characters.minh;
    draft2.entities.locations.street = draft.entities.locations.street;
    writeJson(secondPaths.castingDraft, draft2);
    await stage2.main({ flags: { ...second, lock: true }, getAll: () => [] }, deps);
    const finalRun = await runAgentEpisode(
      { ...second, scenes: 'S02', allowUnapprovedPrevious: true, studio: studioUrl },
      { ...deps, prepareAudio: async () => ({ publicPath: 'audio/p.mp3', sha256: 'c'.repeat(64), durationSec: 2.0 }), provider },
    );
    assert.equal(finalRun.state, 'awaiting-scene-approval');
    assert.equal(finalRun.scenes.S01.status, 'ready-for-human-review');
    assert.equal(finalRun.scenes.S01.rounds, 2);
    assert.equal(finalRun.scenes.S02.status, 'detached');
    assert.ok(s1Briefs.some(b => b.round === 2 && /## 0\. Phản hồi từ Reviewer Độc lập/.test(b.briefMarkdown)), 'round 2 brief receives Vision QA defects');
    assert.ok(s1Briefs.every(b => b.outputSchema?.properties?.scene?.enum?.[0] === 'S01'), 'every director call carries the per-scene output schema');
    // the stage DSL schema names the cast where the director places it: stage.blocking, one key per casting alias
    assert.deepEqual(Object.keys(s1Briefs[0].outputSchema.properties.stage.properties.blocking.properties), Object.keys(readJson(paths.castingLock).cast));
    assert.ok(existsSync(runStatePath(paths)), 'agent-run.json persisted');
    assert.deepEqual([finalRun.continuity?.errors, finalRun.continuity?.warnings], [0, 0], 'continuity checked during scene guard');
    assert.ok(events0().some(e => e.type === 'continuity'));
    assert.ok(finalRun.budget.totalCalls >= 4);
    assert.equal(studioCalls.some(c => c.path.includes('export')), false, 'Rule A1: never auto-export');

    // Step 7: append-only event log, readable status
    const events = readFileSync(agentEventsPath(paths), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    for (const sc of ['S01', 'S02']) assert.ok(events.some(e => e.type === 'scene-end' && e.scene === sc), `scene-end for ${sc}`);
    assert.ok(events.some(e => e.type === 'llm-call' && e.role === 'vision-reviewer'));
    assert.ok(events.filter(e => e.type === 'review' && e.scene === 'S01').length >= 2, 'per-round review history survives');
    const status = formatRunStatus(readJson(runStatePath(paths)));
    assert.match(status, /S01\s+ready-for-human-review/);
    assert.match(status, /S02\s+detached/);
    const prepareAudio = async () => ({ publicPath: 'audio/p.mp3', sha256: 'c'.repeat(64), durationSec: 2.0 });

    // Paid routing is replaced by a mock; stage 4, review packet and budget are real.
    const beforeApply = () => studioCalls.filter(c => c.path.endsWith('/apply')).length;
    const count = beforeApply();
    provider.compareCuts = async ({ images, prompt }) => {
      assert.ok(images[0].base64);
      const json = prompt.startsWith('Direct one') ?
        { cuts: [{ id: 'b1.1', options: [{ axis: 'framing', patch: { shot: 'close' } }] }] } :
        { choices: [] };
      return { json, usage: { inputTokens: 100, outputTokens: 50 } };
    };
    const v3 = await runAgentEpisode(
      { series: 'demo-series', episode: 'ep01', root, studio: studioUrl, force: true, scenes: 'S01', v3c: true },
      { client, prepareAudio, provider, log: out.log },
    );
    assert.equal(v3.scenes.S01.status, 'ready-for-human-review', JSON.stringify(v3.scenes.S01));
    assert.equal(beforeApply() - count, 1, 'blind trials must never be applied');
    assert.ok(events0().some(e => e.type === 'v3c' && e.boards === 1), JSON.stringify(events0().slice(-5)));
    assert.ok(events0().some(e => e.role === 'v3c-judge'));

    // Step 6+7: a CLI cap given on resume wins over the saved one; running out pauses the run instead of crashing
    const calls0 = readJson(runStatePath(paths)).budget.totalCalls;
    const paused = await runAgentEpisode(
      { series: 'demo-series', episode: 'ep01', root, studio: studioUrl, force: true, scenes: 'S01', maxTotalCalls: calls0 + 1 },
      { client, prepareAudio, provider, log: out.log },
    );
    assert.equal(paused.budget.maxTotalCalls, calls0 + 1, 'CLI cap overrides the saved cap');
    assert.equal(paused.state, 'paused-budget');
    assert.equal(paused.scenes.S01.status, 'paused-budget');
    assert.match(paused.nextCommand, /--retry-failed --max-calls=/);

    // --retry-failed only touches retryable scenes; one scene throwing never takes down the run
    const boom = createMockProvider({ onDirect: async () => { throw Object.assign(new Error('provider down'), { code: 'PROVIDER_HTTP' }); } });
    const retried = await runAgentEpisode(
      { series: 'demo-series', episode: 'ep01', root, studio: studioUrl, retryFailed: true, maxTotalCalls: 999 },
      { client, prepareAudio, provider: boom, log: out.log },
    );
    assert.equal(retried.state, 'awaiting-scene-approval');
    assert.equal(retried.scenes.S01.status, 'failed');
    assert.deepEqual(retried.scenes.S01.error, { code: 'PROVIDER_HTTP', message: 'provider down' });
    assert.equal(retried.scenes.S02.status, 'detached', 'detached scene was not retried');

    // Bounded concurrency utility check
    const order = await runWithConcurrency([10, 20, 30], 2, async x => x * 2);
    assert.deepEqual(order, [20, 40, 60]);
  } finally {
    await new Promise(ok => server.close(ok));
    rmSync(root, { recursive: true, force: true });
  }
});

test('Phase 3.4 doctor reports runtime checks and counts stale leases read-only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-'));
  try {
    mkdirSync(join(dir, 'data.lease-stale-abc'));
    mkdirSync(join(dir, 'data.lease-stale-def'));
    const report = await runDoctor({
      studio: 'http://127.0.0.1:3999',
      root: dir,
      fetchImpl: async () => new Response('[]', { status: 200 }),
      checkBin: bin => ({ ok: true, detail: `${bin} 7.0` }),
      nodeVersion: '22.19.0',
    });
    assert.equal(report.ok, true);
    assert.equal(report.staleLeaseCount, 2);
    assert.match(formatDoctorReport(report), /data\.lease-stale-\*/);
    assert.equal(existsSync(join(dir, 'data.lease-stale-abc')), true, 'doctor must stay strictly read-only');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 3.5 token optimizations: systemInstruction caching, model routing, patch mode, and board dedup/resize', async () => {
  // 1. Patch mode unit tests + full-direction fallback
  const baseDir = {
    version: 1, scene: 'S01', location: 'street',
    beats: [{ ref: 'b1', cuts: [{ _intent: 'Cũ', shot: 'wide', camera: 'drift', tmpKey: 1 }] }],
  };
  const patched = applyDirectionPatches(baseDir, {
    sceneSet: { flatCamera: true },
    patches: [{ ref: 'b1', cutIndex: 0, set: { shot: 'close', _intent: 'Mới đã sửa' }, remove: ['tmpKey'] }],
  });
  assert.equal(patched.flatCamera, true);
  assert.equal(patched.beats[0].cuts[0].shot, 'close');
  assert.equal(patched.beats[0].cuts[0]._intent, 'Mới đã sửa');
  assert.equal('tmpKey' in patched.beats[0].cuts[0], false);
  const fullFallback = applyDirectionPatches(baseDir, { ...baseDir, location: 'forest' });
  assert.equal(fullFallback.location, 'forest');

  // 2. Gemini & OpenAI routing + systemInstruction / role:system + Patch Mode on attempt >= 2
  const gemCalls = [];
  const gem = createGeminiProvider({
    apiKey: 'k', model: 'gemini-2.5-pro', repairModel: 'gemini-2.5-flash', reviewerModel: 'gemini-2.5-flash',
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      gemCalls.push({ url, body });
      const text = url.includes('gemini-2.5-flash') && body.systemInstruction.parts[0].text.includes('PATCH')
        ? JSON.stringify({ patches: [{ ref: 'b1', cutIndex: 0, set: { _intent: 'Đã vá bằng flash' } }] })
        : JSON.stringify({ version: 1, scene: 'S01', documentRevision: 1, verdict: 'pass', checklist: [true, true, true, true], defects: [] });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 20 } }), { status: 200 });
    },
  });
  const gemRepair = await gem.directScene({ briefMarkdown: '# B', currentDirection: baseDir, guardErrors: ['thiếu _intent'], attempt: 2, round: 1 });
  assert.equal(gemRepair.model, 'gemini-2.5-flash');
  assert.equal(gemRepair.direction.beats[0].cuts[0]._intent, 'Đã vá bằng flash');
  assert.ok(gemCalls[0].body.systemInstruction.parts[0].text.length > 20);
  const gemRev = await gem.reviewScene({ packet: { sceneKey: 'S01', documentRevision: 1 }, boardImages: [] });
  assert.equal(gemRev.model, 'gemini-2.5-flash');

  const oaiCalls = [];
  const oai = createOpenAICompatibleProvider({
    apiKey: 'k', model: 'gpt-4.1', repairModel: 'gpt-4.1-mini', reviewerModel: 'gpt-4.1-mini',
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      oaiCalls.push(body);
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ patches: [{ ref: 'b1', cutIndex: 0, set: { shot: 'medium' } }] }) } }],
        usage: { prompt_tokens: 40, completion_tokens: 15 },
      }), { status: 200 });
    },
  });
  const oaiRepair = await oai.directScene({ briefMarkdown: '# B', currentDirection: baseDir, reviewDefects: [{ cutId: 'b1.1' }], attempt: 1, round: 2 });
  assert.equal(oaiRepair.model, 'gpt-4.1-mini');
  assert.equal(oaiRepair.direction.beats[0].cuts[0].shot, 'medium');
  assert.equal(oaiCalls[0].messages[0].role, 'system');

  // 3. Board deduplication (prefer cuts over tier2) + resize down to <= 1440px
  const epDir = mkdtempSync(join(tmpdir(), 'board-opt-'));
  try {
    mkdirSync(join(epDir, 'boards'), { recursive: true });
    const big = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#112233' } }).jpeg().toBuffer();
    writeFileSync(join(epDir, 'boards/S01-tier2.jpg'), big);
    writeFileSync(join(epDir, 'boards/S01-cuts.jpg'), big);
    const imgs = await loadBoardImages({ episodeDir: epDir }, { boards: { tier2: 'boards/S01-tier2.jpg', cuts: 'boards/S01-cuts.jpg' } });
    assert.equal(imgs.length, 1, 'deduplicates to single cuts board');
    assert.equal(imgs[0].label, 'boards/S01-cuts.jpg');
    const meta = await sharp(Buffer.from(imgs[0].base64, 'base64')).metadata();
    assert.equal(meta.width, 1440);
  } finally {
    rmSync(epDir, { recursive: true, force: true });
  }
});

test('Phase 3.6 speed optimizations: bounded parallel TTS preserves deterministic order and createSerialQueue prevents capture collisions', async () => {
  // 1. Bounded parallel TTS
  let activeTts = 0, maxTts = 0;
  const storyBeats = {
    series: 'demo', episode: 'ep01',
    scenes: [
      { id: 'S01', title: 'S1', beats: [{ id: 'b1', quote: 'Một.' }, { id: 'b2', quote: 'Hai.' }, { id: 'b3', quote: 'Ba.' }] },
      { id: 'S02', title: 'S2', beats: [{ id: 'b4', quote: 'Bốn.' }, { id: 'b5', quote: 'Năm.' }] },
    ],
  };
  const { lock, stats } = await buildTimingLock({
    storyBeats,
    config: { voiceId: 'v1', speed: 1.5, fps: 30, padFrames: 10 },
    concurrency: 3,
    prepareAudio: async quote => {
      activeTts++;
      maxTts = Math.max(maxTts, activeTts);
      await new Promise(r => setTimeout(r, 25));
      activeTts--;
      return { publicPath: 'audio/x.mp3', sha256: 'a'.repeat(64), durationSec: quote.length * 0.2 };
    },
  });
  assert.ok(maxTts >= 2 && maxTts <= 3, `expected 2..3 concurrent TTS calls, got ${maxTts}`);
  assert.equal(stats.synthesised, 5);
  assert.deepEqual(Object.keys(lock.beats), ['b1', 'b2', 'b3', 'b4', 'b5'], 'deterministic beat order preserved');
  assert.deepEqual(Object.keys(lock.scenes), ['S01', 'S02']);

  // 2. Serialized capture queue (max 1 in-flight, recovers after error)
  const queue = createSerialQueue();
  let activeCap = 0, maxCap = 0;
  const runTask = (id, failFirst = false) => queue.run(async () => {
    activeCap++;
    maxCap = Math.max(maxCap, activeCap);
    await new Promise(r => setTimeout(r, 15));
    activeCap--;
    if (failFirst) throw new Error('boom');
    return id;
  });
  const settled = await Promise.allSettled([runTask('c1'), runTask('c2', true), runTask('c3')]);
  assert.equal(maxCap, 1, 'capture queue strictly limits concurrency to 1');
  assert.equal(settled[0].value, 'c1');
  assert.equal(settled[1].status, 'rejected');
  assert.equal(settled[2].value, 'c3', 'queue recovers cleanly after a rejected task');
});
