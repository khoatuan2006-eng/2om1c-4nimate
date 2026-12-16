import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateIntentDocument, validateObservations, adaptObservations, ISSUE_CODES, STATUSES } from '../contracts.mjs';
import { ACTIONS } from '../action-intent.mjs';
import { ep, clone } from './helpers.mjs';

const cast = Object.keys(ep.castingLock.cast);

test('the labeled EP08-S01 intents pass the same validation a model answer gets', () => {
  const v = validateIntentDocument(ep.intents, { quotes: ep.quotes, cast, actions: ACTIONS });
  assert.deepEqual(v.errors, []);
});

test('intent validation refuses invented people, actions and quotes', () => {
  const bad = clone(ep.intents);
  bad.beats[0].intents[0].actor = 'kakashi';
  bad.beats[0].intents[1].action = 'teleport';
  bad.beats[0].intents[2].evidenceQuote = 'một câu không có trong truyện';
  const v = validateIntentDocument(bad, { quotes: ep.quotes, cast, actions: ACTIONS });
  assert.equal(v.ok, false);
  assert.ok(v.errors.some(e => e.includes('kakashi')));
  assert.ok(v.errors.some(e => e.includes('teleport')));
  assert.ok(v.errors.some(e => /evidenceQuote/.test(e)));
});

test('closed vocabularies: ten issue codes, six statuses', () => {
  assert.deepEqual(Object.keys(ISSUE_CODES), ['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10']);
  assert.deepEqual([...STATUSES].sort(), ['BLOCKED', 'COVERED', 'MISSING', 'NOT_APPLICABLE', 'PARTIAL', 'UNVERIFIED']);
});

test('observation contract: accepted as is, broken documents refused', () => {
  const good = { schemaVersion: 1, sceneId: 'S01', observations: [{ beatId: 'b2', cutId: 0, frame: 360, subjects: ['tsunade', 'narutoCoat'], kind: 'distance', value: 0.11, unit: 'frame_width', source: 'geometry', evidence: 'bbox' }] };
  assert.equal(validateObservations(good).ok, true);
  assert.equal(adaptObservations(good).doc, good);
  const broken = { schemaVersion: 1, observations: [{ beatId: 'b2', subjects: [], kind: 'teleport', source: '' }] };
  assert.equal(validateObservations(broken).ok, false);
  assert.equal(adaptObservations(broken).doc, null);
});

test('no data means no observation, an unknown shape is refused, never guessed', () => {
  assert.deepEqual(adaptObservations(null), { doc: null, errors: [] });
  const r = adaptObservations({ frames: [1, 2, 3] });
  assert.equal(r.doc, null);
  assert.ok(r.errors.length);
});

test('staging-loop report.json shape → contact/facing/distance observations (synthetic report, real field names)', () => {
  const report = { scene: 'naruto-hac-hoa ep08 S01', beats: [
    { id: 'b2', relations: [{ type: 'contact', a: 'tsunade', b: 'narutoCoat', gap: [0.28, 0.45] }, { type: 'apart', a: 'tavernKeeper', b: 'tsunade', min: 0.6 }],
      before: { errors: 1, failed: [{ layer: 'tsunade+narutoCoat', code: 'CONTACT', value: '1.20h, lệch sâu 0px', limit: '0.28–0.45h' }] },
      after: { errors: 0, failed: [] },
      placements: { tsunade: { x: 1000, y: 900, h: 640 }, narutoCoat: { x: 780, y: 900, h: 627 }, tavernKeeper: { x: 300, y: 900, h: 650 } } },
    { id: 'b3', relations: [{ type: 'faces', a: 'tsunade', b: 'narutoCoat' }], before: { errors: 0, failed: [] }, after: { errors: 0, failed: [] } },
  ] };
  const before = adaptObservations(report, { which: 'before' });
  assert.deepEqual(before.errors, []);
  const contact = before.doc.observations.find(o => o.kind === 'contact');
  assert.equal(contact.value, false);
  assert.match(contact.source, /positions-read-from-render/);
  assert.ok(before.doc.observations.some(o => o.kind === 'facing' && o.value === true && o.beatId === 'b3'));
  assert.ok(!before.doc.observations.some(o => o.relation === 'apart'), 'near/apart carry no intent meaning on their own');
  const after = adaptObservations(report, { which: 'after', cast });
  assert.equal(after.doc.observations.find(o => o.kind === 'contact').value, true);
  assert.match(after.doc.observations[0].source, /solver-proposal/);
  const d = after.doc.observations.find(o => o.kind === 'distance' && o.subjects.includes('tsunade') && o.subjects.includes('narutoCoat'));
  assert.equal(d.unit, 'body_height');
  assert.equal(d.value, +(220 / ((640 + 627) / 2)).toFixed(3));
});
