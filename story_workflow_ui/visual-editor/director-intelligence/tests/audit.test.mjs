import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSuggestions } from '../semantic-audit.mjs';
import { ep, auditOf } from './helpers.mjs';

const FIELDS = ['code', 'beatId', 'severity', 'intentId', 'actor', 'target', 'expected', 'observed', 'owner', 'repairable', 'evidence', 'suggestion'];

test('every issue carries the fields the spec asks for', () => {
  for (const i of auditOf(ep.frozenPlan).audit.issues) for (const f of FIELDS) assert.ok(f in i, `${i.code} thiếu ${f}`);
});

test('reviewed plan: the six missing actions are director errors with real suggestions', () => {
  const { issues, caps } = auditOf(ep.frozenPlan).audit;
  const loud = issues.filter(i => i.owner === 'director' && i.severity === 'error');
  assert.deepEqual(loud.map(i => `${i.code}:${i.intentId}`).sort(), ['S01:b2.step', 'S01:b3.stare', 'S01:b5.back', 'S04:b2.grab', 'S04:b5.release', 'S05:b1.cape']);
  assert.deepEqual(checkSuggestions(issues, caps), []);
});

test('missing resources go to resource/engine, never to the director', () => {
  const { issues } = auditOf(ep.frozenPlan).audit;
  for (const id of ['b1.towel', 'b4.unzip', 'b5.sit']) {
    const mine = issues.filter(i => i.intentId === id);
    assert.ok(mine.some(i => i.code === 'S09' && i.owner === 'resource' && i.repairable === false), id);
    assert.ok(!mine.some(i => i.owner === 'director'), id);
  }
});

test('the release depends on the grab: its issue points at the contact intent', () => {
  const release = auditOf(ep.frozenPlan).audit.issues.find(i => i.intentId === 'b5.release');
  assert.equal(release.dependsOn, 'b2.grab');
});

test('a frame that contradicts the JSON is an engine issue (S10), not a director repair', () => {
  const observations = { schemaVersion: 1, sceneId: 'S01', observations: [{ beatId: 'b2', subjects: ['tsunade', 'narutoCoat'], kind: 'contact', value: false, unit: 'bool', source: 'synthetic-test' }] };
  const run = auditOf(ep.gold, { observations });
  const s10 = run.audit.issues.find(i => i.code === 'S10' && i.intentId === 'b2.grab');
  assert.equal(s10.owner, 'engine');
  assert.equal(s10.severity, 'error');
  assert.ok(!run.request.problems.some(p => p.intentId === 'b2.grab'));
  assert.ok(run.request.notForDirector.some(p => p.intentId === 'b2.grab'));
});

test('unknown pose/face in a direction is S08 with the palette as the suggestion', () => {
  const d = JSON.parse(JSON.stringify(ep.gold));
  d.beats[5].cuts[0].act.narutoCoat.pose = '坐下';
  const s08 = auditOf(d).audit.issues.find(i => i.code === 'S08');
  assert.ok(s08);
  assert.ok(s08.suggestion.allowedAssets.every(a => ep.castingLock.cast.narutoCoat.posePalette[a.name] !== undefined));
});
