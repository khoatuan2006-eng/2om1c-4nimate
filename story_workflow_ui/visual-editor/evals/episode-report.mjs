// Chặng 3: one episode, measured. Reads what the run already wrote (agent-run.json, agent-events.jsonl, labels,
// asset requests) and reports the numbers that decide whether the harness is ready to scale:
//   first-pass rate, rounds per scene, where scenes stopped and why, cost and LLM calls per scene,
//   recipe adoption, asset gaps, and human labels (defects and review minutes per scene) when present.
//   node visual-editor/evals/episode-report.mjs --series=<s> --episode=<e> [--root=<dir>] [--json]
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { episodePaths, readJson, runCli, writeJson, writeText } from '../pipeline/common.mjs';

const readJsonl = file => (existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []);
const pct = (a, b) => (b ? Math.round((100 * a) / b) : null);
const avg = xs => (xs.length ? +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : null);

export function episodeReport(paths) {
  const run = readJson(join(paths.episodeDir, 'agent-run.json'), null);
  const events = readJsonl(join(paths.episodeDir, 'agent-events.jsonl'));
  const storyBeats = readJson(paths.storyBeats, { scenes: [] });
  const sceneIds = (storyBeats.scenes ?? []).map(s => s.id);
  const scenes = {};
  for (const id of sceneIds) {
    const st = run?.scenes?.[id] ?? null;
    const ev = events.filter(e => e.scene === id);
    const raw = readJson(join(paths.scenesDir, `${id}.json`), null);
    const labels = readJson(join(paths.scenesDir, `${id}.labels.json`), null);
    // IDE loop (no API): rounds = agent review submissions, first pass = the first human label was a pass
    const ideRounds = readJson(join(paths.scenesDir, `${id}.ide-rounds.json`), null)?.rounds ?? null;
    const humanLabels = ev.filter(e => e.type === 'human-label');
    const ideStatus = labels?.verdict === 'pass' ? 'human-passed' : labels?.verdict ? 'human-revise' : ideRounds ? 'agent-reviewed' : null;
    scenes[id] = {
      mode: st ? 'auto' : ideRounds || humanLabels.length ? 'ide' : null,
      status: st?.status ?? ideStatus ?? (raw ? 'directed-by-hand' : 'not-started'),
      rounds: st?.rounds ?? ideRounds,
      firstPass: st ? st.status === 'ready-for-human-review' && st.rounds === 1 : humanLabels[0]?.verdict === 'pass',
      reverted: Boolean(st?.revertedToRound),
      handOff: st?.handOff ? Object.fromEntries(Object.entries(st.handOff).map(([k, v]) => [k, v.length])) : null,
      autoFixes: ev.filter(e => e.type === 'auto-fix' || e.type === 'layout-fix').length,
      applyRejected: ev.filter(e => e.type === 'apply-rejected').length,
      recipeBeats: (raw?.beats ?? []).filter(b => b.recipe).length,
      beats: (raw?.beats ?? []).length,
      assetRequests: st?.assetRequests?.length ?? 0,
      costUsd: +((run?.budget?.calls ?? []).filter(c => c.scene === id).reduce((s, c) => s + (c.costUsd ?? 0), 0)).toFixed(4),
      llmCalls: (run?.budget?.calls ?? []).filter(c => c.scene === id).length,
      humanDefects: labels?.verdict ? (labels.defects ?? []).length : null,
      humanVerdict: labels?.verdict ?? null,
      reviewMinutes: Number.isFinite(labels?.reviewMinutes) ? labels.reviewMinutes : null,
    };
  }
  const list = Object.values(scenes), ran = list.filter(s => s.rounds !== null), labelled = list.filter(s => s.humanVerdict);
  const byStatus = list.reduce((m, s) => ({ ...m, [s.status]: (m[s.status] ?? 0) + 1 }), {});
  const requests = existsSync(join(paths.episodeDir, 'asset-requests')) ? readdirSync(join(paths.episodeDir, 'asset-requests')).filter(f => f.endsWith('.json')).length : 0;
  return {
    version: 1, generatedAt: new Date().toISOString(),
    totals: {
      scenes: list.length,
      byStatus,
      firstPassRate: pct(ran.filter(s => s.firstPass).length, ran.length),
      avgRounds: avg(ran.map(s => s.rounds)),
      reverted: ran.filter(s => s.reverted).length,
      costUsd: run?.budget?.estimatedCostUsd ?? 0,
      llmCalls: run?.budget?.totalCalls ?? 0,
      costPerScene: ran.length ? +((run?.budget?.estimatedCostUsd ?? 0) / ran.length).toFixed(4) : null,
      recipeAdoption: pct(list.reduce((s, x) => s + x.recipeBeats, 0), list.reduce((s, x) => s + x.beats, 0)),
      assetRequests: requests,
      labelledScenes: labelled.length,
      humanPassRate: pct(labelled.filter(s => s.humanVerdict === 'pass').length, labelled.length),
      humanDefectsPerScene: avg(labelled.map(s => s.humanDefects)),
      reviewMinutesPerScene: avg(list.map(s => s.reviewMinutes).filter(v => v !== null)),
    },
    scenes,
  };
}

export function renderEpisodeReport(r, { series, episode } = {}) {
  const t = r.totals, v = x => (x === null || x === undefined ? '—' : x);
  const lines = [`# Báo cáo tập ${series ?? ''}/${episode ?? ''}`, '',
    `- Cảnh: ${t.scenes} · trạng thái ${Object.entries(t.byStatus).map(([k, n]) => `${k} ${n}`).join(', ')}`,
    `- Đạt ngay vòng 1: ${v(t.firstPassRate)}% · vòng TB ${v(t.avgRounds)} · quay về vòng tốt nhất ${t.reverted}`,
    `- Chi phí: $${t.costUsd} · ${t.llmCalls} lượt gọi · $${v(t.costPerScene)}/cảnh`,
    `- Beat dùng recipe: ${v(t.recipeAdoption)}% · yêu cầu tài nguyên (A2): ${t.assetRequests}`,
    `- Nhãn tay: ${t.labelledScenes} cảnh · người duyệt đạt ${v(t.humanPassRate)}% · lỗi/cảnh ${v(t.humanDefectsPerScene)} · phút duyệt/cảnh ${v(t.reviewMinutesPerScene)}`,
    '', '| Cảnh | Trạng thái | Vòng | Tự sửa | Recipe | Lỗi người | Phút | $ |', '|---|---|---|---|---|---|---|---|'];
  for (const [id, s] of Object.entries(r.scenes)) lines.push(`| ${id} | ${s.status}${s.handOff ? ` (${Object.entries(s.handOff).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ')})` : ''} | ${v(s.rounds)} | ${s.autoFixes} | ${s.recipeBeats}/${s.beats} | ${v(s.humanDefects)} | ${v(s.reviewMinutes)} | ${s.costUsd} |`);
  return lines.join('\n') + '\n';
}

export async function main({ flags }, { log = console.log } = {}) {
  const paths = episodePaths({ series: flags.series, episode: flags.episode, root: flags.root ? resolve(flags.root) : undefined });
  const report = episodeReport(paths);
  writeJson(join(paths.episodeDir, '06-episode-report.json'), report);
  const md = renderEpisodeReport(report, flags);
  writeText(join(paths.episodeDir, '06-episode-report.md'), md);
  log(flags.json ? JSON.stringify(report, null, 2) : md);
  return report;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
