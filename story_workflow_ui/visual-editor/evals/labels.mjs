// Human labels → regression benchmark (Chặng 1: the learning loop).
//   node visual-editor/evals/labels.mjs --series=<s> --episode=<e> --init=S02          # label template from the review packet
//   node visual-editor/evals/labels.mjs --series=<s> --episode=<e> --snapshot=S02      # freeze labels + plan into evals/labeled/
//   node visual-editor/evals/labels.mjs --triage [--dir=evals/labeled]                  # where each human defect should be caught
//   node visual-editor/evals/labels.mjs --regress [--dir=evals/labeled] [--propose]     # guards must still catch every guardable label
//
// Label file scenes/<id>.labels.json (written by a human, never by the director):
//   {"scene":"S02","labeler":"<name>","verdict":"revise","defects":[{"cutId":"b10.2","ruleId":"A5","severity":"major","note":"…","owner":"director|asset|story|reviewer"}]}
// Every human defect is routed to the cheapest place that can catch it next time:
//   rule measurable from the plan + has a guard → guard (regression must flag it), plan-measurable without one → new-guard proposal,
//   frames-only → reviewer rubric (agreement is measured), process → human checklist. owner "asset"/"story" never goes back to the director.
import { sceneInputs } from '../pipeline/scene-scope.mjs';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { episodePaths, fail, readJson, runCli, writeJson } from '../pipeline/common.mjs';
import { rules as ontologyRules } from '../ontology/index.mjs';
import { compareReview, aggregateAgreement } from './review-agreement.mjs';
import { gapsFromLabels } from '../pipeline/asset-gaps.mjs';

export const LABELED_DIR = resolve(import.meta.dirname, 'labeled');
export const LABEL_OWNERS = Object.freeze(['director', 'asset', 'story', 'reviewer']);
const SEVERITIES = ['blocker', 'major', 'minor'];
const ruleMap = () => new Map(ontologyRules().map(r => [r.code, r]));

/** Blank label file for a scene, pre-filled with its cuts so the human only adds defects. */
export function initLabels(packet, { labeler = '' } = {}) {
  return {
    scene: packet.sceneKey ?? packet.sceneId,
    documentRevision: packet.documentRevision,
    labeler,
    verdict: null,
    reviewMinutes: null,
    defects: [],
    _cuts: (packet.cuts ?? []).map(c => ({ cutId: c.cutId, quote: c.quote, intent: c._intent })),
    _help: `defects: [{cutId, ruleId (A1–F3, W1–W5), severity (${SEVERITIES.join('/')}), note, owner (${LABEL_OWNERS.join('/')})}] — verdict pass|revise · reviewMinutes: số phút bạn bỏ ra duyệt cảnh này (để đo chi phí người)`,
  };
}

export function validateLabels(labels, { packet } = {}) {
  const errors = [], codes = ruleMap(), cuts = new Set((packet?.cuts ?? []).map(c => c.cutId));
  if (!labels?.scene) errors.push('thiếu scene');
  if (!['pass', 'revise'].includes(labels?.verdict)) errors.push('verdict phải là pass hoặc revise');
  (labels?.defects ?? []).forEach((d, i) => {
    const w = `defects[${i}]`;
    if (!d.cutId) errors.push(`${w}: thiếu cutId`); else if (cuts.size && !cuts.has(d.cutId) && !cuts.has(d.cutId.split('.')[0])) errors.push(`${w}: cutId ${d.cutId} không có trong cảnh`);
    if (!codes.has(d.ruleId)) errors.push(`${w}: ruleId "${d.ruleId}" không có trong ontology`);
    if (d.severity && !SEVERITIES.includes(d.severity)) errors.push(`${w}: severity ${d.severity}`);
    if (d.owner && !LABEL_OWNERS.includes(d.owner)) errors.push(`${w}: owner ${d.owner}`);
  });
  if (labels?.verdict === 'pass' && (labels.defects ?? []).some(d => d.severity !== 'minor')) errors.push('verdict pass nhưng có lỗi major/blocker');
  return { ok: !errors.length, errors };
}

/** Where a human defect should be caught next time. */
export function routeDefect(d, codes = ruleMap()) {
  if (d.owner === 'asset') return 'asset-request';
  if (d.owner === 'story') return 'story-beats';
  const r = codes.get(d.ruleId);
  if (!r) return 'unknown';
  if (r.measurability === 'plan') return (r.checks ?? []).some(c => /guard|world-state|storyboard/.test(c)) ? 'guard' : 'new-guard';
  if (r.measurability === 'frames') return 'reviewer-rubric';
  return 'process';
}

