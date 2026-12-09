// World State wired into the harness: off-frame exits, stage 4 brief §2g + guard, episode pass, ontology registry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEmptyWorldState, isOffFrame, renderWorldStateBriefSection, transitionWorldState, validateWorldTransition } from './world-state.mjs';
import { BRIEF_TRIM_ORDER, budgetBrief, episodeContinuity, renderBrief, worldContinuityCheck, worldStateBefore } from './pipeline/stage4-direct.mjs';
import { writeJson } from './pipeline/common.mjs';
import { rule, rules } from './ontology/index.mjs';

const castingLock = {
  cast: { naruto: { name: 'Naruto', asset: 'asset/naruto', posePalette: { 站立: 'đứng' }, facePalette: { 认真: 'nghiêm' } }, tsunade: { name: 'Tsunade', asset: 'asset/tsunade' } },
  locations: { tavern: { asset: 'asset/tavern', assetName: 'quán' } },
  props: { necklace: { asset: 'asset/necklace' } },
};
const necklace = { id: 'neck', prop: 'necklace', attach: { who: 'naruto', point: 'chest' } };
const dir = (scene, cuts) => ({ version: 1, scene, location: 'tavern', persistStage: true, cast: ['naruto', 'tsunade'], beats: [{ ref: `${scene.toLowerCase()}b1`, cuts }] });
const storyBeats = { episode: 'ep01', scenes: ['S01', 'S02', 'S03'].map(id => ({ id, title: id, beats: [{ id: `${id.toLowerCase()}b1`, quote: 'Hai người nói chuyện trong quán.' }] })) };

test('W3: a character who leapt out of frame may re-enter anywhere; the brief says they left the frame', () => {
  const prev = transitionWorldState(createEmptyWorldState(), dir('S01', [{ _intent: 'Naruto bật nhảy ra khỏi khung', actors: [{ who: 'naruto', at: 'center-right', motion: 'leap-out-right' }] }]), { castingLock });
  assert.ok(isOffFrame(prev.actors.naruto.x), `ends off frame (x=${prev.actors.naruto.x})`);
  const next = dir('S02', [{ _intent: 'Naruto quay lại giữa quán', actors: [{ who: 'naruto', at: 'left' }] }]);
  assert.deepEqual(validateWorldTransition(prev, next, { castingLock }).warnings, []);
  assert.match(renderWorldStateBriefSection(prev), /đã ra khỏi khung/);
  const onStage = transitionWorldState(createEmptyWorldState(), dir('S01', [{ _intent: 'Naruto đứng bên phải quán', actors: [{ who: 'naruto', at: 'far-right' }] }]), { castingLock });
  assert.match(validateWorldTransition(onStage, next, { castingLock }).warnings.join(), /\[W3\]/, 'an on-stage jump still warns');
});

test('stage 4: state comes only from an unbroken run of directed scenes; the guard check reports W codes', () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-harness-'));
  const paths = { scenesDir: join(root, 'scenes') };
  mkdirSync(paths.scenesDir, { recursive: true });
  try {
    const opts = { storyBeats, castingLock, series: 'demo', episode: 'ep01' };
    assert.equal(worldStateBefore(paths, { ...opts, sceneId: 'S01' }), null, 'first scene has no previous state');
    writeJson(join(paths.scenesDir, 'S01.json'), dir('S01', [{ _intent: 'Naruto đeo dây chuyền đứng giữa', actors: [{ who: 'naruto', at: 'center' }], props: [necklace] }]));
    assert.equal(worldStateBefore(paths, { ...opts, sceneId: 'S03' }), null, 'S02 not directed yet → no stale state for S03');
    const prev = worldStateBefore(paths, { ...opts, sceneId: 'S02' });
    assert.equal(prev.sceneId, 'S01');
    assert.equal(prev.props.neck.holder, 'naruto');

    const lost = dir('S02', [{ _intent: 'Naruto vẫn đứng giữa quán', actors: [{ who: 'naruto', at: 'center' }] }]);
    const check = worldContinuityCheck({ prevState: prev, direction: lost, castingLock, storyScene: storyBeats.scenes[1] });
    assert.match(check.errors.join(), /\[W2\]/);
    assert.deepEqual(worldContinuityCheck({ prevState: null, direction: lost, castingLock }), { errors: [], warnings: [] });

    writeJson(join(paths.scenesDir, 'S02.json'), lost);
    const episode = episodeContinuity(paths, opts);
    assert.equal(episode.totalErrors, 1);
    assert.deepEqual([episode.transitions[0].fromScene, episode.transitions[0].toScene], ['S01', 'S02']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('brief: §2g carries the previous scene state and is trimmed only after the lower-priority sections', () => {
  const prev = transitionWorldState(createEmptyWorldState(), dir('S01', [{ _intent: 'Naruto đeo dây chuyền đứng giữa', actors: [{ who: 'naruto', at: 'center' }], props: [necklace] }]), { castingLock });
  const timingLock = { fps: 30, beats: { s02b1: { frames: 90, durationSec: 3, audioFrames: 80 } } };
  const args = { sceneId: 'S02', episode: 'ep01', series: 'demo', storyBeats, castingLock, timingLock, registry: {}, direction: null, omitGuide: true };
  const md = renderBrief({ ...args, worldState: prev });
  assert.match(md, /## 2g\. Trạng thái thế giới từ cảnh trước/);
  assert.match(md, /`neck` \(necklace, chest\)/);
  assert.match(md, /W1–W5/);
  assert.doesNotMatch(renderBrief({ ...args, worldState: null }), /## 2g\./);
  assert.ok(BRIEF_TRIM_ORDER.indexOf('2g') > BRIEF_TRIM_ORDER.indexOf('2f') && BRIEF_TRIM_ORDER.indexOf('2g') > BRIEF_TRIM_ORDER.indexOf('4'));
  assert.ok(budgetBrief(md, { maxTokens: 100000 }).markdown.includes('## 2g.'));
});

test('ontology: W1–W5 are registered rules checked by world-state, with the module\'s own severities', () => {
  const w = rules().filter(r => r.code.startsWith('W')).map(r => [r.code, r.severity, r.checks.join()]);
  assert.deepEqual(w, [['W1', 'error', 'world-state'], ['W2', 'error', 'world-state'], ['W3', 'warning', 'world-state'], ['W4', 'warning', 'world-state'], ['W5', 'error', 'world-state']]);
  assert.equal(rule('W3').measurability, 'plan');
});
