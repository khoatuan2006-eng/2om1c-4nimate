// Reviewer agreement: how well an agent's review.json matches a human-labelled defect list.
// Offline only — the foundation for a reviewer benchmark (precision/recall per cut and per rule code).
//   node visual-editor/evals/review-agreement.mjs --agent=<review.json|dir> --human=<labels.json|dir> [--json]
// Human label file: {"scene":"S01","verdict":"revise","defects":[{"cutId":"b1.2","ruleId":"C4"}]}
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fail, readJson, runCli } from '../pipeline/common.mjs';

const ratio = (a, b) => b ? +(a / b).toFixed(3) : null;
const f1 = (p, r) => p === null || r === null || p + r === 0 ? null : +((2 * p * r) / (p + r)).toFixed(3);
const pairKey = d => `${d.cutId}|${(String(d.ruleId ?? '').match(/^[A-GW]\d{1,2}/)?.[0] ?? String(d.ruleId ?? '').slice(0, 2))}`;

function prf(predicted, truth) {
  const tp = [...predicted].filter(k => truth.has(k)).length;
  const precision = ratio(tp, predicted.size), recall = ratio(tp, truth.size);
  return { tp, fp: predicted.size - tp, fn: truth.size - tp, precision, recall, f1: f1(precision, recall) };
}

/** Compare one agent review with one human label set. Minor defects are ignored unless includeMinor. */
export function compareReview(agent, human, { includeMinor = false } = {}) {
  const keep = d => d && d.cutId && (includeMinor || d.severity !== 'minor');
  const a = (agent?.defects ?? []).filter(keep), h = (human?.defects ?? []).filter(d => d && d.cutId);
  return {
    scene: human?.scene ?? agent?.scene ?? null,
    verdictAgrees: human?.verdict ? agent?.verdict === human.verdict : null,
    byCutAndRule: prf(new Set(a.map(pairKey)), new Set(h.map(pairKey))),
    byCut: prf(new Set(a.map(d => d.cutId)), new Set(h.map(d => d.cutId))),
  };
}

/** Micro-average over many scenes. */
export function aggregateAgreement(results) {
  const sum = key => results.reduce((acc, r) => ({ tp: acc.tp + r[key].tp, fp: acc.fp + r[key].fp, fn: acc.fn + r[key].fn }), { tp: 0, fp: 0, fn: 0 });
  const micro = key => { const s = sum(key); const p = ratio(s.tp, s.tp + s.fp), r = ratio(s.tp, s.tp + s.fn); return { ...s, precision: p, recall: r, f1: f1(p, r) }; };
  const verdicts = results.filter(r => r.verdictAgrees !== null);
  return { scenes: results.length, verdictAgreement: ratio(verdicts.filter(r => r.verdictAgrees).length, verdicts.length), byCutAndRule: micro('byCutAndRule'), byCut: micro('byCut') };
}

const listJson = p => statSync(p).isDirectory() ? readdirSync(p).filter(f => f.endsWith('.json')).map(f => join(p, f)) : [p];
const sceneOf = (file, doc) => doc?.scene ?? basename(file).replace(/\.(review|labels?)\.json$|\.json$/, '');

export async function main({ flags }, { log = console.log } = {}) {
  if (!flags.agent || !flags.human) fail('Cần --agent=<review.json|thư mục> và --human=<labels.json|thư mục>');
  const agentPath = resolve(String(flags.agent)), humanPath = resolve(String(flags.human));
  if (!existsSync(agentPath) || !existsSync(humanPath)) fail('Không tìm thấy --agent hoặc --human');
  const agents = new Map(listJson(agentPath).filter(f => !f.endsWith('.review-packet.json')).map(f => { const d = readJson(f); return [sceneOf(f, d), d]; }));
  const results = [];
  for (const f of listJson(humanPath)) {
    const human = readJson(f), scene = sceneOf(f, human);
    if (!agents.has(scene)) { log(`! thiếu review của agent cho ${scene}`); continue; }
    results.push(compareReview(agents.get(scene), human, { includeMinor: Boolean(flags['include-minor']) }));
  }
  const report = { results, summary: aggregateAgreement(results) };
  if (flags.json) log(JSON.stringify(report, null, 2));
  else {
    const s = report.summary, pct = v => v === null ? '—' : `${Math.round(v * 100)}%`;
    log(`Reviewer agreement · ${s.scenes} cảnh · verdict khớp ${pct(s.verdictAgreement)}`);
    log(`- theo cut+mã luật: P ${pct(s.byCutAndRule.precision)} · R ${pct(s.byCutAndRule.recall)} · F1 ${pct(s.byCutAndRule.f1)}`);
    log(`- theo cut:         P ${pct(s.byCut.precision)} · R ${pct(s.byCut.recall)} · F1 ${pct(s.byCut.f1)}`);
  }
  return report;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