const beatOf = cutId => String(cutId).split('.')[0];
/** Guard findings (strings) → set of "beatRef|ruleCode". */
export function guardHits(messages) {
  const hits = new Set();
  for (const m of messages ?? []) {
    const code = /\[([A-FW]\d)\]/.exec(m)?.[1];
    if (!code) continue;
    const ref = /beat ([\w-]+)/.exec(m)?.[1];
    hits.add(`${ref ?? '*'}|${code}`);
  }
  return hits;
}
const caught = (hits, d) => hits.has(`${beatOf(d.cutId)}|${d.ruleId}`) || hits.has(`*|${d.ruleId}`);

/** Freeze one labelled scene: labels + composed plan + the locks the guard needs + the agent review (if any). */
export function snapshotScene({ series, episode, sceneId, labels, plan, castingLock, timingLock, seriesBible, review, guard }) {
  const used = new Set(Object.keys(plan?.cast ?? {}));
  return {
    version: 1, series, episode, scene: sceneId, frozenAt: new Date().toISOString(),
    labels, review: review ?? null, plan,
    castingLock: { ...castingLock, cast: Object.fromEntries(Object.entries(castingLock?.cast ?? {}).filter(([k]) => used.has(k))) },
    timingLock, seriesBible: seriesBible ?? null,
    guardAtFreeze: guard ? { errors: guard.errors, warnings: guard.warnings } : null,
  };
}

export function triageSnapshot(snap, codes = ruleMap()) {
  const hits = snap.guardAtFreeze ? guardHits([...snap.guardAtFreeze.errors, ...snap.guardAtFreeze.warnings]) : new Set();
  const agentKeys = new Set((snap.review?.defects ?? []).map(d => `${beatOf(d.cutId)}|${(String(d.ruleId).match(/^[A-GW]\d{1,2}/)?.[0] ?? String(d.ruleId).slice(0, 2))}`));
  return (snap.labels?.defects ?? []).map(d => ({
    scene: `${snap.series}/${snap.episode}/${snap.scene}`, cutId: d.cutId, ruleId: d.ruleId, severity: d.severity ?? 'major', owner: d.owner ?? 'director',
    route: routeDefect(d, codes),
    caughtByGuard: caught(hits, d),
    caughtByReviewer: agentKeys.has(`${beatOf(d.cutId)}|${d.ruleId}`),
  }));
}

export function listSnapshots(dir = LABELED_DIR) {
  return existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => readJson(join(dir, f))) : [];
}

/**
 * Rules whose defect the compiler can now prevent on its own (C2: the camera keeps the eye trace). When today's guard
 * no longer flags such a label on the frozen plan, the regression compiles that plan with stand-in sprites and runs the
 * same guard on what renders: still flagged → caught; clean → fixed in the render (the defect is gone, not missed).
 */
const RENDER_CHECKED = new Set(['C2']);
async function renderedHits(snap, guardScene) {
  try {
    const { standInStageIR } = await import('./stand-in-render.mjs');
    const stageIR = await standInStageIR(snap.plan, snap.timingLock);
    const g = guardScene({ plan: snap.plan, timingLock: snap.timingLock, castingLock: snap.castingLock, seriesBible: snap.seriesBible ?? undefined, stageIR });
    return guardHits([...g.errors, ...g.warnings]);
  } catch { return null; } // cannot compile here: keep it a slip
}

/** Regression: re-run today's guard on every frozen plan. A guardable human defect that is no longer flagged is a slip. */
export async function regressLabeled({ dir = LABELED_DIR } = {}) {
  const { guardScene } = await import('../pipeline/stage4-direct.mjs');
  const codes = ruleMap(), rows = [], slips = [], gaps = [], agreements = [], fixedInRender = [];
  for (const snap of listSnapshots(dir)) {
    const g = guardScene({ plan: snap.plan, timingLock: snap.timingLock, castingLock: snap.castingLock, seriesBible: snap.seriesBible ?? undefined });
    const hits = guardHits([...g.errors, ...g.warnings]);
    let rendered = null; // the same guard on a stand-in render: did the compiler fix the defect, or did the guard go blind?
    for (const d of snap.labels?.defects ?? []) {
      const route = routeDefect(d, codes);
      let hit = caught(hits, d), fixed = false;
      if (route === 'guard' && !hit && RENDER_CHECKED.has(d.ruleId)) {
        rendered ??= await renderedHits(snap, guardScene);
        if (rendered) { hit = caught(rendered, d); fixed = !hit; }
      }
      rows.push({ scene: snap.scene, cutId: d.cutId, ruleId: d.ruleId, route, caughtByGuard: hit, ...(fixed ? { fixedInRender: true } : {}) });
      if (fixed) fixedInRender.push({ scene: `${snap.series}/${snap.episode}/${snap.scene}`, cutId: d.cutId, ruleId: d.ruleId, note: d.note ?? '' });
      else if (route === 'guard' && !hit) slips.push({ scene: `${snap.series}/${snap.episode}/${snap.scene}`, cutId: d.cutId, ruleId: d.ruleId, note: d.note ?? '' });
      if (route === 'new-guard') gaps.push({ scene: `${snap.series}/${snap.episode}/${snap.scene}`, cutId: d.cutId, ruleId: d.ruleId, note: d.note ?? '' });
    }
    if (snap.review) agreements.push(compareReview(snap.review, snap.labels));
  }
  return { scenes: listSnapshots(dir).length, defects: rows.length, rows, slips, fixedInRender, gaps, agreement: agreements.length ? aggregateAgreement(agreements) : null, ok: slips.length === 0 };
}

