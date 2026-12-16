import test from 'node:test';
import assert from 'node:assert/strict';
import { loadContext, auditTake } from './audit.mjs';
import { toFeedback, applyItem, runLoop, scopeViolations, framesToRecapture, twinDistance, evaluateFeedback } from './feedback.mjs';
import { buildCases } from './mutants.mjs';
import { readJson, INPUTS } from './contract.mjs';

const ctx = await loadContext({});
const auditFn = t => auditTake(t, ctx).findings;
const opts = { auditFn, template: ctx.template, assets: ctx.assets };
const cases = buildCases(), byId = id => cases.find(c => c.id === id);

test('feedback items carry cutId, frame, expected, observed, delta, owner, allowedOps', () => {
  const c3 = readJson(INPUTS.baseline);
  const items = toFeedback(auditFn(c3), c3);
  assert.ok(items.length > 0);
  for (const i of items) for (const k of ['cutId', 'frame', 'expected', 'observed', 'delta', 'owner', 'allowedOps', 'text']) assert.ok(k in i, `${k} in ${i.cutId} ${i.rule}`);
  const s1 = items.find(i => i.cutId === 'b24.4' && i.rule === 'S1');
  assert.deepEqual(s1.allowedOps, ['translate']);
  assert.equal(s1.delta.translate.length, 2);
  assert.ok(items.some(i => i.rule === 'M1' && i.allowedOps[0] === 'removeMist'));
});

test('a cut patch on a source defect lands within 25 px of the clean twin, touching only that cut', () => {
  const k = byId('src-chest');
  const res = runLoop(k.take, { ...opts, focus: [k.cutId], focusCategory: k.category });
  assert.deepEqual(res.cutsTouched, ['b24.4']);
  assert.equal(res.recapture.length, 3);
  const tw = twinDistance(res.take, byId('src-clean').take, 'b24.4', opts);
  assert.ok(tw.px <= 25 && tw.sameFx, JSON.stringify(tw));
});

test('scope check: another cut, timing or intent edited is a violation', () => {
  const t = readJson(INPUTS.baseline), u = structuredClone(t);
  u.cuts[0].layers[1][1] += 5; u.cuts[1].from += 1; u.cuts[2].intent = 'x';
  const v = scopeViolations(t, u, ['b24.4'], ['translate']);
  assert.ok(v.some(x => x.startsWith('b24.1')) && v.some(x => /b24.2: đổi id hoặc thời gian/.test(x)) && v.some(x => /b24.3: đổi intent/.test(x)));
});

test('frames to recapture: none for an identical take, three for one changed cut', () => {
  const t = readJson(INPUTS.baseline), u = structuredClone(t);
  assert.equal(framesToRecapture(t, t, opts).length, 0);
  u.cuts.find(c => c.id === 'b25.3').layers[1][1] += 40;
  assert.deepEqual(framesToRecapture(t, u, opts), [430, 470, 509]);
});

test('a patch that creates a new failure is rolled back (E2 b25.1: turning the fireball makes it cover a face)', () => {
  const res = runLoop(readJson(INPUTS.e2), { ...opts, focus: ['b25.1'], focusCategory: 'direction' });
  const rb = res.log.find(l => l.result === 'rollback');
  assert.ok(rb && rb.reasons.some(r => /lỗi mới: b25.1 F1/.test(r)), JSON.stringify(res.log.map(l => l.reasons)));
  assert.deepEqual(res.cutsTouched, []);
});

test('beat scope edits more cuts and more images than cut scope on the same defect', () => {
  const rows = evaluateFeedback([byId('dir-reversed')], { ...opts, twins: cases });
  const cut = rows.find(r => r.scope === 'cut'), beat = rows.find(r => r.scope === 'beat');
  assert.ok(cut.fixedByAudit && cut.matchesTwin);
  assert.ok(beat.cutsTouched.length > cut.cutsTouched.length && beat.recapture > cut.recapture);
});

test('rules without a fixed patch go to the director', () => {
  const k = byId('fx-jets-removed');
  const items = toFeedback(auditFn(k.take), k.take).filter(i => i.cutId === 'b24.4');
  assert.ok(items.length && items.every(i => i.owner === 'director' && i.allowedOps.length === 0));
  assert.equal(applyItem(k.take, items[0]), null);
});
