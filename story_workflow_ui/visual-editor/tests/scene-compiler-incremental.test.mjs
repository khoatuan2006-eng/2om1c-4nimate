import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { createFastFrameCache, renderFastFrames } from '../fast-preview.mjs';
import { createCutCache } from '../scene-compiler/incremental.mjs';
import { compilePlan } from '../scene-plan.mjs';

const framesPerCut = 48;
const pose = { who: 'hero', pose: 'stand', at: 960 };
const makePlan = () => ({
  id: 'incremental-scene', version: 1, location: { asset: 'set' }, cast: { hero: { asset: 'actor' } },
  lockedStage: true, persistStage: true,
  beats: Array.from({ length: 10 }, (_, index) => ({
    id: `b${index + 1}`, quote: '«Đi thôi!»', frames: framesPerCut, actors: [{ ...pose }],
    ...(index === 4 ? { speech: { who: 'hero', text: 'Đi thôi!' } } : {}),
  })),
});
const mediaSrc = name => `library-assets/${(name === 'actor' ? 'a' : 'b').repeat(64)}.png`;
const asset = (name, type, width, height) => ({
  name, type, width, height, parts: [{ src: mediaSrc(name), left: 0, top: 0, width, height }],
});
const selections = { bg: asset('set', 'backgrounds', 1920, 1080), pose: asset('actor', 'characters', 390, 750) };
function compile(plan, cutCache, prepared = selections) {
  const resolved = {
    location: 'set', effects: {},
    uses: plan.beats.flatMap((beat, index) => (beat.cuts ?? [beat]).flatMap((cut, ci) => (cut.actors ?? []).map(actor => ({
      beat: index, cut: ci, who: actor.who, asset: 'actor', pose: actor.pose, key: 'pose',
    })))),
  };
  return compilePlan(plan, resolved, prepared, { cutCache, includeStageIR: true, registry: {} });
}
function checkReplay(actual, fresh, compiledCuts, reusedCuts) {
  const { incremental, ...out } = actual;
  assert.deepEqual(incremental, { compiledCuts, reusedCuts });
  assert.deepEqual(out, fresh);
}

test('One local camera edit in ten cuts compiles and composites one cut sample', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-incremental-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'library-assets'));
  await Promise.all([['set', '#1e3a5a'], ['actor', '#ea6028']].map(([name, background]) =>
    sharp({ create: { width: 10, height: 10, channels: 4, background } }).png().toFile(join(dir, mediaSrc(name)))));
  const plan = makePlan(), cutCache = createCutCache(), frameCache = createFastFrameCache();
  const frames = plan.beats.map((_, index) => index * framesPerCut + 24);
  const render = (document, cache, requestedFrames = frames) =>
    renderFastFrames({ document, frames: requestedFrames, mediaDirectory: dir, frameCache: cache });
  const original = compile(plan, cutCache);
  assert.deepEqual(original.incremental, { compiledCuts: 10, reusedCuts: 0 });
  const before = await render(original.document, frameCache);
  assert.deepEqual(before.incremental, { renderedFrames: 10, reusedFrames: 0 });

  plan.beats[4].camera = 'push-in';
  const fullStart = performance.now();
  const fresh = compile(plan);
  const fullMs = performance.now() - fullStart;
  const editStart = performance.now();
  const edited = compile(plan, cutCache);
  const editMs = performance.now() - editStart;
  checkReplay(edited, fresh, 1, 9);
  assert.notDeepEqual(edited.stageIR.cuts[4].camera, original.stageIR.cuts[4].camera);
  const updated = await render(edited.document, frameCache);
  const renderedFresh = await render(fresh.document, undefined, [frames[4]]);
  assert.deepEqual(updated.incremental, { renderedFrames: 1, reusedFrames: 9 });
  assert.deepEqual(updated.buffers[4], renderedFresh.buffers[0]);
  assert.deepEqual(updated.buffers.flatMap((png, index) => png.equals(before.buffers[index]) ? [] : [index]), [4]);
  t.diagnostic(`Compile full/edit ${fullMs.toFixed(2)}/${editMs.toFixed(2)} ms; preview full/edit ${before.elapsedMs}/${updated.elapsedMs} ms`);

  const repeat = await render(edited.document, frameCache);
  assert.deepEqual(repeat.incremental, { renderedFrames: 0, reusedFrames: 10 });
  await sharp({ create: { width: 11, height: 11, channels: 4, background: '#ffffff' } }).png().toFile(join(dir, mediaSrc('actor')));
  const newMedia = await render(edited.document, frameCache, [frames[0]]);
  assert.deepEqual(newMedia.incremental, { renderedFrames: 1, reusedFrames: 0 });
  assert.notDeepEqual(newMedia.buffers[0], repeat.buffers[0]);
});

test('Stable staging recompiles a cut that reads the changed previous camera endpoint', () => {
  const plan = makePlan(), cutCache = createCutCache();
  plan.stageContinuity = true;
  compile(plan, cutCache);
  plan.beats[4].camera = 'push-in';
  const { incremental, ...updated } = compile(plan, cutCache);
  assert.deepEqual(updated, compile(plan));
  assert.ok(incremental.compiledCuts > 1);
  assert.ok(incremental.reusedCuts >= 4);
});

test('Stage changes invalidate carried actors until an explicit reset restores continuity', () => {
  const plan = makePlan(), cutCache = createCutCache();
  delete plan.beats[5].actors;
  const original = compile(plan, cutCache);
  plan.beats[4].actors[0].at = 760;
  const updated = compile(plan, cutCache);
  checkReplay(updated, compile(plan), 3, 7);
  assert.equal(updated.stageIR.cuts[5].actors[0].x, 760);
  assert.deepEqual(updated.stageIR.cuts[7], original.stageIR.cuts[7]);

  // Editing the returned output must never poison an entry shared by later requests.
  updated.stageIR.cuts[5].actors[0].x = 100;
  checkReplay(compile(plan, cutCache), compile(plan), 0, 10);
  const changedMedia = { ...selections, pose: { ...selections.pose, width: 300 } };
  checkReplay(compile(plan, cutCache, changedMedia), compile(plan, undefined, changedMedia), 10, 0);
});

test('Replaying cut outputs preserves beat-level speech and the Stage IR bubbles it adds', () => {
  const plan = makePlan(), cutCache = createCutCache();
  plan.beats = [{
    id: 'conversation', quote: '«Đi thôi!»', frames: 96, speech: { who: 'hero', text: 'Đi thôi!' },
    cuts: [{ frames: 48, actors: [{ ...pose }] }, { frames: 48, actors: [{ ...pose }] }],
  }];
  const initial = compile(plan, cutCache);
  assert.ok(initial.stageIR.cuts.some(cut => cut.bubbles.length > 0));
  plan.beats[0].cuts[1].flash = true;
  checkReplay(compile(plan, cutCache), compile(plan), 1, 1);
});
