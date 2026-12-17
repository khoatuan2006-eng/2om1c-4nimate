// Director loop for IDE agents without any model API (Antigravity, Claude Code, Codex over the Studio MCP server).
// The IDE agent is both director and first reviewer; the human labels each scene. Every decision stays with them —
// these helpers only do the mechanical steps the autonomous orchestrator used to do, and keep the same files/events,
// so episode-report, labels regression and the trust policy work unchanged.
//
//   sceneNextStep     → reads files only and says what to do next for one scene (cursor survives chat restarts)
//   sceneApply        → guard (blocking errors stop here) → POST apply through Studio → keep the compiled document
//   sceneReviewSubmit → the agent's own review of the per-cut images, validated, routed (director/story/asset/human)
//   sceneLabel        → the human's verdict in chat → scenes/<S>.labels.json → frozen into the regression benchmark
// Nothing here renders, exports or writes Studio SQLite; Studio is reached only through its HTTP API.
import { sceneInputs, timingReady } from '../pipeline/scene-scope.mjs';
import { draftAwaitsApproval } from '../pipeline/stage2-casting.mjs';
import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as stage4 from '../pipeline/stage4-direct.mjs';
import { PREPRODUCTION_ROOT, StudioClient, episodePaths, loadEpisodeConfig, readJson, writeJson } from '../pipeline/common.mjs';
import { mineDetach } from '../pipeline/detach-mining.mjs';
import { reviewerOutputSchema, validateAgainstSchema } from './output-schemas.mjs';
import { routeDefects } from './defect-routing.mjs';
import { appendAgentEvent, directionSha } from './events.mjs';
import { TRUST_POLICY_FILE, initLabels, main as labelsMain, validateLabels } from '../evals/labels.mjs';
import { probeApplied } from '../pipeline/layout-probe.mjs';
import { recordHumanDefects } from '../memory/lessons.mjs';
import { humanApproval } from '../memory/knowledge-rag.mjs';
import { gateInputsMissing, main as resourceGateMain, sceneResourceGate } from '../pipeline/resource-gate.mjs';
import { openPsdArchive } from '../pipeline/resource-resolver.mjs';
import { OPTION_AXES, directionCuts, explorationState, optionBudget, readOptionsLog } from './option-search.mjs';

const quiet = () => {};
const file = (paths, sceneId, ext) => join(paths.scenesDir, `${sceneId}${ext}`);
async function keepExitCode(task) { const before = process.exitCode; try { return await task(); } finally { process.exitCode = before; } }
const flagsOf = ({ series, episode, root }) => ({ series, episode, ...(root ? { root } : {}) });
function resolveProject(paths, boundProjectId) {
  const config = loadEpisodeConfig(paths);
  if (config.projectId && boundProjectId && config.projectId !== boundProjectId) throw Error(`pipeline.json trỏ tới project ${config.projectId}, khác project đang gắn (${boundProjectId})`);
  const projectId = boundProjectId ?? config.projectId;
  if (!projectId) throw Error('Chưa có projectId (gắn MCP vào một project hoặc ghi projectId vào pipeline.json)');
  return projectId;
}

/** What to do next for one scene, from files alone. */
/**
 * Studio's production gate (read-only). Studio only lets a production project grow after a human watched the
 * playback in Studio; the harness label is NOT that review and must never be posted as one.
 */
export async function studioGate({ projectId, studioBase, sessionCookie, fetchImpl, client }) {
  if (!projectId || !(studioBase || client)) return null;
  try {
    client ??= new StudioClient({ base: studioBase, cookie: sessionCookie, ...(fetchImpl ? { fetchImpl } : {}) });
    const gate = await client.json('/api/production-workflows/' + encodeURIComponent(projectId));
    if (gate?.canExpand !== false) return { canExpand: true };
    return { canExpand: false, errors: (gate.errors ?? []).slice(0, 5), todo: 'Studio đang chặn thêm cảnh: người duyệt mở cảnh trong Studio, phát hết cảnh một lượt rồi bấm "Đánh dấu đã xem" trên thanh công cụ (harness không làm thay bước này).' };
  } catch (err) { return { unknown: true, error: String(err.message ?? err).slice(0, 200) }; }
}

