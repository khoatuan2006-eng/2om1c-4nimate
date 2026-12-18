// Director check: a reviewer defect belongs to one cut. It is anchored to that cut (plan + frame), the common classes
// are fixed in code, and the next round looks at the same cut again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { anchorDefects, findCut, fixReviewDefects, parseCutId, recheckDefects } from '../agent-runtime/defect-anchor.mjs';
import { buildDirectorRepairPrompt, buildReviewerPrompt, createMockProvider } from '../agent-runtime/providers.mjs';
import { validateReviewReport } from '../pipeline/stage5-qa.mjs';
import { runAgentEpisode } from '../agent-runtime/orchestrator.mjs';
import { agentEventsPath } from '../agent-runtime/events.mjs';
import { episodePaths } from '../pipeline/common.mjs';
import { episodeFixture, fakeAudio } from '../test-episode-fixture.mjs';

const D = (cutId, ruleId, observed, extra = {}) => ({ cutId, ruleId, severity: 'major', observed, fixHint: 'Chỉnh lại cut này', ...extra });

// a tavern argument: wide, then the keeper looks away while Tsunade speaks, then a close on Naruto
const tavern = () => ({
  version: 1, scene: 'S01', location: 'tavern', persistStage: true, lockedStage: true, cast: ['naruto', 'tsunade', 'keeper'],
  beats: [
    { ref: 'b1', cuts: [
      { shot: 'wide', actors: [{ who: 'keeper', pose: '站立', at: 'left' }, { who: 'naruto', pose: '站立', at: 'center' }, { who: 'tsunade', pose: '双手抱胸', at: 'right' }] },
      { shot: 'medium', focus: 'tsunade', speech: { who: 'tsunade', fromQuote: true }, actors: [{ who: 'tsunade', pose: '怒视', at: 'right' }, { who: 'naruto', pose: '站立', at: 'center', look: 'left' }] },
    ] },
    { ref: 'b2', shot: 'close', focus: 'naruto', solo: true, actors: [{ who: 'naruto', pose: '站立', at: 'center' }] },
  ],
});

test('cut labels name one cut of the direction; anchored defects carry the plan and the frame of that cut', () => {
  assert.deepEqual(parseCutId('b1.2'), { ref: 'b1', cutIndex: 1 });
  assert.deepEqual(parseCutId('b1.2·thoại'), { ref: 'b1', cutIndex: 1 });
  assert.deepEqual(parseCutId('b2'), { ref: 'b2', cutIndex: null });
  const dir = tavern();
  assert.equal(findCut(dir, 'b1.2').cut, dir.beats[0].cuts[1]);
  assert.equal(findCut(dir, 'b2.1').cut, dir.beats[1], 'a beat without cuts is its own first cut');
  assert.equal(findCut(dir, 'b1.3'), null);
  const [a, b] = anchorDefects([D('b1.2·thoại', 'C12', 'Naruto quay lưng với Tsunade'), D('b9.1', 'C2', 'khung nhảy')], { direction: dir, cutImages: [{ cutId: 'b1.2', file: 'qa/S01/b1.2.jpg' }] });
  assert.equal(a.cutId, 'b1.2'); assert.equal(a.anchored, true); assert.deepEqual(a.at, { ref: 'b1', cutIndex: 1 });
  assert.equal(a.image, 'qa/S01/b1.2.jpg');
  assert.equal(a.cut.speaker, 'tsunade'); assert.deepEqual(a.cut.actors.map(x => x.who), ['tsunade', 'naruto']);
  assert.equal(a.cut.actors[1].look, 'left', 'the repair sees what the cut plans now');
  assert.equal(b.anchored, false);
});

test('the validator refuses a defect on a cut the packet does not have', () => {
  const packet = { sceneKey: 'S01', documentRevision: 2, cuts: [{ cutId: 'b1.1' }, { cutId: 'b1.2' }] };
  const review = d => ({ version: 1, scene: 'S01', documentRevision: 2, reviewer: 'vision', verdict: 'revise', checklist: [true, true, true, false], defects: [d] });
  assert.ok(validateReviewReport(review(D('b7.1', 'C2', 'camera nhảy ngang')), { packet }).errors.some(e => /không có trong packet/.test(e)));
  assert.ok(!validateReviewReport(review(D('b1.2·thoại', 'E4', 'bong bóng che mặt')), { packet }).errors.some(e => /không có trong packet/.test(e)));
});

