import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractIntents, intentJsonSchema, intentInstructions, ACTION_NAMES } from '../action-intent.mjs';
import { ep } from './helpers.mjs';

test('extraction goes through an injected model; a valid answer is accepted unchanged', async () => {
  let seen = null;
  const model = async req => { seen = req; return { beats: ep.intents.beats }; };
  const r = await extractIntents({ sceneId: 'S01', quotes: ep.quotes, castingLock: ep.castingLock, model });
  assert.equal(r.ok, true, r.errors.join('\n'));
  assert.equal(r.doc.source, 'model');
  assert.ok(seen.instructions.length < 6000, `instructions stay short (EP08-S01: ${seen.instructions.length} ký tự, đa số là danh sách action và đạo cụ)`);
  assert.deepEqual(seen.input.map(x => x.beatId), Object.keys(ep.quotes));
  assert.deepEqual(seen.schema.properties.beats.items.properties.intents.items.properties.action.enum, [...ACTION_NAMES]);
});

test('a model answer that invents a person or breaks JSON is reported, not repaired', async () => {
  const wrong = await extractIntents({ sceneId: 'S01', quotes: ep.quotes, castingLock: ep.castingLock, model: async () => ({ beats: [{ beatId: 'b1', intents: [{ id: 'x', actor: 'jiraiya', action: 'speak', importance: 'required', mode: 'actual', evidenceQuote: 'Naruto' }] }] }) });
  assert.equal(wrong.ok, false);
  const broken = await extractIntents({ sceneId: 'S01', quotes: ep.quotes, castingLock: ep.castingLock, model: async () => '{"beats": [' });
  assert.equal(broken.ok, false);
  assert.equal(broken.doc, null);
});

test('no model, no extraction (nothing here picks a provider)', async () => {
  await assert.rejects(() => extractIntents({ sceneId: 'S01', quotes: ep.quotes, castingLock: ep.castingLock }), TypeError);
});

test('schema and instructions name only the scene cast and props', () => {
  const s = intentJsonSchema({ cast: ['a', 'b'], props: ['p'] });
  assert.deepEqual(s.properties.beats.items.properties.intents.items.properties.actor.enum, ['a', 'b']);
  const t = intentInstructions({ cast: { a: 'An' }, props: { p: 'Cái ly' } });
  assert.match(t, /An/);
  assert.match(t, /figurative/);
});