/**
 * Story-driven resource scout for one scene: each action of the source text → cast poses/faces that exist, archive PSDs
 * (extracted or not) and built-in effects. Writes scenes/<S>.resources.{json,md}; extraction stays a separate, approved step.
 */
export async function sceneResources({ series, episode, sceneId, root, archive }) {
  const scout = await import('../pipeline/resource-scout.mjs');
  const paths = episodePaths({ series, episode, root });
  const castingLock = readJson(sceneInputs(paths, sceneId).castingLock, null);
  if (!castingLock) throw Error('Chưa có casting-lock.json');
  if (archive === undefined) { try { archive = (await import('../psd-archive.mjs')).getPsdArchive(); } catch { archive = null; } }
  const rows = scout.scoutScene({ paths, sceneId, castingLock, direction: readJson(file(paths, sceneId, '.json'), null), archive });
  writeJson(file(paths, sceneId, '.resources.json'), { version: 1, scene: sceneId, generatedAt: new Date().toISOString(), actions: rows });
  const markdown = scout.renderScoutMarkdown(sceneId, rows);
  writeFileSync(file(paths, sceneId, '.resources.md'), markdown);
  const toExtract = [...new Map(rows.flatMap(r => r.needs.flatMap(n => n.archive.filter(h => !h.extracted && n.status === 'có-trong-kho-cần-tách'))).map(h => [h.id, { id: h.id, name: h.name, for: h.term }])).values()];
  const gaps = rows.flatMap(r => r.needs.filter(n => ['không-tìm-thấy', 'chỉ-hiệu-ứng-dựng-sẵn'].includes(n.status)).map(n => `${r.actionId} ${n.need}`));
  return { actions: rows.length, toExtract, gaps, markdown,
    next: 'Đưa bảng tài nguyên cho người duyệt cùng shot list; chỉ psd_archive_extract khi người duyệt đồng ý; rồi viết direction.' };
}

let archivePromise;
const defaultArchive = () => (archivePromise ??= openPsdArchive());
/** The machine's PSD archive belongs to the real preproduction tree only (a temp/test root gets no archive gate). */
const archiveForRoot = root => (!root || resolve(root) === PREPRODUCTION_ROOT ? defaultArchive() : null);

/** Gate 2.5 for IDE agents: what the story names that only the library/PSD archive has, with candidates (show each one
 *  to the human with psd_archive_thumb). Writes scenes/<S>.resource-gate.md. Approves and extracts nothing. */
export async function sceneResourceGateStatus({ series, episode, sceneId, root, archive, studioBase }) {
  const paths = episodePaths({ series, episode, root });
  if (archive === undefined) archive = await defaultArchive();
  const gate = sceneResourceGate({ paths, series, episode, sceneId, archive, studio: studioBase });
  if (!gate) return { scene: sceneId, open: false, items: [], note: archive ? gateInputsMissing(paths, series, episode, sceneId) : 'máy này không có chỉ mục kho PSD — cổng bỏ qua' };
  return { scene: sceneId, open: gate.open, blocking: gate.blocking, review: gate.review, declined: gate.declined.map(i => ({ id: i.id, note: i.decision?.note ?? '' })),
    next: gate.open ? 'psd_archive_thumb từng ứng viên, đưa ảnh cho người duyệt; chỉ khi họ đồng ý mới scene_resource_decide approve (tách + khóa casting-lock); họ không muốn → decline kèm cách thay thế'
      : gate.review.length ? `cổng mở — ${gate.review.length} mục đang tạm dùng đồ gần nghĩa: có thể cho người duyệt xem ảnh đồ thay thế và bản trong kho (scene_resource_decide near/approve), rồi scene_next_step` : 'cổng mở — scene_next_step' };
}

/** Record the HUMAN's answer for one gate item. approve extracts the chosen PSD through Studio and locks it under an
 *  alias of the right kind; decline only remembers it (the brief then tells the director not to wait for it). */
