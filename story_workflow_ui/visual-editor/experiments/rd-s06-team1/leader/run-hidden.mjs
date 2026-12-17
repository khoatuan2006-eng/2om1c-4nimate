// Leader: run the locked hidden cases through the frozen solvers (after code lock).
// Usage (from story_workflow_ui/):
//   node visual-editor/experiments/rd-s06-team1/leader/run-hidden.mjs --cases <dir with Hn-<SRC>.json + Hn-label.json> [--agents a,b,c] [--out scratch/rd-s06-team1/hidden]
// For each case and agent: solve the perturbed input, grade it with the cc10aaf evaluator, compare with the same agent's
// output on the unperturbed V3 input (results/agent-<x>/<SRC>/timeline.json), and capture the target cut
// (start/mid/end) plus the middle of each neighbouring cut, for the input, the agent's normal output and the agent's
// output on the case. Automatic verdicts only use the label's rules; cases with no evaluator rule stay "image".
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { abs, readJson, writeJson, grade, compare, validate, sha256File, cutsOf, OUT, EXP, INPUTS } from '../shared/common.mjs';
import { captureFrames, closeCapture } from '../shared/capture.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const CASES = arg('cases');
if (!CASES) { console.error('--cases <dir> required'); process.exit(2); }
const AGENTS = arg('agents', 'a,b,c').split(',');
const OUTD = arg('out', `${OUT}/hidden`);
const template = readJson(INPUTS.template);
const assets = readJson(INPUTS.assets);
const cuts = cutsOf(template);

const labels = fs.readdirSync(CASES).filter(f => /^H\d+-label\.json$/.test(f)).sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1)))
  .map(f => ({ rules: [], ...JSON.parse(fs.readFileSync(path.join(CASES, f), 'utf8')) }));
const framesFor = cutId => {
  const i = cuts.findIndex(c => c.id === cutId), c = cuts[i], mid = x => Math.floor((x.from + x.to) / 2);
  const f = [c.from, mid(c), c.to - 1];
  if (i > 0) f.unshift(mid(cuts[i - 1]));
  if (i < cuts.length - 1) f.push(mid(cuts[i + 1]));
  return f;
};
const hasRuleAt = (findings, rules, cut) => findings.filter(f => f.status !== 'pass' && f.cutId === cut && rules.includes(f.rule))
  .map(f => `${f.rule}@${f.cutId}:${f.status}`);
const near = (cut) => { const i = cuts.findIndex(c => c.id === cut); return new Set([cuts[i - 1]?.id, cut, cuts[i + 1]?.id].filter(Boolean)); };

const report = { evaluatorCommit: (await import('../shared/common.mjs')).EVAL_COMMIT, cases: [] };
for (const L of labels) {
  const inFile = path.join(CASES, `${L.id}-${L.src}.json`);
  const input = JSON.parse(fs.readFileSync(inFile, 'utf8'));
  const frames = framesFor(L.cut);
  const gIn = await grade(input);
  await captureFrames(input, frames, { outDir: abs(`${OUTD}/${L.id}/input/frames`), workDir: `${OUT}/cache/leader-hidden/render`, cacheDir: `${OUT}/cache/frames` });
  const row = { id: L.id, src: L.src, cut: L.cut, kind: L.kind, rules: L.rules, frames, inputSha256: sha256File(inFile), agents: {} };
  for (const a of AGENTS) {
    const dir = `${OUTD}/${L.id}/agent-${a}`, out = `${dir}/timeline.json`;
    fs.mkdirSync(abs(dir), { recursive: true });
    const t0 = Date.now();
    let err = null;
    try {
      execFileSync('node', [path.join(EXP, `agent-${a}/solve.mjs`), '--source', L.src, '--in', inFile, '--out', abs(out)], { cwd: abs('.'), stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { err = String(e.stderr || e.message).slice(0, 400); }
    if (err) { row.agents[a] = { error: err }; console.log(L.id, a, 'ERROR', err); continue; }
    const take = readJson(out), base = readJson(`${OUT}/results/agent-${a}/${L.src}/timeline.json`);
    const gH = await grade(take), gB = await grade(base);
    const vsBase = compare(gB, gH), vsInput = compare(gIn, gH);
    const v = validate(take, L.src, { template, assets, v3: input });
    // a label rule still failing at the cut counts against the case only if the agent's own V3 output did not already have it
    const baseLeft = new Set(hasRuleAt(gB, L.rules, L.cut));
    const labelLeftAll = L.rules.length ? hasRuleAt(gH, L.rules, L.cut) : null;
    const labelLeft = labelLeftAll && labelLeftAll.filter(k => !baseLeft.has(k));
    const newNear = vsBase.new.filter(k => near(L.cut).has(k.split('@')[1].split(':')[0]));
    let auto;
    if (L.kind === 'defect') auto = !L.rules.length ? 'image' : (labelLeft.length ? 'not-fixed' : (vsBase.new.length ? 'fixed-with-new' : 'fixed'));
    else auto = vsBase.new.length ? 'new-defect' : 'ok';
    await captureFrames(take, frames, { outDir: abs(`${dir}/frames`), workDir: `${OUT}/cache/leader-hidden/render`, cacheDir: `${OUT}/cache/frames` });
    await captureFrames(base, frames, { outDir: abs(`${OUTD}/${L.id}/agent-${a}-base/frames`), workDir: `${OUT}/cache/leader-hidden/render`, cacheDir: `${OUT}/cache/frames` });
    row.agents[a] = { auto, labelRulesLeftAtCut: labelLeft, labelRulesAlsoInOwnBase: [...baseLeft], newVsOwnBase: vsBase.new, newNearCut: newNear, fixedVsInput: vsInput.fixed, warnings: v.warnings, errors: v.errors, wallMs: Date.now() - t0 };
    console.log(L.id, L.src, L.cut, L.kind, `agent-${a}`, auto, 'left:', (labelLeft || []).join(' '), 'inBase:', [...baseLeft].join(' '), 'new:', vsBase.new.join(' '), 'warn:', v.warnings.length);
  }
  report.cases.push(row);
}
writeJson(`${OUTD}/hidden-results.json`, report);
await closeCapture();
