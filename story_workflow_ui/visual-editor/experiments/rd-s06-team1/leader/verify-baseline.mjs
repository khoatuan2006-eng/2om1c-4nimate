#!/usr/bin/env node
// Leader step 1: check SHA-256 of the baseline package, re-grade both V3 composed timelines with the cc10aaf grading path
// and compare with the shipped findings.json. Writes scratch/rd-s06-team1/baseline/baseline-lock.json.
// Usage (from story_workflow_ui/): node visual-editor/experiments/rd-s06-team1/leader/verify-baseline.mjs --sums <SHA256SUMS>
import fs from 'node:fs';
import path from 'node:path';
import { abs, readJson, writeJson, sha256, sha256File, grade, summarize, compare, severityKey, SOURCES, INPUTS, OUT, EVAL_COMMIT, GEN_COMMIT } from '../shared/common.mjs';

const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i < 0 ? null : args[i + 1]; };
const sumsFile = opt('sums') ?? abs('scratch/rd-s06-team1/baseline/SHA256SUMS');
const lines = fs.readFileSync(sumsFile, 'utf8').trim().split(/\r?\n/).map(l => l.trim().split(/\s+\*?/)).map(([h, f]) => ({ h, f: f.replace(/^\*/, '') }));
const sha = { checked: 0, ok: 0, bad: [], missing: [] };
for (const { h, f } of lines) {
  sha.checked++;
  const p = abs(f);
  if (!fs.existsSync(p)) { sha.missing.push(f); continue; }
  if (sha256(fs.readFileSync(p)) === h) sha.ok++; else sha.bad.push(f);
}
console.log(`SHA256SUMS: ${sha.ok}/${sha.checked} khớp; lệch ${sha.bad.length}; thiếu ${sha.missing.length}`);
const out = { evaluatorCommit: EVAL_COMMIT, generatorCommit: GEN_COMMIT, sha, inputs: {}, sources: {} };
for (const k of Object.values(INPUTS)) if (fs.existsSync(abs(k)) && fs.statSync(abs(k)).isFile()) out.inputs[k] = sha256File(k);
for (const [src, cfg] of Object.entries(SOURCES)) {
  const take = readJson(cfg.v3), shipped = readJson(cfg.v3Findings).composed;
  const t0 = performance.now();
  const f = await grade(take);
  const ms = Math.round(performance.now() - t0);
  const s = summarize(f), sh = summarize(shipped), c = compare(shipped, f);
  const key = (await severityKey(f)).bad;
  out.inputs[cfg.v3] = sha256File(cfg.v3);
  out.sources[src] = { v3Sha256: sha256File(cfg.v3), regraded: { FAIL: s.FAIL, UNKNOWN: s.UNKNOWN, key }, shipped: { FAIL: sh.FAIL, UNKNOWN: sh.UNKNOWN }, identical: !c.fixed.length && !c.new.length && c.remaining.every(x => x.split(':')[1].split('->')[0] === x.split('->')[1]), diff: c, gradeMs: ms, list: s.list };
  writeJson(`${OUT}/baseline/${src}-v3-findings.json`, { evaluatorCommit: EVAL_COMMIT, composed: f });
  console.log(`${src}: chấm lại ${s.FAIL} FAIL / ${s.UNKNOWN} UNKNOWN; findings.json gửi kèm ${sh.FAIL} / ${sh.UNKNOWN}; trùng khớp: ${out.sources[src].identical}; ${ms} ms`);
}
writeJson(`${OUT}/baseline/baseline-lock.json`, out);
console.log(`ghi ${OUT}/baseline/baseline-lock.json`);
