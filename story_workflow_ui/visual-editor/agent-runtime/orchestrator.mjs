import { agentEventsPath, appendAgentEvent, directionSha } from './events.mjs';
import { mineDetach } from '../pipeline/detach-mining.mjs';
// Thin Agent Core Runtime wrapping the 5-stage Studio 3022 pipeline:
//   Sequential Gates (Beats -> Asset A2 -> Timing/Prepare) -> Parallel Scene Directing <-> Vision QA Loop -> Final Human Review (Rule A1).
//   node visual-editor/agent-runtime/orchestrator.mjs --series=<s> --episode=<e> [--source=<txt>] [--provider=mock|gemini|openai] [--model=...] [--concurrency=3] [--max-rounds=2] [--max-cost=5] [--max-calls=60] [--only=S01,S03] [--retry-failed] [--no-structured] [--fallback-models=a,b] [--status [--json]]
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { StudioClient, episodePaths, fail, loadEpisodeConfig, nowIso, readJson, runCli, writeJson } from '../pipeline/common.mjs';
import * as stage1 from '../pipeline/stage1-beats.mjs';
import * as stage2 from '../pipeline/stage2-casting.mjs';
import * as stage4 from '../pipeline/stage4-direct.mjs';
import * as stage5 from '../pipeline/stage5-qa.mjs';
import { storyboardPath } from '../pipeline/storyboard.mjs';
import { BudgetTracker, loadModelRates } from './budget.mjs';
import { appendMetric } from '../pipeline/metrics.mjs';
import { castPalettes, resolveProvider } from './providers.mjs';
import { fixLayout, groupCFindings, layoutFixHelps } from '../pipeline/layout-fixer.mjs';
import { createGapTracker, openGapRequest } from '../pipeline/asset-gaps.mjs';
import { createRoundKeeper, routeDefects } from './defect-routing.mjs';
import { TRUST_POLICY_FILE } from '../evals/labels.mjs';
import { autoFixDirection, isPlanRejection, planRejectionMessage } from './auto-fix.mjs';

export const runStatePath = paths => join(paths.episodeDir, 'agent-run.json');
export { agentEventsPath, appendAgentEvent, directionSha };
/** Statuses `--retry-failed` picks up again. */
/** Guard-retry baseline: the attempt with the fewest guard errors so far. A later attempt with MORE errors is a
 *  regression and is rolled back (the caller rewrites the direction file from `best`). Ties move forward. */
export function keepBestAttempt(best, current) {
  if (best && current.errors.length > best.errors.length) return { best, regressed: true };
  return { best: current, regressed: false };
}

export { autoFixDirection };

export const RETRYABLE_STATUSES = new Set(['failed', 'blocked-guard', 'needs-human-attention', 'paused-budget', 'in-progress']);

/** Step watchdog: a hung provider/Studio call fails this scene (retryable) instead of freezing the whole episode. */
export function withWatchdog(promise, ms, label) {
  if (!ms || ms <= 0) return promise;
  let timer;
  const guard = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(Error(`watchdog: ${label} quá ${Math.round(ms / 1000)}s`), { code: 'WATCHDOG_TIMEOUT' })), ms); });
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

/** Run `worker(item, index)` across `items` with bounded concurrency, preserving output order. */
export async function runWithConcurrency(items, concurrency = 3, worker) {
  const limit = Math.max(1, Math.floor(Number(concurrency) || 1));
  const results = new Array(items.length);
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, next));
  return results;
}

/** Serialize Studio preview-evidence captures (1 slot at a time) so parallel LLM workers avoid 429 busy retries. */
export function createSerialQueue() {
  let tail = Promise.resolve();
  return {
    run(fn) {
      const next = tail.then(() => fn());
      tail = next.catch(() => {});
      return next;
    },
  };
}

