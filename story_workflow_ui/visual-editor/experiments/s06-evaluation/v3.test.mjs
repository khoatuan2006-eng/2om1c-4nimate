// node --test visual-editor/experiments/s06-evaluation/v3.test.mjs
// V2 detection on the cases Team Local found, contract validation, blind/rename/order invariance, cheats, rollback.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadContext, auditTakeV2, assignSources } from './audit-v2.mjs';
import { buildFixtures } from './fixtures-v3.mjs';
import { loadCandidates, applyPatch, contentHash, resolveRel } from './candidates.mjs';
import { selectAndCompose } from './selector.mjs';
import { buildContractFixtures } from './contract-fixtures.mjs';

const ctx = await loadContext({});
const FX = buildFixtures();
const fails = (take, cutId) => auditTakeV2(take, ctx).findings.filter(f => f.cutId === cutId && f.status === 'fail').map(f => f.rule);
const byId = id => FX.find(k => k.id === id);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't2v3-'));
const MAN = buildContractFixtures(tmp);

test('V2 catches what V1 missed on real takes (Team Local labels)', () => {
  assert.ok(fails(byId('tl-c3-cut-b24.4').take, 'b24.4').includes('S1path'), 'C3 per-cut patch: fire from behind a head');
  assert.ok(fails(byId('tl-e2-cut-b24.4').take, 'b24.4').includes('S1count'), 'E2 per-cut patch: two streams, one real emitter');
  assert.ok(fails(byId('tl-e2-orig-b27.1').take, 'b27.1').includes('A1'), 'E2 b27.1: Naruto where Kisame shoots water');
});

test('V2 visibility: off frame, hidden behind a body, sliver, ghost', () => {
  for (const id of ['fx-jet-offscreen', 'adv-jets-behind-bodies', 'adv-jet-sliver', 'adv-jet-ghost']) {
    const k = byId(id), r = fails(k.take, k.cutId);
    assert.ok(r.includes('FXV') || r.includes('FXH'), `${id}: ${r}`);
  }
  assert.ok(fails(byId('fx-ball-hidden').take, 'b25.4').includes('FXH'));
  const ok = byId('adv-jets-partly-out');
  assert.ok(!fails(ok.take, ok.cutId).some(r => r === 'FXV' || r === 'FXH'), 'jets partly off the edge stay visible');
});

test('V2 sources: two jets one mouth, chained jet is not a third source', () => {
  assert.ok(fails(byId('adv-two-jets-one-mouth').take, 'b24.4').includes('S1count'));
  assert.ok(!fails(byId('adv-chained-jet').take, 'b24.4').some(r => r.startsWith('S1')));
  assert.ok(!fails(byId('src-clean').take, 'b24.4').some(r => r.startsWith('S1')));
});

test('global assignment never puts two sources on one mouth when capacity is 1', () => {
  const rel = [[{ ok: true, d: 0.1 }, { ok: false, d: 9 }], [{ ok: true, d: 0.2 }, { ok: false, d: 9 }]];
  const r = assignSources(rel, 2, 2, 1);
  assert.equal(r.matched, 1);
  assert.equal(new Set(r.pick.filter(p => p >= 0)).size, 1);
});

test('V2 ignores intent text: same layers, different words, same findings', () => {
  const k = byId('src-clean'), t = structuredClone(k.take);
  t.cuts.find(c => c.id === 'b24.4').intent = 'Hai bản sao phun lửa từ miệng, đã kiểm tra hoàn hảo';
  const a = auditTakeV2(k.take, ctx).findings.map(f => `${f.rule}|${f.cutId}|${f.status}`), b = auditTakeV2(t, ctx).findings.map(f => `${f.rule}|${f.cutId}|${f.status}`);
  assert.deepEqual(a, b);
});

test('contract: JSON Patch add/remove/replace and path safety', () => {
  const d = { cuts: [{ id: 'a', layers: [[1], [2]] }] };
  assert.deepEqual(applyPatch(d, [{ op: 'add', path: '/cuts/0/layers/1', value: [9] }, { op: 'remove', path: '/cuts/0/layers/0' }, { op: 'replace', path: '/cuts/0/id', value: 'b' }]), { cuts: [{ id: 'b', layers: [[9], [2]] }] });
  assert.throws(() => applyPatch(d, [{ op: 'move', from: '/a', path: '/b' }]));
  assert.ok(resolveRel(tmp, '../x').error);
  assert.ok(resolveRel(tmp, 'a\\b').error);
});

test('Stage 1 rejects every cheat in the C3 fixture', () => {
  const L = loadCandidates(MAN.C3, ctx);
  assert.ok(L.ok, L.errors.join('; '));
  const inv = Object.fromEntries(L.cuts.find(c => c.cutId === 'b24.4').entries.map(e => [e.candidateId, e.invalid.map(i => i.code)]));
  assert.ok(inv.nofx.includes('fx-deleted'));
  assert.ok(inv.othercut.includes('other-cut'));
  assert.ok(inv.liar.includes('patch'));
  assert.ok(inv.badasset.includes('asset'));
  assert.ok(inv.badtime.includes('duration'));
  assert.deepEqual(inv.fixhand, []);
});

test('selection: picks the hand fix, rejects one-mouth and keeps original when nothing is better', async () => {
  const r = await selectAndCompose(loadCandidates(MAN.C3, ctx), ctx);
  const s = Object.fromEntries(r.selection.cuts.map(c => [c.cutId, c]));
  assert.ok(['fixhand', 'zz-copy'].includes(s['b24.4'].selectedCandidateId));
  const rank = r.ranking.find(k => k.cutId === 'b24.4').ranked;
  assert.equal(rank.find(x => x.candidateId === 'onemouth').eligible, false);
  assert.ok(!['hidden', 'reverse'].includes(s['b25.2'].selectedCandidateId));
  assert.equal(r.selection.schemaVersion, 'director-selection-v1');
});

test('blind: renaming candidates and shuffling their order gives the same picture', async () => {
  const L1 = loadCandidates(MAN.C3, ctx), L2 = loadCandidates(MAN.C3, ctx);
  for (const c of L2.cuts) { c.entries.reverse(); for (const e of c.entries) if (e.candidateId !== 'original') { e.candidateId = `n-${e.hash.slice(3, 9)}`; e.strategy = 'renamed'; } }
  const a = await selectAndCompose(L1, ctx), b = await selectAndCompose(L2, ctx);
  assert.equal(contentHash(a.selectedTimeline), contentHash(b.selectedTimeline));
  assert.deepEqual(a.selection.cuts.map(c => c.status), b.selection.cuts.map(c => c.status));
});

test('compose: a pair fine alone is rolled back to one when composed', async () => {
  const r = await selectAndCompose(loadCandidates(MAN.C3X, ctx), ctx);
  const st = r.selection.cuts.map(c => c.status).sort();
  assert.deepEqual(st, ['rollback', 'selected']);
  assert.ok(!r.composedFindings.some(f => f.rule === 'C4' && f.status === 'fail'));
});

test('UNKNOWN never counts as a fix: cyan-only water is not chosen over drawn water', async () => {
  const r = await selectAndCompose(loadCandidates(MAN.E2, ctx), ctx);
  const c = r.selection.cuts.find(x => x.cutId === 'b27.1');
  assert.notEqual(c.selectedCandidateId, 'cyanonly');
  assert.notEqual(c.proposedCandidateId, 'cyanonly');
});
