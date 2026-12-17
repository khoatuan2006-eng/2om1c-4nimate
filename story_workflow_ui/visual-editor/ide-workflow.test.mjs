import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { readJson } from './pipeline/common.mjs';
import { createStudioMcp, WORKING_LAYER_V2_TOOLS } from './studio-mcp.mjs';
import { episodeFixture } from './test-episode-fixture.mjs';

const direct = dir => {
  const doc = structuredClone(dir);
  doc._understanding = 'Minh đi giữa phố một mình qua từng nhịp; cảm xúc bình thản, không có đối thủ, dễ hiểu sai thành cảnh rượt đuổi.';
  doc.location = 'street'; doc.cast = ['minh'];
  doc.beats.forEach((b, i) => { b.cuts = [{ _intent: `Minh giữa phố nhịp ${i + 1}`, ratio: 1, shot: 'wide', camera: 'drift', actors: [{ who: 'minh', pose: '站立', face: '认真', at: 'left' }] }]; });
  return doc;
};

test('IDE loop without any model API: next step → guard → apply → own review → explore options → human label → done', async () => {
  const f = await episodeFixture();
  const server = createStudioMcp({ baseUrl: f.studio + '/', projectId: 'proj-3', mode: 'v2', preproductionRoot: f.root });
  const client = new Client({ name: 'antigravity', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.equal(r.isError, undefined, `${name}: ${JSON.stringify(r.structuredContent)}`); return r.structuredContent.value; };
  const args = { series: 'demo-series', episode: 'ep01', sceneId: 'S01' };
  try {
    for (const t of ['scene_next_step', 'scene_resources', 'scene_apply', 'scene_review_submit', 'scene_label']) assert.ok(WORKING_LAYER_V2_TOOLS.includes(t), t);
    const brief = await call('scene_brief', args);
    assert.equal((await call('scene_next_step', args)).next, 'scene_resources', 'resources come before the shot list');
    const scouted = await call('scene_resources', args);
    assert.ok(scouted.actions > 0 && typeof scouted.markdown === 'string');
    assert.equal((await call('scene_next_step', args)).next, 'scene_brief');

    const { _understanding, ...silent } = direct(brief.currentDirection);
    assert.equal((await call('scene_guard_check', { ...args, direction: silent })).passed, true);
    assert.equal((await call('scene_next_step', args)).next, 'scene_understanding', 'intent is restated before anything reaches Studio');
    assert.equal((await call('scene_apply', args)).applied, false);
    assert.equal((await call('scene_guard_check', { ...args, direction: direct(brief.currentDirection) })).passed, true);
    assert.equal((await call('scene_next_step', args)).next, 'scene_apply');

    const applied = await call('scene_apply', args);
    assert.equal(applied.applied, true);
    assert.ok(f.calls.some(c => c.path === '/api/scene-plans/apply'));
    assert.equal((await call('scene_next_step', args)).next, 'scene_review_packet');

    const packet = await client.callTool({ name: 'scene_review_packet', arguments: args });
    assert.ok(packet.content.some(c => c.type === 'image'));
    assert.equal((await call('scene_next_step', args)).next, 'scene_review_submit');
    const cutIds = readJson(join(f.paths.scenesDir, 'S01.review-packet.json')).cuts.map(c => c.cutId);
    const observations = cutIds.map(cutId => ({ cutId, seen: `Minh đứng bên trái khung ở cut ${cutId}, mặt rõ` }));
    const { storyActions } = await import('./agent-runtime/ide-workflow.mjs');
    const actions = storyActions(f.paths, 'S01');
    assert.ok(actions.length, 'the fixture story has actions to account for');
    const storyCoverage = actions.map(a => ({ actionId: a.id, cutId: cutIds[0], how: `Minh diễn: ${a.text.slice(0, 40)}` }));
    const noStory = await call('scene_review_submit', { ...args, reviewer: 'antigravity', observations, defects: [] });
    assert.equal(noStory.saved, false, 'a review that skips the story actions is refused');
    assert.ok(noStory.errors.some(e => /storyCoverage/.test(e)));
    const blind = await call('scene_review_submit', { ...args, reviewer: 'antigravity', observations: [], defects: [] });
    assert.equal(blind.saved, false, 'a pass without looking at each cut is refused');
    assert.ok(blind.errors.some(e => /observations/.test(e)));

    const bad = await call('scene_review_submit', { ...args, reviewer: 'antigravity', observations, storyCoverage, defects: [{ cutId: 'b9.9', ruleId: 'C2', severity: 'major', observed: 'x', fixHint: 'y' }] });
    assert.equal(bad.saved, false);
    assert.ok(bad.errors.some(e => /b9\.9/.test(e)) && bad.errors.some(e => /fixHint/.test(e)));
    const own = await call('scene_review_submit', { ...args, reviewer: 'antigravity', observations, storyCoverage, defects: [{ cutId: 'b1.1', ruleId: 'C2', severity: 'major', observed: 'khung quá xa', fixHint: 'đổi sang medium' }] });
    assert.equal(own.saved, true); assert.deepEqual(own.routes.director, ['b1.1 [C2]']);
    assert.equal((await call('scene_next_step', args)).next, 'revise_direction', 'the agent fixes its own defects before asking the human');

    const clean = await call('scene_review_submit', { ...args, reviewer: 'antigravity', observations, storyCoverage, defects: [] });
    assert.equal(clean.verdict, 'pass');
    // V3: a clean self-review is not the end — the director re-shoots its weakest cuts and keeps the best frame
    const explore = await call('scene_next_step', args);
    assert.equal(explore.next, 'explore_options', 'a clean review goes on to search for better cuts, not straight to the human');
    assert.equal(explore.budget, 1, 'never more cuts than the scene has');
    assert.deepEqual(explore.cuts, ['b1.1']);
    const options = [
      { axis: 'framing', idea: 'cận Minh để thấy vẻ mặt khi đứng giữa phố', patch: { shot: 'close' } },
      { axis: 'staging', idea: 'Minh khoanh tay đứng lệch phải, phố trống bên trái', patch: { actors: [{ who: 'minh', pose: '双手抱胸', face: '认真', at: 'right' }] } },
    ];
    const seenAll = letters => Object.fromEntries(letters.map(l => [l, `ảnh ${l}: Minh trên phố, mặt rõ`]));
    const shown = await client.callTool({ name: 'scene_cut_options', arguments: { ...args, cut: cutIds[0], why: 'cut rộng phẳng, Minh nhỏ, không đọc được cảm xúc', options } });
    assert.ok(shown.content.some(c => c.type === 'image'), 'the director sees the options board');
    const board = shown.structuredContent.value;
    assert.equal(board.letters.length, 3, 'two options + the current cut: ' + JSON.stringify(board.rejected));
    assert.equal((await call('scene_next_step', args)).next, 'explore_options', 'a board waits for a choice');
    const opts1 = readJson(join(f.paths.scenesDir, 'S01.options.json')).pending.labels;
    const better = Object.keys(opts1).find(l => opts1[l].patch?.shot === 'close');
    const partial = await call('scene_cut_choose', { ...args, label: better, observations: { [better]: 'cận mặt Minh, rõ cảm xúc' }, reason: 'cận mặt kể được cảm xúc của Minh' });
    assert.equal(partial.kept, false, 'a choice must describe every option on the board');
    const chose = await call('scene_cut_choose', { ...args, label: better, observations: seenAll(board.letters), reason: 'cận mặt kể được cảm xúc của Minh, rõ hơn khung rộng' });
    assert.match(chose.next, /scene_next_step/);
    assert.equal((await call('scene_next_step', args)).next, 'scene_apply', 'the chosen option is applied, captured and reviewed again');
    assert.equal((await call('scene_apply', args)).applied, true);
    await client.callTool({ name: 'scene_review_packet', arguments: args });
    await call('scene_review_submit', { ...args, reviewer: 'antigravity', observations, storyCoverage, defects: [] });
    assert.equal((await call('scene_next_step', args)).next, 'human_label', 'an agent pass is never approval');

    const dir = mkdtempSync(join(tmpdir(), 'labeled-'));
    process.env.DOYIN_LABELED_DIR = dir;
    const human = await call('scene_label', { ...args, verdict: 'revise', defects: [{ cutId: 'b2.1', ruleId: 'C2', note: 'camera nhảy, nhân vật như đổi chỗ' }], reviewMinutes: 4 });
    assert.equal(human.saved, true);
    assert.equal(readJson(join(f.paths.scenesDir, 'S01.labels.json')).reviewMinutes, 4);
    assert.equal((await call('scene_next_step', args)).next, 'revise_direction');
    await call('scene_label', { ...args, verdict: 'pass', defects: [], reviewMinutes: 1 });
    assert.equal((await call('scene_next_step', args)).next, 'done');
    assert.ok(!f.calls.some(c => /export/.test(c.path)), 'never exports');
  } finally { delete process.env.DOYIN_LABELED_DIR; await client.close(); await server.close(); f.close(); }
});

test('episode report counts IDE rounds and the first human verdict', async () => {
  const { episodeReport } = await import('./evals/episode-report.mjs');
  const { episodePaths, writeJson } = await import('./pipeline/common.mjs');
  const { appendAgentEvent } = await import('./agent-runtime/events.mjs');
  const { mkdtempSync, mkdirSync } = await import('node:fs');
  const root = mkdtempSync(join(tmpdir(), 'ide-report-'));
  const paths = episodePaths({ series: 's', episode: 'e', root });
  mkdirSync(paths.scenesDir, { recursive: true });
  writeJson(paths.storyBeats, { scenes: [{ id: 'S01' }, { id: 'S02' }] });
  writeJson(join(paths.scenesDir, 'S01.json'), { beats: [{ ref: 'b1', recipe: 'two_shot_talk' }] });
  writeJson(join(paths.scenesDir, 'S01.ide-rounds.json'), { rounds: 2 });
  writeJson(join(paths.scenesDir, 'S01.labels.json'), { verdict: 'pass', defects: [], reviewMinutes: 3 });
  appendAgentEvent(paths, { type: 'human-label', scene: 'S01', verdict: 'revise' });
  appendAgentEvent(paths, { type: 'human-label', scene: 'S01', verdict: 'pass' });
  const r = episodeReport(paths);
  assert.equal(r.scenes.S01.mode, 'ide');
  assert.equal(r.scenes.S01.status, 'human-passed');
  assert.equal(r.scenes.S01.rounds, 2);
  assert.equal(r.scenes.S01.firstPass, false, 'the first human verdict was revise');
  assert.equal(r.scenes.S02.status, 'not-started');
});
