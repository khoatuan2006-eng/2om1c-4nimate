// Scene tools for an IDE agent (Claude Code, Codex, Antigravity) acting as director over MCP.
// They reuse exactly the stage4/stage5 code paths the autonomous orchestrator uses, but leave the decisions
// (what to write, when to apply, whether a scene is good) to the agent and the human reviewing scene by scene.
//   sceneBrief        → director brief + real pose/face palettes for the cast (read + writes scenes/<id>.brief.md)
//   sceneGuardCheck   → optional write of scenes/<id>.json, then Auto-Guard + storyboard + World State; free auto-fix
//   sceneReviewPacket → capture every cut of the applied scene, pixel checks, rubric + checklist, per-cut images
// None of them renders, exports or writes Studio SQLite.
import { sceneInputs } from '../pipeline/scene-scope.mjs';
import { join } from 'node:path';
import * as stage4 from '../pipeline/stage4-direct.mjs';
import * as stage5 from '../pipeline/stage5-qa.mjs';
import { StudioClient, episodePaths, loadEpisodeConfig, readJson, writeJson } from '../pipeline/common.mjs';
import { structureGuardMessages } from '../pipeline/structured-errors.mjs';
import { castPalettes } from './providers.mjs';
import { suggestRecipes } from '../pipeline/shot-recipes.mjs';
import { autoFixDirection } from './auto-fix.mjs';
import { fixLayout, groupCFindings, layoutFixHelps } from '../pipeline/layout-fixer.mjs';

const quiet = () => {};

/** stage4/stage5 set process.exitCode on findings (CLI semantics); a long-lived MCP server must not inherit that. */
async function keepExitCode(task) {
  const before = process.exitCode;
  try { return await task(); } finally { process.exitCode = before; }
}

const baseFlags = ({ series, episode, root }) => ({ series, episode, ...(root ? { root } : {}) });
const directionFile = (paths, sceneId) => join(paths.scenesDir, `${sceneId}.json`);

function requireScene(paths, sceneId) {
  const beats = readJson(paths.storyBeats, null);
  if (!beats) throw Error(`Không có story-beats.json trong ${paths.episodeDir}`);
  if (!(beats.scenes ?? []).some(s => s.id === sceneId)) throw Error(`Không có cảnh "${sceneId}" trong story-beats.json (có: ${(beats.scenes ?? []).map(s => s.id).join(', ')})`);
}

export async function sceneBrief({ series, episode, sceneId, root, ignoreReview = false, includeSchema = false, includeRecipes = false }) {
  const paths = episodePaths({ series, episode, root });
  requireScene(paths, sceneId);
  const res = await keepExitCode(() => stage4.main({ flags: { ...baseFlags({ series, episode, root }), brief: sceneId, ...(ignoreReview ? { 'ignore-review': true } : {}), ...(includeRecipes ? { recipes: true } : {}) } }, { log: quiet }));
  const direction = readJson(directionFile(paths, sceneId), null);
  return {
    sceneId,
    directionFile: directionFile(paths, sceneId),
    briefFile: res.file,
    brief: res.markdown,
    directorGuide: res.systemGuide,
    palettes: castPalettes(direction, readJson(sceneInputs(paths, sceneId).castingLock, null)),
    ...(includeRecipes ? { recipeSuggestions: suggestRecipes((readJson(paths.storyBeats, { scenes: [] }).scenes ?? []).find(s => s.id === sceneId)) } : {}),
    currentDirection: direction,
    briefStats: res.briefStats,
    ...(includeSchema ? { outputSchema: res.outputSchema } : {}),
    next: 'Viết direction JSON (chỉ dùng pose/face trong palettes) rồi gọi scene_guard_check với direction đó.',
  };
}

async function runGuard(paths, flags, sceneId) {
  const res = await keepExitCode(() => stage4.main({ flags: { ...flags, scene: sceneId } }, { log: quiet }));
  const r = res?.[0] ?? {};
  return { errors: r.errors ?? [], warnings: r.warnings ?? [], stats: r.stats ?? {}, plan: r.plan ?? null };
}

