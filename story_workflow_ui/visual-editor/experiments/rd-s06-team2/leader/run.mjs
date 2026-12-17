#!/usr/bin/env node
// Team runner (leader). Runs one direction on one or both sources from the V3 baseline, then scores the frozen output with
// the unchanged cc10aaf evaluator and captures the locked review stills. Run from story_workflow_ui/:
//   node visual-editor/experiments/rd-s06-team2/leader/run.mjs --agent d|e|f|v3 [--source C3|E2|all] [--ablate] [--no-frames]
//   node visual-editor/experiments/rd-s06-team2/leader/run.mjs --agent d --input <take.json> --source C3 --out <dir>   (holdout)
// Writes scratch/rd-s06-team2/results/<agent>[-ablate]/<SRC>/: timeline.json (take3 schema), findings.json, metrics.json,
// log.json, frames/<frame>.jpg. "v3" writes the baseline itself through the same path (the control).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { solverInput, writeJson, abs, outPath, inputHashes, COMMITS, readJson, contentHash, SOURCES } from '../shared/inputs.mjs';
import { gradeTake, summarize, compare, integrity, changedCuts, graderStats, gradeContext } from '../shared/grade.mjs';
import { captureStills, closeCaptureBrowser, readPixels } from '../shared/capture.mjs';
import { startMeter } from '../shared/metrics.mjs';
import { allReviewFrames } from '../shared/frames.mjs';

const args = process.argv.slice(2);
const opt = (k, d = null) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const AGENTS_DIR = path.resolve(import.meta.dirname, '../agents');

export async function loadAgent(id) {
  if (id === 'v3') return { AGENT: { id: 'v3', name: 'V3 baseline (đối chứng)' }, solve: async input => ({ timeline: input.take, log: ['V3 giữ nguyên'], manual: [], unsolved: [] }) };
  const f = path.join(AGENTS_DIR, id, 'solve.mjs');
  if (!fs.existsSync(f)) throw new Error(`không có ${f}`);
  return import(pathToFileURL(f).href);
}

/** Run one agent on one source. Returns the result summary. */
export async function runOne(agentId, source, { ablate = false, frames = true, inputTake = null, outDir = null, seed = 1 } = {}) {
  const mod = await loadAgent(agentId), input = solverInput(source);
  if (inputTake) input.take = structuredClone(inputTake);
  const base = structuredClone(input.take);
  const tag = `${agentId}${ablate ? '-ablate' : ''}`, owner = `${agentId}${ablate ? '-ablate' : ''}`;
  const dir = outDir ?? outPath('results', tag, source);
  fs.mkdirSync(abs(dir), { recursive: true });
  const meter = startMeter(owner);
  let res, error = null;
  try { res = await mod.solve(input, { ablate, owner, seed, capture: (take, fr, o = {}) => captureStills(take, fr, { owner, ...o }), readPixels }); }
  catch (e) { error = String(e?.stack ?? e); res = { timeline: base, log: [`LỖI: ${e.message}; trả về V3`], manual: [], unsolved: ['*'] }; }
  await closeCaptureBrowser();
  const cost = meter.stop();
  const timeline = res.timeline;
  const ctx = await gradeContext();
  const integ = integrity(timeline, base, source, ctx);
  const [g, gb] = [await gradeTake(timeline), await gradeTake(base)];
  const cmp = compare(gb.findings, g.findings);
  const metrics = {
    agent: agentId, name: mod.AGENT?.name, ablate, source, seed, commits: { ...COMMITS, branch: 'cloud/rd-s06-system-2' },
    inputs: { ...inputHashes(), inputTake: contentHash(base) }, outputHash: contentHash(timeline),
    baselineProvenance: input.baseline.provenance,
    v3: summarize(gb.findings), result: summarize(g.findings), fixed: cmp.fixed.length, new: cmp.new.length, remaining: cmp.remaining.length,
    changedCuts: changedCuts(timeline, base), integrity: integ, cost, manualEdits: res.manual?.length ?? 0, manual: res.manual ?? [],
    unsolvedCuts: res.unsolved ?? [], error, graderMs: g.ms, graderStats: graderStats(),
  };
  writeJson(path.join(dir, 'timeline.json'), timeline);
  writeJson(path.join(dir, 'findings.json'), { criteria: 's06-eval-2.0', evaluatorCommit: COMMITS.evaluator, findings: g.findings, compareToV3: cmp });
  writeJson(path.join(dir, 'metrics.json'), metrics);
  writeJson(path.join(dir, 'log.json'), { log: res.log ?? [], extra: res.extra ?? null });
  if (frames) {
    const fr = allReviewFrames(ctx.template).map(x => x.frame);
    // review stills use their own owner so the solver's cache and Remotion folder are never touched by the leader
    const { files } = await captureStills(timeline, fr, { owner: `review-${tag}` });
    const fd = abs(path.join(dir, 'frames')); fs.mkdirSync(fd, { recursive: true });
    for (const f of fr) fs.copyFileSync(files[f], path.join(fd, `${f}.jpg`));
    await closeCaptureBrowser();
  }
  return metrics;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const agent = opt('agent'), srcOpt = opt('source', 'all'), ablate = Boolean(opt('ablate')), frames = !opt('no-frames');
  const input = opt('input'), out = opt('out');
  if (!agent) { console.error('cần --agent'); process.exit(2); }
  const sources = srcOpt === 'all' ? SOURCES : [srcOpt];
  for (const s of sources) {
    const m = await runOne(agent, s, { ablate, frames, inputTake: input ? readJson(input) : null, outDir: out ? path.join(out, s) : null, seed: Number(opt('seed', 1)) });
    console.log(`${agent}${ablate ? '-ablate' : ''} ${s}: V3 ${m.v3.fail}F/${m.v3.unknown}U → ${m.result.fail}F/${m.result.unknown}U; sửa ${m.fixed}, mới ${m.new}, còn ${m.remaining}; cut đổi ${m.changedCuts.join(',') || '-'}; ${m.integrity.ok ? 'hợp lệ' : 'LỖI HỢP ĐỒNG ' + m.integrity.errors.join('; ')}${m.integrity.flags.length ? '; cờ ' + m.integrity.flags.join('; ') : ''}; ${m.cost.wallMs} ms, ${m.cost.newImages} ảnh mới`);
  }
  process.exit(0);
}