export async function sceneResourceDecide({ series, episode, sceneId, root, need, decision, candidate, alias, beats, note, archive, client, studioBase, sessionCookie, fetchImpl, log = quiet }) {
  if (archive === undefined) archive = await defaultArchive();
  client ??= new StudioClient({ base: studioBase, cookie: sessionCookie, ...(fetchImpl ? { fetchImpl } : {}) });
  const flags = { series, episode, scene: sceneId, ...(root ? { root } : {}), ...(studioBase ? { studio: studioBase } : {}), ...(beats?.length ? { beats: beats.join(',') } : {}), ...(note ? { note } : {}),
    ...(decision === 'approve' ? { approve: need, candidate, ...(alias ? { as: alias } : {}) } : decision === 'near' ? { 'accept-near': need, ...(alias ? { use: alias } : {}) } : { decline: need }) };
  const gate = await resourceGateMain({ flags }, { archive, client, log });
  appendAgentEvent(episodePaths({ series, episode, root }), { type: 'resource-decision', scene: sceneId, source: 'ide', need, decision, ...(candidate ? { candidate } : {}) });
  return { scene: sceneId, open: gate.open, blocking: gate.blocking.map(i => ({ id: i.id, waiting: i.waiting })), next: gate.open ? 'còn mục chờ duyệt — scene_resource_gate' : 'scene_next_step' };
}

/**
 * Sequential scene lock: returns the earliest scene strictly before `sceneId` in story-beats.json
 * whose current Studio revision has NOT been approved by the human (`humanApproval(...)`), or null when
 * every preceding scene is approved (or `sceneId` is the first scene).
 */
export function previousUnapprovedScene(paths, sceneId) {
  const beats = readJson(paths?.storyBeats, null);
  const ids = (beats?.scenes ?? []).map(s => s.id);
  const idx = ids.indexOf(sceneId);
  if (idx <= 0) return null;
  for (let i = 0; i < idx; i++) {
    if (!humanApproval(paths.episodeDir, ids[i])) return ids[i];
  }
  return null;
}

/** The single active scene in sequential workflow: first scene in story-beats.json without humanApproval, or null when all pass. */
export function activeEpisodeScene(paths) {
  const beats = readJson(paths?.storyBeats, null);
  for (const s of beats?.scenes ?? []) {
    if (!humanApproval(paths.episodeDir, s.id)) return s.id;
  }
  return null;
}

export async function sceneNextStep({ series, episode, sceneId, root, studioBase, sessionCookie, fetchImpl, allowUnapprovedPrevious = false, archive }) {
  const paths = episodePaths({ series, episode, root });
  const result = await nextStepFromFiles({ paths, series, episode, sceneId, root, allowUnapprovedPrevious, archive });
  const projectId = (() => { try { return loadEpisodeConfig(paths).projectId; } catch { return null; } })();
  const gate = await studioGate({ projectId, studioBase, sessionCookie, fetchImpl });
  return gate ? { ...result, studioGate: gate } : result;
}