export async function sceneGuardCheck({ series, episode, sceneId, root, direction, applyAutoFix = true }) {
  const paths = episodePaths({ series, episode, root });
  requireScene(paths, sceneId);
  const file = directionFile(paths, sceneId);
  if (direction !== undefined) {
    if (!direction || typeof direction !== 'object' || Array.isArray(direction)) throw Error('direction phải là object JSON của cảnh');
    if (direction.scene && direction.scene !== sceneId) throw Error(`direction.scene="${direction.scene}" khác sceneId="${sceneId}"`);
    writeJson(file, direction);
  }
  let current = readJson(file, null);
  if (!current) throw Error(`Chưa có ${file}: gửi direction hoặc chạy prepare trước`);
  const flags = baseFlags({ series, episode, root });
  let guard = await runGuard(paths, flags, sceneId);
  let autoFix = null;
  if (guard.errors.length) {
    const auto = autoFixDirection(current, guard.errors);
    if (auto.fixed.length) {
      if (applyAutoFix) {
        writeJson(file, auto.direction);
        const after = await runGuard(paths, flags, sceneId);
        if (after.errors.length < guard.errors.length) {
          autoFix = { applied: true, fixed: auto.fixed, errorsBefore: guard.errors.length, errorsAfter: after.errors.length };
          guard = after; current = auto.direction;
        } else {
          writeJson(file, current);
          autoFix = { applied: false, fixed: auto.fixed, note: 'Sửa tự động không giảm lỗi nên đã hoàn lại' };
        }
      } else autoFix = { applied: false, fixed: auto.fixed, note: 'Gọi lại với applyAutoFix:true để áp' };
    }
  }
  // group-C staging: deterministic fixer (never hides anyone), kept only if it removes C findings
  let layoutFix = null;
  if (groupCFindings([...guard.errors, ...guard.warnings]).length) {
    const lf = fixLayout(current);
    if (lf.fixed.length) {
      if (applyAutoFix) {
        writeJson(file, lf.direction);
        const after = await runGuard(paths, flags, sceneId);
        if (layoutFixHelps(guard, after)) { layoutFix = { applied: true, fixed: lf.fixed }; guard = after; current = lf.direction; }
        else { writeJson(file, current); layoutFix = { applied: false, fixed: lf.fixed, note: 'Không giảm lỗi nhóm C nên đã hoàn lại' }; }
      } else layoutFix = { applied: false, fixed: lf.fixed, note: 'Gọi lại với applyAutoFix:true để áp' };
    }
  }
  const passed = guard.errors.length === 0;
  return {
    sceneId,
    passed,
    errors: structureGuardMessages(guard.errors),
    warnings: guard.warnings,
    stats: guard.stats,
    autoFix,
    layoutFix,
    directionFile: file,
    ...(autoFix?.applied || layoutFix?.applied ? { direction: current } : {}),
    ...(passed ? { plan: guard.plan } : {}),
    next: passed
      ? 'Đạt guard. Cho người duyệt xem trước nếu cần, rồi scene_plan_apply với plan này, sau đó scene_review_packet.'
      : 'Sửa đúng các lỗi ở trên (giữ nguyên phần đã đạt) rồi gọi lại scene_guard_check.',
  };
}

export async function sceneReviewPacket({ series, episode, sceneId, root, boundProjectId, studioBase, sessionCookie, fetchImpl, maxImages = 12 }) {
  const paths = episodePaths({ series, episode, root });
  requireScene(paths, sceneId);
  const config = loadEpisodeConfig(paths);
  if (config.projectId && boundProjectId && config.projectId !== boundProjectId) {
    throw Error(`pipeline.json của ${series}/${episode} trỏ tới project ${config.projectId}, khác project MCP đang gắn (${boundProjectId})`);
  }
  const client = new StudioClient({ base: studioBase, cookie: sessionCookie, ...(fetchImpl ? { fetchImpl } : {}) });
  const rows = await keepExitCode(() => stage5.main({ flags: { ...baseFlags({ series, episode, root }), project: boundProjectId ?? config.projectId, scene: sceneId, 'every-cut': true } }, { client, log: quiet }));
  const row = rows?.[0];
  if (!row) throw Error(`Không chụp được cảnh ${sceneId}`);
  if (row.error) throw Error(`Chụp ${sceneId} lỗi: ${row.error}`);
  const packet = readJson(join(paths.scenesDir, `${sceneId}.review-packet.json`));
  const { loadBoardImages } = await import('./orchestrator.mjs');
  const images = await loadBoardImages(paths, packet, { maxCuts: maxImages });
  return {
    packet: {
      sceneId: packet.sceneId,
      documentRevision: packet.documentRevision,
      checklist: packet.checklist,
      rubric: packet.rubric,
      pixelFindings: packet.pixelFindings,
      warnings: packet.warnings,
      cuts: packet.cuts,
      storyActions: (await import('./ide-workflow.mjs')).storyActions(paths, sceneId),
      packetFile: join(paths.scenesDir, `${sceneId}.review-packet.json`),
    },
    images,
    next: 'Soi từng ảnh theo checklist và rubric, ghi lỗi theo cutId. Với mỗi storyActions ghi storyCoverage {actionId, cutId hoặc null, how}. Việc duyệt cảnh là của người xem; đạo diễn không tự chấm pass cho cảnh của mình (A4).',
  };
}

