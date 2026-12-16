// Agent C (ranking, selection, rollback): Stage 2 blind grading, Stage 3 per-cut selection, Stage 4 compose + re-audit.
// Grading sees only the timeline. candidateId, strategy, source, file names, intent text and the patch's assumptions or
// limitations are never passed to the grader; results are cached by content hash, so one picture gets one result under
// any name and in any order.
//
// Selection rules (Khoa's priority order, lexicographic, no point summing):
//  key = for tier 1..6: count of fail + UNKNOWN findings at that tier on the whole take (UNKNOWN never counts as fixed)
//   tier 1 actor and required action, 2 required FX visible, 3 source/direction/target/time, 4 faces, 5 continuity
//  eligible = valid (Stage 1) and introduces no new fail more severe than the most severe fail it removes
//  selected only when strictly better than the original on key; ties -> smaller change (original has none) -> hash
//  needs-review when the proposal (or the kept original) has an UNKNOWN at tier ≤ 2 in its cut, or the Tier 2 image check
//  disagrees with the geometry; then the selected timeline keeps the original and proposedCandidateId is reported.
import fs from 'node:fs';
import path from 'node:path';
import { auditTakeV2 } from './audit-v2.mjs';
import { continuityFindings } from './continuity.mjs';
import { contentHash, canonical, diffSize, actionFx } from './candidates.mjs';
import { EXPECT, VIS, CRITERIA_V2_VERSION } from './criteria-v2.mjs';
import { colourInCells, visibilityAt, meetsVisibility } from './visibility-v2.mjs';
import { buildScene } from './adapter.mjs';
import { frameElements } from './geometry.mjs';

export const SELECTION_SCHEMA = 'director-selection-v1';
const TIERS = [1, 2, 3, 4, 5, 6];
const tierOf = f => Math.min(6, f.tier ?? 6);
const fkey = f => `${f.rule}|${f.cutId}`;
const short = f => `${f.rule}@${f.cutId}: ${f.observed}`;

/** Grader with a content-hash cache and cost counters. */
export function makeGrader(ctx) {
  const cache = new Map(), stats = { graded: 0, cacheHits: 0, ms: 0, peakRss: 0 };
  const grade = take => {
    const hash = contentHash(take);
    if (cache.has(hash)) { stats.cacheHits++; return cache.get(hash); }
    const t0 = performance.now();
    const v2 = auditTakeV2(take, ctx);
    const findings = [...v2.findings, ...continuityFindings(take, ctx)];
    const r = { hash, findings, visibility: v2.visibility, ms: Math.round(performance.now() - t0) };
    stats.graded++; stats.ms += r.ms; stats.peakRss = Math.max(stats.peakRss, process.memoryUsage().rss);
    cache.set(hash, r);
    return r;
  };
  return { grade, stats, cache };
}

/** Severity key of a graded take. */
export function keyOf(findings) {
  const bad = Object.fromEntries(TIERS.map(t => [t, 0])), fails = Object.fromEntries(TIERS.map(t => [t, 0]));
  for (const f of findings) {
    if (f.status === 'fail') { bad[tierOf(f)]++; fails[tierOf(f)]++; }
    else if (f.status === 'UNKNOWN') bad[tierOf(f)]++;
  }
  return { bad, fails, totalFails: Object.values(fails).reduce((a, b) => a + b, 0) };
}
export const cmpKey = (a, b) => { for (const t of TIERS) if (a.bad[t] !== b.bad[t]) return a.bad[t] - b.bad[t]; return 0; };

/** What a candidate changes against the original (by rule|cut). */
export function delta(candF, origF) {
  const cf = new Map(candF.filter(f => f.status === 'fail').map(f => [fkey(f), f])), of = new Map(origF.filter(f => f.status === 'fail').map(f => [fkey(f), f]));
  const cu = new Map(candF.filter(f => f.status === 'UNKNOWN').map(f => [fkey(f), f])), ou = new Set(origF.filter(f => f.status === 'UNKNOWN').map(fkey));
  const newFails = [...cf.entries()].filter(([k]) => !of.has(k)).map(([, f]) => f);
  const fixed = [...of.entries()].filter(([k]) => !cf.has(k) && !cu.has(k)).map(([, f]) => f);
  const toUnknown = [...of.entries()].filter(([k]) => cu.has(k)).map(([, f]) => cu.get(fkey(f)));
  const newUnknown = [...cu.entries()].filter(([k]) => !ou.has(k) && !of.has(k)).map(([, f]) => f);
  const sev = list => Math.min(Infinity, ...list.map(tierOf));
  return { newFails, fixed, toUnknown, newUnknown, worstNew: sev(newFails), worstFixed: sev(fixed) };
}

