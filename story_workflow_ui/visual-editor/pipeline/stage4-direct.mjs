// Stage 4 — Per-Scene Visual Direction.
//   node visual-editor/pipeline/stage4-direct.mjs --series=<s> --episode=<e> --scene=S03 --prepare [--title="…"] [--speed=1.25]
//   node visual-editor/pipeline/stage4-direct.mjs --series=<s> --episode=<e> --storyboard[=S03]      scaffold Chặng 3.5 Silent Storyboard
//   node visual-editor/pipeline/stage4-direct.mjs --series=<s> --episode=<e> --check-storyboard[=S03] validate Chặng 3.5 Silent Storyboard
//   node visual-editor/pipeline/stage4-direct.mjs --series=<s> --episode=<e> --init=S03           scaffold scenes/S03.json
//   node visual-editor/pipeline/stage4-direct.mjs --series=<s> --episode=<e> [--scene=S03]         compose + Auto-Guard (no network)
//   node ... --brief=S03                                                                            scenes/S03.brief.md for ONE director agent
//   node ... --world                                                                                episode continuity report W1–W5 (read-only); --no-world skips it in brief/guard
//   node ... --stage-ir --scene=S03                                                                  save the compiled stage as JSON (no render)
//   node ... --draft-review [--scene=S03]                                                           score the compiled draft on every camera key (no render); blocks apply
//   node ... --tier1 [--scene=S03] [--frames=15,60,120]                                            fast preview board (Studio, no SQLite write)
//   node ... --apply --scene=S03 [--project=<id>] [--force-resync]                                 POST /api/scene-plans/apply
// A scene file holds ONLY the direction (cuts, camera, acting, fx). Quotes, cast and timing are merged in from
// story-beats.json, casting-lock.json and timing-lock.json, so a visual edit never touches text, casting or TTS.

import { matchSceneProps, scenePropsFor } from './scene-props.mjs';
import { existsSync } from 'node:fs';
import { requireApprovedBeats } from './stage1-beats.mjs';
import { readJson, loadEpisodeConfig, loadSeriesBible, episodePaths, fail, writeJson, rel, StudioClient, writeText, writeBytes, runCli } from './common.mjs';
import { expandBeatCuts } from '../scene-plan.mjs';
import { arcEntryFor, scaffoldEpisodeArc, validateEpisodeArc } from './episode-arc.mjs';
import { countMentions } from './stage2-casting.mjs';
import { retrieveSceneContext, expandRagQuery } from '../memory/knowledge-rag.mjs';
import { resolve, join } from 'node:path';
import { selectScene, sceneInputs, timingReady } from './scene-scope.mjs';
import { storyboardPath, scaffoldStoryboard, validateStoryboard } from './storyboard.mjs';
import { main as runStage3 } from './stage3-timing.mjs';
import { loadSemanticRegistry } from '../semantic-catalog.mjs';
import { renderBrief, previousSceneLocation, renderDirectorGuide } from './director-brief.mjs';
import { previousSceneResources } from './direction-rules.mjs';
import { scaffoldDirection, composePlan } from './direction-plan.mjs';
import { episodeContinuity, readDirection, worldStateBefore, guardScene, worldContinuityCheck, guardDirection } from './direction-guard.mjs';
import { resolveEmbedder } from '../memory/embedder.mjs';
import { resolveSceneResources, withArchiveMeta, resourceProposals } from './resource-resolver.mjs';
import { renderSetLayoutSection, setTimelineBefore, setContinuityCheck } from './set-continuity.mjs';
import { readLessons, recordGuardRound } from '../memory/lessons.mjs';
import { readDecisions } from './resource-gate.mjs';
import { budgetBrief, estimateTokens } from './brief-budget.mjs';
import { appendMetric, extractRuleCodes } from './metrics.mjs';
import { directorOutputSchema } from '../agent-runtime/output-schemas.mjs';
import { draftReview } from './draft-review.mjs';
import { probeDocument, DEFAULT_MEDIA } from './layout-probe.mjs';
import { contactSheet } from './board.mjs';
import { directionSha } from '../agent-runtime/events.mjs';
import { pathToFileURL } from 'node:url';
export { estimateTokens, splitBriefSections, BRIEF_TRIM_ORDER, budgetBrief } from './brief-budget.mjs';
export { matchSceneProps, scenePropsFor };
export { MAX_CUT_FRAMES, LONG_CUT_FRAMES, MAX_AUTHORING_OPS, OPS_WARN, STILL_RATIO_MIN, STILL_MIN_CUTS, MIN_CUT_SEC, MAX_CUT_SEC, MIN_INTENT_CHARS, INTENT_PLACEHOLDER, sceneCastFor, previousSceneResources, resolveSpeakerAlias, recommendCuts } from './direction-rules.mjs';
export { scaffoldDirection, namespacedPlanId, composePlan } from './direction-plan.mjs';
export { cutHasScreenMotion, stillSceneWarning, propOverFeetWarnings, estimateAuthoringOps } from './direction-motion.mjs';
export { formatPlanError, readDirection, worldStateBefore, worldContinuityCheck, episodeContinuity, guardScene, guardDirection } from './direction-guard.mjs';
export { sceneLocations, previousSceneLocation, renderScenePropHints, renderDirectorGuide, renderHardLimits, renderBrief } from './director-brief.mjs';