/** RFC 7386 JSON merge patch: objects merge key by key, null deletes a key, anything else replaces. */
export function mergePatch(target, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return structuredClone(patch);
  const out = target !== null && typeof target === 'object' && !Array.isArray(target) ? structuredClone(target) : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = mergePatch(out[k], v);
  }
  return out;
}

/** "b2.1" → beat ref b2, cut index 0. */
function parseCutRef(cut) {
  const m = /^([A-Za-z0-9_-]+)\.([1-9][0-9]*)$/.exec(String(cut ?? ''));
  if (!m) throw Error(`cut "${cut}" cần dạng <beat ref>.<số thứ tự cut từ 1>, vd b2.1`);
  return { ref: m[1], index: Number(m[2]) - 1 };
}

/**
 * preview_patch (Director Harness V2): change ONE cut of the saved direction with a JSON merge patch, guard the scene
 * and keep the patch only when it adds no new guard error; otherwise the file is restored byte for byte. Other cuts
 * are never touched, so what already passed stays as it was. No Studio write, no render.
 */
export async function sceneCutPatch({ series, episode, sceneId, root, cut, patch, dryRun = false }) {
  const paths = episodePaths({ series, episode, root });
  requireScene(paths, sceneId);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw Error('patch phải là object JSON merge patch của cut');
  const file = directionFile(paths, sceneId);
  const original = readJson(file, null);
  if (!original) throw Error(`Chưa có ${file}: chạy scene_guard_check với direction trước`);
  const { ref, index } = parseCutRef(cut);
  const beat = (original.beats ?? []).find(b => (b.ref ?? b.id) === ref);
  if (!beat) throw Error(`Không có beat "${ref}" trong ${sceneId} (có: ${(original.beats ?? []).map(b => b.ref ?? b.id).join(', ')})`);
  if (!Array.isArray(beat.cuts)) throw Error(`beat ${ref} dùng recipe, không có cuts để vá — đổi recipe bằng scene_guard_check`);
  if (!beat.cuts[index]) throw Error(`beat ${ref} chỉ có ${beat.cuts.length} cut`);
  const flags = baseFlags({ series, episode, root });
  const before = await runGuard(paths, flags, sceneId);
  const patched = structuredClone(original);
  const target = patched.beats.find(b => (b.ref ?? b.id) === ref);
  target.cuts[index] = mergePatch(target.cuts[index], patch);
  writeJson(file, patched);
  let after;
  try { after = await runGuard(paths, flags, sceneId); }
  catch (error) { writeJson(file, original); throw error; }
  const had = new Set(before.errors), has = new Set(after.errors);
  const newErrors = after.errors.filter(e => !had.has(e)), fixedErrors = before.errors.filter(e => !has.has(e));
  const kept = !dryRun && newErrors.length === 0;
  if (!kept) writeJson(file, original);
  const label = `beat ${ref}[${index}]`;
  return {
    sceneId, cut, kept, dryRun,
    errorsBefore: before.errors.length, errorsAfter: after.errors.length,
    fixedErrors: structureGuardMessages(fixedErrors),
    newErrors: structureGuardMessages(newErrors),
    cutErrors: structureGuardMessages(after.errors.filter(e => e.includes(label) || e.includes(`${ref}.${index + 1}`))),
    cutAfter: target.cuts[index],
    ...(kept && after.errors.length === 0 ? { plan: after.plan } : {}),
    next: kept
      ? (after.errors.length ? 'Đã giữ bản vá. Vá tiếp các lỗi còn lại bằng scene_cut_patch.' : 'Cảnh đạt guard: xem thử cut bằng scene_plan_preview (onlyCut) rồi scene_plan_apply.')
      : (dryRun ? 'Chạy thử, file không đổi. Gọi lại không có dryRun để giữ.' : 'Bản vá thêm lỗi mới nên đã hoàn lại file như cũ. Sửa lại patch theo newErrors.'),
  };
}

/**
 * Director Agent V3 renderer for one cut: apply a direction to Studio, capture that cut's middle frame (and its timed
 * effect, if any) at QA scale, and return the JPEG bytes. Used for the current cut and every option alike, so the
 * board compares like with like. The caller restores the saved direction and re-applies it when it is done.
 */