/** Vision images: one small image per cut when Stage 5 ran --every-cut (labelled with cutId), else the board sheet. */
export async function loadBoardImages(paths, packet, { maxWidth = 1440, quality = 78, maxCuts = 12, cutWidth = 640 } = {}) {
  const cutImages = (packet?.boards?.cutImages ?? []).filter(c => c?.file && existsSync(join(paths.episodeDir, c.file)));
  if (cutImages.length) {
    const step = Math.max(1, Math.ceil(cutImages.length / maxCuts));
    const picked = cutImages.filter((_, i) => i % step === 0).slice(0, maxCuts);
    const out = [];
    for (const c of picked) {
      const buf = await sharp(join(paths.episodeDir, c.file)).resize({ width: cutWidth, withoutEnlargement: true }).jpeg({ quality }).toBuffer();
      out.push({ label: c.file, cutId: c.cutId, mimeType: 'image/jpeg', base64: buf.toString('base64') });
    }
    return out;
  }
  const candidates = [packet?.boards?.cuts, packet?.boards?.tier2].filter(Boolean);
  for (const relPath of candidates) {
    const abs = join(paths.episodeDir, relPath);
    if (!existsSync(abs)) continue;
    const buf = await sharp(abs)
      .resize({ width: maxWidth, withoutEnlargement: true })
      .jpeg({ quality })
      .toBuffer();
    return [{
      label: relPath,
      mimeType: 'image/jpeg',
      base64: buf.toString('base64'),
    }];
  }
  return [];
}