import { listSceneFiles } from './direction-rules.mjs';
export { listSceneFiles };

function loadContext(paths, flags) {
  const storyBeats = requireApprovedBeats(paths, { allowUnapproved: Boolean(flags['allow-unapproved']) });
  return { storyBeats, castingLock: readJson(paths.castingLock), timingLock: readJson(paths.timingLock), config: loadEpisodeConfig(paths), seriesBible: loadSeriesBible(paths) };
}

/** Frames for a Tier-1 board: the middle of every cut (max 8, evenly thinned). */
export function tier1Frames(plan, timingLock, max = 8) {
  let cursor = 0; const mids = [];
  for (const beat of plan.beats) {
    const frames = timingLock.beats[beat.id].frames;
    for (const cut of expandBeatCuts({ ...beat, frames })) { mids.push(cursor + Math.floor(cut.frames / 2)); cursor += cut.frames; }
  }
  if (mids.length <= max) return mids;
  return Array.from({ length: max }, (_, i) => mids[Math.round(i * (mids.length - 1) / (max - 1))]);
}

const safeRetrieveRag = (paths, { series, episode, sceneStory, direction, castingLock, seriesBible, episodeArc, queryVector = null }) => {
  if (!existsSync(paths.seriesMemory) || !sceneStory) return null;
  try {
    const arcEntry = arcEntryFor(sceneStory.id, episodeArc);
    const sceneText = [
      (sceneStory.beats ?? []).map(b => b.quote).join(' '),
      arcEntry ? `${arcEntry.role} ${arcEntry.note ?? ''}` : '',
    ].filter(Boolean).join(' ');
    const cast = [...new Set([...(direction?.cast ?? []), ...Object.keys(castingLock?.cast ?? {}).filter(a => {
      const e = castingLock.cast[a];
      return countMentions(sceneText, [e.name, ...(e.names ?? []), a].filter(Boolean)) > 0;
    })])];
    return retrieveSceneContext(paths.seriesMemory, {
      series,
      episode,
      sceneText,
      cast,
      location: direction?.location ?? '',
      expansions: expandRagQuery({ sceneText, cast, castingLock, location: direction?.location ?? '' }),
      queryVector,
      excludePresets: seriesBible?.forbiddenSfx ?? [],
      audioPolicy: seriesBible?.audioPolicy ?? null,
    });
  } catch {
    return null;
  }
};