export function studioCutRenderer({ series, episode, sceneId, root, projectId, client }) {
  const paths = episodePaths({ series, episode, root });
  const render = async (direction, cut) => {
    writeJson(directionFile(paths, sceneId), direction);
    const res = await keepExitCode(() => stage4.main({ flags: { ...baseFlags({ series, episode, root }), apply: true, scene: sceneId, project: projectId } }, { client, log: quiet }));
    const r = res?.[0] ?? {};
    if (r.errors?.length && !r.documentRevision && !r.applied) throw Error(`apply phương án lỗi: ${r.errors.slice(0, 3).join('; ')}`);
    const project = await client.project(projectId);
    const scene = (project.scenes ?? []).find(s => s.id === sceneId || s.id.endsWith('-' + sceneId));
    if (!scene) throw Error(`Không thấy cảnh ${sceneId} trên Studio sau apply`);
    const { ref, index } = parseCutRef(cut);
    const shots = scene.shots ?? [];
    const shot = shots.find(s => s.label === cut) ?? (index === 0 ? shots.find(s => s.label === ref) : null);
    if (!shot) throw Error(`Không thấy shot ${cut} trong cảnh đã apply (có: ${shots.map(s => s.label).join(', ')})`);
    const mid = Math.floor((shot.from + shot.to - 1) / 2);
    const peek = new Set(stage5.FX_PEEK_KINDS);
    const fx = (scene.effects ?? []).find(e => peek.has(e.kind) && e.from >= shot.from && e.from < shot.to);
    const frames = [mid];
    if (fx) { const f = Math.min(shot.to - 1, fx.from + 4); if (Math.abs(f - mid) >= 6) frames.push(f); }
    const capture = await client.previewEvidence(projectId, { sceneId: scene.id, documentRevision: scene.document?.revision ?? 0, frames: frames.sort((a, b) => a - b), scale: stage5.QA_CAPTURE_SCALE, format: 'jpeg' });
    return capture.images;
  };
  render.restore = async direction => {
    writeJson(directionFile(paths, sceneId), direction);
    await keepExitCode(() => stage4.main({ flags: { ...baseFlags({ series, episode, root }), apply: true, scene: sceneId, project: projectId } }, { client, log: quiet }));
  };
  return render;
}

/**
 * scene_cut_options (Director Agent V3): try 2–3 different ways to shoot ONE weak cut. Each option is guarded first
 * (dry run, nothing kept); those that add a guard error are dropped with their errors. The current cut and the
 * surviving options are rendered through the same renderer and laid side by side under shuffled letters. The saved
 * direction (and Studio, via a re-apply) are left exactly as they were; nothing is chosen until scene_cut_choose.
 */