async function nextStepFromFiles({ paths, series, episode, sceneId, root, allowUnapprovedPrevious = false, archive }) {
  const direction = readJson(file(paths, sceneId, '.json'), null);
  const step = (next, why, extra = {}) => ({ scene: sceneId, next, why, ...extra });
  if (!allowUnapprovedPrevious) {
    const blockedBy = previousUnapprovedScene(paths, sceneId);
    if (blockedBy) return step('blocked_previous_scene', `chờ chốt & người duyệt đạt ${blockedBy} trước khi mở ${sceneId} (khóa tuần tự từng cảnh)`, { blockedBy });
  }
  const inputs = sceneInputs(paths, sceneId);
  const story = readJson(paths.storyBeats, null);
  const scene = story?.scenes?.find(s => s.id === sceneId);
  if (!scene) return step('story_beats', 'không tìm thấy cảnh trong story-beats.json');
  if (!existsSync(inputs.castingLock)) {
    const draft = existsSync(inputs.castingDraft);
    if (existsSync(join(paths.episodeDir, 'casting-lock.json')) && !draftAwaitsApproval(readJson(inputs.castingDraft, null)))
      return step('scene_casting', 'chạy stage 2 cho ' + sceneId + ': tự cắt casting-lock từ lock của tập nếu đủ nhân vật/bối cảnh/đạo cụ, thiếu thì lập bảng duyệt',
        { command: 'node visual-editor/pipeline/stage2-casting.mjs --series=' + series + ' --episode=' + episode + ' --scene=' + sceneId });
    return step(draft ? 'scene_casting_approval' : 'scene_casting',
      draft ? 'duyệt tài nguyên ' + inputs.boardMd + ' rồi khóa casting' : 'lập bảng casting riêng cho ' + sceneId,
      { command: 'node visual-editor/pipeline/stage2-casting.mjs --series=' + series + ' --episode=' + episode + ' --scene=' + sceneId + (draft ? ' --lock' : '') });
  }
  const directed = (direction?.beats ?? []).some(b => b.recipe || b.actors?.length || (b.cuts ?? []).some(c => c.actors?.length || (c._intent && !c._intent.startsWith('<'))));
  const scouted = existsSync(file(paths, sceneId, '.resources.json'));
  const appliedOnce = existsSync(file(paths, sceneId, '.applied-doc.json'));
  if (!scouted && !appliedOnce) return step('scene_resources', 'chưa tra tài nguyên theo từng động tác truyện — làm trước khi lên shot list');
  if (!appliedOnce && !directed) {
    const gate = sceneResourceGate({ paths, series, episode, sceneId, archive: archive === undefined ? await archiveForRoot(root) : archive });
    if (gate?.open) return step('scene_resource_gate', `${gate.blocking.length} thứ lời kể nhắc mà casting-lock chưa có, chỉ kho có — người duyệt chọn tách hay không trước khi tạo giọng đọc`, { items: gate.blocking.map(i => ({ id: i.id, label: i.label, waiting: i.waiting, candidates: i.candidates.slice(0, 3).map(c => ({ id: c.id, name: c.name, template: Boolean(c.template) })) })) });
  }
  if (!timingReady(inputs, scene) || !loadEpisodeConfig(paths).projectId || !direction)
    return step('scene_prepare', 'tạo giọng đọc, timing và nháp riêng cho ' + sceneId,
      { command: 'node visual-editor/pipeline/stage4-direct.mjs --series=' + series + ' --episode=' + episode + ' --scene=' + sceneId + ' --prepare' });
  if (!directed) return step('scene_brief', 'chưa có scenes/' + sceneId + '.json — đọc brief rồi viết direction (ưu tiên recipe)');
  const guard = await keepExitCode(() => stage4.main({ flags: { ...flagsOf({ series, episode, root }), scene: sceneId } }, { log: quiet }));
  const g = guard?.[0] ?? { errors: [], warnings: [] };
  if (g.errors.length) return step('scene_guard_check', `${g.errors.length} lỗi guard chặn apply`, { errors: g.errors.slice(0, 12) });
  const unclear = understandingErrors(direction);
  if (unclear.length) return step('scene_understanding', unclear[0]);
  // V3 option search in progress: choices change the direction one cut at a time, apply comes after the last one
  const explore = explorationState(readOptionsLog(paths, sceneId));
  if (explore.status === 'choose') return step('explore_options', `xem bảng phương án ${explore.pending.cut} và chọn (scene_cut_choose)`, { pending: explore.pending });
  if (explore.status === 'exploring') return exploreStep(step, explore, readJson(file(paths, sceneId, '.review.json'), null), direction);
  const applied = readJson(file(paths, sceneId, '.applied-doc.json'), null);
  if (!applied || applied.directionSha !== directionSha(direction)) return step('scene_apply', applied ? 'direction đã đổi sau lần apply trước' : 'chưa apply lên Studio', { warnings: g.warnings.slice(0, 12) });
  const approved = humanApproval(paths.episodeDir, sceneId);
  if (approved && approved.documentRevision === applied.revision) return step('done', `người duyệt đã xem và đạt bản rev ${applied.revision} — chuyển sang cảnh sau`);
  const packet = readJson(file(paths, sceneId, '.review-packet.json'), null);
  if (!packet || packet.documentRevision !== applied.revision) return step('scene_review_packet', 'chưa có ảnh từng cut cho bản đang ở Studio', { documentRevision: applied.revision });
  if (!(packet.boards?.cutImages ?? []).length) return step('scene_review_packet', 'packet chỉ có ảnh đại diện, chưa có ảnh từng cut — chụp lại với every-cut', { documentRevision: applied.revision });
  const review = readJson(file(paths, sceneId, '.review.json'), null);
  if (!review || review.documentRevision !== packet.documentRevision) return step('scene_review_submit', 'agent chưa tự soi ảnh từng cut của bản này', { documentRevision: packet.documentRevision });
  const coverage = visualCoverageErrors(packet, review, paths);
  if (coverage.length) return step('scene_review_submit', 'review chưa chứng minh đã xem mọi cut', { errors: coverage });
  const labels = readJson(file(paths, sceneId, '.labels.json'), null);
  const labelled = labels?.verdict && labels.documentRevision === packet.documentRevision;
  const ownDefects = (review.defects ?? []).filter(d => d.route === 'director' || !d.route);
  if (!labelled && review.verdict === 'revise' && ownDefects.length) return step('revise_direction', `agent tự thấy ${ownDefects.length} lỗi của đạo diễn — sửa trước khi đưa người duyệt`, { defects: ownDefects });
  if (!labelled && explore.status === 'not-started' && directionCuts(direction).length) return exploreStep(step, { status: 'exploring', explored: 0, budget: null, done: [] }, review, direction);
  if (!labelled) return step('human_label', 'đưa bảng ảnh cho người duyệt, rồi ghi nhận xét bằng scene_label — đạo diễn không tự duyệt (A4)', { board: packet.boards ?? null, storyGaps: (review.storyCoverage ?? []).filter(c => c.cutId === null).map(c => `${c.actionId}: ${c.how}`) });
  if (labels.verdict === 'revise') return step('revise_direction', `người duyệt yêu cầu sửa ${labels.defects.length} lỗi`, { defects: labels.defects });
  return step('done', 'người duyệt đã đạt — chuyển sang cảnh sau');
}

