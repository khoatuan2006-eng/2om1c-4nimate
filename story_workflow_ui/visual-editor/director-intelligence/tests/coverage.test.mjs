import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STATUS } from '../contracts.mjs';
import { coverIntents, contactGap, CONTACT_MAX_GAP_PX } from '../action-coverage.mjs';
import { viewDirection } from '../direction-view.mjs';
import { ep, base, clone, auditOf } from './helpers.mjs';
import { CASES, CASTING } from '../fixtures/cases.mjs';

const statuses = run => Object.fromEntries(run.audit.coverage.items.map(i => [i.intent.id, i.direction.status]));

test('EP08-S01 reviewed plan (scored 90/100 by Director Bench) shows 9 of 18 required actions', () => {
  const run = auditOf(ep.frozenPlan);
  const s = statuses(run);
  assert.equal(run.audit.coverage.summary.requiredActual, 18);
  assert.equal(run.audit.coverage.summary.requiredCovered, 9);
  for (const id of ['b1.cape', 'b2.step', 'b2.grab', 'b3.stare', 'b5.release', 'b5.back']) assert.equal(s[id], STATUS.MISSING, id);
  for (const id of ['b1.towel', 'b4.unzip', 'b5.sit']) assert.equal(s[id], STATUS.BLOCKED, id);
  assert.equal(s['b8.leave'], STATUS.NOT_APPLICABLE, 'a promise about later is not staged now');
});

test('EP08-S01 hand gold shows 15 of 18; the other 3 are blocked by resources, with a stand-in used', () => {
  const run = auditOf(ep.gold);
  assert.deepEqual(run.view.errors, []);
  assert.equal(run.audit.coverage.summary.requiredCovered, 15);
  const blocked = run.audit.coverage.items.filter(i => i.direction.status === STATUS.BLOCKED && i.intent.importance === 'required');
  assert.deepEqual(blocked.map(i => i.intent.id).sort(), ['b1.towel', 'b4.unzip', 'b5.sit']);
  assert.ok(blocked.every(i => i.direction.alternativeUsed));
});

test('declared JSON is never visual evidence: without observations nothing is visually COVERED', () => {
  for (const direction of [ep.gold, ep.frozenPlan]) {
    const run = auditOf(direction);
    assert.equal(run.audit.coverage.summary.visual.COVERED, 0);
    assert.ok(run.audit.coverage.items.every(i => [STATUS.UNVERIFIED, STATUS.NOT_APPLICABLE].includes(i.visual.status)));
  }
});

test('contact distance is the engine strike reach (both half-bodies plus a fist)', () => {
  assert.equal(contactGap({ actors: { a: { h: 652 }, b: { h: 652 } } }, 'a', 'b'), 248);
  assert.equal(contactGap({}, 'a', 'b'), CONTACT_MAX_GAP_PX);
});

test('running through the person and stopping past them is not "stepping up to" them', () => {
  const c = CASES.find(x => x.id === 'CS03-wrong-actor');
  const v = viewDirection(c.variants.find(x => x.id === 'walks-through').direction, { castingLock: CASTING, quotes: c.quotes });
  const item = coverIntents(c.intents, v, { castingLock: CASTING }).items[0];
  assert.equal(item.direction.status, STATUS.PARTIAL);
  assert.match(item.direction.evidence[0], /xuyên qua/);
});

test('a metaphor is not staged: figurative intents are NOT_APPLICABLE in every variant', () => {
  const c = CASES.find(x => x.id === 'CS01-metaphor');
  for (const variant of c.variants) {
    const v = viewDirection(variant.direction, { castingLock: CASTING, quotes: c.quotes });
    const punch = coverIntents(c.intents, v, { castingLock: CASTING }).items.find(i => i.intent.id === 'b2.punch');
    assert.equal(punch.direction.status, STATUS.NOT_APPLICABLE);
  }
});

test('Director Bench DB05 melee recipe counts as a hit by motion (no punch pose exists)', () => {
  const c = CASES.find(x => x.id === 'DB05-lia-may-cat-mat');
  const v = viewDirection(c.variants[0].direction, { castingLock: CASTING, quotes: c.quotes });
  const hit = coverIntents(c.intents, v, { castingLock: CASTING }).items.find(i => i.intent.id === 'b2.punch');
  assert.equal(hit.direction.status, STATUS.COVERED);
  assert.equal(hit.direction.match, 'motion');
});

test('removing the cape layer turns b1.cape from COVERED to MISSING', () => {
  const d = clone(ep.gold); delete d.beats[0].cuts[1].props;
  assert.equal(statuses(auditOf(ep.gold))['b1.cape'], STATUS.COVERED);
  assert.equal(statuses(auditOf(d))['b1.cape'], STATUS.MISSING);
  void base;
});