export async function runAgentEpisode(options, { client, prepareAudio, provider, log = console.log } = {}) {
  const {
    series,
    episode,
    root,
    source,
    scenes: onlyScenes,
    retryFailed = false,
    title,
    speed,
    studio,
    noImages = false,
    force = false,
    concurrency = 3,
    maxRepairRounds,
    maxGuardRetries,
    maxCostUsd,
    maxTotalCalls,
    providerName = 'mock',
    model,
    directorModel,
    repairModel,
    reviewerModel,
    apiKey,
    baseUrl,
    structuredOutput,
    fallbackModels,
    stepTimeoutMs = 15 * 60_000,
  } = options;

  const paths = episodePaths({ series, episode, root });
  const trustPolicy = options.trustPolicy !== undefined ? options.trustPolicy : readJson(TRUST_POLICY_FILE, null);
  const stateFile = runStatePath(paths);
  const prev = readJson(stateFile, null);
  const rates = loadModelRates();
  const budget = prev?.budget
    ? BudgetTracker.fromJSON(prev.budget, { maxCostUsd, maxTotalCalls, maxRepairRounds, maxGuardRetries, rates })
    : new BudgetTracker({ maxCostUsd, maxTotalCalls, maxRepairRounds, maxGuardRetries, rates });

  let state = {
    version: 1,
    series,
    episode,
    state: prev?.state ?? 'initialized',
    projectId: prev?.projectId ?? null,
    scenes: { ...(prev?.scenes ?? {}) },
    budget: budget.toJSON(),
    updatedAt: nowIso(),
  };

  const saveState = patch => {
    state = { ...state, ...patch, budget: budget.toJSON(), updatedAt: nowIso() };
    writeJson(stateFile, state);
    return state;
  };

  const makeFlags = extra => ({ series, episode, ...(root ? { root } : {}), ...(studio ? { studio } : {}), ...extra });

  // Gate 1: Stage 1 Beats Breakdown + Human Approval
  if (!existsSync(paths.storyBeats)) {
    if (!source) fail(`Thiếu ${paths.storyBeats} và chưa truyền --source=<file.txt>`);
    await stage1.main({ flags: makeFlags({ source }) }, { log });
    const nextCommand = `node visual-editor/pipeline/stage1-beats.mjs --series=${series} --episode=${episode} --approve`;
    saveState({ state: 'awaiting-beat-approval', nextCommand });
    log(`⏸ Tạm dừng ở Cổng 1 (Duyệt Beat): chạy ${nextCommand} rồi chạy lại agent:run.`);
    return { ...state, paused: true, nextCommand };
  }
  const storyBeats = readJson(paths.storyBeats);
  if (storyBeats.review?.status !== 'approved') {
    const nextCommand = `node visual-editor/pipeline/stage1-beats.mjs --series=${series} --episode=${episode} --approve`;
    saveState({ state: 'awaiting-beat-approval', nextCommand });
    log(`⏸ Tạm dừng ở Cổng 1: ${paths.storyBeats} chưa được duyệt (--approve).`);
    return { ...state, paused: true, nextCommand };
  }

  client ??= new StudioClient({ base: studio });

  // Gate 2: Stage 2 Casting & Asset Pre-Approval (Rule A2)
  if (!existsSync(paths.castingLock)) {
    if (!existsSync(paths.castingDraft)) {
      await stage2.main({ flags: makeFlags({ ...(noImages ? { 'no-images': true } : {}) }), getAll: () => [] }, { client, log });
    }
    const nextCommand = `node visual-editor/pipeline/stage2-casting.mjs --series=${series} --episode=${episode} --lock`;
    saveState({ state: 'awaiting-asset-approval', nextCommand });
    log(`⏸ Tạm dừng ở Cổng 2 (Duyệt Asset - Luật A2): kiểm 02-asset-approval-board.md, chọn asset rồi chạy ${nextCommand}.`);
    return { ...state, paused: true, nextCommand };
  }

  // Stage 3 + Stage 4 Prepare (TTS timing lock + Studio project + smart scaffolds)
  const epCfgBefore = loadEpisodeConfig(paths);
  if (!existsSync(paths.timingLock) || !epCfgBefore.projectId) {
    await stage4.main({ flags: makeFlags({ prepare: true, ...(title ? { title } : {}), ...(speed ? { speed: String(speed) } : {}) }) }, { client, prepareAudio, log });
  }
  const epCfg = loadEpisodeConfig(paths);
  const projectId = options.projectId ?? epCfg.projectId;
  if (!projectId) fail('Không tìm thấy projectId sau bước prepare');

  const activeProvider = provider ?? resolveProvider({ provider: providerName, apiKey, baseUrl, model, directorModel, repairModel, reviewerModel, structuredOutput, fallbackModels });

  const allSceneIds = storyBeats.scenes.map(s => s.id);
  const wantedIds = onlyScenes ? String(onlyScenes).split(',').map(s => s.trim()).filter(Boolean) : allSceneIds;
  const targetIds = wantedIds.filter(id => {
    const prevStatus = state.scenes[id]?.status;
    if (retryFailed) return RETRYABLE_STATUSES.has(prevStatus);
    if (force) return true;
    return prevStatus !== 'ready-for-human-review' && prevStatus !== 'detached';
  });

  saveState({ state: 'directing', projectId, nextCommand: null });
  appendAgentEvent(paths, { type: 'run-start', scenes: targetIds, provider: activeProvider.name ?? providerName, caps: { maxCostUsd: budget.maxCostUsd, maxTotalCalls: budget.maxTotalCalls } });
  const captureQueue = createSerialQueue();
  let budgetPaused = null;

  /** Reserve → call → settle, with an llm_call metric and event. Releases the reservation if the provider throws. */
  const callLlm = async ({ role, sceneId, round, attempt, estimateInput, run }) => {
    const model = role === 'vision-reviewer' ? (activeProvider.reviewerModel ?? activeProvider.model) : role === 'director-repair' ? (activeProvider.repairModel ?? activeProvider.model) : activeProvider.model;
    const ticket = budget.reserve({ model: model ?? 'default', inputTokens: estimateInput, outputTokens: role === 'vision-reviewer' ? 1500 : 4000 });
    let out;
    try { out = await withWatchdog(run(), stepTimeoutMs, `${role} ${sceneId}`); } catch (err) { budget.release(ticket); throw err; }
    const entry = budget.settle(ticket, { role, scene: sceneId, model: out.model ?? model ?? 'default', ...(out.usage ?? {}), durationMs: out.durationMs ?? 0, attempts: out.attempts ?? 1 });
    appendMetric(paths, { event: 'llm_call', series, episode, ...entry, round, attempt, structured: out.structured ?? null });
    appendAgentEvent(paths, { type: 'llm-call', scene: sceneId, role, round, attempt, structured: out.structured ?? null, schemaLevel: out.schemaLevel ?? null, keyIndex: out.keyIndex ?? null, fallbackFrom: out.fallbackFrom ?? null, model: entry.model, costUsd: entry.costUsd, inputTokens: entry.inputTokens, outputTokens: entry.outputTokens });
    return out;
  };

  await runWithConcurrency(targetIds, concurrency, async sceneId => {
    const dirFile = join(paths.scenesDir, `${sceneId}.json`);
    const sbFile = storyboardPath(paths, sceneId);
    const revFile = join(paths.scenesDir, `${sceneId}.review.json`);
    let finalSceneState = { status: 'failed', rounds: 0, documentRevision: null, defects: [] };
    let runDefects = [];          // defects from THIS run only (a review.json from an older run is stale on round 1)
    let reviewValidationErrors = [];
    let round = 0;
    const event = (type, extra = {}) => appendAgentEvent(paths, { type, scene: sceneId, round, ...extra });
    // step checkpoint: survives a crash/kill mid-scene; a retry with the same direction skips the paid director call
    const prevCheckpoint = state.scenes[sceneId]?.checkpoint ?? null;
    const resumeApplied = Boolean(prevCheckpoint && ['applied', 'captured', 'reviewed'].includes(prevCheckpoint.step) && prevCheckpoint.directionSha === directionSha(readJson(dirFile, null)));
    const checkpoint = (step, extra = {}) => { state.scenes[sceneId] = { ...(state.scenes[sceneId] ?? {}), status: 'in-progress', checkpoint: { round, step, at: new Date().toISOString(), ...extra } }; saveState({}); };
    if (budgetPaused) { state.scenes[sceneId] = { ...(state.scenes[sceneId] ?? {}), status: 'paused-budget', note: budgetPaused.message }; saveState({}); return; }
    event('scene-start');
    const gapTracker = createGapTracker(), assetGaps = [], keeper = createRoundKeeper();
    let prevReviewDefects = [], lastGuardFindings = [];

    try {
      for (round = 1; round <= budget.maxRepairRounds + 1; round++) {
        let guardErrors = [];
        let guardPassed = false;
        let best = null;
        let applyRes = null;
        let detached = null;

        for (let attempt = 1; attempt <= budget.maxGuardRetries + 1; attempt++) {
          const briefRes = await stage4.main({ flags: makeFlags({ brief: sceneId, ...(round === 1 ? { 'ignore-review': true } : {}) }) }, { log });
          const currentDirection = readJson(dirFile, null);
          const storyboard = readJson(sbFile, null);
          const reviewDefects = round === 1 ? [] : runDefects;
          const role = (attempt >= 2 || round >= 2) ? 'director-repair' : 'director';
          const promptChars = (briefRes.dynamicMarkdown ?? briefRes.markdown ?? '').length + (briefRes.systemGuide ?? '').length + JSON.stringify(currentDirection ?? '').length;
          const resumed = resumeApplied && round === 1 && attempt === 1;
          if (resumed) event('resume', { from: prevCheckpoint.step, round: prevCheckpoint.round });
          const dirOut = resumed ? { direction: currentDirection } : await callLlm({
            role, sceneId, round, attempt, estimateInput: Math.ceil(promptChars / 3),
            run: () => activeProvider.directScene({
              sceneId,
              briefMarkdown: briefRes.dynamicMarkdown ?? briefRes.markdown,
              systemGuide: briefRes.systemGuide,
              outputSchema: briefRes.outputSchema,
              currentDirection,
              storyboard,
              guardErrors,
              reviewDefects,
              palettes: castPalettes(currentDirection, readJson(paths.castingLock, null)),
              round,
              attempt,
            }),
          });
          const noop = attempt >= 2 && JSON.stringify(dirOut.direction) === JSON.stringify(currentDirection);
          let direction = dirOut.direction;
          writeJson(dirFile, direction);

          const runGuard = async () => {
            const res = await stage4.main({ flags: makeFlags({ scene: sceneId }) }, { log });
            process.exitCode = 0; // internal retry loop handles guard errors explicitly
            return { errors: res?.[0]?.errors ?? [], warnings: res?.[0]?.warnings?.length ?? 0, findings: res?.[0]?.warnings ?? [] };
          };
          let guard = await runGuard();
          // mechanical fixes first (free): pin jumping actors with at:"keep", then re-check
          const auto = guard.errors.length ? autoFixDirection(direction, guard.errors) : { fixed: [] };
          if (auto.fixed.length) {
            const before = guard.errors.length;
            writeJson(dirFile, auto.direction);
            const after = await runGuard();
            if (after.errors.length < before) { direction = auto.direction; guard = after; event('auto-fix', { attempt, fixed: auto.fixed, errorsBefore: before, errorsAfter: after.errors.length }); }
            else writeJson(dirFile, direction);
          }
          if (groupCFindings([...guard.errors, ...(guard.findings ?? [])]).length) {
            const lf = fixLayout(direction);
            if (lf.fixed.length) {
              writeJson(dirFile, lf.direction);
              const after = await runGuard();
              if (layoutFixHelps({ errors: guard.errors, warnings: guard.findings }, { errors: after.errors, warnings: after.findings })) { direction = lf.direction; guard = after; event('layout-fix', { attempt, fixed: lf.fixed.map(f => `${f.rule} ${f.label}`) }); }
              else writeJson(dirFile, direction);
            }
          }
          let errs = guard.errors;
          if (errs.length === 0) {
            // Studio validates the compiled plan against the real assets (e.g. pose names): a 400 there is a director
            // error like any guard error, so it goes back into this loop instead of failing the scene
            try {
              applyRes = await withWatchdog(stage4.main({ flags: makeFlags({ apply: true, scene: sceneId, project: projectId }) }, { client, log }), stepTimeoutMs, `apply ${sceneId}`);
              event('guard', { attempt, errors: 0, warnings: guard.warnings });
              event('apply', { documentRevision: applyRes?.[0]?.documentRevision ?? null });
              checkpoint('applied', { documentRevision: applyRes?.[0]?.documentRevision ?? null, directionSha: directionSha(direction) });
              guardPassed = true;
              lastGuardFindings = [...guard.errors, ...(guard.findings ?? [])];
              break;
            } catch (err) {
              if (err.details?.status === 409 || /DETACHED/i.test(err.message)) { detached = err; break; }
              if (!isPlanRejection(err)) throw err;
              errs = [planRejectionMessage(err)];
              event('apply-rejected', { attempt, message: errs[0].slice(0, 300) });
              // the same missing pose/face twice = an asset gap, not a director error: open an A2 request (pending approval)
              const gap = gapTracker.note(errs[0]);
              if (gap) {
                const req = openGapRequest(paths, { scene: sceneId, ...gap });
                assetGaps.push(req.id);
                event('asset-gap', { ...gap, request: req.id });
                errs = [...errs, `Đã mở yêu cầu tài nguyên ${req.id} cho ${gap.field} "${gap.ref}" (chờ duyệt A2). Trong lúc chờ, chọn ${gap.field} gần nghĩa nhất trong danh sách "Có:".`];
              }
            }
          }
          // Keep the best attempt: a repair that adds errors is rolled back, so the next attempt (and the
          // blocked-guard report) always start from the fewest errors seen so far, never from a regression.
          const step = keepBestAttempt(best, { attempt, errors: errs, direction });
          event('guard', { attempt, errors: errs.length, warnings: guard.warnings, ...(noop ? { noop: true } : {}), ...(step.regressed ? { revertedTo: step.best.attempt, keptErrors: step.best.errors.length } : {}) });
          if (step.regressed) writeJson(dirFile, step.best.direction);
          best = step.best;
          guardErrors = step.best.errors;
        }

        if (detached) {
          let mined = null;
          try { mined = await mineDetach(client, paths, { projectId, sceneId, series, episode, ...(options.detachPairsDir ? { outDir: options.detachPairsDir } : {}) }); } catch (e) { event('detach-mining-skipped', { message: e.message }); }
          if (mined && !mined.diff.empty) event('detach-mined', { layersChanged: mined.diff.layersChanged.length, fieldKinds: mined.diff.fieldKinds });
          finalSceneState = { status: 'detached', rounds: round, note: detached.message, defects: [], ...(mined && !mined.diff.empty ? { detachPair: `${series}-${episode}-${sceneId}-r${mined.userRevision}` } : {}) };
          break;
        }
        if (!guardPassed) {
          finalSceneState = { status: 'blocked-guard', rounds: round, errors: guardErrors, defects: [] };
          break;
        }

        // (applied to Studio 3022 inside the guard loop above)

        // Stage 5 Tier-2 capture + review-packet (serialized 1 slot at a time to avoid 429 busy)
        await withWatchdog(captureQueue.run(() => stage5.main({ flags: makeFlags({ project: projectId, scene: sceneId, 'no-shim': true, 'every-cut': true }) }, { client, log })), stepTimeoutMs, `capture ${sceneId}`);
        checkpoint('captured', { directionSha: directionSha(readJson(dirFile, null)) });
        const packet = readJson(join(paths.scenesDir, `${sceneId}.review-packet.json`));
        const boardImages = await loadBoardImages(paths, packet);
        event('capture', { documentRevision: packet.documentRevision, images: boardImages.length, pixelFindings: (packet.pixelFindings ?? []).length });

        const revOut = await callLlm({
          role: 'vision-reviewer', sceneId, round, attempt: 1, estimateInput: 1200 + boardImages.length * 300,
          run: () => activeProvider.reviewScene({ sceneId, packet, boardImages, round, validationErrors: reviewValidationErrors }),
        });
        writeJson(revFile, revOut.review);

        const valRes = await stage5.main({ flags: makeFlags({ 'validate-review': sceneId }) }, { log });
        process.exitCode = 0;
        const valid = valRes?.[0]?.ok;
        reviewValidationErrors = valid ? [] : (valRes?.[0]?.errors ?? []);
        const pixelDefects = (packet.pixelFindings ?? []).filter(f => f.severity !== 'minor').map(f => ({ cutId: f.cutId, ruleId: f.ruleId, severity: f.severity, observed: `[pixel:${f.check}] ${f.observed}`, fixHint: 'Kiểm lại layer/ánh sáng/khung của cut này' }));
        const allDefects = valid ? [...(revOut.review.defects ?? []), ...pixelDefects] : runDefects;
        // route: only what the director can change goes back into a repair round
        const routed = valid ? routeDefects(allDefects, { planFindings: lastGuardFindings, previous: prevReviewDefects, trust: trustPolicy }) : { director: allDefects, story: [], asset: [], human: [] };
        runDefects = routed.director;
        prevReviewDefects = allDefects;
        const handOff = [...routed.story, ...routed.asset, ...routed.human];
        for (const d of routed.asset) { const req = openGapRequest(paths, { scene: sceneId, field: 'pose', ref: d.fixHint || d.observed || d.cutId, asset: 'theo reviewer', note: `Reviewer ${d.cutId} [${d.ruleId}] lặp lại sau lượt sửa.` }); if (!assetGaps.includes(req.id)) assetGaps.push(req.id); }
        event('review', { verdict: revOut.review?.verdict ?? null, valid: Boolean(valid), defects: (revOut.review?.defects ?? []).length, routed: Object.fromEntries(Object.entries(routed).map(([k, v]) => [k, v.length])) });
        // keep the best round: a repair that makes the review worse is rolled back in Studio (no LLM call)
        if (valid) {
          const k = keeper.offer({ round, defects: allDefects, direction: readJson(dirFile, null), documentRevision: packet.documentRevision, review: revOut.review });
          if (k.regressed) {
            writeJson(dirFile, k.best.direction);
            let restored = null;
            try { restored = (await stage4.main({ flags: makeFlags({ apply: true, scene: sceneId, project: projectId }) }, { client, log }))?.[0]?.documentRevision ?? null; } catch (e) { event('restore-failed', { message: String(e.message).slice(0, 200) }); }
            process.exitCode = 0;
            event('round-reverted', { to: k.best.round, scoreBest: k.best.score, documentRevision: restored });
            finalSceneState = { status: 'needs-human-attention', rounds: round, revertedToRound: k.best.round, documentRevision: restored ?? k.best.documentRevision, defects: k.best.defects, note: `Vòng ${round} tệ hơn vòng ${k.best.round}: đã dựng lại bản tốt nhất` };
            break;
          }
        }
        if (valid && revOut.review.verdict === 'pass') {
          finalSceneState = {
            status: 'ready-for-human-review',
            rounds: round,
            documentRevision: packet.documentRevision ?? applyRes?.[0]?.documentRevision ?? null,
            defects: revOut.review.defects ?? [],
          };
          break;
        }

        if (valid && !runDefects.length && handOff.length) {
          // nothing left for the director: hand the rest to a human now instead of burning a repair round
          finalSceneState = { status: 'needs-human-attention', rounds: round, documentRevision: packet.documentRevision ?? null, defects: allDefects, handOff: Object.fromEntries(Object.entries(routed).filter(([k]) => k !== 'director').map(([k, v]) => [k, v])) };
          break;
        }
        if (round > budget.maxRepairRounds) {
          finalSceneState = {
            status: 'needs-human-attention',
            rounds: round,
            documentRevision: packet.documentRevision ?? null,
            defects: revOut.review?.defects ?? [],
            validationErrors: valid ? [] : (valRes?.[0]?.errors ?? []),
          };
        }
      }
    } catch (err) {
      // one scene failing (provider outage, bad JSON, budget) never takes down the other workers
      if (err?.code === 'BUDGET_EXCEEDED') {
        budgetPaused ??= err;
        finalSceneState = { status: 'paused-budget', rounds: round, note: err.message, reason: err.details?.reason ?? null, defects: [] };
      } else {
        finalSceneState = { status: 'failed', rounds: round, error: { code: err?.code ?? 'ERROR', message: String(err?.message ?? err).slice(0, 500) }, defects: [] };
      }
    }

    const keepCheckpoint = ['failed', 'paused-budget'].includes(finalSceneState.status) ? state.scenes[sceneId]?.checkpoint : null;
    state.scenes[sceneId] = { ...finalSceneState, ...(assetGaps.length ? { assetRequests: assetGaps } : {}), ...(keepCheckpoint ? { checkpoint: keepCheckpoint } : {}) };
    event('scene-end', { status: finalSceneState.status, ...(finalSceneState.error ? { error: finalSceneState.error } : {}) });
    saveState({});
  });

  // Episode continuity (W1–W5) once all workers are done: parallel scenes may have been guarded against an older
  // neighbour. A scene that breaks continuity goes back to needs-human-attention (picked up by --retry-failed).
  try {
    const continuity = stage4.episodeContinuity(paths, { storyBeats, castingLock: readJson(paths.castingLock, {}), series, episode });
    const flagged = continuity.transitions.filter(t => t.errors.length || t.warnings.length);
    for (const t of flagged) {
      const sc = state.scenes[t.toScene];
      if (!sc || !t.errors.length) continue;
      state.scenes[t.toScene] = { ...sc, ...(sc.status === 'ready-for-human-review' ? { status: 'needs-human-attention' } : {}), continuityErrors: t.errors };
    }
    state.continuity = { errors: continuity.totalErrors, warnings: continuity.totalWarnings, transitions: flagged.map(t => ({ from: t.fromScene, to: t.toScene, errors: t.errors, warnings: t.warnings })) };
    appendAgentEvent(paths, { type: 'continuity', errors: continuity.totalErrors, warnings: continuity.totalWarnings });
    if (continuity.totalErrors || continuity.totalWarnings) log(`World State: ${continuity.totalErrors} lỗi · ${continuity.totalWarnings} cảnh báo liên cảnh`);
  } catch (err) {
    state.continuity = { error: String(err?.message ?? err).slice(0, 300) };
  }
  saveState({});

  if (budgetPaused) {
    const reason = budgetPaused.details?.reason === 'maxTotalCalls' ? `--max-calls=${budget.maxTotalCalls * 2}` : `--max-cost=${Math.max(1, Math.ceil(budget.maxCostUsd * 2))}`;
    const nextCommand = `node visual-editor/agent-runtime/orchestrator.mjs --series=${series} --episode=${episode} --retry-failed ${reason}`;
    const paused = saveState({ state: 'paused-budget', projectId, nextCommand });
    appendAgentEvent(paths, { type: 'run-paused', reason: budgetPaused.details?.reason ?? null, costUsd: budget.estimatedCostUsd });
    log(`⏸ Dừng vì ngân sách: ${budgetPaused.message}\n  Tiếp tục khi đồng ý nâng trần: ${nextCommand}`);
    return { ...paused, paused: true, nextCommand };
  }

  // Gate 3: Stop cleanly for Final Human Review (Rule A1 — never auto-export MP4)
  const finalState = saveState({ state: 'awaiting-final-review', projectId, nextCommand: null });
  appendAgentEvent(paths, { type: 'run-end', state: 'awaiting-final-review', costUsd: budget.estimatedCostUsd, calls: budget.totalCalls });
  log(`✓ Agent Runtime hoàn tất vòng dựng/QA cho ${series}/${episode} (${targetIds.length} cảnh xử lý) → state=awaiting-final-review (Rule A1: chờ người dùng mở Studio 3022 duyệt & export).`);
  return { ...finalState, paused: true };
}