/** V3: a review with no defect left is not the end — the director re-shoots its weakest cuts and keeps what looks best. */
function exploreStep(step, explore, review, direction) {
  const cuts = directionCuts(direction);
  const budget = explore.budget ?? optionBudget(cuts.length);
  const open = cuts.filter(c => !(explore.done ?? []).includes(c));
  return step('explore_options',
    `bản này không còn lỗi tự thấy, nhưng chưa phải bản tốt nhất: chọn cut yếu nhất chưa thử (${explore.explored}/${budget}) — cut kể chuyện mờ, hành động yếu, bố cục phẳng — viết 2–3 cách quay khác hẳn nhau rồi scene_cut_options; xem bảng ảnh thật và scene_cut_choose`,
    { explored: explore.explored, budget, cuts: open, axes: OPTION_AXES,
      yourNotes: (review?.observations ?? []).filter(o => open.includes(o.cutId)).map(o => `${o.cutId}: ${o.seen}`) });
}

/**
 * P1 "say it back before doing it": the director restates the scene's intent in its own words (`_understanding`)
 * before anything reaches Studio, so a misread of the story is caught by the human reading 3 sentences, not a render.
 */
export function understandingErrors(direction) {
  const u = typeof direction?._understanding === 'string' ? direction._understanding.trim() : '';
  if (!u) return ['thiếu "_understanding": 2–4 câu bằng lời của bạn về cảnh này kể gì, cảm xúc chính, ai đối đầu ai ở đâu, điểm dễ hiểu sai'];
  if (u.length < 60) return [`"_understanding" quá ngắn (${u.length} < 60 ký tự) — diễn giải đủ ý định của cảnh`];
  if (/^<|điền|TODO/i.test(u)) return ['"_understanding" còn là mẫu, chưa viết thật'];
  return [];
}

