// Holdout run for Agent D's locked set. Written AFTER the criteria freeze (commit 52cc70b, FREEZE.json).
// It reads labels only here, checks them against LOCK.json first, and never feeds them back into the criteria.
//
// Family -> rule mapping, fixed before the first run (same mapping for V1 and V2 where V1 has the rule):
//   source       v1 S1                      v2 S1, S1count, S1shared, S1behind, S1facing, S1actor, S1unstable, S1path
//   fx-visible   v1 P1, T1                  v2 FXV, FXH, T1
//   direction    D1, D2                     (both)
//   actor        v1 none                    v2 A1, S1actor
//   face-cover   F1, F2                     (both)
//   timing       v1 T1, M1, M2, M3          v2 T1, T3, T4, T5, T6, M1, M2, M3   (D's "timing" includes early mist/steam)
//   composition  v1 none                    v2 C1..C4 at the boundary between the two listed cuts
// A case's findings are limited to its listed cutIds (composition: to the boundary between them).
// Secondary view "any rule": any fail (or UNKNOWN) in the listed cuts, whatever the rule; this is what the selector sees.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { abs, readJson, sha256File } from './contract.mjs';
import { loadContext, auditTakeV2 } from './audit-v2.mjs';
import { auditTake } from './audit.mjs';
import { continuityFindings } from './continuity.mjs';
import { loadCandidates } from './candidates.mjs';
import { selectAndCompose, writeOutputs, renderReport } from './selector.mjs';
import { renderTake, closeCaptureBrowser } from './render.mjs';
import { tabulate } from './fixtures-v3.mjs';
import { CRITERIA_V2_VERSION } from './criteria-v2.mjs';

const HERE = 'visual-editor/experiments/s06-evaluation';
const HD = 'scratch/team2-v3/holdout-d';
const OUT = 'scratch/team2-v3/holdout-result';

export const FAMILY_RULES = {
  v1: { source: ['S1'], 'fx-visible': ['P1', 'T1'], direction: ['D1', 'D2'], actor: [], 'face-cover': ['F1', 'F2'], timing: ['T1', 'M1', 'M2', 'M3'], composition: [] },
  v2: { source: ['S1', 'S1count', 'S1shared', 'S1behind', 'S1facing', 'S1actor', 'S1unstable', 'S1path'], 'fx-visible': ['FXV', 'FXH', 'T1'], direction: ['D1', 'D2'],
    actor: ['A1', 'S1actor'], 'face-cover': ['F1', 'F2'], timing: ['T1', 'T3', 'T4', 'T5', 'T6', 'M1', 'M2', 'M3'], composition: ['C1', 'C2', 'C3', 'C4'] },
};

function checkLock() {
  const lock = readJson(abs(`${HERE}/holdout-d/LOCK.json`));
  const files = { labels: `${HERE}/holdout-d/labels/labels.json`, selectionLabels: `${HERE}/holdout-d/labels/selection-labels.json`, builder: `${HERE}/holdout-d/build-holdout.mjs` };
  const flat = JSON.stringify(lock);
  const res = {};
  for (const [k, f] of Object.entries(files)) { const h = sha256File(abs(f)); res[k] = { sha256: h, inLock: flat.includes(h) }; }
  const freeze = readJson(abs(`${HERE}/FREEZE.json`));
  const frozen = {};
  for (const [f, h] of Object.entries(freeze.files ?? freeze.sha256 ?? {})) { const p = abs(`${HERE}/${f}`); if (fs.existsSync(p)) frozen[f] = sha256File(p) === h; }
  return { lock: res, frozenUnchanged: frozen };
}

const outcome = (label, rel) => {
  const fail = rel.some(f => f.status === 'fail'), unk = !fail && rel.some(f => f.status === 'UNKNOWN');
  return label === 'defect' ? (fail ? 'TP' : unk ? 'UNKNOWN' : 'FN') : (fail ? 'FP' : unk ? 'UNKNOWN' : 'TN');
};