/** Human-readable run status: one row per scene plus budget totals. */
export function formatRunStatus(state) {
  const scenes = Object.entries(state.scenes ?? {});
  const b = state.budget ?? {};
  const pad = (s, n) => String(s ?? '').padEnd(n);
  const lines = [
    `Agent run · ${state.series}/${state.episode} · state=${state.state}${state.projectId ? ` · project ${state.projectId}` : ''}`,
    `Chi phí ~$${Number(b.estimatedCostUsd ?? 0).toFixed(4)} / $${Number(b.maxCostUsd ?? 0).toFixed(2)} · ${b.totalCalls ?? 0}/${b.maxTotalCalls ?? '?'} lượt gọi · token in ${b.inputTokens ?? 0} (cache ${b.cachedInputTokens ?? 0}) / out ${b.outputTokens ?? 0}${b.thoughtsTokens ? ` (+think ${b.thoughtsTokens})` : ''}`,
    '',
    `${pad('Cảnh', 8)}${pad('Trạng thái', 24)}${pad('Vòng', 6)}${pad('Rev', 6)}Ghi chú`,
  ];
  for (const [id, s] of scenes) {
    const note = s.continuityErrors?.length ? `liên cảnh: ${s.continuityErrors[0]}` : s.error ? `${s.error.code}: ${s.error.message}` : s.errors?.length ? `${s.errors.length} lỗi guard` : s.defects?.length ? `${s.defects.length} defect` : s.note ?? '';
    lines.push(`${pad(id, 8)}${pad(s.status, 24)}${pad(s.rounds ?? '', 6)}${pad(s.documentRevision ?? '', 6)}${String(note).slice(0, 90)}`);
  }
  const counts = scenes.reduce((m, [, s]) => ({ ...m, [s.status]: (m[s.status] ?? 0) + 1 }), {});
  lines.push('', Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(' · ') || '(chưa có cảnh)');
  if (state.continuity && !state.continuity.error) lines.push(`Liên tục giữa các cảnh (W1–W5): ${state.continuity.errors} lỗi · ${state.continuity.warnings} cảnh báo`);
  for (const t of state.continuity?.transitions ?? []) for (const m of [...t.errors, ...t.warnings]) lines.push(`  ${t.from}→${t.to} ${m}`);
  if (state.nextCommand) lines.push(`Lệnh tiếp: ${state.nextCommand}`);
  return lines.join('\n');
}