/** Guard → apply through Studio → keep the compiled document (AI side of a later detach diff). */
export async function sceneApply({ series, episode, sceneId, root, boundProjectId, studioBase, sessionCookie, fetchImpl, client, allowUnapprovedPrevious = false }) {
  const paths = episodePaths({ series, episode, root });
  if (!allowUnapprovedPrevious) {
    const blockedBy = previousUnapprovedScene(paths, sceneId);
    if (blockedBy) return { applied: false, blockedBy, message: `Chặn nhảy cóc: cảnh trước ${blockedBy} chưa được người duyệt đạt — chốt và duyệt ${blockedBy} trước khi apply ${sceneId}`, next: `xử lý & xin người duyệt chốt ${blockedBy} trước` };
  }
  const projectId = resolveProject(paths, boundProjectId);
  client ??= new StudioClient({ base: studioBase, cookie: sessionCookie, ...(fetchImpl ? { fetchImpl } : {}) });
  const direction = readJson(file(paths, sceneId, '.json'), null);
  if (!direction) throw Error(`Chưa có scenes/${sceneId}.json`);
  const unclear = understandingErrors(direction);
  if (unclear.length) return { applied: false, message: unclear.join('; '), next: 'viết _understanding ở đầu scenes/' + sceneId + '.json rồi scene_apply lại' };
  if (!existsSync(file(paths, sceneId, '.resources.json')) && !existsSync(file(paths, sceneId, '.applied-doc.json'))) return { applied: false, message: 'chưa tra tài nguyên theo truyện cho ' + sceneId, next: 'scene_resources, rồi scene_apply lại' };
  let res;
  try {
    res = await keepExitCode(() => stage4.main({ flags: { ...flagsOf({ series, episode, root }), apply: true, scene: sceneId, project: projectId } }, { client, log: quiet }));
  } catch (err) {
    if (err.details?.status === 409 && /DETACHED|chỉnh tay/i.test(err.message)) {
      const pair = await mineDetach(client, paths, { projectId, sceneId, series, episode }).catch(() => null);
      appendAgentEvent(paths, { type: 'detach-mined', scene: sceneId, source: 'ide', layersChanged: pair?.diff?.layersChanged?.length ?? 0 });
      return { detached: true, message: 'Cảnh đã được sửa tay trên Studio — không ghi đè. Cặp AI/người sửa đã lưu để học.', pair: pair ? { userRevision: pair.userRevision, fieldKinds: pair.diff.fieldKinds } : null };
    }
    if (err.code === 'GUARD_BLOCKED') return { applied: false, message: err.message };
    throw err;
  }
  const r = res?.[0] ?? {};
  const appliedRev = r.documentRevision ?? r.applied?.revision ?? readJson(join(paths.scenesDir, `${sceneId}.applied-doc.json`), null)?.revision ?? null;
  appendAgentEvent(paths, { type: 'apply', scene: sceneId, source: 'ide', documentRevision: appliedRev });
  // Layout probe on the document Studio just compiled: faces covered, faces cut off, group sliding between cuts.
  const layout = await probeApplied(paths, sceneId).catch(() => null);
  const findings = (layout?.findings ?? []).map(f => f.message);
  return {
    applied: true, documentRevision: appliedRev, created: r.created ?? null, warnings: r.warnings ?? [],
    layout: layout ? { cuts: layout.cuts.length, findings } : null,
    next: findings.length ? 'sửa bố cục theo layout.findings rồi scene_guard_check → scene_apply' : 'scene_review_packet (chụp ảnh từng cut) → agent tự xem từng ảnh → scene_review_submit; chưa có review đủ mọi cut thì KHÔNG đưa người duyệt',
  };
}

/** Layout probe without rendering: the draft (Studio compiles it, nothing saved) or the applied snapshot. */
export async function sceneLayoutProbe({ series, episode, sceneId, root, source = 'draft', studioBase, sessionCookie, fetchImpl, client }) {
  const paths = episodePaths({ series, episode, root });
  if (source === 'applied') {
    const res = await probeApplied(paths, sceneId);
    if (!res) throw Error(`Chưa có scenes/${sceneId}.applied-doc.json — apply trước hoặc dùng source "draft"`);
    return { source, revision: res.revision, cuts: res.cuts, findings: res.findings.map(f => f.message) };
  }
  client ??= new StudioClient({ base: studioBase, cookie: sessionCookie, ...(fetchImpl ? { fetchImpl } : {}) });
  const res = await keepExitCode(() => stage4.main({ flags: { ...flagsOf({ series, episode, root }), scene: sceneId, probe: true } }, { client, log: quiet }));
  const r = res?.[0] ?? {};
  if (r.errors?.length && !r.layout) return { source, guardErrors: r.errors.slice(0, 12) };
  return { source, cuts: r.layout?.cuts ?? [], findings: (r.layout?.findings ?? []).map(f => f.message), guardErrors: (r.errors ?? []).slice(0, 12) };
}

/**
 * P0 "verify before handing over": a review only counts when the packet has an image for every cut of the applied
 * revision and the reviewer wrote what they saw in each one. Guard/probe passing is not evidence of how a cut looks.
 */
