import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { directorOutputSchema, validateAgainstSchema } from '../agent-runtime/output-schemas.mjs';
import { readJson, writeJson } from '../pipeline/common.mjs';
import { main } from '../pipeline/stage4-direct.mjs';
import { episodeFixture } from '../test-episode-fixture.mjs';
import { resolveBlocking, walkableRanges } from '../scene-compiler/placement.mjs';

test('blocking uses both walkable intervals around an obstacle', () => {
  const ranges = walkableRanges({ walkableX: [500, 1500], forbiddenZones: [{ xMin: 840, xMax: 1030 }] });
  const positions = resolveBlocking([{ who: 'a', x: 560 }, { who: 'b', x: 960 }, { who: 'c', x: 1360 }], ranges);
  assert.deepEqual([...positions], [['a', 560], ['b', 1031], ['c', 1360]]);
});

test('Stage 4 applies a compact direction through the existing plan endpoint on its first guard pass', async t => {
  let applied;
  const episode = await episodeFixture({ onApply: body => { applied = body; } });
  t.after(() => episode.close());
  const storyBeats = readJson(episode.paths.storyBeats);
  const castingLock = readJson(episode.paths.castingLock);
  const direction = {
    version: 1,
    scene: 'S01',
    stage: { location: 'street', blocking: { minh: 'center' } },
    beats: storyBeats.scenes[0].beats.map(b => ({
      ref: b.id, cuts: [{ _intent: 'MÓC: Giữ Minh trong khung giữa phố', shot: 'medium', on: 'minh', act: { minh: '双手抱胸 / 认真' } }],
    })),
  };
  assert.deepEqual(validateAgainstSchema(direction, directorOutputSchema({ sceneId: 'S01', storyBeats, castingLock })), []);
  writeJson(join(episode.paths.scenesDir, 'S01.json'), direction);
  const flags = { series: 'demo-series', episode: 'ep01', root: episode.root, scene: 'S01', project: 'proj-3', apply: true };
  const [result] = await main({ flags }, { client: episode.client, log: () => {} });
  assert.deepEqual(result.errors, []);
  assert.ok(result.stats.directionBytes < 5000);
  assert.equal(episode.calls.filter(c => c.path === '/api/scene-plans/apply').length, 1);
  assert.deepEqual(applied.plan, result.plan);
  assert.equal(applied.plan.stage, undefined);
  assert.equal(applied.plan.beats[0].cuts[0].on, undefined);
  assert.equal(applied.plan.beats[0].cuts[0].focus, 'minh');
  assert.equal(typeof applied.plan.beats[0].cuts[0].actors[0].at, 'number');
  t.diagnostic(`Direction ${result.stats.directionBytes} bytes, first guard pass`);
});
