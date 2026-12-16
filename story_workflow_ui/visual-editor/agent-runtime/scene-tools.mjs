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
  const rows = await keepExitCode(() => stage5.main({ flags: { ...baseFlags({ series, episode, root }), project: boundProjectId ?? config.projectId, scene: sceneId, 'no-shim': true, 'every-cut': true } }, { client, log: quiet }));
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
