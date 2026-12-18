import { scenePaths } from '../pipeline/scene-scope.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { StudioClient, episodePaths, readJson, writeJson } from '../pipeline/common.mjs';
import { appendMetric, extractRuleCodes, formatMetricsSummary, readMetrics, summarizeMetrics } from '../pipeline/metrics.mjs';
import { approveAssetRequest, createAssetRequest, fulfillAssetRequest, listAssetRequests, manualPromptProvider } from '../pipeline/asset-request.mjs';
import * as stage1 from '../pipeline/stage1-beats.mjs';
import * as stage3 from '../pipeline/stage3-timing.mjs';
import * as stage4 from '../pipeline/stage4-direct.mjs';
import * as stage5 from '../pipeline/stage5-qa.mjs';
import { compareEvalReports, runEpisodeEval, runGoldenEval } from '../evals/run-eval.mjs';
import { GOLDEN_SCENES, NEGATIVE_MUTANTS } from '../evals/golden-scenes.mjs';
import { renderAnchorOverlaySvg, suggestAnchorsFromPng } from '../assets/pose-anchor-suggest.mjs';

const quiet = () => { const lines = []; return { log: m => lines.push(String(m)), lines }; };

function makeEpisodeFixture(ep = 'ep01') {
  const root = mkdtempSync(join(tmpdir(), 'phase2-'));
  const paths = scenePaths(episodePaths({ series: 'demo-series', episode: ep, root }), 'S01');
  mkdirSync(paths.seriesDir, { recursive: true });
  writeFileSync(join(paths.seriesDir, 'source.txt'), 'Đoạn một trong rừng.\n\n"Đoạn hai nói gì?" Minh hỏi.');
  return { root, paths, args: (flags, multi = {}) => ({ flags: { series: 'demo-series', episode: ep, root, ...flags }, getAll: k => multi[k] ?? [] }) };
}

