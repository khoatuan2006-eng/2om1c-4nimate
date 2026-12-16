import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRepairRequest, applyRepairPatch, compareRepair, issueSignature, renderRepairPrompt, MAX_REPAIR_ROUNDS } from '../repair-feedback.mjs';
import { goldRestorePatch } from '../semantic-bench.mjs';
import { ep, clone, auditOf } from './helpers.mjs';

const mutant = () => { const d = clone(ep.gold); delete d.beats[1].cuts[0].speech; return d; };

test('the request names only the broken beat and keeps casting, timing and valid beats', () => {
  const req = auditOf(mutant()).request;
  assert.deepEqual(req.repairScope.beatIds, ['b2']);
  assert.deepEqual(req.preserve, ['casting', 'timing', 'validBeats']);
  assert.ok(req.validBeats.includes('b1') && !req.validBeats.includes('b2'));
  assert.deepEqual(req.problems.map(p => p.intentId), ['b2.ask']);
  assert.ok(req.problems[0].allowedActions.length > 0);
  assert.match(renderRepairPrompt(req), /chỉ sửa beat: b2/);
});

test('reviewed plan: fixable now vs needs engine/resource are kept apart', () => {
  const req = auditOf(ep.frozenPlan).request;
  assert.deepEqual(req.repairScope.beatIds.sort(), ['b1', 'b2', 'b3', 'b5']);
  assert.ok(req.notForDirector.some(n => n.intentId === 'b5.sit' && n.owner === 'resource'));
  assert.ok(!req.problems.some(p => ['b1.towel', 'b4.unzip', 'b5.sit'].includes(p.intentId)));
});

test('a repair that restores the gold beat fixes the problem with no regression', () => {
  const d = mutant(), before = auditOf(d);
  const applied = applyRepairPatch(d, goldRestorePatch(d, ep.gold, before.request.repairScope.beatIds), before.request);
  assert.equal(applied.ok, true);
  const cmp = compareRepair(before.audit, auditOf(applied.direction).audit, { request: before.request, beforeDirection: d, afterDirection: applied.direction });
  assert.equal(cmp.fixed.length, 1);
  assert.equal(cmp.regressions.length, 0);
  assert.deepEqual(cmp.untouchedChanged, []);
  assert.equal(cmp.stop, 'fixed');
});

test('a repair that fixes one thing and breaks another is caught as a regression', () => {
  const d = mutant(), before = auditOf(d);
  const patch = { patches: [{ ref: 'b2', cutIndex: 0, set: { speech: clone(ep.gold.beats[1].cuts[0].speech) }, remove: ['move'] }] };
  const applied = applyRepairPatch(d, patch, before.request);
  const cmp = compareRepair(before.audit, auditOf(applied.direction).audit, { request: before.request });
  assert.ok(cmp.regressions.some(r => r.intentId === 'b2.step'));
  assert.equal(cmp.progress, false);
});

test('patches outside the scope, casting changes and full directions are refused', () => {
  const d = mutant(), req = auditOf(d).request;
  const out = applyRepairPatch(d, { patches: [{ ref: 'b7', cutIndex: 0, set: { shot: 'wide' } }] }, req);
  assert.equal(out.outOfScope, 1); assert.equal(out.ok, false);
  assert.equal(JSON.stringify(out.direction), JSON.stringify(d));
  const cast = applyRepairPatch(d, { sceneSet: { stage: { location: 'forest' } }, patches: [] }, req);
  assert.ok(cast.issues.some(i => i.code === 'PATCH_CASTING'));
  const full = applyRepairPatch(d, { beats: [] }, req);
  assert.ok(full.issues.some(i => i.code === 'PATCH_FULL_DIRECTION'));
});

test('the loop stops: nothing to fix, no progress, at most two rounds', () => {
  assert.equal(MAX_REPAIR_ROUNDS, 2);
  assert.equal(auditOf(ep.gold).request.stop, 'nothing-to-fix');
  const a = auditOf(mutant()).audit;
  assert.equal(buildRepairRequest(a, { round: 2, history: [issueSignature(a.issues)] }).stop, 'no-progress');
  assert.equal(buildRepairRequest(a, { round: 3 }).stop, 'max-rounds');
  assert.equal(compareRepair(a, a, {}).stop, 'no-progress');
});