/** Tier 2: real still of a cut's middle frame; colour inside the cells the raster predicts visible for required FX. */
async function imageCheck(take, graded, cut, { render, imgDir, stats }) {
  const exp = EXPECT[cut.cutId];
  if (!exp?.required?.length || !render) return [];
  const f = Math.floor((cut.from + cut.to) / 2), file = path.join(imgDir, `${graded.hash.slice(0, 16)}-${f}.jpg`);
  if (fs.existsSync(file)) stats.imagesReused++; else { await render(take, [f], file); stats.imagesCaptured++; }
  const sharp = (await import('sharp')).default;
  const { data, info } = await sharp(fs.readFileSync(file)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const rgb = { data, width: info.width, height: info.height };
  const out = [];
  for (const req of exp.required) {
    const cells = graded.frameVis?.(f, req) ?? null;
    if (!cells) continue;
    const r = colourInCells(rgb, cells, req.element), lim = req.element === 'fire' ? VIS.imageFireInRegion : VIS.imageWaterInRegion;
    const ok = r && r.share >= lim;
    out.push({ cutId: cut.cutId, frame: f, rule: 'FXI', status: ok ? 'pass' : 'UNKNOWN', tier: 2, observed: ok ? `ảnh thật: ${req.element} thấy trong vùng dự đoán (${Math.round(r.share * 100)}%)` : `ảnh thật không xác nhận ${req.element} trong vùng hình học dự đoán nhìn thấy (${r ? Math.round(r.share * 100) : 0}% < ${Math.round(lim * 100)}%): cần người xem`, evidence: { kind: 'image', file: path.basename(file), share: r?.share ?? null, limit: lim } });
  }
  return out;
}

/**
 * Select per cut, compose, re-audit, roll back conflicts.
 * loaded: candidates.loadCandidates() output. opts.render(take, frames, outFile) enables Tier 2 (optional).
 */
export async function selectAndCompose(loaded, ctx, opts = {}) {
  const t0 = performance.now();
  const { grade, stats } = opts.grader ?? makeGrader(ctx);
  const cost = { candidatesIn: 0, rejectedTier0: 0, gradedTier1: 0, tier2Cuts: 0, imagesCaptured: 0, imagesReused: 0, tier3Review: 0 };
  const base = grade(loaded.baseline), baseKey = keyOf(base.findings);
  const cuts = [];
  for (const c of loaded.cuts) {
    cost.candidatesIn += c.entries.length;
    const valid = c.entries.filter(e => e.valid), invalid = c.entries.filter(e => !e.valid);
    cost.rejectedTier0 += invalid.length;
    const origEntry = valid.find(e => e.candidateId === 'original');
    const origTake = origEntry?.take ?? loaded.baseline, orig = grade(origTake), origKey = keyOf(orig.findings);
    // blind: grade by content only, then sort by key, change size and hash (never by name or input order)
    const graded = valid.map(e => {
      const g = grade(e.take); cost.gradedTier1++;
      const d = delta(g.findings, orig.findings), key = keyOf(g.findings);
      const regress = d.worstNew < d.worstFixed;
      return { e, g, key, d, diff: e.diff ?? 0, blindId: `X${g.hash.slice(0, 8)}`, eligible: !regress,
        better: cmpKey(key, origKey) < 0, regressWhy: regress ? `thêm lỗi mức ${d.worstNew} (${d.newFails.filter(f => tierOf(f) === d.worstNew).map(short).join('; ')}) nặng hơn lỗi nặng nhất nó sửa (mức ${d.worstFixed === Infinity ? '-' : d.worstFixed})` : null };
    });
    const order = (a, b) => (b.eligible - a.eligible) || cmpKey(a.key, b.key) || (a.key.totalFails - b.key.totalFails) || (a.diff - b.diff) || (a.g.hash < b.g.hash ? -1 : a.g.hash > b.g.hash ? 1 : 0);
    graded.sort(order);
    const pool = graded.filter(x => x.eligible && x.better && x.e.candidateId !== 'original' && x.g.hash !== orig.hash);
    cuts.push({ c, invalid, orig, origKey, graded, pool, pick: 0 });
  }
  // Tier 2 for proposals (and the runner-up when two compete)
  if (opts.render) {
    for (const k of cuts) for (const x of opts.fullImages ? k.graded : k.pool.slice(0, 2)) {
      cost.tier2Cuts++;
      x.images = await imageCheck(x.e.take, { ...x.g, frameVis: (f, req) => predictedCells(x.e.take, ctx, f, req) }, k.c, { render: opts.render, imgDir: opts.imgDir, stats: cost });
    }
  }
  const proposalOf = k => k.pool[k.pick] ?? null;
  const reviewWhy = (k, x) => {
    const g = x ? x.g : k.orig, why = [];
    for (const f of g.findings) if (f.cutId === k.c.cutId && f.status === 'UNKNOWN' && tierOf(f) <= 2) why.push(short(f));
    for (const f of x?.images ?? []) if (f.status !== 'pass') why.push(short(f));
    return why;
  };
  // compose
  const compose = () => {
    const t = structuredClone(loaded.baseline);
    for (const k of cuts) {
      const x = proposalOf(k);
      if (!x || reviewWhy(k, x).length) continue;
      const i = t.cuts.findIndex(q => q.id === k.c.cutId);
      t.cuts[i] = structuredClone(x.e.take.cuts[i]);
    }
    return t;
  };
  const ownerTakeHas = (k, key) => (proposalOf(k) && !reviewWhy(k, proposalOf(k)).length ? proposalOf(k).g : k.orig).findings.some(f => f.status === 'fail' && fkey(f) === key);
  const conflictsOf = composed => {
    const out = [];
    for (const f of composed.findings) {
      if (f.status !== 'fail') continue;
      const owner = cuts.find(k => k.c.cutId === f.cutId);
      const localHas = owner ? ownerTakeHas(owner, fkey(f)) : base.findings.some(b => b.status === 'fail' && fkey(b) === fkey(f));
      if (!localHas) out.push(f);
    }
    return out;
  };
  const log = [];
  let composedTake = compose(), composed = grade(composedTake);
  for (let iter = 0; iter < 12; iter++) {
    const conflicts = conflictsOf(composed);
    if (!conflicts.length) break;
    const f = conflicts[0];
    const idx = loaded.baseline.cuts.findIndex(q => q.id === f.cutId);
    const near = new Set([f.cutId, ...(f.evidence?.boundary ?? []), loaded.baseline.cuts[idx - 1]?.id, loaded.baseline.cuts[idx + 1]?.id].filter(Boolean));
    const changed = cuts.filter(k => near.has(k.c.cutId) && proposalOf(k));
    if (!changed.length) { log.push({ conflict: short(f), action: 'không có cut đã đổi nào gần đó: giữ, cần người xem' }); for (const k of cuts.filter(k => near.has(k.c.cutId))) k.composeReview = short(f); break; }
    let best = null;
    for (const k of changed) for (const nextPick of [k.pick + 1, k.pool.length]) { // second choice, then original
      const save = k.pick; k.pick = nextPick;
      const t = compose(), g = grade(t), key = keyOf(g.findings), left = conflictsOf(g).length;
      k.pick = save;
      const cand = { k, nextPick, key, left, g, t };
      if (!best || cand.left < best.left || (cand.left === best.left && cmpKey(cand.key, best.key) < 0)) best = cand;
    }
    const curKey = keyOf(composed.findings);
    if (!best || (best.left >= conflicts.length && cmpKey(best.key, curKey) >= 0)) { log.push({ conflict: short(f), action: 'không phương án nào tốt hơn: giữ và đánh dấu cần người xem' }); for (const k of changed) k.composeReview = short(f); break; }
    const was = proposalOf(best.k);
    best.k.pick = best.nextPick;
    best.k.rolledBack = { conflict: short(f), from: was.e.candidateId, to: proposalOf(best.k)?.e.candidateId ?? 'original' };
    log.push({ conflict: short(f), action: `cut ${best.k.c.cutId}: bỏ ${was.e.candidateId} → ${proposalOf(best.k)?.e.candidateId ?? 'original'}` });
    composedTake = best.t; composed = best.g;
  }
  // statuses
  const selection = [], ranking = [], review = [];
  for (const k of cuts) {
    const x = proposalOf(k), why = reviewWhy(k, x);
    if (k.composeReview) why.push(`xung đột khi ghép: ${k.composeReview}`);
    let status, selectedCandidateId, reasons = [];
    if (why.length) { status = 'needs-review'; selectedCandidateId = x && !k.composeReview ? 'original' : (x?.e.candidateId ?? 'original'); reasons.push(...why.map(w => `cần xem: ${w}`)); if (x) reasons.push(`đề xuất ${x.e.candidateId} (${x.blindId}) nhưng timeline chọn giữ bản gốc cho cut này đến khi có người xem`); }
    else if (x) {
      status = 'selected'; selectedCandidateId = x.e.candidateId;
      reasons.push(`sửa: ${x.d.fixed.map(short).join('; ') || '(không lỗi fail nào, giảm UNKNOWN)'}`);
      if (x.d.newFails.length) reasons.push(`thêm lỗi nhẹ hơn (chấp nhận theo thứ tự ưu tiên): ${x.d.newFails.map(short).join('; ')}`);
      reasons.push(`khóa mức độ ${TIERS.map(t => x.key.bad[t]).join('/')} < gốc ${TIERS.map(t => k.origKey.bad[t]).join('/')}; thay đổi ${x.diff} giá trị`);
      // post-holdout (V2.1): a pick that removes every layer of an action FX class is flagged for a glance (not blocked).
      { const bc = loaded.baseline.cuts.find(z => z.id === k.c.cutId), cc = x.e.take.cuts.find(z => z.id === k.c.cutId);
        for (const el of ['fire', 'water', 'steam']) { const a = actionFx(bc, ctx.assets, el), b = actionFx(cc, ctx.assets, el); if (a > 0 && b === 0) reasons.push(`lưu ý: bản này xóa cả ${a} lớp FX ${el} của cut; lỗi được sửa có thể chỉ biến mất cùng FX, nên nhìn ảnh`); } }
      if (k.pick > 0) reasons.push(`phương án thứ ${k.pick + 1} của cut (phương án trước đó gây xung đột khi ghép)`);
    } else {
      status = k.rolledBack ? 'rollback' : 'original'; selectedCandidateId = 'original';
      if (k.rolledBack) reasons.push(`rollback: ${k.rolledBack.from} gây "${k.rolledBack.conflict}" khi ghép cảnh`);
      else if (!k.graded.some(g => g.e.candidateId !== 'original')) reasons.push('không có ứng viên hợp lệ nào ngoài bản gốc');
      else reasons.push('không ứng viên nào tốt hơn bản gốc theo thứ tự ưu tiên; hòa thì giữ bản thay đổi ít nhất (bản gốc)');
    }
    if (k.invalid.length) reasons.push(`loại ở tầng 0: ${k.invalid.map(e => `${e.candidateId} (${e.invalid.map(i => i.code).join(',')})`).join('; ')}`);
    const remainingFindings = composed.findings.filter(f => f.cutId === k.c.cutId && f.status !== 'pass').map(f => ({ rule: f.rule, status: f.status, tier: tierOf(f), frame: f.frame, observed: f.observed }));
    selection.push({ cutId: k.c.cutId, selectedCandidateId, status, reasons, remainingFindings, ...(status === 'needs-review' && x ? { proposedCandidateId: x.e.candidateId } : {}) });
    if (status === 'needs-review') { cost.tier3Review++; review.push({ cutId: k.c.cutId, proposedCandidateId: x?.e.candidateId ?? null, why, frames: [k.c.from, Math.floor((k.c.from + k.c.to) / 2), k.c.to - 1] }); }
    ranking.push({ cutId: k.c.cutId, original: { key: k.origKey.bad, fails: k.orig.findings.filter(f => f.status === 'fail' && f.cutId === k.c.cutId).map(short) },
      ranked: k.graded.map((g, i) => ({ rank: i + 1, blindId: g.blindId, candidateId: g.e.candidateId, strategy: g.e.strategy, hash: g.g.hash.slice(0, 16), eligible: g.eligible, betterThanOriginal: g.better, key: g.key.bad, diff: g.diff,
        fixed: g.d.fixed.map(short), newFails: g.d.newFails.map(short), toUnknown: g.d.toUnknown.map(short), newUnknown: g.d.newUnknown.map(short), regressWhy: g.regressWhy, images: g.images ?? null })),
      invalid: k.invalid.map(e => ({ candidateId: e.candidateId, strategy: e.strategy, invalid: e.invalid })) });
  }
  cost.ms = Math.round(performance.now() - t0); cost.gradeMs = stats.ms; cost.grades = stats.graded; cost.gradeCacheHits = stats.cacheHits; cost.peakRssMB = Math.round(Math.max(stats.peakRss, process.memoryUsage().rss) / 1e6);
  return {
    selection: { schemaVersion: SELECTION_SCHEMA, source: loaded.source, criteria: CRITERIA_V2_VERSION, cuts: selection },
    selectedTimeline: composedTake, composedFindings: composed.findings, baselineFindings: base.findings, baseKey: baseKey.bad, composedKey: keyOf(composed.findings).bad,
    ranking, review, log, cost,
  };
}

/** Raster cells predicted visible for the required element at frame f (for the Tier 2 colour check). */
function predictedCells(take, ctx, f, req) {
  const { scene, layerMeta } = buildScene(take, { template: ctx.template, assets: ctx.assets, tag: 'I' });
  const els = frameElements(scene, layerMeta, ctx.assets, f, ctx.axes), vis = visibilityAt(els, ctx.masks);
  const cells = els.filter(e => e.role === 'projectile' && e.element === req.element && (!req.shape || e.shape === req.shape) && meetsVisibility(vis.get(e.layerId)).ok).flatMap(e => vis.get(e.layerId).visCells);
  return cells.length ? cells : null;
}

/** Write the output set for Team Local. */
export function writeOutputs(outDir, r, { report }) {
  fs.mkdirSync(outDir, { recursive: true });
  const w = (n, v) => fs.writeFileSync(path.join(outDir, n), typeof v === 'string' ? v : JSON.stringify(v, null, 1));
  w('selection.json', r.selection);
  w('selected-timeline.json', r.selectedTimeline);
  w('ranking.json', r.ranking);
  w('findings.json', { criteria: CRITERIA_V2_VERSION, composed: r.composedFindings, baseline: r.baselineFindings, composeLog: r.log });
  w('needs-review.json', r.review);
  w('cost.json', r.cost);
  w('report.md', report);
}

/** Markdown report of one run. */
export function renderReport(r, { title, loaded }) {
  const L = [`# ${title}`, '', `Tiêu chí: ${CRITERIA_V2_VERSION}. Nguồn: ${loaded.source}. Không dùng tên, strategy, intent hay assumptions của ứng viên làm bằng chứng.`, '',
    `Khóa mức độ (fail+UNKNOWN theo mức 1..6): bản gốc ${TIERS.map(t => r.baseKey[t]).join('/')} → ghép ${TIERS.map(t => r.composedKey[t]).join('/')}`, '',
    '| cut | trạng thái | chọn | lý do chính |', '|---|---|---|---|'];
  for (const c of r.selection.cuts) L.push(`| ${c.cutId} | ${c.status} | ${c.selectedCandidateId}${c.proposedCandidateId ? ` (đề xuất ${c.proposedCandidateId})` : ''} | ${c.reasons[0]?.replace(/\|/g, '/').slice(0, 220) ?? ''} |`);
  L.push('', '## Ứng viên bị loại ở tầng 0', '');
  for (const k of r.ranking) for (const e of k.invalid) L.push(`- ${k.cutId} ${e.candidateId}: ${e.invalid.map(i => `[${i.code}] ${i.msg}`).join('; ')}`);
  L.push('', '## Ghép cảnh và rollback', '', ...(r.log.length ? r.log.map(x => `- ${x.conflict} → ${x.action}`) : ['- không có xung đột khi ghép']));
  L.push('', '## Cần người xem (tầng 3)', '', ...(r.review.length ? r.review.map(x => `- ${x.cutId}: ${x.why.join('; ')} (frame ${x.frames.join(', ')})`) : ['- không có']));
  L.push('', '## Chi phí', '', '```json', JSON.stringify(r.cost, null, 1), '```');
  return L.join('\n');
}