/** Proposals for the handbook owner (never applied automatically). */
export function labelProposals(report, { date = new Date().toISOString().slice(0, 10) } = {}) {
  const byRule = new Map();
  for (const g of report.gaps) byRule.set(g.ruleId, [...(byRule.get(g.ruleId) ?? []), g]);
  return {
    date, source: 'human-labels',
    newGuards: [...byRule].map(([ruleId, items]) => ({ ruleId, count: items.length, examples: items.slice(0, 3) })),
    slips: report.slips,
    reviewer: report.agreement,
    note: 'Đề xuất cho người giữ handbook duyệt; không tự sửa luật/guard.',
  };
}

export async function main({ flags }, { log = console.log } = {}) {
  const dir = flags.dir ? resolve(flags.dir) : LABELED_DIR;
  if (flags.init || flags.snapshot) {
    const paths = episodePaths({ series: flags.series, episode: flags.episode, root: flags.root ? resolve(flags.root) : undefined });
    const sceneId = String(flags.init ?? flags.snapshot);
    const packet = readJson(join(paths.scenesDir, `${sceneId}.review-packet.json`), null) ?? fail(`Chưa có ${sceneId}.review-packet.json — chạy stage5 --every-cut sau khi apply`);
    const labelFile = join(paths.scenesDir, `${sceneId}.labels.json`);
    if (flags.init) {
      if (existsSync(labelFile) && !flags.force) fail(`${labelFile} đã có (thêm --force để ghi đè)`);
      writeJson(labelFile, initLabels(packet, { labeler: flags.labeler ?? '' }));
      log(`✓ Mẫu nhãn ${labelFile}: điền verdict + defects cho ${packet.cuts?.length ?? 0} cut`);
      return { labelFile };
    }
    const labels = readJson(labelFile, null) ?? fail(`Chưa có ${labelFile} — chạy --init=${sceneId} rồi gán nhãn`);
    const v = validateLabels(labels, { packet });
    if (!v.ok) fail(`Nhãn ${sceneId} chưa hợp lệ:\n  ${v.errors.join('\n  ')}`);
    const stage4 = await import('../pipeline/stage4-direct.mjs');
    const res = (await stage4.main({ flags: { series: flags.series, episode: flags.episode, ...(flags.root ? { root: flags.root } : {}), scene: sceneId } }, { log: () => {} }))[0];
    process.exitCode = 0;
    const snap = snapshotScene({
      series: flags.series, episode: flags.episode, sceneId, labels, plan: res.plan,
      castingLock: readJson(sceneInputs(paths, sceneId).castingLock), timingLock: readJson(sceneInputs(paths, sceneId).timingLock), seriesBible: readJson(join(paths.seriesDir, 'series-bible.json'), null),
      review: readJson(join(paths.scenesDir, `${sceneId}.review.json`), null), guard: res,
    });
    mkdirSync(dir, { recursive: true });
    const out = join(dir, `${flags.series}__${flags.episode}__${sceneId}.json`);
    writeJson(out, snap);
    const t = triageSnapshot(snap);
    const gaps = gapsFromLabels(paths, labels);
    if (gaps.length) log(`  → ${gaps.length} lỗi thuộc asset: yêu cầu tài nguyên ${gaps.map(g => g.id).join(', ')} (chờ duyệt A2)`);
    log(`✓ Đóng băng ${out}: ${t.length} lỗi người gán · guard bắt ${t.filter(x => x.caughtByGuard).length} · reviewer bắt ${t.filter(x => x.caughtByReviewer).length}`);
    return { out, triage: t };
  }
  if (flags.triage) {
    const rows = listSnapshots(dir).flatMap(s => triageSnapshot(s));
    const by = k => rows.reduce((m, r) => ({ ...m, [r[k]]: (m[r[k]] ?? 0) + 1 }), {});
    log(`Nhãn tay: ${rows.length} lỗi · theo kênh ${JSON.stringify(by('route'))} · theo chủ ${JSON.stringify(by('owner'))}`);
    for (const r of rows.filter(r => !r.caughtByGuard && !r.caughtByReviewer)) log(`  lọt cả hai: ${r.scene} ${r.cutId} [${r.ruleId}] → ${r.route}`);
    return rows;
  }
  if (flags.regress) {
    const report = await regressLabeled({ dir });
    log(`Hồi quy nhãn tay: ${report.scenes} cảnh · ${report.defects} lỗi · lọt guard ${report.slips.length} · luật cần guard mới ${report.gaps.length}${report.agreement ? ` · reviewer P/R ${report.agreement.byCutAndRule.precision}/${report.agreement.byCutAndRule.recall}` : ''}`);
    for (const s of report.slips) log(`  ✗ lọt lại: ${s.scene} ${s.cutId} [${s.ruleId}] ${s.note}`);
    for (const s of report.fixedInRender) log(`  ✓ máy đã tự sửa khi dựng: ${s.scene} ${s.cutId} [${s.ruleId}]`);
    if (flags.propose) {
      const file = join(resolve(import.meta.dirname, '../../../creative-memory/proposals'), `labels-${new Date().toISOString().slice(0, 10)}.json`);
      writeJson(file, labelProposals(report));
      log(`→ đề xuất ${file}`);
    }
    if (!report.ok) process.exitCode = 1;
    return report;
  }
  if (flags.trust) {
    const policy = computeTrustPolicy(listSnapshots(dir), { ...(flags['min-samples'] ? { minSamples: Number(flags['min-samples']) } : {}) });
    writeJson(TRUST_POLICY_FILE, policy);
    const auto = Object.entries(policy.rules).filter(([, r]) => r.mode === 'auto').map(([c]) => c);
    log(`Chính sách tự động: ${policy.scenes} cảnh có review · luật tự sửa: ${auto.join(', ') || '(chưa có — mọi lỗi reviewer qua người)'} → ${TRUST_POLICY_FILE}`);
    return policy;
  }
  fail('Dùng --init=<scene> | --snapshot=<scene> | --triage | --regress | --trust');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));

