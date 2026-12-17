// Leader: write results/<dir>/<SRC>/metrics.json for every result dir and scratch/rd-s06-team1/comparison.json.
// Run after measure.mjs, run-hidden.mjs and blind-unblind.mjs. Usage: node .../leader/collect.mjs
import fs from 'node:fs';
import { abs, readJson, writeJson, OUT, EVAL_COMMIT, GEN_COMMIT, INPUTS, sha256File } from '../shared/common.mjs';
const here = new URL('.', import.meta.url).pathname;
const img = JSON.parse(fs.readFileSync(here + 'hidden-image-verdicts.json', 'utf8'));
const hidden = fs.existsSync(abs(`${OUT}/hidden/hidden-results.json`)) ? readJson(`${OUT}/hidden/hidden-results.json`) : { cases: [] };
const blind = fs.existsSync(abs(`${OUT}/blind/summary.json`)) ? readJson(`${OUT}/blind/summary.json`) : { perDirection: {} };
const dirs = ['V3', 'agent-a', 'agent-b', 'agent-c', 'agent-a-ablation', 'agent-b-ablation', 'agent-c-ablation'];
const inputs = Object.fromEntries(Object.entries(INPUTS).map(([k, p]) => [k, { path: p, sha256: fs.statSync(abs(p)).isFile() ? sha256File(p) : 'directory' }]));
const table = [];
for (const d of dirs) for (const src of ['C3', 'E2']) {
  const base = `${OUT}/results/${d}/${src}`;
  if (!fs.existsSync(abs(`${base}/findings.json`))) continue;
  const F = readJson(`${base}/findings.json`);
  const sm = fs.existsSync(abs(`${base}/timeline.json.metrics.json`)) ? readJson(`${base}/timeline.json.metrics.json`) : null;
  const agent = d.replace('-ablation', '');
  const hid = d.startsWith('agent-') && !d.endsWith('ablation') ? hidden.cases.map(c => {
    const r = c.agents[agent.slice(6)] ?? {}; const iv = img[c.id]?.[agent];
    return { id: c.id, src: c.src, cut: c.cut, kind: c.kind, auto: r.auto, image: iv?.verdict ?? null,
      pass: iv ? iv.verdict === 'fixed' : (r.auto === 'fixed' || r.auto === 'ok') };
  }) : null;
  const m = {
    evaluatorCommit: EVAL_COMMIT, generatorCommit: GEN_COMMIT, inputs, seed: { blind: blind.seed ?? null, hidden: 20261217 },
    source: src, direction: d, timelineSha256: F.timelineSha256,
    grade: { FAIL: F.summary.FAIL, UNKNOWN: F.summary.UNKNOWN, byCut: F.summary.byCut, byRule: F.summary.byRule, boundary: F.summary.boundary, vsV3: F.vsV3, changeSizeVsV3: F.changeSizeVsV3 },
    antiCheatWarnings: F.warnings?.length ?? 0,
    cost: sm ? { wallMs: sm.wallMs, cpuMs: sm.cpuMs, peakRssMB: sm.peakRssMB, newImages: sm.newImages ?? sm.newCaptures ?? sm.imagesCaptured ?? 0, cacheHits: sm.cacheHits ?? 0,
      manualDeclarationItems: sm.manualDeclarationsTotal ?? sm.manualDeclarationItems ?? sm.manualEntries ?? null, manualEdits: sm.manualEdits ?? 0,
      unsolvedCuts: sm.unsolvedCuts ?? sm.unsolved ?? [] } : null,
    frames: F.frames ?? null,
    blind: blind.perDirection[`${d}/${src}`] ?? null,
    hidden: hid,
    limits: 'offline; no new assets; no TTS; no video render; no model API; evaluator unchanged; max 2 improvement rounds + 1 ablation',
  };
  writeJson(`${base}/metrics.json`, m);
  const b = m.blind;
  table.push({ dir: d, src, FAIL: m.grade.FAIL, UNKNOWN: m.grade.UNKNOWN, fixed: F.vsV3?.fixed?.length ?? 0, new: F.vsV3?.new?.length ?? 0, warnings: m.antiCheatWarnings,
    blind: b ? `${b.win}/${b.tie}/${b.lose}` : '', hidden: hid ? `${hid.filter(h => h.pass).length}/${hid.length}` : '', wallMs: m.cost?.wallMs ?? '' });
}
writeJson(`${OUT}/comparison.json`, table);
for (const r of table) console.log(Object.values(r).join(' | '));
