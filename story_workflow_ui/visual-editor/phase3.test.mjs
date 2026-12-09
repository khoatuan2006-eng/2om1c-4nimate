import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { StudioClient, episodePaths, readJson, writeJson } from './pipeline/common.mjs';
import * as stage1 from './pipeline/stage1-beats.mjs';
import * as stage2 from './pipeline/stage2-casting.mjs';
import { BudgetTracker, estimateCostUsd } from './agent-runtime/budget.mjs';
import { createGeminiProvider, createMockProvider, createOpenAICompatibleProvider, extractJsonObject } from './agent-runtime/providers.mjs';
import { runAgentEpisode, runStatePath, runWithConcurrency } from './agent-runtime/orchestrator.mjs';
import { formatDoctorReport, runDoctor } from './agent-runtime/doctor.mjs';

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
  assert.equal(gemRes.review.reviewer, 'vision-reviewer:gemini-2.5-pro');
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

test('Phase 3.3 orchestrator pauses at Human gates, self-heals guard & Vision QA loop in parallel, honors Detach Guard (409), and never exports', async () => {
  const root = mkdtempSync(join(tmpdir(), 'phase3-orch-'));
  const paths = episodePaths({ series: 'demo-series', episode: 'ep01', root });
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
  const png = await sharp({ create: { width: 96, height: 54, channels: 3, background: '#334455' } }).png().toBuffer();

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
      return send(201, { fingerprint: 'f'.repeat(64), evidence: [{ captureId: '00000000-0000-4000-8000-000000000001', frame: 45 }] });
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
    const s1Briefs = [];
    let s1ReviewCount = 0;
    const provider = createMockProvider({
      onDirect: async ({ sceneId, currentDirection, round, attempt, briefMarkdown }) => {
        if (sceneId === 'S01') s1Briefs.push({ round, attempt, briefMarkdown });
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

    const finalRun = await runAgentEpisode(
      { series: 'demo-series', episode: 'ep01', root, studio: studioUrl, concurrency: 2, maxRepairRounds: 2, maxGuardRetries: 2 },
      { client, prepareAudio: async () => ({ publicPath: 'audio/p.mp3', sha256: 'c'.repeat(64), durationSec: 2.0 }), provider, log: out.log },
    );

    assert.equal(finalRun.state, 'awaiting-final-review');
    assert.equal(finalRun.scenes.S01.status, 'ready-for-human-review');
    assert.equal(finalRun.scenes.S01.rounds, 2);
    assert.equal(finalRun.scenes.S02.status, 'detached');
    assert.ok(s1Briefs.some(b => b.round === 2 && /## 0\. Phản hồi từ Reviewer Độc lập/.test(b.briefMarkdown)), 'round 2 brief receives Vision QA defects');
    assert.ok(existsSync(runStatePath(paths)), 'agent-run.json persisted');
    assert.ok(finalRun.budget.totalCalls >= 4);
    assert.equal(studioCalls.some(c => c.path.includes('export')), false, 'Rule A1: never auto-export');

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