// ── Chặng 4: conditional autonomy ────────────────────────────────────────────────────────────────────────────
export const TRUST_POLICY_FILE = resolve(import.meta.dirname, 'trust-policy.json');
/**
 * Per rule code: how often the reviewer's defect matches a human label (precision) and how many human defects it
 * finds (recall). A rule is trusted for automatic repair only with enough evidence (n ≥ minSamples) and
 * precision ≥ minPrecision; otherwise its reviewer defects go to a human. No labels yet → policy is empty and the
 * orchestrator keeps its current behaviour (everything routed by defect-routing).
 */
export function computeTrustPolicy(snapshots, { minSamples = 5, minPrecision = 0.8 } = {}) {
  const stat = new Map();
  const bump = (code, k) => { const s = stat.get(code) ?? { tp: 0, fp: 0, fn: 0 }; s[k]++; stat.set(code, s); };
  for (const snap of snapshots) {
    if (!snap.review) continue;
    const key = d => `${beatOf(d.cutId)}|${(String(d.ruleId).match(/^[A-GW]\d{1,2}/)?.[0] ?? String(d.ruleId).slice(0, 2))}`;
    const human = new Set((snap.labels?.defects ?? []).map(key)), agent = new Set((snap.review.defects ?? []).filter(d => d.severity !== 'minor').map(key));
    for (const k of agent) bump(k.split('|')[1], human.has(k) ? 'tp' : 'fp');
    for (const k of human) if (!agent.has(k)) bump(k.split('|')[1], 'fn');
  }
  const rules = {};
  for (const [code, s] of stat) {
    const n = s.tp + s.fp, precision = n ? +(s.tp / n).toFixed(3) : null, recall = s.tp + s.fn ? +(s.tp / (s.tp + s.fn)).toFixed(3) : null;
    rules[code] = { ...s, precision, recall, mode: n >= minSamples && precision >= minPrecision ? 'auto' : 'human' };
  }
  return { version: 1, generatedAt: new Date().toISOString(), minSamples, minPrecision, scenes: snapshots.filter(s => s.review).length, rules };
}

/** 'auto' | 'human' | null (no evidence: caller keeps its default) */
export const trustMode = (policy, ruleId) => policy?.rules?.[(String(ruleId ?? '').match(/^[A-GW]\d{1,2}/)?.[0] ?? String(ruleId ?? '').slice(0, 2))]?.mode ?? null;
