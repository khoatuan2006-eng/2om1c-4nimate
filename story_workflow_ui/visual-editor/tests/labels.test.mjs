import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeJson } from '../pipeline/common.mjs';
import { composePlan, guardScene } from '../pipeline/stage4-direct.mjs';
import { GOLDEN_SCENES, EVAL_CASTING_LOCK } from '../evals/golden-scenes.mjs';
import { guardHits, initLabels, labelProposals, regressLabeled, routeDefect, snapshotScene, triageSnapshot, validateLabels } from '../evals/labels.mjs';

function goldenPlan() {
  const g = GOLDEN_SCENES[0], dir = mkdtempSync(join(tmpdir(), 'labels-'));
  writeJson(join(dir, 't.json'), g.timingLock);
  const { plan } = composePlan({ direction: g.direction, storyBeats: g.storyBeats, castingLock: EVAL_CASTING_LOCK, timingLock: g.timingLock, paths: { timingLock: join(dir, 't.json') }, config: {} });
  return { g, plan };
}

test('labels: template, validation and routing to the cheapest catcher', () => {
  const packet = { sceneKey: 'S02', documentRevision: 4, cuts: [{ cutId: 'b9.1', quote: 'q', _intent: 'i' }, { cutId: 'b10.2' }] };
  const t = initLabels(packet, { labeler: 'khoa' });
  assert.equal(t._cuts.length, 2); assert.equal(t.verdict, null);
  assert.equal(validateLabels(t, { packet }).ok, false, 'verdict required');
  const good = { ...t, verdict: 'revise', defects: [{ cutId: 'b10.2', ruleId: 'A5', severity: 'major', owner: 'asset' }] };
  assert.deepEqual(validateLabels(good, { packet }).errors, []);
  const bad = { ...t, verdict: 'pass', defects: [{ cutId: 'b99.1', ruleId: 'Z9', severity: 'major', owner: 'me' }] };
  assert.equal(validateLabels(bad, { packet }).errors.length, 4);
  assert.equal(routeDefect({ ruleId: 'C7' }), 'guard');
  assert.equal(routeDefect({ ruleId: 'C6' }), 'reviewer-rubric');
  assert.equal(routeDefect({ ruleId: 'A5', owner: 'asset' }), 'asset-request');
  assert.equal(routeDefect({ ruleId: 'E4', owner: 'story' }), 'story-beats');
  assert.equal(routeDefect({ ruleId: 'X1' }, new Map([['X1', { measurability: 'plan', checks: [] }]])), 'new-guard');
  assert.deepEqual([...guardHits(['beat b1[2]: [C7] bàn', '[C2] bối cảnh street', 'no code'])], ['b1|C7', '*|C2']);
});

test('labels: frozen scenes are a regression set — a guardable human defect may never slip again', async () => {
  const { g, plan } = goldenPlan();
  // the human saw a table drawn over the hero in b1 (C7) and a missing reaction (A5, frames only)
  const broken = structuredClone(plan);
  const cut = broken.beats[0].cuts?.[0] ?? broken.beats[0];
  const heroAt = (cut.actors ?? [])[0]?.at;
  cut.props = [...(cut.props ?? []), { id: 'desk1', prop: 'bàn gỗ', at: typeof heroAt === 'number' ? heroAt : 600, z: 0 }];
  if (typeof heroAt !== 'number' && cut.actors?.[0]) cut.actors[0].at = 600;
  const labels = { scene: 'G01', verdict: 'revise', defects: [{ cutId: 'b1.1', ruleId: 'C7', severity: 'major' }, { cutId: 'b2.1', ruleId: 'A5', severity: 'major' }] };
  const review = { scene: 'G01', verdict: 'revise', defects: [{ cutId: 'b2.1', ruleId: 'A5', severity: 'major' }, { cutId: 'b1.1', ruleId: 'E2', severity: 'major' }] };
  const guard = guardScene({ plan: broken, timingLock: g.timingLock, castingLock: EVAL_CASTING_LOCK });
  assert.ok(guard.warnings.concat(guard.errors).some(m => /\[C7\]/.test(m)), 'fixture really trips C7');
  const snap = snapshotScene({ series: 'eval', episode: 'ep0', sceneId: 'G01', labels, plan: broken, castingLock: EVAL_CASTING_LOCK, timingLock: g.timingLock, review, guard });
  const tri = triageSnapshot(snap);
  assert.deepEqual(tri.map(r => [r.ruleId, r.route, r.caughtByGuard, r.caughtByReviewer]), [['C7', 'guard', true, false], ['A5', 'reviewer-rubric', false, true]]);

  const dir = mkdtempSync(join(tmpdir(), 'labeled-'));
  writeJson(join(dir, 'eval__ep0__G01.json'), snap);
  const ok = await regressLabeled({ dir });
  assert.equal(ok.ok, true); assert.equal(ok.defects, 2);
  assert.equal(ok.agreement.byCutAndRule.precision, 0.5); assert.equal(ok.agreement.byCutAndRule.recall, 0.5);

  // a later guard change that stops flagging C7 shows up as a slip
  const lenient = structuredClone(snap); lenient.plan.beats[0].cuts ? lenient.plan.beats[0].cuts[0].props.at(-1).z = 600 : lenient.plan.beats[0].props.at(-1).z = 600;
  writeJson(join(dir, 'eval__ep0__G01.json'), lenient);
  const slip = await regressLabeled({ dir });
  assert.equal(slip.ok, false);
  assert.equal(slip.slips[0].ruleId, 'C7');
  const prop = labelProposals(slip, { date: '2026-12-10' });
  assert.equal(prop.slips.length, 1); assert.equal(prop.date, '2026-12-10');
});
