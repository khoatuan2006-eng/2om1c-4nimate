import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoundKeeper, defectScore, routeDefects, routeReviewDefect } from '../agent-runtime/defect-routing.mjs';
import { computeTrustPolicy, trustMode } from '../evals/labels.mjs';
import { createMockProvider } from '../agent-runtime/providers.mjs';
import { runAgentEpisode } from '../agent-runtime/orchestrator.mjs';
import { episodeFixture, fakeAudio } from '../test-episode-fixture.mjs';

const D = (cutId, ruleId, observed, extra = {}) => ({ cutId, ruleId, severity: 'major', observed, fixHint: 'Chỉnh lại cut này', ...extra });

test('routing: dialogue the plan cannot see goes to the story, repeated pose defects to assets, process to a human', () => {
  assert.equal(routeReviewDefect(D('b9.1', 'A5', 'Thoại bị cắt mất vế sau câu')), 'story');
  assert.equal(routeReviewDefect(D('b9.1', 'A5', 'Thoại bị cắt mất vế sau câu'), { planFindings: ['beat b9[0]: [E4] bong bóng cắt mất vế sau'] }), 'director');
  const pose = D('b10.2', 'A5', 'Naruto ôm đầu sai hành động lời dẫn', { fixHint: 'pose hai tay che hạ bộ' });
  assert.equal(routeReviewDefect(pose), 'director', 'first time: the director may find a pose');
  assert.equal(routeReviewDefect(pose, { previous: [pose] }), 'asset', 'survived a repair: the pose does not exist');
  assert.equal(routeReviewDefect(D('b3.1', 'C2', 'khung quá xa'), { previous: [D('b3.1', 'C2', 'x')] }), 'human');
  assert.equal(routeReviewDefect(D('b1.1', 'A4', 'tự duyệt')), 'human');
  assert.equal(routeReviewDefect(D('b1.1', 'C2', 'khung quá xa')), 'director');
  const r = routeDefects([D('b1.1', 'C2', 'xa'), D('b9.1', 'E4', 'thiếu câu thoại')], {});
  assert.deepEqual([r.director.length, r.story.length], [1, 1]);
});

test('keeper and trust policy', () => {
  const k = createRoundKeeper();
  assert.equal(k.offer({ round: 1, defects: [D('a', 'C2', 'x')] }).regressed, false);
  const r2 = k.offer({ round: 2, defects: [D('a', 'C2', 'x'), D('b', 'C3', 'y'), D('c', 'E4', 'z', { severity: 'minor' })] });
  assert.equal(r2.regressed, true); assert.equal(r2.best.round, 1);
  assert.equal(defectScore([{ severity: 'blocker' }, { severity: 'minor' }]), 3.5);

  const snap = (labels, review) => ({ labels: { defects: labels }, review: { defects: review } });
  const snaps = Array.from({ length: 5 }, () => snap([D('b1.1', 'C2', '')], [D('b1.1', 'C2', ''), D('b2.1', 'A5', '')]));
  const p = computeTrustPolicy(snaps);
  assert.equal(p.rules.C2.mode, 'auto'); assert.equal(p.rules.C2.precision, 1);
  assert.equal(p.rules.A5.mode, 'human'); assert.equal(p.rules.A5.precision, 0);
  assert.equal(trustMode(p, 'A5.2'), 'human'); assert.equal(trustMode(p, 'E7'), null);
  assert.equal(routeReviewDefect(D('b2.1', 'A5', 'thiếu diễn xuất'), { trust: p }), 'human');
  assert.equal(routeReviewDefect(D('b2.1', 'A5', '[pixel:blank] khung đen'), { trust: p }), 'director', 'pixel findings are measured, not judged');
});

const directing = ({ currentDirection, round }) => {
  const doc = structuredClone(currentDirection);
  doc.location = 'street'; doc.cast = ['minh'];
  doc.beats.forEach(b => { b.cuts = [{ _intent: `Minh giữa phố vòng ${round}`, ratio: 1, shot: round === 1 ? 'wide' : 'medium', camera: 'off', actors: [{ who: 'minh', pose: '站立', face: '认真', at: 'left' }] }]; });
  return { direction: doc, usage: { inputTokens: 100, outputTokens: 50 } };
};

