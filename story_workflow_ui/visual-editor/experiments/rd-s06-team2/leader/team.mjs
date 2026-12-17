#!/usr/bin/env node
// Team run: every direction and its ablation on both sources, then the summary table; optional holdout and blind boards.
// Run from story_workflow_ui/ (offline once npm ci and the Remotion headless shell are in place):
//   node visual-editor/experiments/rd-s06-team2/leader/team.mjs [--only v3,d,e,f] [--no-ablate] [--holdout] [--blind]
// Needs scratch/RD-v3/runs/{C3,E2}/selected-timeline.json (S06-RD-baseline.zip) or scratch/RD-v3-rebuilt, plus the take3
// inputs under scratch/S06-director-C, scratch/S06-director-E2 and scratch/C3-E2-handoff.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const here = import.meta.dirname, args = process.argv.slice(2);
const opt = (k, d = null) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1]; };
const only = (opt('only', 'v3,d,e,f')).split(',');
const node = (script, ...a) => {
  console.log(`\n$ node ${path.relative(process.cwd(), script)} ${a.join(' ')}`);
  const r = spawnSync(process.execPath, [script, ...a], { stdio: 'inherit' });
  if (r.status !== 0) { console.error(`thất bại (mã ${r.status})`); process.exit(r.status ?? 1); }
};
const run = path.join(here, 'run.mjs');
for (const a of only) {
  node(run, '--agent', a, '--source', 'all');
  if (a !== 'v3' && !args.includes('--no-ablate')) node(run, '--agent', a, '--source', 'all', '--ablate');
}
node(path.join(here, 'summary.mjs'));
if (args.includes('--holdout')) node(path.join(here, 'holdout.mjs'), '--cases', path.join(here, 'holdout'), '--agents', only.filter(a => a !== 'v3').join(','));
if (args.includes('--blind')) node(path.join(here, 'blind.mjs'), 'make', '--agents', [...only.filter(a => a !== 'v3'), 'd-ablate'].join(','), '--seed', '7');
