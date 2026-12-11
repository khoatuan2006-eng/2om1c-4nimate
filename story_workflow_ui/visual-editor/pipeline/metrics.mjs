// Telemetry & detach signal logging (`<seriesDir>/metrics.jsonl`) for Stage 4/5 and eval/promotion tracking.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { episodePaths, nowIso, runCli, writeJson } from './common.mjs';

const RULE_CODE_RE = /\[([A-Za-z0-9_-]+)\]/g;

/** Extract unique bracketed rule codes (e.g. "[C3]", "[D2]", "[still]") from guard/review messages. */
export function extractRuleCodes(messages = []) {
  const codes = new Set();
  for (const msg of messages) {
    if (typeof msg !== 'string') continue;
    for (const m of msg.matchAll(RULE_CODE_RE)) codes.add(m[1]);
  }
  return [...codes];
}

/** Append one JSON line to `paths.seriesMetrics`. Best-effort by default so telemetry never breaks production runs. */
export function appendMetric(paths, entry, { bestEffort = true } = {}) {
  const file = paths?.seriesMetrics;
  if (!file) return false;
  try {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, JSON.stringify({ ts: nowIso(), ...entry }) + '\n', 'utf8');
    return true;
  } catch (error) {
    if (!bestEffort) throw error;
    return false;
  }
}

/** Read and parse `paths.seriesMetrics`, optionally filtered by `episode`. */
export function readMetrics(paths, { episode } = {}) {
  const file = paths?.seriesMetrics;
  if (!file || !existsSync(file)) return [];
  const entries = [];
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (episode && parsed.episode !== episode) continue;
      entries.push(parsed);
    } catch { /* ignore malformed lines */ }
  }
  return entries;
}

const sortCounts = map => [...map.entries()]
  .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));

/** Summarize metrics entries into pass rates, detach signal, top rules, and guard-promotion candidates. */
export function summarizeMetrics(entries = [], { promotionThreshold = 3 } = {}) {
  let totalGuardRuns = 0, firstPassCount = 0;
  let applyCount = 0, detachCount = 0;
  let reviewCount = 0, reviewPassCount = 0, reviewReviseCount = 0;
  const detachedScenes = new Set();
  const guardRuleCounts = new Map();
  const defectRuleCounts = new Map();
  const detachedFieldCounts = new Map();

  for (const e of entries) {
    if (!e || typeof e !== 'object') continue;
    if (e.event === 'stage4_guard') {
      totalGuardRuns++;
      if ((e.errorsCount ?? 0) === 0) firstPassCount++;
      for (const code of e.ruleCodes ?? []) guardRuleCounts.set(code, (guardRuleCounts.get(code) ?? 0) + 1);
    } else if (e.event === 'stage4_apply') {
      applyCount++;
    } else if (e.event === 'scene_detached') {
      detachCount++;
      if (e.scene) detachedScenes.add(e.scene);
      for (const field of e.detachedFields ?? []) detachedFieldCounts.set(field, (detachedFieldCounts.get(field) ?? 0) + 1);
    } else if (e.event === 'stage5_review') {
      reviewCount++;
      if (e.verdict === 'pass') reviewPassCount++;
      else if (e.verdict === 'revise') reviewReviseCount++;
      for (const code of e.defectRules ?? []) defectRuleCounts.set(code, (defectRuleCounts.get(code) ?? 0) + 1);
    }
  }

  const topGuardRules = sortCounts(guardRuleCounts).map(([code, count]) => ({ code, count }));
  const topDefectRules = sortCounts(defectRuleCounts).map(([code, count]) => ({ code, count }));
  const topDetachedFields = sortCounts(detachedFieldCounts).map(([field, count]) => ({ field, count }));

  const promotionCandidates = [
    ...topGuardRules.filter(x => x.count >= promotionThreshold).map(x => ({ source: 'stage4_guard', key: x.code, count: x.count })),
    ...topDefectRules.filter(x => x.count >= promotionThreshold).map(x => ({ source: 'stage5_review', key: x.code, count: x.count })),
    ...topDetachedFields.filter(x => x.count >= promotionThreshold).map(x => ({ source: 'scene_detached', key: x.field, count: x.count })),
  ].sort((a, b) => b.count - a.count);

  return {
    totalEvents: entries.length,
    totalGuardRuns,
    firstPassCount,
    firstPassRate: totalGuardRuns ? +(firstPassCount / totalGuardRuns).toFixed(3) : null,
    applyCount,
    detachCount,
    detachRate: applyCount + detachCount ? +(detachCount / (applyCount + detachCount)).toFixed(3) : null,
    detachedScenes: [...detachedScenes],
    reviewCount,
    reviewPassCount,
    reviewReviseCount,
    topGuardRules,
    topDefectRules,
    topDetachedFields,
    promotionThreshold,
    promotionCandidates,
  };
}