test('orchestrator: a repair that makes the review worse is rolled back to the best round (run 7 replay)', async () => {
  const applied = [];
  const f = await episodeFixture({ onApply: body => applied.push(body.plan.beats[0].cuts?.[0]?.shot ?? body.plan.beats[0].shot) });
  try {
    let reviews = 0;
    const provider = createMockProvider({
      onDirect: async args => directing(args),
      onReview: async ({ packet }) => {
        reviews++;
        const defects = reviews === 1 ? [D(packet.cuts[0].cutId, 'C2', 'khung quá xa')] : [D(packet.cuts[0].cutId, 'C2', 'vẫn xa'), D(packet.cuts[0].cutId, 'B5', 'thiếu diễn xuất'), D(packet.cuts[0].cutId, 'D1', 'đứng im')];
        return { version: 1, scene: 'S01', documentRevision: packet.documentRevision, reviewer: 'mock-vision-qa', verdict: 'revise', checklist: [true, false, true, true], defects };
      },
    });
    const out = await runAgentEpisode({ series: 'demo-series', episode: 'ep01', root: f.root, studio: f.studio, scenes: ['S01'], maxRepairRounds: 2, trustPolicy: null }, { client: f.client, prepareAudio: fakeAudio, provider, log: () => {} });
    const s1 = out.scenes?.S01 ?? out.state?.scenes?.S01 ?? out.run?.scenes?.S01;
    assert.equal(s1.status, 'needs-human-attention', JSON.stringify(s1));
    assert.equal(s1.revertedToRound, 1, JSON.stringify(s1).slice(0, 1500));
    assert.equal(s1.defects.length, 1, 'the human sees the best round, not the regression');
    assert.deepEqual(applied.slice(-1), ['wide'], 'Studio was re-applied with the round-1 direction');
  } finally { f.close(); }
});

test('orchestrator: when nothing left is the director’s, the scene goes to a human without a repair round', async () => {
  const f = await episodeFixture();
  try {
    let directs = 0;
    const provider = createMockProvider({
      onDirect: async args => { directs++; return directing(args); },
      onReview: async ({ packet }) => ({ version: 1, scene: 'S01', documentRevision: packet.documentRevision, reviewer: 'mock-vision-qa', verdict: 'revise', checklist: [true, true, true, false], defects: [D(packet.cuts[0].cutId, 'A5', 'Thiếu câu thoại hỏi của Tsunade')] }),
    });
    const out = await runAgentEpisode({ series: 'demo-series', episode: 'ep01', root: f.root, studio: f.studio, scenes: ['S01'], maxRepairRounds: 2, trustPolicy: null }, { client: f.client, prepareAudio: fakeAudio, provider, log: () => {} });
    const s1 = out.scenes?.S01 ?? out.state?.scenes?.S01 ?? out.run?.scenes?.S01;
    assert.equal(s1.status, 'needs-human-attention', JSON.stringify(s1));
    assert.equal(s1.handOff?.story?.length, 1, JSON.stringify(s1).slice(0, 1500));
    assert.equal(directs, 1, 'no repair call was spent');
  } finally { f.close(); }
});

test('watchdog + checkpoint: a hung capture fails only that scene; the retry resumes without a new director call', async () => {
  const { withWatchdog } = await import('../agent-runtime/orchestrator.mjs');
  await assert.rejects(withWatchdog(new Promise(() => {}), 20, 'x'), e => e.code === 'WATCHDOG_TIMEOUT');
  assert.equal(await withWatchdog(Promise.resolve(7), 20, 'x'), 7);

  let hang = true;
  const f = await episodeFixture();
  const origFetch = f.client.fetch;
  f.client.fetch = async (url, init) => (hang && /preview-evidence/.test(String(url)) ? new Promise(() => {}) : origFetch(url, init));
  try {
    let directs = 0;
    const provider = createMockProvider({
      onDirect: async args => { directs++; return directing(args); },
      onReview: async ({ packet }) => ({ version: 1, scene: 'S01', documentRevision: packet.documentRevision, reviewer: 'mock-vision-qa', verdict: 'pass', checklist: [true, true, true, true], defects: [] }),
    });
    const opts = { series: 'demo-series', episode: 'ep01', root: f.root, studio: f.studio, scenes: ['S01'], trustPolicy: null, stepTimeoutMs: 1500 };
    const first = await runAgentEpisode(opts, { client: f.client, prepareAudio: fakeAudio, provider, log: () => {} });
    const s1 = first.scenes?.S01 ?? first.state?.scenes?.S01;
    assert.equal(s1.status, 'failed'); assert.equal(s1.error.code, 'WATCHDOG_TIMEOUT');
    assert.equal(s1.checkpoint.step, 'applied');
    assert.equal(directs, 1);
    hang = false;
    const again = await runAgentEpisode({ ...opts, retryFailed: true, stepTimeoutMs: 15000 }, { client: f.client, prepareAudio: fakeAudio, provider, log: () => {} });
    const s2 = again.scenes?.S01 ?? again.state?.scenes?.S01;
    assert.equal(s2.status, 'ready-for-human-review', JSON.stringify(s2));
    assert.equal(directs, 1, 'resumed from the applied checkpoint: no second director call');
  } finally { f.close(); }
});
