// Leader summary: reads scratch/rd-s06-team2/results/<agent>/<SRC>/{metrics,findings}.json and prints one table
// (V3 vs each direction and its ablation, per source). Writes results/summary.json and results/summary.md.
// Usage: node visual-editor/experiments/rd-s06-team2/leader/summary.mjs [--agents v3,d,d-ablate,...]
import fs from 'node:fs';
import path from 'node:path';
import { OUT, ROOT, SOURCES } from '../shared/inputs.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const agents = arg('--agents', 'v3,d,d-ablate,e,e-ablate,f,f-ablate').split(',');
const resDir = path.join(ROOT, OUT, 'results');
const rows = [];
for (const src of SOURCES) for (const a of agents) {
  const dir = path.join(resDir, a, src);
  if (!fs.existsSync(path.join(dir, 'metrics.json'))) continue;
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'metrics.json'), 'utf8'));
  const f = JSON.parse(fs.readFileSync(path.join(dir, 'findings.json'), 'utf8'));
  const r = m.result ?? m.v3;
  const cmp = f.compareToV3 ?? {};
  const failCuts = Object.entries(r.byCut ?? {}).filter(([, v]) => v.fail).map(([k, v]) => `${k}:${v.fail}`);
  const unkCuts = Object.entries(r.byCut ?? {}).filter(([, v]) => v.unknown).map(([k, v]) => `${k}:${v.unknown}`);
  const lst = x => (cmp[x] ?? []).map(z => `${z.cutId} ${z.rule}${z.status === 'unknown' ? '?' : ''}`);
  rows.push({
    source: src, agent: a, provenance: m.baselineProvenance, fail: r.fail, unknown: r.unknown,
    fixed: lst('fixed'), new: lst('new'), remaining: lst('remaining'), failCuts, unkCuts,
    boundary: r.boundary ?? null, integrity: m.integrity ?? null, cost: m.cost ?? null,
    manualEdits: m.manualEdits ?? 0, unsolvedCuts: m.unsolvedCuts ?? [], outputHash: m.outputHash ?? null,
    changedCuts: m.changedCuts ?? [],
  });
}
fs.writeFileSync(path.join(resDir, 'summary.json'), JSON.stringify(rows, null, 1) + '\n');
const md = ['| Nguồn | Hướng | FAIL | UNKNOWN | Sửa | Mới | Còn | Ảnh mới | Wall s | RAM MB | Toàn vẹn |', '|---|---|---|---|---|---|---|---|---|---|---|'];
for (const r of rows) md.push(`| ${r.source} | ${r.agent} | ${r.fail} | ${r.unknown} | ${r.fixed.length} | ${r.new.length} | ${r.remaining.length} | ${r.cost?.newImages ?? '-'} | ${r.cost ? (r.cost.wallMs / 1000).toFixed(1) : '-'} | ${r.cost?.peakRssMB ?? '-'} | ${r.integrity ? (r.integrity.ok ? 'ok' : 'LỖI') + (r.integrity.flags?.length ? ` (${r.integrity.flags.length} cờ)` : '') : '-'} |`);
md.push('', 'Chi tiết lỗi mới và còn lại:');
for (const r of rows) if (r.new.length || r.remaining.length) md.push(`- ${r.source} ${r.agent}: mới [${r.new.join(', ')}]; còn [${r.remaining.join(', ')}]`);
fs.writeFileSync(path.join(resDir, 'summary.md'), md.join('\n') + '\n');
console.log(md.join('\n'));
