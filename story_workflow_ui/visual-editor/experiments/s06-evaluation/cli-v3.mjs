#!/usr/bin/env node
// Team 2 V3 CLI. Reads a Team 1 candidate folder (contract V3) with no Team 1 module.
//   node cli-v3.mjs run      --manifest <candidates/SRC/manifest.json> [--out <dir>] [--images] [--board]
//   node cli-v3.mjs validate --manifest <...>                 Stage 1 only
//   node cli-v3.mjs grade    --manifest <...> [--blind]       Stage 2: every valid candidate, by content hash
//   node cli-v3.mjs select   --manifest <...> [--images]      Stages 3-4: select, compose, re-audit, write outputs
//   node cli-v3.mjs board    --out <dir from run/select>      real stills: original vs selected per cut
//   node cli-v3.mjs fixtures                                  build the leader's contract fixtures (C3, E2, C3X)
//   node cli-v3.mjs score                                     V1 vs V2 on dev / v1-holdout / teamlocal / adversarial
//   node cli-v3.mjs holdout                                   Agent D's locked holdout (run once, after criteria freeze)
// Outputs go to scratch/team2-v3/<...>; nothing outside that folder is written.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { abs, readJson, sha256File } from './contract.mjs';
import { loadContext, auditTakeV2 } from './audit-v2.mjs';
import { auditTake } from './audit.mjs';
import { loadCandidates } from './candidates.mjs';
import { selectAndCompose, writeOutputs, renderReport, makeGrader, keyOf } from './selector.mjs';
import { renderTake, makeBoard, closeCaptureBrowser } from './render.mjs';
import { CRITERIA_V2_VERSION } from './criteria-v2.mjs';

export const OUT_V3 = 'scratch/team2-v3';
const args = process.argv.slice(2), cmd = args[0];
const opt = (k, d = null) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const log = (...a) => console.log(...a);

/** Render helper for Tier 2 and boards: one browser kept open, closed at the end. */
function renderer(workDir) {
  return async (take, frames, outFile) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't2r-'));
    const files = await renderTake(take, frames, { outDir: tmp, workDir, keepBrowser: true });
    if (outFile) { fs.mkdirSync(path.dirname(outFile), { recursive: true }); fs.copyFileSync(files[0], outFile); }
    return files;
  };
}

async function runSelect(manifest, out, { images = false, board = false } = {}) {
  // images: false | true (Tier 2 on proposals and runner-up) | 'full' (Tier 2 on every valid candidate, for cost comparison)
  const ctx = await loadContext({});
  const t0 = performance.now(), rss0 = process.memoryUsage().rss;
  const loaded = loadCandidates(manifest, ctx);
  if (!loaded.ok && !loaded.cuts.length) { log('manifest không hợp lệ:', loaded.errors.join('; ')); process.exitCode = 2; return null; }
  if (loaded.errors.length) log('cảnh báo manifest:', loaded.errors.join('; '));
  fs.mkdirSync(out, { recursive: true });
  const r = await selectAndCompose(loaded, ctx, images ? { render: renderer(abs(`${OUT_V3}/cache/render`)), imgDir: path.join(out, 'tier2'), fullImages: images === 'full' } : {});
  r.cost.totalMs = Math.round(performance.now() - t0); r.cost.rssStartMB = Math.round(rss0 / 1e6);
  r.cost.manifestSha256 = sha256File(manifest);
  writeOutputs(out, r, { report: renderReport(r, { title: `Team 2 V3: chọn ứng viên cho ${loaded.source}`, loaded }) });
  if (board) await makeSelectionBoard(out, loaded, r);
  await closeCaptureBrowser();
  log(`ghi ${out}: ${r.selection.cuts.map(c => `${c.cutId}=${c.status}:${c.selectedCandidateId}`).join(' ')}`);
  return { loaded, r };
}

