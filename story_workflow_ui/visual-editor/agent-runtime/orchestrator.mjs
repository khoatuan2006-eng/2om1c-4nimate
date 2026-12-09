// Thin Agent Core Runtime wrapping the 5-stage Studio 3022 pipeline:
//   Sequential Gates (Beats -> Asset A2 -> Timing/Prepare) -> Parallel Scene Directing <-> Vision QA Loop -> Final Human Review (Rule A1).
//   node visual-editor/agent-runtime/orchestrator.mjs --series=<s> --episode=<e> [--source=<txt>] [--provider=mock|gemini|openai] [--model=...] [--concurrency=3] [--max-rounds=2] [--max-cost=5] [--status]
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { StudioClient, episodePaths, fail, loadEpisodeConfig, nowIso, readJson, runCli, writeJson } from '../pipeline/common.mjs';
import * as stage1 from '../pipeline/stage1-beats.mjs';
import * as stage2 from '../pipeline/stage2-casting.mjs';
import * as stage4 from '../pipeline/stage4-direct.mjs';
import * as stage5 from '../pipeline/stage5-qa.mjs';
import { storyboardPath } from '../pipeline/storyboard.mjs';
import { BudgetTracker } from './budget.mjs';
import { resolveProvider } from './providers.mjs';

export const runStatePath = paths => join(paths.episodeDir, 'agent-run.json');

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