test('common defect classes are fixed in code; the rest goes to the director untouched', () => {
  const dir = tavern();
  const out = fixReviewDefects(dir, [
    D('b1.2', 'C12', 'Naruto quay lưng lại với Tsunade khi bà đang mắng'),
    D('b2.1', 'C1', 'Chủ quán và Tsunade biến mất ở cận cảnh Naruto'),
    D('b1.2', 'B5', 'Tsunade thiếu biểu cảm giận dữ'),
  ]);
  const naruto = out.direction.beats[0].cuts[1].actors[1];
  assert.equal(naruto.look, undefined); assert.equal(naruto.faceTo, 'tsunade', 'the listener faces the speaker');
  assert.equal(out.direction.beats[0].cuts[1].actors[0].faceTo, 'naruto', 'and the speaker faces the listener');
  assert.equal(out.direction.beats[1].solo, undefined);
  assert.deepEqual(out.fixed.map(f => f.ruleId), ['C12', 'C1']);
  assert.deepEqual(out.remaining.map(d => d.ruleId), ['B5'], 'acting is the director\'s call');
  assert.equal(dir.beats[0].cuts[1].actors[1].look, 'left', 'input direction untouched');

  // C2: people look moved after a cut → everyone who already stood on the set is pinned
  const jump = fixReviewDefects(tavern(), [D('b1.2', 'C2', 'nhân vật trông như đổi chỗ sau khi đổi camera')]);
  assert.deepEqual(jump.direction.beats[0].cuts[1].actors.map(a => a.at), ['keep', 'keep']);
  assert.equal(jump.direction.beats[0].cuts[0].actors[0].at, 'left', 'the first placement stays');
  // a walking actor is not pinned
  const walk = tavern(); walk.beats[0].cuts[1].actors[1].motion = 'walk-in-left';
  assert.deepEqual(fixReviewDefects(walk, [D('b1.2', 'C2', 'trông như dời chỗ')]).direction.beats[0].cuts[1].actors.map(a => a.at), ['keep', 'center']);
});

test('recheck: each repaired defect is looked at again on the same cut and rule', () => {
  const rc = recheckDefects([D('b1.2', 'C12', 'x'), D('b2.1', 'C2', 'y')], [D('b2.1·thoại', 'C2.1', 'vẫn nhảy'), D('b3.1', 'B5', 'mới')]);
  assert.deepEqual(rc.fixed.map(d => d.cutId), ['b1.2']);
  assert.deepEqual(rc.persisted.map(d => d.cutId), ['b2.1']);
  assert.deepEqual(rc.added.map(d => d.cutId), ['b3.1']);
});

test('prompts: the repair names the cut and its frames, the reviewer gets the recheck list', () => {
  const dir = tavern();
  const [d] = anchorDefects([D('b1.2', 'B5', 'Tsunade thiếu biểu cảm')], { direction: dir, cutImages: [{ cutId: 'b1.2', file: 'x.jpg' }] });
  const repair = buildDirectorRepairPrompt({ currentDirection: dir, reviewDefects: [d], defectImages: [{ cutId: 'b1.2' }] });
  assert.match(repair, /REVIEW_DEFECTS \(mỗi lỗi thuộc ĐÚNG một cut[\s\S]*"at":\{"ref":"b1","cutIndex":1\}/);
  assert.match(repair, /DEFECT_IMAGES[^\n]*#1=b1\.2/);
  assert.doesNotMatch(repair, /x\.jpg/, 'file paths are not prompt text');
  const review = buildReviewerPrompt({ packet: { sceneKey: 'S01', cuts: [] }, recheck: [{ cutId: 'b1.2', ruleId: 'B5', observed: 'thiếu biểu cảm' }] });
  assert.match(review, /RECHECK[^\n]*cùng cutId và ruleId[^\n]*b1\.2/);
});

test('orchestrator: a defect fixed in code costs no repair call and is re-checked on the next round', async () => {
  const f = await episodeFixture();
  try {
    let directs = 0, reviews = 0, recheckSeen = null;
    const provider = createMockProvider({
      onDirect: async ({ currentDirection }) => {
        directs++;
        const doc = structuredClone(currentDirection); doc.location = 'street'; doc.cast = ['minh'];
        doc.beats.forEach(b => { b.cuts = [{ _intent: 'Minh giữa phố', ratio: 1, shot: 'medium', camera: 'off', solo: true, actors: [{ who: 'minh', pose: '站立', face: '认真', at: 'left' }] }]; });
        return { direction: doc };
      },
      onReview: async ({ packet, recheck }) => {
        reviews++;
        if (reviews === 1) return { version: 1, scene: 'S01', documentRevision: packet.documentRevision, reviewer: 'mock-vision-qa', verdict: 'revise', checklist: [true, true, true, false], defects: [D('b1.1', 'C1', 'Người đi đường biến mất khỏi phố ở cut này')] };
        recheckSeen = recheck;
        return { version: 1, scene: 'S01', documentRevision: packet.documentRevision, reviewer: 'mock-vision-qa', verdict: 'pass', checklist: [true, true, true, true], defects: [] };
      },
    });
    const out = await runAgentEpisode({ series: 'demo-series', episode: 'ep01', root: f.root, studio: f.studio, scenes: ['S01'], maxRepairRounds: 2, trustPolicy: null }, { client: f.client, prepareAudio: fakeAudio, provider, log: () => {} });
    const s1 = out.scenes?.S01 ?? out.state?.scenes?.S01 ?? out.run?.scenes?.S01;
    const events = readFileSync(agentEventsPath(episodePaths({ series: 'demo-series', episode: 'ep01', root: f.root })), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.equal(s1.status, 'ready-for-human-review', JSON.stringify(s1).slice(0, 1500));
    assert.equal(directs, 1, 'the C1 fix was done in code: no repair call');
    assert.deepEqual(recheckSeen?.map(d => `${d.cutId} ${d.ruleId}`), ['b1.1 C1'], 'the reviewer was told which cut to look at again');
    assert.deepEqual(s1.recheck?.fixed, ['b1.1 C1']);
    assert.match(s1.recheck.codeFixed[0], /b1\.1 C1: bỏ solo/);
    assert.ok(events.some(e => e.type === 'review-fix' && e.left === 0));
  } finally { f.close(); }
});
