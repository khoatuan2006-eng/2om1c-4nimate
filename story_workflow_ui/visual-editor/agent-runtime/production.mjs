import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { StudioClient, episodePaths, readJson, runCli, fail, loadEpisodeConfig } from '../pipeline/common.mjs';
import { sceneInputs } from '../pipeline/scene-scope.mjs';
import { activeEpisodeScene, previousUnapprovedScene, humanApproval } from '../pipeline/scene-cursor.mjs';
import { main as orchestrate, runStatePath } from './orchestrator.mjs';

export async function production({ flags }, { env = process.env, client, log = console.log, run = orchestrate } = {}) {
  const allowed = ['series','episode','scene','root','source','real-api','preflight','max-cost','max-calls','max-scene-calls','v3c-cuts'];
  for (const key of Object.keys(flags)) if (!allowed.includes(key)) fail('Cờ không hỗ trợ: --'+key);
  const { series, episode } = flags;
  if (![series, episode].every(v => typeof v === 'string' && /^[\w-]+$/.test(v))) fail('Cần --series và --episode');
  const paths = episodePaths({ series, episode, root: flags.root ? resolve(flags.root) : undefined });
  const story = readJson(paths.storyBeats, null);
  const id = flags.scene ?? activeEpisodeScene(paths);
  if (id && !story?.scenes?.some(s => s.id === id)) fail('Cảnh không có trong story-beats: '+id);
  const state = readJson(runStatePath(paths), null);
  const caps = { 'max-cost': 5, 'max-calls': 60, 'max-scene-calls': 12, 'v3c-cuts': 4 };
  for (const k of Object.keys(caps)) {
    const value = flags[k] ?? (k === 'max-cost' ? state?.budget?.maxCostUsd : k === 'max-calls' ? state?.budget?.maxTotalCalls : undefined) ?? caps[k];
    if (value === true || !(Number(value)>0) || !Number.isFinite(+value) || (k !== 'max-cost' && !Number.isInteger(+value)) || (k === 'v3c-cuts' && +value>4)) fail('Giới hạn không hợp lệ: '+k);
    caps[k] = +value;
  }
  const dir = paths.scenesDir;
  const packet = id && readJson(join(dir, id+'.review-packet.json'), null);
  const applied = id && readJson(join(dir, id+'.applied-doc.json'), null);
  const review = id && readJson(join(dir, id+'.review.json'), null);
  const labels = id && readJson(join(dir, id+'.labels.json'), null);
  const previous = id && previousUnapprovedScene(paths, id);
  const status = state?.scenes?.[id]?.status;
  const blockers = [];
  if ((state?.budget?.totalCalls ?? 0) >= caps['max-calls']) blockers.push('Đã hết lượt gọi của tập --max-calls');
  if ((state?.budget?.estimatedCostUsd ?? 0) >= caps['max-cost']) blockers.push('Đã hết ngân sách của tập --max-cost');
  if (!story && !flags.source) blockers.push('Thiếu truyện nguồn --source');
  if (story && story.review?.status !== 'approved') blockers.push('Chờ duyệt beat');
  if (story && !id) blockers.push('Không còn cảnh chờ dựng');
  if (previous) blockers.push('Chờ duyệt '+previous);
  if (id && (humanApproval(paths.episodeDir,id) || status === 'detached')) blockers.push('Cảnh đã duyệt hoặc đã chỉnh tay');
  if (id && (status === 'ready-for-human-review' ||
      (applied && packet && review && applied.revision === packet.documentRevision &&
       review.documentRevision === applied.revision && labels?.documentRevision !== applied.revision &&
       (review.verdict === 'pass' || (review.verdict === 'revise' && !review.defects?.some(d => !d.route || d.route === 'director')))))) blockers.push('Chờ người duyệt '+id);
  if (!env.ANTHROPIC_API_KEY && !env.ANTHROPIC_AUTH_TOKEN) blockers.push('Thiếu khóa Anthropic của gateway');
  if (!/^https:\/\/[^/]+/.test(env.ANTHROPIC_BASE_URL ?? '')) blockers.push('Thiếu ANTHROPIC_BASE_URL HTTPS');
  let studio = 'offline';
  try {
    const project = loadEpisodeConfig(paths).projectId;
    client ??= new StudioClient({ timeoutMs: 5000 });
    if (project) {
      const p = await client.project(project);
      if (p.id !== project) throw Error();
      const live = id && p.scenes?.find(s => s.id === id || s.id.endsWith('-'+id));
      const sceneRevision = live?.document?.revision;
      studio = { project, revision: p.revision, sceneRevision };
      if (applied && applied.revision !== sceneRevision) blockers.push('Revision Studio khác bản đã apply, cần kiểm tra chỉnh sửa tay');
    } else {
      await client.json('/api/projects');
      studio = 'online';
    }
  } catch { blockers.push('Chưa xác nhận được Studio hoặc project'); }
  const summary = { series, episode, scene: id, studio, caps, blockers,
    castingLocked: Boolean(id && existsSync(sceneInputs(paths,id).castingLock)),
    board: packet?.boards?.cuts ?? null, usedCalls: state?.budget?.totalCalls ?? 0 };
  log(JSON.stringify(summary, null, 2));
  if (flags['real-api'] !== true || flags.preflight) return summary;
  if (blockers.length) fail('Chưa thể chạy: '+blockers.join(' / '));
  return run({ flags: { ...flags, ...caps, scene: id ?? undefined, provider: 'anthropic', v3c: true } }, { log });
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => production(args));