export async function main({ flags }, deps = {}) {
  const log = deps.log ?? console.log;
  const paths = episodePaths({ series: flags.series, episode: flags.episode, root: flags.root ? resolve(flags.root) : undefined });
  if (flags.status) {
    const state = readJson(runStatePath(paths), null);
    if (!state) { log('Chưa có agent-run.json cho tập này.'); return null; }
    log(flags.json ? JSON.stringify(state, null, 2) : formatRunStatus(state));
    return state;
  }
  if (flags.next) {
    // IDE mode cursor (no model API): one line per scene with the next action for the agent
    const { sceneNextStep } = await import('./ide-workflow.mjs');
    const ids = flags.scene ? [String(flags.scene)] : (readJson(paths.storyBeats, { scenes: [] }).scenes ?? []).map(s => s.id);
    const rows = [];
    for (const id of ids) { const r = await sceneNextStep({ series: flags.series, episode: flags.episode, sceneId: id, root: flags.root ? resolve(flags.root) : undefined }); rows.push(r); log(`${id.padEnd(5)} → ${r.next.padEnd(20)} ${r.why}`); }
    process.exitCode = 0;
    return rows;
  }
  // IDE-only by default: the autonomous loop calls a paid model only with an explicit --real-api opt-in
  // (keys may still sit in env or ~/.doyin/gemini-keys.txt, so the presence of a key is NOT consent).
  const wanted = String(flags.provider ?? 'mock').toLowerCase();
  if (wanted !== 'mock' && !flags['real-api'] && !deps.provider) fail(`Provider "${wanted}" gọi model trả phí — cần thêm cờ --real-api để xác nhận. Không dùng API thì dùng chế độ IDE: agent (Antigravity/Claude Code/Codex) gọi MCP scene_next_step, hoặc chạy agent:run -- --next để xem bước kế tiếp từng cảnh.`, { code: 'REAL_API_NOT_ALLOWED' });
  const num = key => flags[key] !== undefined ? Number(flags[key]) : undefined;
  return runAgentEpisode({
    series: flags.series,
    episode: flags.episode,
    root: flags.root ? resolve(flags.root) : undefined,
    source: flags.source,
    scenes: flags.only ?? flags.scene,
    retryFailed: Boolean(flags['retry-failed']),
    title: flags.title,
    speed: flags.speed ? Number(flags.speed) : undefined,
    studio: flags.studio,
    projectId: flags.project,
    noImages: Boolean(flags['no-images']),
    force: Boolean(flags.force),
    concurrency: flags.concurrency ? Number(flags.concurrency) : 3,
    // caps left undefined fall back to the saved run, then to defaults (CLI always wins when given)
    maxRepairRounds: num('max-rounds'),
    maxGuardRetries: num('max-guard-retries'),
    maxCostUsd: num('max-cost'),
    maxTotalCalls: num('max-calls'),
    providerName: flags.provider ?? 'mock',
    model: flags.model,
    directorModel: flags['director-model'],
    repairModel: flags['repair-model'],
    reviewerModel: flags['reviewer-model'],
    baseUrl: flags['base-url'],
    structuredOutput: flags['no-structured'] ? false : undefined,
    fallbackModels: flags['fallback-models'] !== undefined ? String(flags['fallback-models']).split(',').map(s => s.trim()).filter(Boolean) : undefined,
  }, deps);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