/** Load Vision board image (prefers `cuts` over `tier2` to avoid duplicate frames) and downscale for token efficiency. */
export async function loadBoardImages(paths, packet, { maxWidth = 1440, quality = 78 } = {}) {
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
    title,
    speed,
    studio,
    noImages = false,
    force = false,
    concurrency = 3,
    maxRepairRounds = 2,
    maxGuardRetries = 2,
    maxCostUsd = 5.0,
    maxTotalCalls = 60,
    providerName = 'mock',
    model,
    directorModel,
    repairModel,
    reviewerModel,
    apiKey,
    baseUrl,
  } = options;

  const paths = episodePaths({ series, episode, root });
  const stateFile = runStatePath(paths);
  const prev = readJson(stateFile, null);
  const budget = prev?.budget
    ? BudgetTracker.fromJSON(prev.budget, { maxCostUsd, maxTotalCalls, maxRepairRounds, maxGuardRetries })
    : new BudgetTracker({ maxCostUsd, maxTotalCalls, maxRepairRounds, maxGuardRetries });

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

  const activeProvider = provider ?? resolveProvider({ provider: providerName, apiKey, baseUrl, model, directorModel, repairModel, reviewerModel });

  const allSceneIds = storyBeats.scenes.map(s => s.id);
  const wantedIds = onlyScenes ? String(onlyScenes).split(',').map(s => s.trim()).filter(Boolean) : allSceneIds;
  const targetIds = wantedIds.filter(id => {
    if (force) return true;
    const prevStatus = state.scenes[id]?.status;
    return prevStatus !== 'ready-for-human-review' && prevStatus !== 'detached';
  });

  saveState({ state: 'directing', projectId, nextCommand: null });
  const captureQueue = createSerialQueue();

  await runWithConcurrency(targetIds, concurrency, async sceneId => {
    const dirFile = join(paths.scenesDir, `${sceneId}.json`);
    const sbFile = storyboardPath(paths, sceneId);
    const revFile = join(paths.scenesDir, `${sceneId}.review.json`);
    let finalSceneState = { status: 'failed', rounds: 0, documentRevision: null, defects: [] };

    for (let round = 1; round <= budget.maxRepairRounds + 1; round++) {
      let guardErrors = [];
      let guardPassed = false;

      for (let attempt = 1; attempt <= budget.maxGuardRetries + 1; attempt++) {
        const briefRes = await stage4.main({ flags: makeFlags({ brief: sceneId }) }, { log });
        const currentDirection = readJson(dirFile, null);
        const storyboard = readJson(sbFile, null);
        const reviewDefects = readJson(revFile, null)?.defects ?? [];

        budget.assertWithinBudget();
        const dirOut = await activeProvider.directScene({
          sceneId,
          briefMarkdown: briefRes.markdown,
          currentDirection,
          storyboard,
          guardErrors,
          reviewDefects,
          round,
          attempt,
        });
        budget.recordCall({
          role: (attempt >= 2 || round >= 2) ? 'director-repair' : 'director',
          scene: sceneId,
          model: dirOut.model ?? activeProvider.model ?? 'default',
          inputTokens: dirOut.usage?.inputTokens ?? 0,
          outputTokens: dirOut.usage?.outputTokens ?? 0,
          durationMs: dirOut.durationMs ?? 0,
        });
        writeJson(dirFile, dirOut.direction);

        const guardRes = await stage4.main({ flags: makeFlags({ scene: sceneId }) }, { log });
        process.exitCode = 0; // internal retry loop handles guard errors explicitly
        const errs = guardRes?.[0]?.errors ?? [];
        if (errs.length === 0) {
          guardPassed = true;
          break;
        }
        guardErrors = errs;
      }

      if (!guardPassed) {
        finalSceneState = { status: 'blocked-guard', rounds: round, errors: guardErrors, defects: [] };
        break;
      }

      // Apply to Studio 3022 (respecting Detach Guard 409)
      let applyRes;
      try {
        applyRes = await stage4.main({ flags: makeFlags({ apply: true, scene: sceneId, project: projectId }) }, { client, log });
      } catch (err) {
        if (err.details?.status === 409 || /DETACHED/i.test(err.message)) {
          finalSceneState = { status: 'detached', rounds: round, note: err.message, defects: [] };
          break;
        }
        throw err;
      }

      // Stage 5 Tier-2 capture + review-packet (serialized 1 slot at a time to avoid 429 busy)
      await captureQueue.run(() => stage5.main({ flags: makeFlags({ project: projectId, scene: sceneId, 'no-shim': true }) }, { client, log }));
      const packet = readJson(join(paths.scenesDir, `${sceneId}.review-packet.json`));
      const boardImages = await loadBoardImages(paths, packet);

      budget.assertWithinBudget();
      const revOut = await activeProvider.reviewScene({ sceneId, packet, boardImages, round });
      budget.recordCall({
        role: 'vision-reviewer',
        scene: sceneId,
        model: revOut.model ?? activeProvider.model ?? 'default',
        inputTokens: revOut.usage?.inputTokens ?? 0,
        outputTokens: revOut.usage?.outputTokens ?? 0,
        durationMs: revOut.durationMs ?? 0,
      });
      writeJson(revFile, revOut.review);

      const valRes = await stage5.main({ flags: makeFlags({ 'validate-review': sceneId }) }, { log });
      process.exitCode = 0;
      const valid = valRes?.[0]?.ok;
      if (valid && revOut.review.verdict === 'pass') {
        finalSceneState = {
          status: 'ready-for-human-review',
          rounds: round,
          documentRevision: packet.documentRevision ?? applyRes?.[0]?.documentRevision ?? null,
          defects: revOut.review.defects ?? [],
        };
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

    state.scenes[sceneId] = finalSceneState;
    saveState({});
  });

  // Gate 3: Stop cleanly for Final Human Review (Rule A1 — never auto-export MP4)
  const finalState = saveState({ state: 'awaiting-final-review', projectId, nextCommand: null });
  log(`✓ Agent Runtime hoàn tất vòng dựng/QA cho ${series}/${episode} (${targetIds.length} cảnh xử lý) → state=awaiting-final-review (Rule A1: chờ người dùng mở Studio 3022 duyệt & export).`);
  return { ...finalState, paused: true };
}

export async function main({ flags }, deps = {}) {
  const log = deps.log ?? console.log;
  const paths = episodePaths({ series: flags.series, episode: flags.episode, root: flags.root ? resolve(flags.root) : undefined });
  if (flags.status) {
    const state = readJson(runStatePath(paths), null);
    if (!state) { log('Chưa có agent-run.json cho tập này.'); return null; }
    log(JSON.stringify(state, null, 2));
    return state;
  }
  return runAgentEpisode({
    series: flags.series,
    episode: flags.episode,
    root: flags.root ? resolve(flags.root) : undefined,
    source: flags.source,
    scenes: flags.scene,
    title: flags.title,
    speed: flags.speed ? Number(flags.speed) : undefined,
    studio: flags.studio,
    projectId: flags.project,
    noImages: Boolean(flags['no-images']),
    force: Boolean(flags.force),
    concurrency: flags.concurrency ? Number(flags.concurrency) : 3,
    maxRepairRounds: flags['max-rounds'] !== undefined ? Number(flags['max-rounds']) : 2,
    maxGuardRetries: flags['max-guard-retries'] !== undefined ? Number(flags['max-guard-retries']) : 2,
    maxCostUsd: flags['max-cost'] !== undefined ? Number(flags['max-cost']) : 5.0,
    maxTotalCalls: flags['max-calls'] !== undefined ? Number(flags['max-calls']) : 60,
    providerName: flags.provider ?? 'mock',
    model: flags.model,
    directorModel: flags['director-model'],
    repairModel: flags['repair-model'],
    reviewerModel: flags['reviewer-model'],
    baseUrl: flags['base-url'],
  }, deps);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