export async function runHoldout({ log = console.log } = {}) {
  const guard = checkLock();
  log('khoá nhãn:', JSON.stringify(guard.lock));
  const changed = Object.entries(guard.frozenUnchanged).filter(([, ok]) => !ok).map(([f]) => f);
  log(changed.length ? `CẢNH BÁO: file đã đóng băng bị đổi: ${changed.join(', ')}` : 'tiêu chí đóng băng không đổi');
  if (!Object.values(guard.lock).every(x => x.inLock)) log('CẢNH BÁO: nhãn không khớp LOCK.json');

  const ctx = await loadContext({});
  const labels = readJson(abs(`${HERE}/holdout-d/labels/labels.json`));
  const rows = [];
  for (const L of labels) {
    const take = readJson(abs(`${HD}/cases/${L.caseId}/timeline.json`));
    const f1 = auditTake(take, ctx).findings, f2 = auditTakeV2(take, ctx).findings;
    const cont = L.family === 'composition' ? continuityFindings(take, ctx) : [];
    const inCuts = f => L.cutIds.includes(f.cutId);
    const atBoundary = f => f.evidence?.boundary && L.cutIds.includes(f.evidence.boundary[0]) && L.cutIds.includes(f.evidence.boundary[1]);
    const row = { case: L.caseId, base: L.base, cutIds: L.cutIds.join('+'), family: L.family, label: L.label, description: L.description };
    for (const [n, fnd] of [['v1', f1], ['v2', [...f2, ...cont]]]) {
      const rules = FAMILY_RULES[n][L.family] ?? [];
      const rel = fnd.filter(f => rules.includes(f.rule) && (f.rule.startsWith('C') && f.tier === 5 ? atBoundary(f) : inCuts(f)));
      row[n] = outcome(L.label, rel);
      row[n + 'Findings'] = rel.filter(f => f.status !== 'pass').map(f => `${f.rule}:${f.status}:${f.observed}`);
      const any = fnd.filter(f => inCuts(f) || (f.tier === 5 && atBoundary(f)));
      row[n + 'Any'] = outcome(L.label, any);
      row[n + 'AnyFindings'] = any.filter(f => f.status !== 'pass').map(f => `${f.rule}:${f.status}`);
    }
    rows.push(row);
  }
  const byFamily = tabulate(rows, ['v1', 'v2'], r => r.family);
  const all = tabulate(rows, ['v1', 'v2'], () => 'all');
  const anyAll = tabulate(rows.map(r => ({ ...r, v1: r.v1Any, v2: r.v2Any })), ['v1', 'v2'], () => 'any-rule');

  // Selection holdout: the default pipeline with Tier 2 images (declared primary before the run).
  const selLabels = readJson(abs(`${HERE}/holdout-d/labels/selection-labels.json`));
  const render = async (take, frames, outFile) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hdr-'));
    const files = await renderTake(take, frames, { outDir: tmp, workDir: abs('scratch/team2-v3/cache/render'), keepBrowser: true });
    if (outFile) { fs.mkdirSync(path.dirname(outFile), { recursive: true }); fs.copyFileSync(files[0], outFile); }
    return files;
  };
  const sel = [];
  for (const src of ['HC3', 'HE2']) {
    const manifest = abs(`${HD}/candidates/${src}/manifest.json`);
    const loaded = loadCandidates(manifest, ctx);
    const out = abs(`${OUT}/select-${src}`); fs.mkdirSync(out, { recursive: true });
    const t0 = performance.now();
    const r = await selectAndCompose(loaded, ctx, { render, imgDir: path.join(out, 'tier2') });
    r.cost.totalMs = Math.round(performance.now() - t0);
    writeOutputs(out, r, { report: renderReport(r, { title: `Holdout ${src}`, loaded }) });
    for (const c of r.selection.cuts) {
      const lab = selLabels.find(x => x.source === src && x.cutId === c.cutId);
      if (!lab) continue;
      const picked = c.selectedCandidateId, proposed = c.proposedCandidateId ?? picked;
      const cut = loaded.cuts.find(x => x.cutId === c.cutId);
      const rejectedAtTier0 = cut.entries.filter(e => !e.valid).map(e => e.candidateId);
      const verdict = picked === lab.expected ? 'exact' : lab.acceptable.includes(picked) ? 'acceptable'
        : lab.mustReject.includes(picked) ? 'PICKED-MUST-REJECT' : c.status === 'needs-review' && (proposed === lab.expected || lab.acceptable.includes(proposed)) ? 'review-with-right-proposal'
        : c.status === 'needs-review' ? 'review-wrong-proposal' : 'wrong';
      sel.push({ source: src, cutId: c.cutId, status: c.status, selected: picked, proposed, expected: lab.expected, acceptable: lab.acceptable,
        mustReject: lab.mustReject, mustRejectAllExcluded: lab.mustReject.every(m => m !== picked && m !== proposed), rejectedAtTier0,
        keys: Object.fromEntries(Object.entries(lab.candidateKeys)), verdict, reasons: c.reasons, why: lab.why });
    }
    log(`${src}: ${r.selection.cuts.map(c => `${c.cutId}=${c.status}:${c.selectedCandidateId}${c.proposedCandidateId ? '(' + c.proposedCandidateId + ')' : ''}`).join(' ')}`);
  }
  await closeCaptureBrowser();

  const out = abs(OUT); fs.mkdirSync(out, { recursive: true });
  const result = { criteria: CRITERIA_V2_VERSION, ranAt: new Date().toISOString(), guard, familyRules: FAMILY_RULES, detector: { rows, byFamily, all, anyRule: anyAll }, selection: sel };
  fs.writeFileSync(path.join(out, 'holdout-result.json'), JSON.stringify(result, null, 1));
  for (const n of ['v1', 'v2']) {
    log(`== ${n} (luật theo họ)`);
    for (const [k, x] of Object.entries(byFamily[n])) log(`${k.padEnd(12)} TP ${x.TP} FP ${x.FP} TN ${x.TN} FN ${x.FN} UNK ${x.UNKNOWN} (lỗi ${x.defects}, hợp lệ ${x.valids}) P ${x.precision} R ${x.recall}`);
    const a = all[n].all, b = anyAll[n]['any-rule'];
    log(`tổng       TP ${a.TP} FP ${a.FP} TN ${a.TN} FN ${a.FN} UNK ${a.UNKNOWN} P ${a.precision} R ${a.recall}`);
    log(`mọi luật   TP ${b.TP} FP ${b.FP} TN ${b.TN} FN ${b.FN} UNK ${b.UNKNOWN} P ${b.precision} R ${b.recall}`);
  }
  for (const s of sel) log(`${s.source} ${s.cutId}: ${s.verdict} (chọn ${s.selected}${s.proposed !== s.selected ? ', đề xuất ' + s.proposed : ''}, đúng ${s.expected})`);
  log(`ghi ${out}/holdout-result.json`);
  return result;
}
