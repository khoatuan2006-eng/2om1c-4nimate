#!/usr/bin/env node
// Holdout run (leader, after every direction is frozen). Cases: V3 with one cut changed by a seeded mutation on real
// assets; labels were locked by hash in LOCK.json before any solver was written. Run from story_workflow_ui/:
//   node .../leader/holdout.mjs --cases <dir with h*.json + labels.json> [--agents d,e,f]
// For each case and direction: run the solver on the case take, score the mutated cut with the cc10aaf evaluator, and
// capture the mutated cut (start+3, middle, end) for input and output side by side.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { abs, readJson, writeJson, outPath } from '../shared/inputs.mjs';
import { runOne } from './run.mjs';
import { gradeTake } from '../shared/grade.mjs';
import { captureStills, closeCaptureBrowser } from '../shared/capture.mjs';
import { makeBoard } from '../../s06-evaluation/render.mjs';

const args = process.argv.slice(2);
const opt = (k, d = null) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1]; };
const dir = opt('cases'), agents = opt('agents', 'd,e,f').split(',');
const lock = readJson('visual-editor/experiments/rd-s06-team2/LOCK.json').holdout;
const labelsRaw = fs.readFileSync(path.join(dir, 'labels.json'));
const labelsSha = createHash('sha256').update(labelsRaw).digest('hex');
if (labelsSha !== lock.labelsSha256) throw new Error(`labels.json sha ${labelsSha} ≠ LOCK ${lock.labelsSha256}`);
const labels = JSON.parse(labelsRaw).cases;
const bad = f => f.status === 'fail' || String(f.status).toLowerCase() === 'unknown';
const out = [];
for (const c of labels) {
  const take = JSON.parse(fs.readFileSync(path.join(dir, `${c.id}.json`)));
  if (createHash('sha256').update(JSON.stringify(take)).digest('hex') !== c.takeSha256) throw new Error(`${c.id}: take sha khác LOCK`);
  const gin = await gradeTake(take), cut = take.cuts.find(x => x.cutId === c.cutId) ?? take.cuts.find(x => x.id === c.cutId);
  const fr = [cut.from + 3, Math.floor((cut.from + cut.to) / 2), cut.to - 1];
  const inStills = await captureStills(take, fr, { owner: 'review-holdout-input' });
  for (const a of agents) {
    const od = outPath('holdout', a, c.id);
    const m = await runOne(a, c.source, { inputTake: take, outDir: od, frames: false });
    const res = readJson(path.join(od, 'timeline.json')), gout = await gradeTake(res);
    const cIn = gin.findings.filter(f => f.cutId === c.cutId && bad(f)).map(f => `${f.rule}:${f.status}`);
    const cOut = gout.findings.filter(f => f.cutId === c.cutId && bad(f)).map(f => `${f.rule}:${f.status}`);
    const changed = JSON.stringify(res.cuts.find(x => x.id === c.cutId)) !== JSON.stringify(cut);
    const st = await captureStills(res, fr, { owner: `review-holdout-${a}` });
    const files = [], labs = [];
    for (const f of fr) { files.push(inStills.files[f], st.files[f]); labs.push(`${c.id} vào f${f}`, `${c.id} ${a} ra f${f}`); }
    await makeBoard(files, labs, abs(path.join(outPath('holdout'), `${c.id}-${a}.jpg`)), { cols: 2, w: 560 });
    out.push({ case: c.id, source: c.source, cutId: c.cutId, expect: c.expect, property: c.property, agent: a, changedMutatedCut: changed, findingsIn: cIn, findingsOut: cOut, integrity: m.integrity, wallMs: m.cost.wallMs, newImages: m.cost.newImages });
    console.log(`${c.id} ${a}: ${c.expect} đổi=${changed} trước [${cIn}] sau [${cOut}]`);
  }
}
await closeCaptureBrowser();
writeJson(outPath('holdout', 'auto.json'), { labelsSha256: labelsSha, rows: out });