test('Phase 2.1 metrics summarize guard pass rates, detach signal, promotion candidates, and record Stage 4/5 hooks', async () => {
  const ctx = makeEpisodeFixture('ep01');
  const out = quiet();
  try {
    assert.deepEqual(extractRuleCodes(['[C3] lỗi 1', '[D2] lỗi 2', '[C3] lặp']), ['C3', 'D2']);

    // Synthetic metrics log for promotion threshold check
    appendMetric(ctx.paths, { event: 'stage4_guard', episode: 'ep01', scene: 'S01', errorsCount: 1, warningsCount: 0, ruleCodes: ['C3'] });
    appendMetric(ctx.paths, { event: 'stage4_guard', episode: 'ep01', scene: 'S01', errorsCount: 0, warningsCount: 1, ruleCodes: ['D2'] });
    appendMetric(ctx.paths, { event: 'stage4_guard', episode: 'ep01', scene: 'S02', errorsCount: 0, warningsCount: 1, ruleCodes: ['D2'] });
    appendMetric(ctx.paths, { event: 'stage4_guard', episode: 'ep01', scene: 'S03', errorsCount: 0, warningsCount: 1, ruleCodes: ['D2'] });
    appendMetric(ctx.paths, { event: 'scene_detached', episode: 'ep01', scene: 'S01', detachedFields: ['speech'] });
    appendMetric(ctx.paths, { event: 'stage4_apply', episode: 'ep01', scene: 'S02' });

    const summary = summarizeMetrics(readMetrics(ctx.paths, { episode: 'ep01' }), { promotionThreshold: 3 });
    assert.equal(summary.totalGuardRuns, 4);
    assert.equal(summary.firstPassCount, 3);
    assert.equal(summary.firstPassRate, 0.75);
    assert.equal(summary.detachCount, 1);
    assert.equal(summary.detachRate, 0.5);
    assert.deepEqual(summary.detachedScenes, ['S01']);
    assert.equal(summary.promotionCandidates[0].key, 'D2');
    assert.equal(summary.promotionCandidates[0].count, 3);
    assert.match(formatMetricsSummary(summary, { series: 'demo-series', episode: 'ep01' }), /Ứng viên nâng cấp/);

    // Real Stage 4 + Stage 5 telemetry hooks against a fake Studio returning 409 SCENE_DETACHED
    await stage1.main(ctx.args({ source: 'source.txt', 'max-paras': '1', scenes: '1-2' }), out);
    await stage1.main(ctx.args({ approve: true }), out);
    writeJson(ctx.paths.castingLock, {
      cast: { hero: { asset: 'eval/hero', name: 'Minh', faceStyle: 'detailed', posePalette: { '站立': 'đứng' }, facePalette: { '认真': 'nghiêm túc' } } },
      locations: { street: { asset: 'eval/street', assetName: 'Phố' } },
      props: {},
    });
    await stage3.main(ctx.args({ speed: '1.5' }), { prepareAudio: async () => ({ publicPath: 'audio/a.mp3', sha256: 'c'.repeat(64), durationSec: 1.5 }), log: out.log });
    await stage4.main(ctx.args({ init: 'S01' }), { log: out.log });
    const s1 = readJson(join(ctx.paths.scenesDir, 'S01.json'));
    s1.location = 'street';
    s1.beats.forEach((b, i) => {
      b.cuts[0]._intent = `Ý đồ kiểm metric ${i}`;
      b.cuts[0].actors = [{ who: 'hero', pose: '站立', face: '认真', at: 'left' }];
    });
    writeJson(join(ctx.paths.scenesDir, 'S01.json'), s1);

    const png = await sharp({ create: { width: 64, height: 36, channels: 3, background: '#223344' } }).png().toBuffer();
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/api/scene-plans/apply') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'SCENE_DETACHED', code: 'SCENE_DETACHED' }));
      }
      if (url.pathname === '/api/projects/p1') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ id: 'p1', fps: 30, scenes: [{ id: 'EP01-S01', title: 'S01', duration: 60, planState: { status: 'detached' }, shots: [{ from: 0, to: 60, label: 'b1.1' }], document: { revision: 2, beats: { items: [] } } }] }));
      }
      if (url.pathname === '/api/preview-evidence/p1') {
        res.writeHead(201, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ fingerprint: 'f'.repeat(64), evidence: [{ captureId: '00000000-0000-4000-8000-000000000001', frame: 30 }] }));
      }
      if (url.pathname.startsWith('/api/preview-evidence/p1/')) {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(png);
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise(ok => server.listen(0, '127.0.0.1', ok));
    const client = new StudioClient({ base: `http://127.0.0.1:${server.address().port}`, timeoutMs: 5000 });
    try {
      await assert.rejects(
        () => stage4.main(ctx.args({ apply: true, scene: 'S01', project: 'p1' }), { client, log: out.log }),
        /SCENE_DETACHED/
      );
      await stage5.main(ctx.args({ project: 'p1', scene: 'S01' }), { client, log: out.log });
      writeJson(join(ctx.paths.scenesDir, 'S01.review.json'), {
        version: 1, scene: 'S01', documentRevision: 2, reviewer: 'vision-qa', verdict: 'revise',
        checklist: [true, false, true, true],
        defects: [{ cutId: 'b1.1', ruleId: 'C4', severity: 'major', observed: 'Đạo cụ hơi lệch tay', fixHint: 'Dùng prop.attach hand' }],
      });
      await stage5.main(ctx.args({ 'validate-review': 'S01' }), { log: out.log });

      const allEntries = readMetrics(ctx.paths, { episode: 'ep01' });
      assert.ok(allEntries.some(e => e.event === 'stage4_guard' && e.scene === 'S01'));
      assert.ok(allEntries.some(e => e.event === 'scene_detached' && e.source === 'stage4-apply'));
      assert.ok(allEntries.some(e => e.event === 'scene_detached' && e.source === 'stage5-qa'));
      assert.ok(allEntries.some(e => e.event === 'stage5_review' && e.defectRules.includes('C4')));
    } finally {
      await new Promise(ok => server.close(ok));
    }
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('Phase 2.2 Golden Eval passes all golden scenes, catches every mutant, compares baseline and evaluates an episode', async () => {
  const report = await runGoldenEval();
  const expectedGoldens = GOLDEN_SCENES.length;
  assert.ok(expectedGoldens >= 5);
  assert.equal(report.summary.goldenTotal, expectedGoldens);
  assert.equal(report.summary.goldenPassed, expectedGoldens);
  assert.equal(report.summary.compilePassed, expectedGoldens);
  assert.equal(report.summary.totalWarnings, 0);
  assert.equal(report.summary.mutantTotal, NEGATIVE_MUTANTS.length);
  assert.equal(report.summary.mutantCaught, report.summary.mutantTotal);

  // Compare against a worse baseline to verify regression/improvement deltas
  const baseline = structuredClone(report);
  baseline.goldenResults[0].passed = false;
  baseline.summary.goldenPassed = expectedGoldens - 1;
  baseline.summary.goldenPassRate = +((expectedGoldens - 1) / expectedGoldens).toFixed(3);
  baseline.summary.totalWarnings = 2;
  const cmp = compareEvalReports(report, baseline);
  assert.equal(cmp.goldenPassDelta, +(1 - baseline.summary.goldenPassRate).toFixed(3));
  assert.equal(cmp.warningDelta, -2);
  assert.deepEqual(cmp.improvedCases, ['G01-dialogue-two-shot']);
  assert.deepEqual(cmp.regressedCases, []);

  // Episode eval on a real fixture episode
  const ctx = makeEpisodeFixture('ep01');
  const out = quiet();
  try {
    await stage1.main(ctx.args({ source: 'source.txt', 'max-paras': '1', scenes: '1-2' }), out);
    await stage1.main(ctx.args({ approve: true }), out);
    writeJson(ctx.paths.castingLock, {
      cast: { hero: { asset: 'eval/hero', name: 'Minh', faceStyle: 'detailed', posePalette: { '站立': 'đứng' }, facePalette: { '认真': 'nghiêm túc' } } },
      locations: { street: { asset: 'eval/street', assetName: 'Phố' } },
      props: {},
    });
    await stage3.main(ctx.args({ speed: '1.5' }), { prepareAudio: async () => ({ publicPath: 'audio/a.mp3', sha256: 'c'.repeat(64), durationSec: 1.5 }), log: out.log });
    await stage4.main(ctx.args({ init: 'S01' }), { log: out.log });
    const s1 = readJson(join(ctx.paths.scenesDir, 'S01.json'));
    s1.location = 'street';
    s1.beats.forEach((b, i) => {
      b.cuts[0]._intent = `Ý đồ episode eval ${i}`;
      b.cuts[0].actors = [{ who: 'hero', pose: '站立', face: '认真', at: 'left' }];
    });
    writeJson(join(ctx.paths.scenesDir, 'S01.json'), s1);

    const epReport = runEpisodeEval({ series: 'demo-series', episode: 'ep01', root: ctx.root });
    assert.equal(epReport.summary.scenesTotal, 1);
    assert.equal(epReport.summary.guardCleanCount, 1);
    assert.equal(epReport.summary.guardPassRate, 1);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('Phase 2.3a pose-anchor-suggest estimates head/chest/hand coordinates from sprite silhouette and rejects empty PNG', async () => {
  // Synthetic 200x300 sprite with head (80..120, 30..80), torso (75..125, 80..220), outstretched right arm (125..185, 110..135) & left arm (25..75, 120..145)
  const svgSprite = `
    <svg xmlns="http://www.w3.org/2000/svg" width="200" height="300">
      <rect x="80" y="30" width="40" height="50" fill="#ffcc99"/>
      <rect x="75" y="80" width="50" height="140" fill="#3366cc"/>
      <rect x="125" y="110" width="60" height="25" fill="#ffcc99"/>
      <rect x="25" y="120" width="50" height="25" fill="#ffcc99"/>
      <rect x="80" y="220" width="18" height="60" fill="#222222"/>
      <rect x="102" y="220" width="18" height="60" fill="#222222"/>
    </svg>`;
  const spritePng = await sharp(Buffer.from(svgSprite)).png().toBuffer();
  const suggestion = await suggestAnchorsFromPng(spritePng);
  assert.equal(suggestion.width, 200);
  assert.equal(suggestion.height, 300);
  assert.ok(Math.abs(suggestion.points.head.x - 100) <= 5, `head.x=${suggestion.points.head.x}`);
  assert.ok(Math.abs(suggestion.points.chest.x - 100) <= 10, `chest.x=${suggestion.points.chest.x}`);
  assert.ok(suggestion.points.hand.x >= 175 && suggestion.points.hand.x <= 185, `hand.x=${suggestion.points.hand.x}`);
  assert.ok(suggestion.points.hand.y >= 110 && suggestion.points.hand.y <= 135, `hand.y=${suggestion.points.hand.y}`);
  assert.ok(suggestion.points.hand2.x >= 25 && suggestion.points.hand2.x <= 32, `hand2.x=${suggestion.points.hand2.x}`);
  assert.equal(suggestion.points.hand.normalized.length, 2);

  const overlay = renderAnchorOverlaySvg(200, 300, suggestion.points);
  assert.match(overlay, /<svg /);
  assert.match(overlay, /hand:/);

  const emptyPng = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  await assert.rejects(() => suggestAnchorsFromPng(emptyPng), /trong suốt/);
});

test('Phase 2.3b asset-request enforces Rule A2 approval gate and supports pluggable providers', async () => {
  const ctx = makeEpisodeFixture('ep01');
  try {
    // Reject forbidden action-illustration kind
    assert.throws(
      () => createAssetRequest(ctx.paths, { id: 'bad-1', scene: 'S01', kind: 'action-illustration', targetKey: 'fight', description: 'Tranh đánh nhau 16:9' }),
      /INVALID_ASSET_KIND|cấm vẽ hành động/
    );

    const { file, record } = createAssetRequest(ctx.paths, {
      id: 'req-wallet',
      scene: 'S01',
      kind: 'prop-png',
      targetKey: 'frogWallet',
      description: 'Ví cóc xanh há miệng bằng PNG nền trong suốt',
    });
    assert.equal(record.status, 'pending-approval');
    assert.ok(existsSync(file));

    // Must block provider execution before Rule A2 approval
    await assert.rejects(
      () => fulfillAssetRequest(file, { provider: manualPromptProvider }),
      err => err.code === 'A2_UNAPPROVED' && /\[A2\]/.test(err.message)
    );

    // Approve then fulfill with manualPromptProvider and custom mock provider
    const approved = approveAssetRequest(file, { approvedBy: 'director-khoa', note: 'OK tạo prop' });
    assert.equal(approved.status, 'approved');

    const manualDone = await fulfillAssetRequest(file);
    assert.equal(manualDone.status, 'fulfilled');
    assert.equal(manualDone.fulfillment.provider, 'manual-prompt');
    assert.match(manualDone.fulfillment.result.prompt, /transparent background/);

    const customProvider = { name: 'mock-imagegen', async generate(req) { return { assetPath: `generated/${req.id}.png` }; } };
    const customDone = await fulfillAssetRequest(file, { provider: customProvider });
    assert.equal(customDone.fulfillment.provider, 'mock-imagegen');
    assert.equal(customDone.fulfillment.result.assetPath, 'generated/req-wallet.png');
    assert.equal(listAssetRequests(ctx.paths).length, 1);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});
