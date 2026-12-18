import { scenePaths } from '../pipeline/scene-scope.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { StudioClient, episodePaths, readJson, writeJson } from '../pipeline/common.mjs';
import * as stage1 from '../pipeline/stage1-beats.mjs';
import * as stage2 from '../pipeline/stage2-casting.mjs';
import { matchSceneProps, renderBrief } from '../pipeline/stage4-direct.mjs';
import { BudgetTracker } from '../agent-runtime/budget.mjs';
import { directionSha, appendAgentEvent } from '../agent-runtime/events.mjs';
import { activeEpisodeScene, previousUnapprovedScene, sceneApply, sceneNextStep } from '../agent-runtime/ide-workflow.mjs';
import { runAgentEpisode } from '../agent-runtime/orchestrator.mjs';
import { buildDirectorRepairPrompt, createMockProvider } from '../agent-runtime/providers.mjs';

test('single-scene sequential gate: IDE and API modes refuse to jump past an unapproved scene and run 1 scene at a time', async () => {
  const root = mkdtempSync(join(tmpdir(), 'single-scene-gate-'));
  const paths = scenePaths(episodePaths({ series: 'demo-series', episode: 'ep01', root }), 'S01');
  mkdirSync(paths.seriesDir, { recursive: true });
  writeFileSync(join(paths.seriesDir, 'source.txt'), [
    'Đoạn một Minh đứng ngoài phố.',
    'Đoạn hai Minh bước tiếp qua cổng chợ.',
  ].join('\n\n'));

  const h = c => c.repeat(64);
  const item = (id, name, extra = {}) => ({ id: h(id), name, width: 100, height: 100, bbox: [0, 0, 100, 100], ...extra });
  const catalog = [
    { id: 'eval/street', name: 'Đường phố', type: 'backgrounds', collection: 'eval', canvas: [1920, 1080], groups: { layers: [item('1', 'nền')] } },
    { id: 'eval/hero', name: 'Minh', type: 'characters', collection: 'eval', canvas: [900, 1200], groups: { poses: [item('2', '站立'), item('3', '双手抱胸')], faces: [item('4', '认真', { style: 'detailed' })] } },
  ];
  const gradient = Buffer.alloc(96 * 54 * 3);
  for (let i = 0; i < 96 * 54; i++) { const v = Math.round((i % 96) * 255 / 95); gradient.fill(v, i * 3, i * 3 + 3); }
  const png = await sharp(gradient, { raw: { width: 96, height: 54, channels: 3 } }).png().toBuffer();

  const appliedScenes = new Set();
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    const send = (code, payload, type = 'application/json') => {
      res.writeHead(code, { 'Content-Type': type });
      res.end(type === 'application/json' ? JSON.stringify(payload) : payload);
    };
    if (url.pathname === '/api/library/catalog') return send(200, catalog);
    if (url.pathname === '/api/library/sheet' || url.pathname === '/api/library/combo') return send(200, png, 'image/png');
    if (url.pathname === '/api/psd-archive/search') return send(200, { items: [] });
    if (url.pathname === '/api/projects' && req.method === 'POST') return send(201, { id: 'proj-seq', title: 'ep01', revision: 0, scenes: [] });
    if (url.pathname === '/api/scene-plans/apply') {
      appliedScenes.add(body.plan.id);
      return send(201, { created: true, sceneId: body.plan.id, documentRevision: 1, projectRevision: 1, duration: 90, warnings: [] });
    }
    if (url.pathname === '/api/projects/proj-seq') {
      return send(200, {
        id: 'proj-seq', fps: 30,
        scenes: [...appliedScenes].map(id => ({
          id, title: id, duration: 90,
          shots: [{ from: 0, to: 90, label: id.endsWith('S01') ? 'b1.1' : 'b2.1' }],
          document: { revision: 1, beats: { items: [] } },
        })),
      });
    }
    const ev = /^\/api\/preview-evidence\/proj-seq\/?([a-f0-9-]{36})?$/.exec(url.pathname);
    if (ev) {
      if (ev[1]) return send(200, png, 'image/png');
      return send(201, { fingerprint: 'f'.repeat(64), evidence: (body?.frames ?? [45]).map((frame, i) => ({ captureId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, frame })) });
    }
    return send(404, { error: 'not found' });
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const studioUrl = `http://127.0.0.1:${server.address().port}`;
  const client = new StudioClient({ base: studioUrl, timeoutMs: 10000 });
  const utterances = [];
  const prepareAudio = async text => {
    utterances.push(text);
    return { publicPath: 'audio/p.mp3', sha256: 'c'.repeat(64), durationSec: 2.0 };
  };
  const log = () => {};

  try {
    await stage1.main({ flags: { series: 'demo-series', episode: 'ep01', root, source: 'source.txt', 'max-paras': '1', scenes: '1-1,2-2', force: true } }, { log });
    await stage1.main({ flags: { series: 'demo-series', episode: 'ep01', root, approve: true } }, { log });
    const base = episodePaths({ series:'demo-series', episode:'ep01', root });
    writeJson(base.seriesCasting, {
      characters: { later: { asset: 'eval/hero', name: 'Hải' } },
      locations: { market: { asset: 'eval/street', name: 'chợ' } },
      props: { absent: { asset: 'eval/unrelated', assetName: 'Mặt trăng' } },
    });
    await stage2.main({ flags: { series: 'demo-series', episode: 'ep01', root, 'no-images': true }, getAll: () => [] }, { client, log });
    const draft = readJson(paths.castingDraft);
    assert.equal(draft.scene, 'S01');
    assert.equal(draft.entities.characters.later, undefined);
    assert.equal(draft.entities.locations.market, undefined);
    assert.deepEqual(draft.entities.props, {});
    draft.entities.characters.minh = { ...(draft.entities.characters.minh ?? {}), asset: 'eval/hero', faceStyle: 'detailed', status: 'chosen' };
    draft.entities.locations.street = { asset: 'eval/street', status: 'chosen' };
    writeJson(paths.castingDraft, draft);
    await stage2.main({ flags: { series: 'demo-series', episode: 'ep01', root, lock: true, 'no-images': true }, getAll: () => [] }, { client, log });

    // IDE gate: S02 is blocked while S01 has not been approved by the human
    assert.equal(previousUnapprovedScene(paths, 'S01'), null);
    assert.equal(previousUnapprovedScene(paths, 'S02'), 'S01');
    assert.equal(activeEpisodeScene(paths), 'S01');
    const stepS02 = await sceneNextStep({ series: 'demo-series', episode: 'ep01', sceneId: 'S02', root });
    assert.equal(stepS02.next, 'blocked_previous_scene');
    assert.equal(stepS02.blockedBy, 'S01');
    const applyS02 = await sceneApply({ series: 'demo-series', episode: 'ep01', sceneId: 'S02', root, boundProjectId: 'proj-seq', client });
    assert.equal(applyS02.applied, false);
    assert.equal(applyS02.blockedBy, 'S01');

    const directedScenes = [];
    const provider = createMockProvider({
      onDirect: async ({ sceneId, currentDirection }) => {
        directedScenes.push(sceneId);
        const doc = structuredClone(currentDirection);
        doc.location = 'street';
        doc.cast = ['minh'];
        doc.beats.forEach(b => {
          b.cuts = [{ _intent: `Dàn dựng ${sceneId}`, ratio: 1, shot: 'medium', camera: 'drift', actors: [{ who: 'minh', pose: '站立', face: '认真', at: 'left' }] }];
        });
        return { direction: doc, usage: { inputTokens: 200, outputTokens: 100 } };
      },
      onReview: async ({ sceneId, packet }) => ({
        version: 1, scene: sceneId, documentRevision: packet.documentRevision,
        reviewer: 'mock-vision-qa', verdict: 'pass', checklist: [true, true, true, true], defects: [],
      }),
    });

    // 1. Explicit request for S02 before S01 is approved pauses immediately with 0 LLM calls
    const options = { series: 'demo-series', episode: 'ep01', root, studio: studioUrl };
    const deps = { client, prepareAudio, provider, log };
    for (const arg of [{ batch: true }, { concurrency: 2 }, { scenes: 'S01,S02' }]) {
      await assert.rejects(runAgentEpisode({ ...options, ...arg }, deps), { code: 'SINGLE_SCENE_ONLY' });
    }
    const jump = await runAgentEpisode({ series: 'demo-series', episode: 'ep01', root, studio: studioUrl, scenes: 'S02' }, { client, prepareAudio, provider, log });
    assert.equal(jump.state, 'awaiting-scene-approval');
    assert.equal(jump.blockedBy, 'S01');
    assert.deepEqual(directedScenes, []);
    assert.deepEqual(utterances, []);
    assert.equal(existsSync(paths.config), false);
    assert.equal(existsSync(scenePaths(paths, 'S02').sceneDir), false);

    // 2. Default run (no --scene) directs ONLY S01 (never rushes into S02) and scouts S01.resources.json
    const run1 = await runAgentEpisode({ series: 'demo-series', episode: 'ep01', root, studio: studioUrl }, { client, prepareAudio, provider, log });
    assert.deepEqual(directedScenes, ['S01']);
    assert.equal(run1.scenes.S01.status, 'ready-for-human-review');
    assert.equal(run1.scenes.S02, undefined);
    assert.deepEqual(utterances, ['Đoạn một Minh đứng ngoài phố.']);
    assert.equal(existsSync(join(paths.scenesDir,'S02.json')),false);
    assert.equal(existsSync(join(paths.scenesDir,'S02.brief.md')),false);
    assert.equal(existsSync(join(paths.scenesDir,'S02.resources.json')),false);
    const frozen = [paths.castingLock, paths.timingLock, paths.qaReport].map(file => readFileSync(file, 'utf8'));
    assert.equal(existsSync(join(paths.scenesDir, 'S01.resources.json')), true, 'per-scene resource pre-check ran automatically');

    // 3. Running again BEFORE human approves S01 pauses at S01 instead of rushing to S02
    const waitHuman = await runAgentEpisode({ series: 'demo-series', episode: 'ep01', root, studio: studioUrl }, { client, prepareAudio, provider, log });
    assert.equal(waitHuman.state, 'awaiting-scene-approval');
    assert.equal(waitHuman.awaitingScene, 'S01');
    assert.deepEqual(directedScenes, ['S01']);

    // 4. Human approves S01 → S02 unlocks and runs on the next invocation
    appendAgentEvent(paths, { type: 'human-label', scene: 'S01', verdict: 'pass', documentRevision: 1 });
    assert.equal(activeEpisodeScene(paths), 'S02');
    const two = scenePaths(paths, 'S02');
    // Existing episode-wide files cannot silently unlock a future scene.
    writeJson(base.castingLock, readJson(paths.castingLock));
    writeJson(base.timingLock, readJson(paths.timingLock));
    assert.equal((await sceneNextStep({ ...options, sceneId: 'S02' })).next, 'scene_casting');
    const before2 = await runAgentEpisode({ ...options, noImages: true }, deps);
    assert.equal(before2.state, 'awaiting-asset-approval');
    assert.match(before2.nextCommand, /--scene=S02 --lock/);
    assert.equal((await sceneNextStep({ ...options, sceneId: 'S02' })).next, 'scene_casting_approval');
    assert.equal(existsSync(two.timingLock), false);
    assert.equal(utterances.length, 1);
    const draft2 = readJson(two.castingDraft);
    assert.equal(draft2.scene, 'S02');
    assert.ok(draft2.entities.locations.market);
    assert.equal(draft2.entities.locations.street, undefined);
    draft2.entities.locations.street = draft.entities.locations.street;
    writeJson(two.castingDraft,draft2);
    await stage2.main({ flags: { ...options, scene: 'S02', lock: true }, getAll: () => [] }, {client,log});
    const run2 = await runAgentEpisode({ series: 'demo-series', episode: 'ep01', root, studio: studioUrl }, { client, prepareAudio, provider, log });
    assert.deepEqual(directedScenes, ['S01', 'S02']);
    assert.equal(run2.scenes.S02.status, 'ready-for-human-review');
    assert.equal(utterances.length, 2);
    assert.deepEqual(Object.keys(readJson(two.timingLock).scenes), ['S02']);
    assert.equal(readJson(two.castingLock).scene, 'S02');
    assert.equal(readJson(base.castingLock).scene, 'S01');
    assert.deepEqual(readJson(base.timingLock),readJson(paths.timingLock));
    assert.deepEqual([paths.castingLock, paths.timingLock, paths.qaReport].map(file => readFileSync(file, 'utf8')), frozen);
  } finally {
    await new Promise(ok => server.close(ok));
    rmSync(root, { recursive: true, force: true });
  }
});

