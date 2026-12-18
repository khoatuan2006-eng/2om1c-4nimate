import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { episodePaths, writeJson } from '../pipeline/common.mjs';
import { episodeReport, renderEpisodeReport } from '../evals/episode-report.mjs';

test('episode report: first-pass rate, cost per scene, recipe adoption and human review minutes', () => {
  const paths = episodePaths({ series: 's', episode: 'e', root: mkdtempSync(join(tmpdir(), 'ep-report-')) });
  writeJson(paths.storyBeats, { scenes: [{ id: 'S01' }, { id: 'S02' }, { id: 'S03' }] });
  writeJson(join(paths.episodeDir, 'agent-run.json'), {
    scenes: { S01: { status: 'ready-for-human-review', rounds: 1 }, S02: { status: 'needs-human-attention', rounds: 2, revertedToRound: 1, handOff: { story: [{}], asset: [], human: [] }, assetRequests: ['gap-1'] } },
    budget: { estimatedCostUsd: 0.3, totalCalls: 6, calls: [{ scene: 'S01', costUsd: 0.1 }, { scene: 'S02', costUsd: 0.2 }] },
  });
  writeFileSync(join(paths.episodeDir, 'agent-events.jsonl'), [{ scene: 'S02', type: 'layout-fix' }, { scene: 'S02', type: 'apply-rejected' }].map(e => JSON.stringify(e)).join('\n'));
  writeJson(join(paths.scenesDir, 'S01.json'), { beats: [{ ref: 'b1', recipe: 'establishing' }, { ref: 'b2', cuts: [] }] });
  writeJson(join(paths.scenesDir, 'S01.labels.json'), { verdict: 'pass', defects: [], reviewMinutes: 3 });
  writeJson(join(paths.scenesDir, 'S02.labels.json'), { verdict: 'revise', defects: [{}, {}], reviewMinutes: 7 });
  const r = episodeReport(paths);
  assert.equal(r.totals.firstPassRate, 50);
  assert.equal(r.totals.avgRounds, 1.5);
  assert.equal(r.totals.reverted, 1);
  assert.equal(r.totals.costPerScene, 0.15);
  assert.equal(r.totals.recipeAdoption, 50);
  assert.equal(r.totals.humanPassRate, 50);
  assert.equal(r.totals.reviewMinutesPerScene, 5);
  assert.equal(r.scenes.S02.autoFixes, 1);
  assert.equal(r.scenes.S03.status, 'not-started');
  assert.match(renderEpisodeReport(r, { series: 's', episode: 'e' }), /needs-human-attention \(story 1\)/);
});