/** Board: per selected cut, original vs selected at the cut's middle frame (real stills). */
async function makeSelectionBoard(out, loaded, r) {
  const render = renderer(abs(`${OUT_V3}/cache/render`)), files = [], labels = [], marks = [];
  for (const c of r.selection.cuts) {
    const cut = loaded.cuts.find(x => x.cutId === c.cutId), f = Math.floor((cut.from + cut.to) / 2);
    const pick = c.proposedCandidateId ?? c.selectedCandidateId;
    const sel = cut.entries.find(e => e.candidateId === pick)?.take ?? loaded.baseline;
    const fo = path.join(out, 'stills', `${c.cutId}-original-${f}.jpg`), fs1 = path.join(out, 'stills', `${c.cutId}-${pick}-${f}.jpg`);
    await render(loaded.baseline, [f], fo); await render(sel, [f], fs1);
    files.push(fo, fs1); labels.push(`${c.cutId} original f${f}`, `${c.cutId} ${pick} [${c.status}]`); marks.push(false, c.status === 'needs-review' || c.status === 'rollback');
  }
  await makeBoard(files, labels, path.join(out, 'board.jpg'), { cols: 2, w: 560, marks });
}

const ctxP = () => loadContext({});
const main = {
  async validate() {
    const ctx = await ctxP(), L = loadCandidates(opt('manifest'), ctx);
    log(L.ok ? 'manifest hợp lệ' : `manifest lỗi: ${L.errors.join('; ')}`);
    for (const c of L.cuts) for (const e of c.entries) log(`${c.cutId} ${e.candidateId.padEnd(12)} ${e.valid ? 'hợp lệ' : 'LOẠI ' + e.invalid.map(i => `[${i.code}] ${i.msg}`).join('; ')}`);
  },
  async grade() {
    const ctx = await ctxP(), L = loadCandidates(opt('manifest'), ctx), { grade } = makeGrader(ctx), blind = opt('blind');
    const out = [];
    for (const c of L.cuts) for (const e of c.entries.filter(x => x.valid)) {
      const g = grade(e.take), k = keyOf(g.findings);
      out.push({ cutId: c.cutId, id: blind ? `X${g.hash.slice(0, 8)}` : e.candidateId, key: k.bad, fails: g.findings.filter(f => f.status !== 'pass' && f.cutId === c.cutId).map(f => `${f.rule}:${f.status}:${f.observed}`) });
    }
    if (blind) out.sort((a, b) => a.cutId.localeCompare(b.cutId) || a.id.localeCompare(b.id));
    log(JSON.stringify(out, null, 1));
  },
  async select() { await runSelect(opt('manifest'), abs(opt('out', `${OUT_V3}/runs/${path.basename(path.dirname(opt('manifest')))}`)), { images: opt('images') === 'full' ? 'full' : !!opt('images'), board: !!opt('board') }); },
  async run() { await runSelect(opt('manifest'), abs(opt('out', `${OUT_V3}/runs/${path.basename(path.dirname(opt('manifest')))}`)), { images: opt('images') === 'full' ? 'full' : !!opt('images'), board: opt('board', true) !== 'false' }); },
  async board() { log('dùng run --board hoặc select --board: bảng cần cả manifest'); },
  async fixtures() { const { buildContractFixtures } = await import('./contract-fixtures.mjs'); log(buildContractFixtures()); },
  async score() {
    const { buildFixtures, scoreFixtures, tabulate } = await import('./fixtures-v3.mjs');
    const ctx = await ctxP(), memo = new Map();
    const run = (n, fn) => t => { const k = n + JSON.stringify(t); if (!memo.has(k)) memo.set(k, fn(t, ctx).findings); return memo.get(k); };
    const res = scoreFixtures(buildFixtures(), { v1: run('1', auditTake), v2: run('2', auditTakeV2) });
    const byCat = tabulate(res.rows, ['v1', 'v2'], r => r.category), bySet = tabulate(res.rows, ['v1', 'v2'], r => r.set);
    const out = abs(`${OUT_V3}/score`); fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'score.json'), JSON.stringify({ criteria: CRITERIA_V2_VERSION, rows: res.rows, bySetCategory: res.tables, byCategory: byCat, bySet }, null, 1));
    for (const n of ['v1', 'v2']) { log(`== ${n}`); for (const [k, x] of Object.entries(byCat[n])) log(`${k.padEnd(12)} TP ${x.TP} FP ${x.FP} TN ${x.TN} FN ${x.FN} UNK ${x.UNKNOWN} (lỗi ${x.defects}, hợp lệ ${x.valids}) P ${x.precision} R ${x.recall}`); }
    log(`ghi ${out}/score.json`);
  },
  async holdout() { const { runHoldout } = await import('./holdout-run.mjs'); await runHoldout({ log }); },
};

if (!main[cmd]) { log('lệnh: run | validate | grade [--blind] | select | fixtures | score | holdout'); process.exitCode = 1; }
else await main[cmd]();