test('stableDirection rollback + maxSceneCalls: mid-repair budget stop keeps valid Round-1 JSON on disk matching checkpointSha', async () => {
  const root = mkdtempSync(join(tmpdir(), 'safe-rollback-'));
  const paths = scenePaths(episodePaths({ series: 'demo-series', episode: 'ep01', root }), 'S01');
  mkdirSync(paths.seriesDir, { recursive: true });
  writeFileSync(join(paths.seriesDir, 'source.txt'), 'Minh đứng ngoài phố.');

  const h = c => c.repeat(64);
  const item = (id, name, extra = {}) => ({ id: h(id), name, width: 100, height: 100, bbox: [0, 0, 100, 100], ...extra });
  const catalog = [
    { id: 'eval/street', name: 'Đường phố', type: 'backgrounds', collection: 'eval', canvas: [1920, 1080], groups: { layers: [item('1', 'nền')] } },
    { id: 'eval/hero', name: 'Minh', type: 'characters', collection: 'eval', canvas: [900, 1200], groups: { poses: [item('2', '站立')], faces: [item('4', '认真', { style: 'detailed' })] } },
  ];
  const gradient = Buffer.alloc(96 * 54 * 3);
  for (let i = 0; i < 96 * 54; i++) { const v = Math.round((i % 96) * 255 / 95); gradient.fill(v, i * 3, i * 3 + 3); }
  const png = await sharp(gradient, { raw: { width: 96, height: 54, channels: 3 } }).png().toBuffer();

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    const send = (code, payload, type = 'application/json') => {
      res.writeHead(code, { 'Content-Type': type });
      res.end(type === 'application/json' ? JSON.stringify(payload) : payload);
    };
    if (url.pathname === '/api/library/catalog') return send(200, catalog);
    if (url.pathname === '/api/library/sheet' || url.pathname === '/api/library/combo') return send(200, png, 'image/png');
    if (url.pathname === '/api/psd-archive/search') return send(200, { items: [] });
    if (url.pathname === '/api/projects' && req.method === 'POST') return send(201, { id: 'proj-rb', title: 'ep01', revision: 0, scenes: [] });
    if (url.pathname === '/api/scene-plans/apply') return send(201, { created: true, sceneId: body.plan.id, documentRevision: 0, projectRevision: 1, duration: 90, warnings: [] });
    if (url.pathname === '/api/projects/proj-rb') return send(200, { id: 'proj-rb', fps: 30, scenes: [{ id: 'EP01-S01', title: 'S01', duration: 90, shots: [{ from: 0, to: 90, label: 'b1.1' }], document: { revision: 0, beats: { items: [] } } }] });
    const ev = /^\/api\/preview-evidence\/proj-rb\/?([a-f0-9-]{36})?$/.exec(url.pathname);
    if (ev) {
      if (ev[1]) return send(200, png, 'image/png');
      return send(201, { fingerprint: 'f'.repeat(64), evidence: (body?.frames ?? [45]).map((frame, i) => ({ captureId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, frame })) });
    }
    return send(404, { error: 'not found' });
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const studioUrl = `http://127.0.0.1:${server.address().port}`;
  const client = new StudioClient({ base: studioUrl, timeoutMs: 10000 });
  const prepareAudio = async () => ({ publicPath: 'audio/p.mp3', sha256: 'c'.repeat(64), durationSec: 2.0 });
  const log = () => {};

  try {
    await stage1.main({ flags: { series: 'demo-series', episode: 'ep01', root, source: 'source.txt', 'max-paras': '1', scenes: '1-1', force: true } }, { log });
    await stage1.main({ flags: { series: 'demo-series', episode: 'ep01', root, approve: true } }, { log });
    await stage2.main({ flags: { series: 'demo-series', episode: 'ep01', root, 'no-images': true }, getAll: () => [] }, { client, log });
    const draft = readJson(paths.castingDraft);
    draft.entities.characters.minh = { ...(draft.entities.characters.minh ?? {}), asset: 'eval/hero', faceStyle: 'detailed', status: 'chosen' };
    draft.entities.locations.street = { asset: 'eval/street', status: 'chosen' };
    writeJson(paths.castingDraft, draft);
    await stage2.main({ flags: { series: 'demo-series', episode: 'ep01', root, lock: true, 'no-images': true }, getAll: () => [] }, { client, log });

    const provider = createMockProvider({
      onDirect: async ({ currentDirection, round }) => {
        const doc = structuredClone(currentDirection);
        doc.location = 'street';
        doc.cast = ['minh'];
        doc.beats.forEach(b => {
          b.cuts = [{
            _intent: `Ý đồ vòng ${round}`,
            ratio: 1,
            shot: 'wide',
            camera: 'drift',
            // Round 2 repair introduces invalid field `particles: "water"` (reproducing EP09/S05 bug!)
            ...(round >= 2 ? { particles: 'water' } : {}),
            actors: [{ who: 'minh', pose: '站立', face: '认真', at: 'left' }],
          }];
        });
        return { direction: doc };
      },
      onReview: async ({ packet }) => ({
        version: 1, scene: 'S01', documentRevision: packet.documentRevision,
        reviewer: 'mock-vision-qa', verdict: 'revise', checklist: [false, true, true, true],
        defects: [{ cutId: 'b1.1', ruleId: 'A5', severity: 'major', observed: 'Chưa diễn hành động', fixHint: 'Thêm chuyển động' }],
      }),
    });

    // Cap this scene run to 3 calls: 1 (R1 direct) + 1 (R1 review) + 1 (R2 bad repair) → hits maxSceneCalls on R2 attempt 2!
    const paused = await runAgentEpisode(
      { series: 'demo-series', episode: 'ep01', root, studio: studioUrl, maxSceneCalls: 3, maxRepairRounds: 2, maxGuardRetries: 2, trustPolicy: null },
      { client, prepareAudio, provider, log },
    );
    assert.equal(paused.state, 'paused-budget');
    assert.equal(paused.scenes.S01.reason, 'maxSceneCalls');
    const savedOnDisk = readJson(join(paths.scenesDir, 'S01.json'));
    assert.equal(savedOnDisk.beats[0].cuts[0].particles, undefined, 'broken Round-2 patch was rolled back to Round-1 applied direction');
    assert.equal(directionSha(savedOnDisk), paused.scenes.S01.checkpoint.directionSha, 'disk SHA stays aligned with checkpoint SHA for zero-cost resume');
  } finally {
    await new Promise(ok => server.close(ok));
    rmSync(root, { recursive: true, force: true });
  }
});