export async function sceneCutOptions({ series, episode, sceneId, root, cut, why, options, boundProjectId, studioBase, sessionCookie, fetchImpl, client, render, rand }) {
  const { explorationState, newOptionsLog, readOptionsLog, shuffleLabels, validateOptionsRequest, writeOptionsLog, composeOptionsBoard } = await import('./option-search.mjs');
  const paths = episodePaths({ series, episode, root });
  requireScene(paths, sceneId);
  const original = readJson(directionFile(paths, sceneId), null);
  if (!original) throw Error(`Chưa có scenes/${sceneId}.json`);
  parseCutRef(cut);
  const { directionCuts } = await import('./option-search.mjs');
  const log = readOptionsLog(paths, sceneId) ?? newOptionsLog(sceneId, directionCuts(original).length);
  if (explorationState(log).status === 'done') return { done: true, message: `Đã thử đủ ${log.budget} cut yếu cho ${sceneId}.`, next: 'scene_next_step' };
  const errors = validateOptionsRequest({ cut, why, options, log });
  if (errors.length) return { rendered: false, errors };
  const checked = [];
  for (const o of options) {
    const dry = await sceneCutPatch({ series, episode, sceneId, root, cut, patch: o.patch, dryRun: true });
    checked.push({ ...o, newErrors: dry.newErrors });
  }
  const viable = checked.filter(o => !o.newErrors.length);
  const rejected = checked.filter(o => o.newErrors.length).map(o => ({ idea: o.idea, newErrors: o.newErrors.slice(0, 4) }));
  if (!viable.length) return { rendered: false, rejected, next: 'mọi phương án đều thêm lỗi guard — sửa patch theo newErrors rồi gọi lại' };
  if (!render) {
    const projectId = boundProjectId ?? loadEpisodeConfig(paths).projectId;
    if (!projectId) throw Error('Thiếu projectId để chụp phương án');
    client ??= new StudioClient({ base: studioBase, cookie: sessionCookie, ...(fetchImpl ? { fetchImpl } : {}) });
    render = studioCutRenderer({ series, episode, sceneId, root, projectId, client });
  }
  const { ref, index } = parseCutRef(cut);
  // the current cut is rendered last, so Studio ends on the saved direction without an extra apply
  const variants = [...viable, { idea: 'bản hiện tại', axis: null, patch: null }];
  const shots = [];
  const started = Date.now();
  let endedOnOriginal = false;
  try {
    for (const v of variants) {
      const direction = structuredClone(original);
      if (v.patch) { const beat = direction.beats.find(b => (b.ref ?? b.id) === ref); beat.cuts[index] = mergePatch(beat.cuts[index], v.patch); }
      shots.push(await render(direction, cut));
      endedOnOriginal = !v.patch;
    }
  } finally {
    writeJson(directionFile(paths, sceneId), original);
    if (!endedOnOriginal && render.restore) await render.restore(original).catch(() => null);
  }
  const labels = shuffleLabels(variants.length, rand);
  const columns = Object.entries(labels).map(([letter, i]) => ({ letter, frames: shots[i] }));
  const round = log.rounds.length + 1;
  const boardFile = join(paths.episodeDir, 'boards', `${sceneId}-options-${cut}-r${round}.jpg`);
  const { mkdirSync, writeFileSync } = await import('node:fs');
  mkdirSync(join(paths.episodeDir, 'boards'), { recursive: true });
  const board = await composeOptionsBoard(columns, { title: `${sceneId} ${cut} — ${variants.length} phương án, một trong số đó là bản hiện tại` });
  writeFileSync(boardFile, board);
  log.pending = { cut, why, round, board: boardFile, renderMs: Date.now() - started, labels: Object.fromEntries(Object.entries(labels).map(([l, i]) => [l, { idea: variants[i].idea, axis: variants[i].axis, patch: variants[i].patch }])), rejected };
  writeOptionsLog(paths, sceneId, log);
  return {
    rendered: true, cut, board: boardFile, letters: Object.keys(labels), rejected,
    image: board.toString('base64'),
    next: `Xem bảng: mỗi chữ là một cách quay ${cut}, một trong số đó là bản hiện tại. Tả điều bạn thấy ở từng chữ (kể chuyện, hành động, chiều sâu, ai che ai, mặt có rõ không), rồi scene_cut_choose giữ chữ kể tốt nhất. Giữ bản hiện tại cũng là một lựa chọn đúng.`,
  };
}

/** scene_cut_choose: keep the chosen letter. A new option is written with scene_cut_patch (guarded); the current cut stays as is. */
export async function sceneCutChoose({ series, episode, sceneId, root, label, observations, reason }) {
  const { explorationState, readOptionsLog, validateChoice, writeOptionsLog } = await import('./option-search.mjs');
  const paths = episodePaths({ series, episode, root });
  const log = readOptionsLog(paths, sceneId);
  const errors = validateChoice({ pending: log?.pending, label, observations, reason });
  if (errors.length) return { kept: false, errors };
  const pending = log.pending, picked = pending.labels[label];
  let patchResult = null;
  if (picked.patch) {
    patchResult = await sceneCutPatch({ series, episode, sceneId, root, cut: pending.cut, patch: picked.patch });
    if (!patchResult.kept) return { kept: false, errors: ['phương án này giờ thêm lỗi guard (direction đã đổi?)'], newErrors: patchResult.newErrors };
  }
  const originalLetter = Object.entries(pending.labels).find(([, v]) => !v.patch)?.[0];
  log.rounds.push({ cut: pending.cut, why: pending.why, round: pending.round, board: pending.board, renderMs: pending.renderMs, options: pending.labels, rejected: pending.rejected, label, chosen: picked.patch ? 'option' : 'original', originalLetter, observations, reason, at: new Date().toISOString() });
  log.pending = null;
  const state = explorationState(log);
  if (state.status === 'done') log.status = 'done';
  writeOptionsLog(paths, sceneId, log);
  return {
    kept: true, cut: pending.cut, chosen: picked.patch ? `phương án mới: ${picked.idea}` : 'giữ bản hiện tại', originalWas: originalLetter,
    explored: state.explored, budget: state.budget,
    next: state.status === 'done' ? 'scene_next_step (apply bản đã chọn, chụp lại, tự soi lại rồi đưa người duyệt)' : `chọn cut yếu tiếp theo (${state.explored}/${state.budget}) và gọi scene_cut_options`,
  };
}