/**
 * The story's own actions for one scene, split from story-beats.json: every quoted line is one action, narration is
 * split at ';' and sentence ends. A review must say which cut performs each one (or why none can yet), so a scene that
 * only looks tidy cannot pass while it skips what the text asks the characters to do.
 */
export function storyActions(paths, sceneId) {
  const beats = readJson(paths.storyBeats, null);
  const scene = (beats?.scenes ?? []).find(s => s.id === sceneId || s.id === String(sceneId).replace(/^.*-(S\d+)$/, '$1'));
  const out = [];
  for (const beat of scene?.beats ?? []) {
    let n = 0;
    const parts = (beat.dialogue?.length ? beat.dialogue : [{ text: beat.quote ?? '', quoted: false }]).flatMap(d => d.quoted
      ? [String(d.text).trim()]
      : String(d.text).split(/;|(?<=[.!?])\s+/).map(t => t.trim()));
    for (const text of parts) if (text.replace(/[^\p{L}]/gu, '').length >= 10) out.push({ id: `${beat.id}.a${++n}`, beat: beat.id, text });
  }
  return out;
}

export function visualCoverageErrors(packet, review, paths) {
  const errors = [], cuts = (packet.cuts ?? []).map(c => c.cutId);
  const images = new Map((packet.boards?.cutImages ?? []).map(c => [c.cutId, c.file]));
  const applied = paths ? readJson(join(paths.scenesDir, `${packet.sceneKey ?? review.scene}.applied-doc.json`), null) : null;
  if (applied && Number.isInteger(applied.revision) && packet.documentRevision !== applied.revision) errors.push(`packet chụp bản rev ${packet.documentRevision}, Studio đang ở rev ${applied.revision} — chụp lại (scene_review_packet)`);
  if (!cuts.length) errors.push('packet không có danh sách cut — chụp lại với --every-cut');
  const missingImg = cuts.filter(id => !images.has(id));
  if (missingImg.length) errors.push(`thiếu ảnh cho cut ${missingImg.join(', ')} — chụp lại với --every-cut`);
  const seen = new Map((review.observations ?? []).map(o => [o.cutId, String(o.seen ?? '').trim()]));
  const unseen = cuts.filter(id => (seen.get(id) ?? '').length < 12);
  if (unseen.length) errors.push(`observations thiếu hoặc quá ngắn (≥ 12 ký tự mô tả điều thấy trong ảnh) cho cut ${unseen.join(', ')}`);
  const actions = paths?.storyBeats ? storyActions(paths, packet.sceneKey ?? review.scene) : [];
  if (actions.length) {
    const cover = new Map((review.storyCoverage ?? []).map(c => [c.actionId, c]));
    const missing = actions.filter(a => !cover.has(a.id)).map(a => a.id);
    if (missing.length) errors.push(`storyCoverage thiếu động tác truyện ${missing.join(', ')} — với mỗi động tác ghi cut nào diễn nó (cutId) hoặc cutId null kèm lý do`);
    for (const a of actions) {
      const c = cover.get(a.id);
      if (!c) continue;
      if (c.cutId !== null && !cuts.includes(c.cutId)) errors.push(`storyCoverage ${a.id}: cutId "${c.cutId}" không có trong packet`);
      if (String(c.how ?? '').trim().length < 12) errors.push(`storyCoverage ${a.id}: "how" quá ngắn — tả động tác thấy trong ảnh, hoặc vì sao chưa diễn được`);
    }
  }
  return errors;
}