export function formatMetricsSummary(summary, { series, episode } = {}) {
  const scope = episode ? `${series} / ${episode}` : series ?? 'series';
  const pct = r => r === null ? '—' : `${Math.round(r * 100)}%`;
  const lines = [
    `# Báo cáo Metrics · ${scope}`,
    '',
    `- **Guard Stage 4:** ${summary.firstPassCount}/${summary.totalGuardRuns} đạt lần đầu (${pct(summary.firstPassRate)})`,
    `- **Apply / Detach:** ${summary.applyCount} apply · ${summary.detachCount} detach (${pct(summary.detachRate)})${summary.detachedScenes.length ? ` — cảnh bị detach: ${summary.detachedScenes.join(', ')}` : ''}`,
    `- **Vision Review Stage 5:** ${summary.reviewCount} lượt (${summary.reviewPassCount} pass, ${summary.reviewReviseCount} revise)`,
  ];
  if (summary.topGuardRules.length) lines.push(`- **Luật hay gặp ở Stage 4:** ${summary.topGuardRules.slice(0, 5).map(x => `[${x.code}]×${x.count}`).join(', ')}`);
  if (summary.topDefectRules.length) lines.push(`- **Lỗi Vision hay gặp ở Stage 5:** ${summary.topDefectRules.slice(0, 5).map(x => `[${x.code}]×${x.count}`).join(', ')}`);
  if (summary.topDetachedFields.length) lines.push(`- **Trường hay bị sửa tay:** ${summary.topDetachedFields.slice(0, 5).map(x => `${x.field}×${x.count}`).join(', ')}`);
  if (summary.promotionCandidates.length) {
    lines.push('', `## Ứng viên nâng cấp luật/mặc định (>= ${summary.promotionThreshold} lần)`, '');
    for (const c of summary.promotionCandidates) lines.push(`- \`${c.source}\` **${c.key}** (${c.count} lần)`);
  }
  return lines.join('\n');
}

/** Turn promotion candidates into a reviewable proposal file (never edits the handbook or rules.json). */
export function buildRuleProposals(summary, { series, episode, date = new Date().toISOString().slice(0, 10) } = {}) {
  const proposals = summary.promotionCandidates.map(c => {
    const code = c.key.match(/^[A-GW][0-9]{1,2}/)?.[0] ?? null;
    const action = c.source === 'stage5_review'
      ? (code ? `Reviewer bắt [${code}] ${c.count} lần — cân nhắc thêm guard đo từ plan hoặc pixel-check` : `Reviewer bắt ${c.key} ${c.count} lần`)
      : c.source === 'stage4_guard'
        ? `Guard [${c.key}] chặn ${c.count} lần — cân nhắc đưa thành mặc định compiler hoặc ví dụ vào brief`
        : `Trường "${c.key}" bị sửa tay ${c.count} lần — cân nhắc đổi mặc định`;
    return { ...c, ruleCode: code, action, status: 'proposed' };
  });
  return { version: 1, date, series: series ?? null, episode: episode ?? null, note: 'Đề xuất tự động từ metrics — cần người duyệt trước khi sửa STYLE-HANDBOOK/ontology.', proposals };
}

export async function main({ flags }, { log = console.log } = {}) {
  const paths = episodePaths({ series: flags.series, episode: flags.episode ?? 'ep01', root: flags.root ? resolve(flags.root) : undefined });
  const entries = readMetrics(paths, { episode: flags.episode });
  const threshold = flags.threshold ? Number(flags.threshold) : 3;
  const summary = summarizeMetrics(entries, { promotionThreshold: Number.isFinite(threshold) && threshold > 0 ? threshold : 3 });
  if (flags.json) log(JSON.stringify(summary, null, 2));
  else log(formatMetricsSummary(summary, { series: flags.series, episode: flags.episode }));
  if (flags.propose) {
    const doc = buildRuleProposals(summary, { series: flags.series, episode: flags.episode });
    const dir = flags['proposals-dir'] ? resolve(String(flags['proposals-dir'])) : resolve(import.meta.dirname, '../../../creative-memory/proposals');
    const file = join(dir, `${doc.date}${flags.series ? '-' + flags.series : ''}.json`);
    writeJson(file, doc);
    log(`✓ Đã ghi ${doc.proposals.length} đề xuất → ${file} (chưa sửa luật — cần duyệt)`);
  }
  return summary;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