export async function main({ flags }, { client, prepareAudio, log = console.log, archive = null, candidate } = {}) {
  const base = episodePaths({ series: flags.series, episode: flags.episode, root: flags.root ? resolve(flags.root) : undefined });
  const story = requireApprovedBeats(base, { allowUnapproved: Boolean(flags['allow-unapproved']) });
  if (flags['apply-all']) fail('Chỉ áp dụng một cảnh mỗi lượt. Dùng --scene=<id> --apply.');
  const ids = [flags.scene, flags.brief, flags.init, flags.storyboard, flags['check-storyboard']].filter(v => typeof v === 'string');
  if (new Set(ids).size > 1) fail('Các cờ phải cùng trỏ đến một cảnh.');
  const requested = ids[0];
  const sceneId = flags.arc || flags['check-arc'] || flags.world ? null
    : selectScene(base, story, requested).id;
  const paths = sceneId ? sceneInputs(base, sceneId) : base;
  if (flags.arc) {
    const storyBeats = requireApprovedBeats(paths, { allowUnapproved: Boolean(flags['allow-unapproved']) });
    if (existsSync(paths.episodeArc) && !flags.force) fail(`${paths.episodeArc} đã tồn tại (thêm --force để ghi đè)`);
    const arc = scaffoldEpisodeArc({ storyBeats });
    writeJson(paths.episodeArc, arc);
    log(`✓ Đã tạo đường cong cảm xúc ${arc.scenes.length} cảnh → ${paths.episodeArc}`);
    return arc;
  }
  if (flags['check-arc']) {
    const storyBeats = requireApprovedBeats(paths, { allowUnapproved: Boolean(flags['allow-unapproved']) });
    const arc = readJson(paths.episodeArc);
    const res = validateEpisodeArc(arc, storyBeats);
    log(`${res.ok ? '✓' : '✗'} episode-arc: ${res.errors.length} lỗi`);
    for (const e of res.errors) log(`  ✗ ${e}`);
    if (!res.ok) process.exitCode = 1;
    return res;
  }
  if (flags.storyboard) {
    const storyBeats = requireApprovedBeats(paths, { allowUnapproved: Boolean(flags['allow-unapproved']) });
    const targets = [selectScene(base, storyBeats, sceneId)];
    const written = [];
    for (const scene of targets) {
      const file = storyboardPath(paths, scene.id);
      if (existsSync(file) && !flags.force) {
        if (typeof flags.storyboard === 'string') fail(`${file} đã tồn tại (thêm --force để ghi đè)`);
        continue;
      }
      writeJson(file, scaffoldStoryboard({ storyBeats, sceneId: scene.id, castingLock: readJson(paths.castingLock, null), seriesBible: loadSeriesBible(paths) }));
      written.push(file);
    }
    log(`✓ Đã tạo ${written.length} file storyboard (Chặng 3.5)${written.length ? `: ${written.map(f => rel(paths.episodeDir, f)).join(', ')}` : ' (tất cả đã tồn tại)'}`);
    return { written };
  }
  if (flags['check-storyboard']) {
    const storyBeats = requireApprovedBeats(paths, { allowUnapproved: Boolean(flags['allow-unapproved']) });
    const targets = [selectScene(base, storyBeats, sceneId)];
    const results = [];
    for (const scene of targets) {
      const file = storyboardPath(paths, scene.id);
      const sb = readJson(file, null);
      const res = sb ? validateStoryboard(sb, scene) : { ok: false, errors: [`[B8] thiếu ${rel(paths.episodeDir, file)}`], warnings: [] };
      results.push({ scene: scene.id, file, ...res });
      log(`${res.ok ? '✓' : '✗'} storyboard ${scene.id}: ${res.errors.length} lỗi`);
      for (const e of res.errors) log(`  ✗ ${e}`);
    }
    if (results.some(r => !r.ok)) process.exitCode = 1;
    return results;
  }
  if (flags.prepare) {
    const scene = selectScene(base, story, sceneId);
    const storyBeats = story;
    const castingLock = readJson(paths.castingLock), cfgBefore = loadEpisodeConfig(paths), seriesBible = loadSeriesBible(paths);
    if (!timingReady(paths, scene) || flags.force) {
      await runStage3({ flags: { ...flags, scene: sceneId, speed: flags.speed ?? String(cfgBefore.speed ?? 1.25) } }, { prepareAudio, log });
    }
    const timingLock = readJson(sceneInputs(base, sceneId).timingLock);
    let cfg = readJson(paths.config, {});
    if (!cfg.projectId) {
      client ??= new StudioClient({ base: flags.studio });
      const created = await client.json('/api/projects', { method: 'POST', body: { title: flags.title ?? `${flags.series} · ${flags.episode}` } });
      cfg = { ...cfg, projectId: created.id, mode: cfg.mode ?? 'draft' };
      writeJson(paths.config, cfg);
    }
    const registry = loadSemanticRegistry(), fps = timingLock.fps ?? 30;
    const episodeArc = readJson(paths.episodeArc, null);
    const sFile = join(paths.scenesDir, `${scene.id}.json`);
    const existing = readJson(sFile, undefined);
    const storyboard = readJson(storyboardPath(paths, scene.id), null);
    const reviewReport = readJson(join(paths.scenesDir, `${scene.id}.review.json`), null);
    const ragContext = safeRetrieveRag(paths, { series: flags.series, episode: flags.episode, sceneStory: scene, direction: existing, castingLock, seriesBible, episodeArc });
    writeText(join(paths.scenesDir, `${scene.id}.brief.md`), renderBrief({ sceneId: scene.id, episode: flags.episode, series: flags.series, storyBeats, castingLock, timingLock, registry, direction: existing, seriesBible, storyboard, episodeArc, reviewReport, ragContext, previousLocation: previousSceneLocation(paths, scene.id), previousCast: previousSceneResources(paths, scene.id).cast, previousProps: previousSceneResources(paths, scene.id).props, previousExample: previousSceneResources(paths, scene.id).example, fps }));
    if (!existing || flags.force) {
      writeJson(sFile, scaffoldDirection({ storyBeats, sceneId: scene.id, planId: `${flags.episode.toUpperCase()}-${scene.id}`, castingLock, timingLock, seriesBible, previousCast: previousSceneResources(paths, scene.id).cast, previousLocation: previousSceneLocation(paths, scene.id), fps }));
    }
    log(`✓ Đã chuẩn bị ${scene.id} · projectId=${cfg.projectId} · ${rel(paths.episodeDir, sFile)}`);
    return { projectId: cfg.projectId, scenes: [scene.id] };
  }
  if (flags.init) {
    const storyBeats = requireApprovedBeats(paths, { allowUnapproved: Boolean(flags['allow-unapproved']) });
    const castingLock = readJson(paths.castingLock, { cast: {} }), seriesBible = loadSeriesBible(paths);
    const file = join(paths.scenesDir, `${flags.init}.json`);
    if (existsSync(file) && !flags.force) fail(`${file} đã tồn tại (thêm --force để ghi đè)`);
    const timingLock = readJson(paths.timingLock, undefined);
    writeJson(file, scaffoldDirection({ storyBeats, sceneId: flags.init, planId: `${flags.episode.toUpperCase()}-${flags.init}`, castAliases: [], castingLock, timingLock, seriesBible, previousCast: previousSceneResources(paths, flags.init).cast, previousLocation: previousSceneLocation(paths, flags.init), fps: timingLock?.fps ?? 30 }));
    log(`✓ ${file}${timingLock ? '\n  (đã chia sẵn slot cut theo thời lượng thực từ timing-lock)' : ''}\nĐiền "_intent" cho từng cut, sửa location/cast/actors rồi chạy lại stage4 (không cờ) để kiểm tra Auto-Guard.`);
    return;
  }
  if (flags.world) {
    const ctx = { storyBeats: story, castingLock: readJson(paths.castingLock, {}) };
    const res = episodeContinuity(paths, { storyBeats: ctx.storyBeats, castingLock: ctx.castingLock, series: flags.series, episode: flags.episode });
    log(`World State ${flags.series}/${flags.episode}: ${res.transitions.length} chuyển cảnh · ${res.totalErrors} lỗi · ${res.totalWarnings} cảnh báo`);
    for (const t of res.transitions) for (const m of [...t.errors.map(e => '✗ ' + e), ...t.warnings.map(w => '⚠ ' + w)]) log(`  ${t.fromScene}→${t.toScene} ${m}`);
    if (res.totalErrors) process.exitCode = 1;
    return res;
  }
  if (flags.brief) {
    const ctx = loadContext(paths, flags), sceneId = String(flags.brief), file = join(paths.scenesDir, `${sceneId}.brief.md`);
    const direction = readDirection(paths, sceneId, { castingLock: ctx.castingLock, storyBeats: ctx.storyBeats }, undefined);
    const storyboard = readJson(storyboardPath(paths, sceneId), null);
    const episodeArc = readJson(paths.episodeArc, null);
    const reviewReport = flags['ignore-review'] ? null : readJson(join(paths.scenesDir, `${sceneId}.review.json`), null);
    const sceneStory = ctx.storyBeats.scenes.find(s => s.id === sceneId);
    const embedder = resolveEmbedder(flags.embed);
    const queryVector = embedder && sceneStory ? (await embedder.embed([(sceneStory.beats ?? []).map(b => b.quote).join(' ')]))[0] : null;
    const ragContext = safeRetrieveRag(paths, { series: flags.series, episode: flags.episode, sceneStory, direction, castingLock: ctx.castingLock, seriesBible: ctx.seriesBible, episodeArc, queryVector });
    const worldState = flags['no-world'] ? null : worldStateBefore(paths, { storyBeats: ctx.storyBeats, castingLock: ctx.castingLock, sceneId, series: flags.series, episode: flags.episode });
    const includeRecipes = Boolean(flags.recipes);
    // story → resources per beat (casting lock, stand-ins, library, PSD archive); archive is optional and read-only
    const resources = sceneStory ? resolveSceneResources({ beats: sceneStory.beats, castingLock: ctx.castingLock, seriesBible: ctx.seriesBible, archive: flags['no-archive'] ? null : withArchiveMeta(archive) }) : [];
    const setLocs = [...new Set((direction?.beats ?? []).flatMap(b => [b.location ?? direction.location, ...(b.cuts ?? []).map(c => c.location ?? b.location ?? direction.location)]).filter(l => l && !String(l).startsWith('<')).map(l => typeof l === 'string' ? l : JSON.stringify(l)))];
    if (!setLocs.length) { const prevLoc = previousSceneLocation(paths, sceneId); if (prevLoc) setLocs.push(prevLoc); }
    const setLayout = renderSetLayoutSection(setTimelineBefore(paths.seriesDir, flags.episode, sceneId), setLocs);
    const md = renderBrief({ sceneId, episode: flags.episode, series: flags.series, storyBeats: ctx.storyBeats, castingLock: ctx.castingLock, timingLock: ctx.timingLock, registry: loadSemanticRegistry(), direction, seriesBible: ctx.seriesBible, storyboard, episodeArc, reviewReport, ragContext, worldState, setLayout, lessons: readLessons(paths), previousLocation: previousSceneLocation(paths, sceneId), previousCast: previousSceneResources(paths, sceneId).cast, previousProps: previousSceneResources(paths, sceneId).props, previousExample: previousSceneResources(paths, sceneId).example, fps: ctx.timingLock.fps ?? 30, includeRecipes, resources, resourceDecisions: readDecisions(paths, sceneId) });
    writeText(file, md);
    const dynamic = budgetBrief(renderBrief({ sceneId, episode: flags.episode, series: flags.series, storyBeats: ctx.storyBeats, castingLock: ctx.castingLock, timingLock: ctx.timingLock, registry: loadSemanticRegistry(), direction, seriesBible: ctx.seriesBible, storyboard, episodeArc, reviewReport, ragContext, worldState, setLayout, lessons: readLessons(paths), previousLocation: previousSceneLocation(paths, sceneId), previousCast: previousSceneResources(paths, sceneId).cast, previousProps: previousSceneResources(paths, sceneId).props, previousExample: previousSceneResources(paths, sceneId).example, fps: ctx.timingLock.fps ?? 30, omitGuide: true, includeRecipes, resources, resourceDecisions: readDecisions(paths, sceneId) }), { maxTokens: Number(flags['brief-tokens'] ?? 10000) });
    const systemGuide = renderDirectorGuide({ includeRecipes }).join('\n');
    appendMetric(paths, { event: 'stage4_brief', series: flags.series, episode: flags.episode, scene: sceneId, briefTokens: dynamic.stats.tokens, guideTokens: estimateTokens(systemGuide), trimmed: dynamic.stats.trimmed, sections: Object.fromEntries(Object.entries(dynamic.stats.sections).map(([k, v]) => [k, v.tokens])) });
    log(`✓ Hồ sơ đạo diễn ${sceneId}: ${md.split('\n').length} dòng → ${file} (phần động ~${dynamic.stats.tokens} token${dynamic.stats.trimmed.length ? `, đã lược: ${dynamic.stats.trimmed.join(', ')}` : ''})`);
    // per-scene response schema for structured outputs (ontology enums + casting aliases + this scene's beat refs)
    const outputSchema = directorOutputSchema({ sceneId, storyBeats: ctx.storyBeats, castingLock: ctx.castingLock });
    return { file, markdown: md, dynamicMarkdown: dynamic.markdown, systemGuide, briefStats: dynamic.stats, outputSchema, resources, resourceProposals: resourceProposals(resources) };
  }
  const ctx = loadContext(paths, flags);
  const wanted = [sceneId + '.json'];
  if (!wanted.length) fail(`Chưa có file cảnh nào trong ${paths.scenesDir}. Dùng --init=<sceneId>.`);
  const results = [];
  for (const file of wanted) {
    const sceneKey = file.replace(/\.json$/, '');
    const prevState = flags['no-world'] ? null : worldStateBefore(paths, { storyBeats: ctx.storyBeats, castingLock: ctx.castingLock, sceneId: sceneKey, series: flags.series, episode: flags.episode });
    const direction = readDirection(paths, sceneKey, { castingLock: ctx.castingLock, storyBeats: ctx.storyBeats, prevState, candidate });
    const recipeErrors = direction?._recipes?.errors ?? [];
    const { plan, errors: composeErrors, warnings: composeWarnings = [], rawMarks, sceneStory } = composePlan({ direction, ...ctx, paths });
    const sbFile = storyboardPath(paths, direction.scene);
    const sb = existsSync(sbFile) ? readJson(sbFile, null) : null;
    const guard = plan ? guardScene({ plan, timingLock: ctx.timingLock, castingLock: ctx.castingLock, seriesBible: ctx.seriesBible, rawMarks, storyboard: sb }) : { errors: [], warnings: [], stats: {} };
    const sbErrors = [], sbWarnings = [];
    if (existsSync(sbFile)) {
      const sbRes = validateStoryboard(sb, sceneStory ?? ctx.storyBeats.scenes.find(s => s.id === direction.scene), { cast: Array.isArray(direction.cast) && direction.cast.length ? direction.cast : null, props: ctx.castingLock?.props ? Object.keys(ctx.castingLock.props) : null });
      sbErrors.push(...sbRes.errors);
      sbWarnings.push(...sbRes.warnings);
    } else if (flags['require-storyboard']) {
      sbErrors.push(`[B8] thiếu scenes/${direction.scene}.storyboard.json — chạy --storyboard=${direction.scene} trước khi đạo diễn`);
    } else {
      sbWarnings.push(`[B8] chưa có scenes/${direction.scene}.storyboard.json (Chặng 3.5 Silent Test) — chạy --storyboard=${direction.scene} để phác thảo trước khi viết JSON`);
    }
    const world = flags['no-world'] ? { errors: [], warnings: [] } : worldContinuityCheck({ prevState, direction, castingLock: ctx.castingLock, storyScene: sceneStory ?? ctx.storyBeats.scenes.find(s => s.id === direction.scene) });
    const setc = flags['no-world'] ? { errors: [], warnings: [] } : setContinuityCheck({ seriesDir: paths.seriesDir, episode: flags.episode, sceneId: sceneKey, direction });
    const errors = [...recipeErrors, ...guardDirection(direction).errors, ...composeErrors, ...sbErrors, ...guard.errors, ...world.errors, ...setc.errors];
    const warnings = [...composeWarnings, ...sbWarnings, ...guard.warnings, ...world.warnings, ...setc.warnings];
    // A V3-C trial is in memory only: no plan, metrics, lessons, or Studio writes.
    if (candidate) return [{ scene: sceneKey, plan, errors, warnings }];
    if (plan) writeJson(join(paths.scenesDir, '_composed', `${direction.scene}.plan.json`), plan);
    appendMetric(paths, {
      event: 'stage4_guard',
      series: flags.series,
      episode: flags.episode,
      scene: direction.scene,
      errorsCount: errors.length,
      warningsCount: warnings.length,
      ruleCodes: extractRuleCodes([...errors, ...warnings]),
      authoringOps: guard.stats?.authoringOps ?? 0,
      cuts: guard.stats?.cuts ?? 0,
      directionBytes: direction._staging?.directionBytes,
      hasStoryboard: existsSync(sbFile),
    });
    try { recordGuardRound(paths, { episode: flags.episode, sceneId: direction.scene, errors, location: direction.location ?? null }); } catch { /* lessons are best-effort */ }
    // the plan did not compile/validate: guardScene stopped before its rule checks, so `errors` is a floor, not a count
    const planInvalid = Boolean(!plan || composeErrors.length || recipeErrors.length || guard.planErrors?.length);
    results.push({ scene: direction.scene, file, plan, errors, warnings, planInvalid, transition: { fromScene: prevState?.sceneId ?? null, toScene: sceneKey, ...world }, stats: { ...guard.stats, ...(direction._staging ? { directionBytes: direction._staging.directionBytes } : {}) } });
  }
  const report = ['# Chặng 4 — Báo cáo đạo diễn & Auto-Guard', ''];
  for (const r of results) {
    report.push(`## ${r.scene} — ${r.errors.length ? '✗ CHẶN' : '✓ đạt'}`, '', r.stats.cuts ? `${r.stats.beats} beat · ${r.stats.cuts} cut · cut dài nhất ${(r.stats.longestCutFrames / 30).toFixed(1)}s (${r.stats.longestCut}) · ~${r.stats.authoringOps} ops` : '(chưa tính được)', '');
    if (r.stats.directionBytes !== undefined) report.push(`Direction DSL ${r.stats.directionBytes} byte (mục tiêu dưới 5.000 byte)`, '');
    for (const e of r.errors) report.push(`- ✗ ${e}`); for (const w of r.warnings) report.push(`- ⚠ ${w}`); report.push('');
  }
  writeText(paths.directReport, report.join('\n'));
  for (const r of results) {
    log(`${r.errors.length ? '✗' : '✓'} ${r.scene}: ${r.errors.length} lỗi, ${r.warnings.length} cảnh báo${r.stats.cuts ? ` · ${r.stats.cuts} cut, ~${r.stats.authoringOps} ops` : ''}`);
    for (const e of r.errors) log(`  ✗ ${e}`);
    for (const w of r.warnings) log(`  ⚠ ${w}`);
  }
  let blocked = results.filter(r => r.errors.length);

  const applyMode = Boolean(flags.apply);
  const wantIR = Boolean(flags['stage-ir'] || flags['draft-review']);
  if (flags.probe || wantIR) {
    // Layout probe of the DRAFT: Studio compiles the plan (no render, no SQLite), the probe measures the compiled layers.
    client ??= new StudioClient({ base: flags.studio });
    // 'if-available' (the agent loop): a Studio without the preview compile skips the draft review instead of failing
    const draftOptional = flags['draft-review'] === 'if-available' && !flags.probe && !flags['stage-ir'];
    for (const r of results) {
      if (!r.plan || (draftOptional && r.planInvalid)) continue;
      let compiled;
      try {
        compiled = await client.json('/api/scene-plans/preview', { method: 'POST', body: { plan: r.plan, probe: true, ...(wantIR ? { stageIR: true } : {}) } });
      } catch (err) {
        if (!draftOptional) throw err;
        r.draftReviewSkipped = String(err.message).slice(0, 200);
        log(`  ⚠ bỏ qua chấm khung nháp ${r.scene}: Studio không biên dịch nháp được (${r.draftReviewSkipped})`);
        continue;
      }
      if (draftOptional && !compiled.stageIR) { r.draftReviewSkipped = 'Studio chưa trả Stage IR'; log(`  ⚠ bỏ qua chấm khung nháp ${r.scene}: Studio chưa trả Stage IR`); continue; }
      r.warnings.push(...(compiled.warnings ?? []));
      for (const warning of compiled.warnings ?? []) log(`  ⚠ ${warning}`);
      if (wantIR && !compiled.stageIR) fail('Studio chưa trả Stage IR — kiểm tra bản Studio đang chạy');
      if (flags['stage-ir']) {
        r.stageIRFile = join(paths.scenesDir, '_composed', `${r.scene}.stage-ir.json`);
        writeJson(r.stageIRFile, compiled.stageIR);
        log(`✓ Stage IR ${r.scene} → ${rel(paths.episodeDir, r.stageIRFile)}`);
      }
      if (flags['draft-review']) {
        // Draft review: measure the compiled draft on every camera key. A blocking defect stops apply/capture here, so a
        // round that would fail costs no capture and no reviewer call. It never approves: frames still get reviewed.
        r.draftReview = draftReview({ stageIR: compiled.stageIR, document: compiled.document, plan: r.plan });
        writeJson(join(paths.scenesDir, '_composed', `${r.scene}.draft-review.json`), r.draftReview);
        r.errors.push(...r.draftReview.errors);
        r.warnings.push(...r.draftReview.warnings);
        log(`${r.draftReview.errors.length ? '✗' : '✓'} khung nháp ${r.scene}: điểm ${r.draftReview.score ?? '-'} · ${r.draftReview.errors.length} lỗi chặn, ${r.draftReview.warnings.length} cảnh báo (chưa phải duyệt: vẫn phải chụp và xem)`);
        for (const e of r.draftReview.errors) log(`  ✗ ${e}`);
        for (const w of r.draftReview.warnings) log(`  ⚠ ${w}`);
        appendMetric(paths, { event: 'stage4_draft_review', series: flags.series, episode: flags.episode, scene: r.scene, score: r.draftReview.score, errorsCount: r.draftReview.errors.length, warningsCount: r.draftReview.warnings.length, ruleCodes: extractRuleCodes([...r.draftReview.errors, ...r.draftReview.warnings]) });
      }
      if (!flags.probe) continue;
      r.layout = await probeDocument(compiled.document, { beatIds: r.plan.beats.map(b => b.id), mediaDirectory: flags.media ?? DEFAULT_MEDIA, overlays: [...(compiled.overlays ?? []), ...(compiled.speech ?? []).map(p => ({ kind: 'speech', ...p }))] });
      log(`${r.layout.findings.length ? '⚠' : '✓'} layout ${r.scene}: ${r.layout.cuts.length} cut · ${r.layout.findings.length} phát hiện`);
      if (flags.verbose) for (const c of r.layout.cuts) log(`    ${c.label.padEnd(14)} ${c.actors.map(a => `${a.who}@${a.cx}`).join("  ")}`);
      for (const f of r.layout.findings) log(`  ⚠ ${f.message}`);
    }
    blocked = results.filter(r => r.errors.length);
    if (!flags.tier1 && !applyMode) {
      if (blocked.length) process.exitCode = 1;
      return results;
    }
  }
  if (flags.tier1 || applyMode) {
    client ??= new StudioClient({ base: flags.studio });
    if (flags.apply && !flags.scene) fail('--apply cần --scene=<id> (mỗi lần đẩy một cảnh)');
    if (blocked.length) fail(`Auto-Guard chặn ${blocked.map(r => r.scene).join(', ')} — sửa lỗi ở trên trước khi ${applyMode ? 'apply' : 'chụp tier1'}.`, { code: 'GUARD_BLOCKED' });
    for (const r of results) {
      if (flags.tier1) {
        const frames = flags.frames ? String(flags.frames).split(',').map(Number) : tier1Frames(r.plan, ctx.timingLock);
        const preview = await client.json('/api/scene-plans/preview', { method: 'POST', body: { plan: r.plan, frames } });
        const shots = preview.frames.map(f => ({ buffer: Buffer.from(f.pngBase64, 'base64'), label: `f${f.frame}` }));
        const out = join(paths.boardsDir, `${r.scene}-tier1.jpg`);
        writeBytes(out, await contactSheet(shots, { cols: Math.min(4, shots.length), thumbWidth: 480, thumbHeight: 270, quality: 85 }));
        log(`✓ tier1 ${r.scene}: ${shots.length} khung trong ${preview.elapsedMs}ms (NOT FOR REVIEW) → ${rel(paths.episodeDir, out)}${preview.warnings?.length ? `\n  cảnh báo compiler: ${preview.warnings.join(' | ')}` : ''}`);
      }
      if (applyMode) {
        const projectId = flags.project ?? ctx.config.projectId;
        if (!projectId) fail('Thiếu --project=<id> (hoặc projectId trong pipeline.json)');
        let result;
        try {
          result = await client.json('/api/scene-plans/apply', { method: 'POST', body: { projectId, plan: r.plan, ...(flags['force-resync'] ? { forceResync: true } : {}) } });
        } catch (err) {
          if (err.details?.status === 409 || /DETACHED/i.test(err.message)) {
            appendMetric(paths, {
              event: 'scene_detached',
              series: flags.series,
              episode: flags.episode,
              scene: r.scene,
              source: 'stage4-apply',
              detachedFields: [],
              note: err.message,
            });
          }
          throw err;
        }
        appendMetric(paths, {
          event: 'stage4_apply',
          series: flags.series,
          episode: flags.episode,
          scene: r.scene,
          sceneId: result.sceneId,
          documentRevision: result.documentRevision,
          created: Boolean(result.created),
          durationFrames: result.duration,
          forceResync: Boolean(flags['force-resync']),
        });
        // keep the compiled document (read back over HTTP) + the direction hash: the IDE cursor and detach mining use it
        try {
          const { snapshotApplied } = await import('./detach-mining.mjs');
          const { createHash } = await import('node:crypto');
          const raw = readJson(join(paths.scenesDir, `${r.scene}.json`), null);
          await snapshotApplied(client, paths, { projectId, sceneId: r.scene, extra: { directionSha: directionSha(raw) } });
        } catch { /* best effort: Studio read failed; apply itself succeeded */ }
        log(`✓ apply ${r.scene} → ${result.sceneId} (${result.created ? 'tạo mới' : 'cập nhật'}), ${result.duration}f, documentRevision ${result.documentRevision}${result.warnings?.length ? `\n  cảnh báo: ${result.warnings.join(' | ')}` : ''}`);
      }
    }
  }
  if (blocked.length) process.exitCode = 1;
  return results;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