/** The IDE agent's own review of the per-cut images: validated against the reviewer schema and routed. */
export function sceneReviewSubmit({ series, episode, sceneId, root, review }) {
  const paths = episodePaths({ series, episode, root });
  const packet = readJson(file(paths, sceneId, '.review-packet.json'), null);
  if (!packet) throw Error(`Chưa có ${sceneId}.review-packet.json — gọi scene_review_packet trước`);
  const full = { version: 1, scene: sceneId, documentRevision: packet.documentRevision, verdict: (review?.defects ?? []).length ? 'revise' : 'pass', checklist: [], storyCoverage: [], ...review };
  const errors = validateAgainstSchema(full, reviewerOutputSchema({ sceneKey: sceneId, documentRevision: packet.documentRevision }));
  const cutIds = new Set((packet.cuts ?? []).map(c => c.cutId));
  errors.push(...visualCoverageErrors(packet, full, paths));
  (full.defects ?? []).forEach((d, i) => {
    if (cutIds.size && !cutIds.has(d.cutId)) errors.push(`defects[${i}]: cutId "${d.cutId}" không có trong packet`);
    if (String(d.fixHint ?? '').trim().length < 6) errors.push(`defects[${i}]: fixHint quá ngắn (≥ 6 ký tự)`);
  });
  if (errors.length) return { saved: false, errors };
  const prev = readJson(file(paths, sceneId, '.review.json'), null);
  const routed = routeDefects(full.defects, { previous: prev?.defects ?? [], trust: readJson(TRUST_POLICY_FILE, null) });
  const route = new Map(Object.entries(routed).flatMap(([k, list]) => list.map(d => [d, k])));
  const saved = { ...full, defects: full.defects.map(d => ({ ...d, route: route.get(d) ?? 'director' })), submittedAt: new Date().toISOString() };
  writeJson(file(paths, sceneId, '.review.json'), saved);
  const round = (readJson(file(paths, sceneId, '.ide-rounds.json'), { rounds: 0 }).rounds ?? 0) + 1;
  writeJson(file(paths, sceneId, '.ide-rounds.json'), { rounds: round });
  appendAgentEvent(paths, { type: 'review', scene: sceneId, source: 'ide', round, reviewer: full.reviewer, verdict: full.verdict, defects: full.defects.length, routes: Object.fromEntries(Object.entries(routed).map(([k, v]) => [k, v.length])) });
  return {
    saved: true, round, verdict: full.verdict,
    storyGaps: (full.storyCoverage ?? []).filter(c => c.cutId === null).map(c => `${c.actionId}: ${c.how}`),
    routes: Object.fromEntries(Object.entries(routed).map(([k, v]) => [k, v.map(d => `${d.cutId} [${d.ruleId}]`)])),
    next: routed.director?.length ? 'revise_direction (lỗi của đạo diễn), rồi scene_guard_check → scene_apply' : 'scene_next_step — chưa đưa người duyệt: tìm phương án tốt hơn cho các cut yếu nhất (explore_options) nếu cảnh chưa thử',
  };
}

/** The human's verdict, given in chat, written as labels and frozen into the regression benchmark. */
export async function sceneLabel({ series, episode, sceneId, root, verdict, defects = [], reviewMinutes = null, labeler = 'owner', dir }) {
  const paths = episodePaths({ series, episode, root });
  const packet = readJson(file(paths, sceneId, '.review-packet.json'), null);
  if (!packet) throw Error(`Chưa có ${sceneId}.review-packet.json — người duyệt cần xem ảnh từng cut trước`);
  const labels = { ...initLabels(packet, { labeler }), verdict, reviewMinutes, defects: defects.map(d => ({ severity: 'major', owner: 'director', ...d })) };
  const v = validateLabels(labels, { packet });
  if (!v.ok) return { saved: false, errors: v.errors };
  writeJson(file(paths, sceneId, '.labels.json'), labels);
  const lines = [];
  const snap = await keepExitCode(() => labelsMain({ flags: { ...flagsOf({ series, episode, root }), snapshot: sceneId, ...((dir ?? process.env.DOYIN_LABELED_DIR) ? { dir: dir ?? process.env.DOYIN_LABELED_DIR } : {}) } }, { log: l => lines.push(l) }));
  appendAgentEvent(paths, { type: 'human-label', scene: sceneId, verdict, documentRevision: packet.documentRevision, defects: defects.length, reviewMinutes });
  if (verdict === 'revise') { try { recordHumanDefects(paths, { episode, sceneId, defects }); } catch { /* best-effort */ } }
  const missed = (snap?.triage ?? []).filter(t => !t.caughtByGuard && !t.caughtByReviewer);
  return {
    saved: true, verdict, frozen: snap?.out ?? null, log: lines,
    missedByBoth: missed.map(t => `${t.cutId} [${t.ruleId}] → ${t.route}`),
    next: verdict === 'pass' ? 'done — cảnh sau' : missed.length ? 'revise_direction; các lỗi lọt cả guard lẫn reviewer là ứng viên guard/rubric mới (labels --triage)' : 'revise_direction',
  };
}