test('brief & repair prompt upgrades: clone inventory dedup, elemental prop matching, and storyQuotes in repair prompt', () => {
  const b = new BudgetTracker({ maxSceneCalls: 2, maxTotalCalls: 10 });
  const t1 = b.reserve({ scene: 'S05' }); b.settle(t1, { scene: 'S05' });
  const t2 = b.reserve({ scene: 'S05' }); b.settle(t2, { scene: 'S05' });
  assert.throws(() => b.reserve({ scene: 'S05' }), e => e.code === 'BUDGET_EXCEEDED' && e.details.reason === 'maxSceneCalls');
  // Another scene in the same tracker is unaffected
  const tOther = b.reserve({ scene: 'S06' }); b.release(tOther);

  const shared = {
    asset: 'import/psd_naruto_coat',
    assetName: 'Naruto · Áo đen',
    name: 'Naruto',
    posePalette: { 站立: 'đứng', 结印: 'kết ấn' },
    facePalette: { 认真: 'nghiêm túc' },
    inventory: { poses: ['站立', '结印', '出拳'], faces: ['认真', '惊讶', '大喊'] },
  };
  const castingLock = {
    cast: { narutoClone1: shared, narutoClone2: shared, narutoClone3: shared },
    locations: { mountain: { asset: 'bg/m', assetName: 'Đỉnh núi' } },
    props: {
      kunai: { assetName: 'Kunai' },
      windBlade: { assetName: 'Lưỡi dao gió' },
      windBreath: { assetName: 'Luồng gió phun' },
      sakeCup: { assetName: 'Chén rượu' },
    },
  };
  const quote = '"Phong Độn: Phong Lai!" Hai phân thân kết ấn; từ trong miệng phun ra chakra hệ Phong bám chặt lên lưỡi kunai; vung dao chém đứt thủy lao!';
  const matchedProps = matchSceneProps(quote, castingLock).map(([k]) => k).sort();
  assert.deepEqual(matchedProps, ['kunai', 'windBlade', 'windBreath']);

  const storyBeats = { scenes: [{ id: 'S05', title: 'Phong Lai', beats: [{ id: 'b21', quote }] }] };
  const timingLock = { beats: { b21: { frames: 150, durationSec: 5, audioFrames: 140 } } };
  const md = renderBrief({
    sceneId: 'S05', episode: 'ep09', series: 'naruto-hac-hoa',
    storyBeats, castingLock, timingLock, registry: {},
    direction: { cast: ['narutoClone1', 'narutoClone2', 'narutoClone3'], location: 'mountain', beats: [{ ref: 'b21', cuts: [{ _intent: 'Phá thủy lao' }] }] },
    omitGuide: true,
  });
  assert.equal((md.match(/toàn bộ 3 nét mặt có thật/g) ?? []).length, 1, 'identical clone face inventory printed once, not 3 times');
  assert.match(md, /dùng chung toàn bộ bảng pose & nét mặt như `narutoClone1`/);
  assert.match(md, /### 1a\. Tình tiết bắt buộc phải thấy trên hình/);

  const repairPrompt = buildDirectorRepairPrompt({
    currentDirection: { beats: [{ ref: 'b22', cuts: [] }, { ref: 'b23', cuts: [] }] },
    reviewDefects: [{ cutId: 'b22.2', ruleId: 'A5', observed: 'x', fixHint: 'y' }],
    storyQuotes: { b22: 'Hai phân thân lao tới sau lưng Kisame.', b23: 'Tường nước chặn đứng hai thanh kunai.' },
  });
  assert.match(repairPrompt, /STORY_BEATS.*Tường nước chặn đứng hai thanh kunai/);
});
