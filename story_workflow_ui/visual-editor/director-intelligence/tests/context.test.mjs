import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDirectorContext, renderDirectorContext, sizeOf } from '../director-context.mjs';
import { ep } from './helpers.mjs';

test('director context: one entry per beat, required actions with how, figurative/future skipped', () => {
  const ctx = buildDirectorContext(ep.intents, ep.castingLock);
  assert.deepEqual(ctx.beats.map(b => b.beat), ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8']);
  const b2 = ctx.beats.find(b => b.beat === 'b2');
  assert.ok(b2.need.some(n => n.id === 'b2.grab' && n.how && n.after === 'b2.step'));
  assert.ok(ctx.beats.find(b => b.beat === 'b8').skip.some(s => /b8\.leave/.test(JSON.stringify(s))));
});

test('only real assets are listed, and the text stays small', () => {
  const ctx = buildDirectorContext(ep.intents, ep.castingLock);
  for (const b of ctx.beats) for (const [who, poses] of Object.entries(b.use?.poses ?? {})) for (const p of poses) assert.ok(ep.castingLock.cast[who].posePalette[p] !== undefined, `${who} ${p}`);
  const size = sizeOf(renderDirectorContext(ctx));
  assert.ok(size.chars < 4000, `context ${size.chars} ký tự`);
});
