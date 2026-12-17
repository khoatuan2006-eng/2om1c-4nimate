import { openPsdArchive } from '../pipeline/resource-resolver.mjs';
import { exploreCuts } from './director-v3c.mjs';
import { sceneResourceGate } from '../pipeline/resource-gate.mjs';
import { agentEventsPath, appendAgentEvent, directionSha } from './events.mjs';
import { mineDetach } from '../pipeline/detach-mining.mjs';
// Thin Agent Core Runtime wrapping the 5-stage Studio 3022 pipeline:
//   Episode analysis -> one scene (casting, assets, timing, direction, review, repair) -> human review.
//   node visual-editor/agent-runtime/orchestrator.mjs --series=<s> --episode=<e> [--source=<txt>] [--provider=mock|gemini|openai] [--model=...] [--concurrency=1] [--max-rounds=2] [--max-cost=5] [--max-calls=60] [--scene=S01] [--retry-failed] [--no-structured] [--fallback-models=a,b] [--no-resource-gate] [--status [--json]]
//   Gate 2.5 (resource approval, pipeline/resource-gate.mjs) pauses a scene before prepare when the story names a thing
//   only the library/PSD archive has; --no-resource-gate skips it (direction then gets only the brief proposal).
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
import { sceneInputs, selectScene, timingReady } from '../pipeline/scene-scope.mjs';
import { sceneResources } from './ide-workflow.mjs';
import { activeEpisodeScene, previousUnapprovedScene, humanApproval } from '../pipeline/scene-cursor.mjs';
import { BudgetTracker, loadModelRates } from './budget.mjs';
import { appendMetric } from '../pipeline/metrics.mjs';
import { castPalettes, resolveProvider } from './providers.mjs';
import { fixLayout, groupCFindings, layoutFixHelps } from '../pipeline/layout-fixer.mjs';
import { createGapTracker, openGapRequest } from '../pipeline/asset-gaps.mjs';
import { createRoundKeeper, routeDefects } from './defect-routing.mjs';
import { anchorDefects, fixReviewDefects, recheckDefects } from './defect-anchor.mjs';
import { TRUST_POLICY_FILE } from '../evals/labels.mjs';
import { autoFixDirection, isPlanRejection, planRejectionMessage } from './auto-fix.mjs';

export const runStatePath = paths => join(paths.episodeDir, 'agent-run.json');
export { agentEventsPath, appendAgentEvent, directionSha };
/** Statuses `--retry-failed` picks up again. */
/** Guard-retry baseline: the attempt with the fewest guard errors so far. A later attempt with MORE errors is a
 *  regression and is rolled back (the caller rewrites the direction file from `best`). Ties move forward. */
export function keepBestAttempt(best, current) {
  // An invalid plan hides every rule check after validation (e.g. [A5]): fixing it can only reveal errors. So a valid
  // plan beats an invalid one whatever the counts, and counts are compared only between plans of the same validity.
  if (best && Boolean(current.planInvalid) !== Boolean(best.planInvalid)) return current.planInvalid ? { best, regressed: true } : { best: current, regressed: false };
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

/** Serialize Studio preview-evidence captures (1 slot at a time) to avoid 429 busy retries. */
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

/**
 * Which cut images the vision reviewer gets when there are more than `max`: one per cut first (the frame that shows
 * the cut's line when its middle frame has no bubble), cuts thinned evenly; then the extra frames, lines before
 * effects, while room is left. Returned in time order.
 */
export function pickReviewImages(cutImages, max = 12) {
  const base = c => String(c.cutId ?? '').split('·')[0];
  const groups = new Map();
  cutImages.forEach((c, i) => { const k = base(c); (groups.get(k) ?? groups.set(k, []).get(k)).push({ ...c, _i: i }); });
  const primaries = [], extras = [];
  for (const list of groups.values()) {
    const mid = list.find(c => !String(c.cutId).includes('·')) ?? list[0];
    const line = list.find(c => String(c.cutId).includes('·thoại'));
    const first = !mid.speech?.length && line ? line : mid;
    primaries.push(first);
    extras.push(...list.filter(c => c !== first));
  }
  // thinned evenly with both ends kept (the opening and the payoff cut)
  const picked = primaries.length > max ? [...new Set(Array.from({ length: max }, (_, i) => Math.round(i * (primaries.length - 1) / Math.max(1, max - 1))))].map(i => primaries[i]) : [...primaries];
  extras.sort((a, b) => (String(b.cutId).includes('·thoại') - String(a.cutId).includes('·thoại')) || a._i - b._i);
  for (const c of extras) if (picked.length < max) picked.push(c);
  return picked.sort((a, b) => (a.frame ?? a._i) - (b.frame ?? b._i) || a._i - b._i).map(({ _i, ...c }) => c);
}

/** Vision images: one small image per cut when Stage 5 ran --every-cut (labelled with cutId), else the board sheet. */
/** The frames of the cuts a repair is about (the board image the reviewer saw), so the repair model looks at that cut. */
export async function loadDefectImages(paths, defects, { max = 4, width = 640, quality = 78 } = {}) {
  const out = [], seen = new Set();
  for (const d of defects ?? []) {
    if (!d?.image || seen.has(d.image) || out.length >= max) continue;
    seen.add(d.image);
    const abs = join(paths.episodeDir, d.image);
    if (!existsSync(abs)) continue;
    const buf = await sharp(abs).resize({ width, withoutEnlargement: true }).jpeg({ quality }).toBuffer();
    out.push({ cutId: d.cutId, label: d.image, mimeType: 'image/jpeg', base64: buf.toString('base64') });
  }
  return out;
}

export async function loadBoardImages(paths, packet, { maxWidth = 1440, quality = 78, maxCuts = 12, cutWidth = 640 } = {}) {
  const cutImages = (packet?.boards?.cutImages ?? []).filter(c => c?.file && existsSync(join(paths.episodeDir, c.file)));
  if (cutImages.length) {
    const out = [];
    for (const c of pickReviewImages(cutImages, maxCuts)) {
      const buf = await sharp(join(paths.episodeDir, c.file)).resize({ width: cutWidth, withoutEnlargement: true }).jpeg({ quality }).toBuffer();
      out.push({ label: c.file, cutId: c.cutId, ...(c.speech?.length ? { speech: c.speech } : {}), mimeType: 'image/jpeg', base64: buf.toString('base64') });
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
    scenes: onlyScenes = options.scene,
    retryFailed = false,
    title,
    speed,
    studio,
    noImages = false,
    force = false,
    concurrency = 1,
    batch = false,
    allowUnapprovedPrevious = false,
    pauseOnAssetGaps = false,
    resourceGate = true,
    archive = null,
    maxRepairRounds,
    maxGuardRetries,
    maxCostUsd,
    maxTotalCalls,
    maxSceneCalls,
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
    ? BudgetTracker.fromJSON(prev.budget, { maxCostUsd, maxTotalCalls, maxSceneCalls, maxRepairRounds, maxGuardRetries, rates })
    : new BudgetTracker({ maxCostUsd, maxTotalCalls, maxSceneCalls, maxRepairRounds, maxGuardRetries, rates });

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

  stage1.requireApprovedBeats(paths);
  const requested = onlyScenes == null ? [] : (Array.isArray(onlyScenes) ? onlyScenes : String(onlyScenes).split(',')).map(s => String(s).trim());
  if (batch || Number(concurrency) !== 1 || requested.length > 1) {
    fail('Mỗi lượt chỉ xử lý một cảnh, dùng --scene=<id> và bỏ --batch/--concurrency.', { code: 'SINGLE_SCENE_ONLY' });
  }
  const id = requested[0] ?? activeEpisodeScene(paths);
  if (!id) return saveState({ state: 'awaiting-final-review', nextCommand: null });
  const scene = selectScene(paths, storyBeats, id);
  const blockedBy = !allowUnapprovedPrevious && previousUnapprovedScene(paths, id);
  const status = state.scenes[id]?.status;
  const check = `node visual-editor/agent-runtime/orchestrator.mjs --series=${series} --episode=${episode} --scene=${id} --next`;
  const appliedRevision = readJson(join(paths.scenesDir, id + '.applied-doc.json'), null)?.revision;
  const review = readJson(join(paths.scenesDir, id + '.review.json'), null);
  const alreadyReviewed = !status && Number.isInteger(appliedRevision) && review?.documentRevision === appliedRevision && review.verdict === 'pass';
  if (blockedBy || (!force && (humanApproval(paths.episodeDir, id) || alreadyReviewed ||
      ['ready-for-human-review', 'detached'].includes(status) || (retryFailed && !RETRYABLE_STATUSES.has(status))))) {
    const paused = saveState({ state: 'awaiting-scene-approval', awaitingScene: blockedBy || id,
      ...(blockedBy ? { blockedScene: id, blockedBy } : {}), nextCommand: check });
    log(`Kiểm tra ${blockedBy || id} trước khi tiếp tục.\n  ${check}`);
    return { ...paused, paused: true };
  }

  // No catalog, TTS, Studio or model work before resolving a single, eligible scene.
  const inputs = sceneInputs(paths, id);
  const sceneFlags = extra => makeFlags({ scene: id, ...extra });
  client ??= new StudioClient({ base: studio });
  if (!existsSync(inputs.castingLock)) {
    if (!existsSync(inputs.castingDraft) || (existsSync(join(paths.episodeDir, 'casting-lock.json')) && !stage2.draftAwaitsApproval(readJson(inputs.castingDraft, null)))) {
      await stage2.main({ flags: sceneFlags(noImages ? { 'no-images': true } : {}), getAll: () => [] }, { client, log });
    }
  }
  if (existsSync(inputs.castingLock) && readJson(inputs.castingLock, null)?.derivedFrom === 'episode-lock' && !state.scenes[id]?.castingDerived) {
    state.scenes[id] = { ...state.scenes[id], castingDerived: true };
    appendAgentEvent(paths, { type: 'casting-derived', scene: id, from: 'episode-lock' });
  }
  if (!existsSync(inputs.castingLock)) {
    const nextCommand = `node visual-editor/pipeline/stage2-casting.mjs --series=${series} --episode=${episode} --scene=${id} --lock`;
    const paused = saveState({ state: 'awaiting-asset-approval', awaitingScene: id, nextCommand });
    log(`Duyệt tài nguyên ${id} tại ${inputs.boardMd}\n  ${nextCommand}`);
    return { ...paused, paused: true };
  }
  const resourceFile = join(paths.scenesDir, id + '.resources.json');
  if (!existsSync(resourceFile) || pauseOnAssetGaps) {
    const scouted = await sceneResources({ series, episode, sceneId: id, root, ...(pauseOnAssetGaps ? {} : { archive: null }) });
    appendAgentEvent(paths, { type: 'scene-resources', scene: id, actions: scouted.actions, toExtract: scouted.toExtract.length, gaps: scouted.gaps.length });
    if (pauseOnAssetGaps && (scouted.toExtract.length || scouted.gaps.length)) {
      state.scenes[id] = { ...state.scenes[id], status: 'needs-human-attention', toExtract: scouted.toExtract, gaps: scouted.gaps };
      log(`Kiểm tra tài nguyên scenes/${id}.resources.md trước khi tạo giọng đọc.`);
      return { ...saveState({ state: 'awaiting-asset-approval', awaitingScene: id, nextCommand: check }), paused: true };
    }
  }
  // Gate 2.5: the story names a thing the lock cannot show (not even by a stand-in) but the library/PSD archive has a
  // candidate → the human approves an extraction or declines it before any voice, timing or model work.
  // a scene already applied once was cast and directed before the gate existed: same rule as scene_next_step
  if (resourceGate && archive && !existsSync(join(paths.scenesDir, id + '.applied-doc.json'))) {
    const gate = sceneResourceGate({ paths, series, episode, sceneId: id, archive, studio });
    if (gate?.items.length) appendAgentEvent(paths, { type: 'resource-gate', scene: id, open: gate.blocking.length, declined: gate.declined.length, items: gate.items.map(i => ({ id: i.id, decision: i.decision?.decision ?? null, candidates: i.candidates.slice(0, 3).map(c => c.id) })) });
    if (gate?.open) {
      const nextCommand = `node visual-editor/pipeline/resource-gate.mjs --series=${series} --episode=${episode} --scene=${id}`;
      state.scenes[id] = { ...state.scenes[id], status: 'needs-human-attention', resourceGate: gate.blocking.map(i => ({ id: i.id, label: i.label, waiting: i.waiting, candidates: i.candidates.slice(0, 3).map(c => ({ id: c.id, name: c.name })) })) };
      log(`⏸ Cổng duyệt tài nguyên ${id}: ${gate.blocking.length} mục lời kể nhắc mà casting-lock chưa có (${gate.blocking.map(i => i.id).join(', ')}).\n  Xem scenes/${id}.resource-gate.md, duyệt (--approve) hoặc không tách (--decline):\n  ${nextCommand}`);
      return { ...saveState({ state: 'awaiting-resource-approval', awaitingScene: id, nextCommand }), paused: true };
    }
    if (state.scenes[id]?.resourceGate) { const { resourceGate: _done, ...rest } = state.scenes[id]; state.scenes[id] = rest; }
  }
  if (!timingReady(inputs, scene) || !loadEpisodeConfig(paths).projectId || !existsSync(join(paths.scenesDir, id + '.json'))) {
    await stage4.main({ flags: sceneFlags({ prepare: true, ...(title ? { title } : {}), ...(speed ? { speed: String(speed) } : {}) }) }, { client, prepareAudio, log });
  }
  const projectId = options.projectId ?? loadEpisodeConfig(paths).projectId;
  if (!projectId) fail('Không tìm thấy projectId sau bước prepare');
  const activeProvider = provider ?? resolveProvider({ provider: providerName, apiKey, baseUrl, model, directorModel, repairModel, reviewerModel, structuredOutput, fallbackModels });
  saveState({ state: 'directing', projectId, nextCommand: null, blockedScene: undefined, blockedBy: undefined, awaitingScene: undefined });
  appendAgentEvent(paths, { type: 'run-start', scenes: [id], singleSceneMode: true, provider: activeProvider.name ?? providerName, caps: { maxCostUsd: budget.maxCostUsd, maxTotalCalls: budget.maxTotalCalls, ...(Number.isFinite(budget.maxSceneCalls) ? { maxSceneCalls: budget.maxSceneCalls } : {}) } });
  const captureQueue = createSerialQueue();
  let budgetPaused = null;

  /** Reserve → call → settle, with an llm_call metric and event. Releases the reservation if the provider throws. */
  let sceneTokens = 0;
  const callLlm = async ({ role, sceneId, round, attempt, estimateInput, run }) => {
    const visual = role === 'vision-reviewer' || role.startsWith('v3c-');
    const model = visual ? (activeProvider.reviewerModel ?? activeProvider.model) : role === 'director-repair' ? (activeProvider.repairModel ?? activeProvider.model) : activeProvider.model;
    const outputTokens = options.v3c ? 16000 : role === 'vision-reviewer' ? 1500 : 4000;
    if (options.v3c && sceneTokens + estimateInput + outputTokens > 117223) {
      fail('Không đủ ngân sách token dự kiến cho lượt kế tiếp', { code: 'BUDGET_EXCEEDED', details: { reason: 'sceneTokens' } });
    }
    const ticket = budget.reserve({ model: model ?? 'default', scene: sceneId, inputTokens: estimateInput, outputTokens });
    let out;
    try { out = await withWatchdog(run(), stepTimeoutMs, `${role} ${sceneId}`); } catch (err) { budget.release(ticket); throw err; }
    const entry = budget.settle(ticket, { role, scene: sceneId, model: out.model ?? model ?? 'default', ...(out.usage ?? {}), durationMs: out.durationMs ?? 0, attempts: out.attempts ?? 1 });
    sceneTokens += entry.inputTokens + entry.outputTokens;
    appendMetric(paths, { event: 'llm_call', series, episode, ...entry, round, attempt, structured: out.structured ?? null });
    appendAgentEvent(paths, { type: 'llm-call', scene: sceneId, role, round, attempt, structured: out.structured ?? null, schemaLevel: out.schemaLevel ?? null, keyIndex: out.keyIndex ?? null, fallbackFrom: out.fallbackFrom ?? null, model: entry.model, costUsd: entry.costUsd, inputTokens: entry.inputTokens, outputTokens: entry.outputTokens });
    return out;
  };

  async function directScene(sceneId) {
    const dirFile = join(paths.scenesDir, `${sceneId}.json`);
    const sbFile = storyboardPath(paths, sceneId);
    const revFile = join(paths.scenesDir, `${sceneId}.review.json`);
    let finalSceneState = { status: 'failed', rounds: 0, documentRevision: null, defects: [] };
    let runDefects = [];          // defects from THIS run only (a review.json from an older run is stale on round 1)
    let reviewValidationErrors = [];
    let selected = null, guide = '';
    let round = 0;
    const event = (type, extra = {}) => appendAgentEvent(paths, { type, scene: sceneId, round, ...extra });
    // step checkpoint: survives a crash/kill mid-scene; a retry with the same direction skips the paid director call
    const prevCheckpoint = state.scenes[sceneId]?.checkpoint ?? null;
    const initialDir = readJson(dirFile, null);
    const appliedDoc = readJson(join(paths.scenesDir, `${sceneId}.applied-doc.json`), null);
    const resumeApplied = Boolean(prevCheckpoint && ['applied', 'captured', 'reviewed'].includes(prevCheckpoint.step) && prevCheckpoint.directionSha === directionSha(initialDir));
    let stableDirection = (resumeApplied || (initialDir && appliedDoc?.directionSha && appliedDoc.directionSha === directionSha(initialDir)))
      ? structuredClone(initialDir)
      : null;
    const storyQuotes = Object.fromEntries(((storyBeats.scenes.find(s => s.id === sceneId)?.beats) ?? []).map(b => [b.id, b.quote]));
    const checkpoint = (step, extra = {}) => { state.scenes[sceneId] = { ...(state.scenes[sceneId] ?? {}), status: 'in-progress', checkpoint: { round, step, at: new Date().toISOString(), ...extra } }; saveState({}); };
    event('scene-start');
    const gapTracker = createGapTracker(), assetGaps = [], keeper = createRoundKeeper();
    let prevReviewDefects = [], lastGuardFindings = [];
    let sentToRepair = [], codeFixedLast = [], lastRecheck = null;  // defects the previous round tried to fix (re-checked on the same cut)

    try {
      for (round = 1; round <= budget.maxRepairRounds + 1; round++) {
        let guardErrors = [];
        let guardPassed = false;
        let best = null;
        let applyRes = null;
        let detached = null;

        for (let attempt = 1; attempt <= budget.maxGuardRetries + 1; attempt++) {
          const briefRes = await stage4.main({ flags: makeFlags({ brief: sceneId, recipes: true, ...(round === 1 ? { 'ignore-review': true } : {}) }) }, { log, archive });
          if (round === 1 && attempt === 1 && briefRes.resourceProposals?.length) {
            // story needs a thing the casting lock lacks but the library/PSD archive has: a proposal for the human, never an extraction
            appendAgentEvent(paths, { type: 'resource-proposals', scene: sceneId, proposals: briefRes.resourceProposals.map(p => ({ beats: p.beats, need: p.need, near: p.near, candidates: p.candidates.slice(0, 3) })) });
            state.scenes[sceneId] = { ...state.scenes[sceneId], resourceProposals: briefRes.resourceProposals.length };
          }
          const currentDirection = readJson(dirFile, null);
          const storyboard = readJson(sbFile, null);
          let reviewDefects = round === 1 ? [] : runDefects;
          let preFixed = null;
          guide = briefRes.systemGuide ?? '';
          if (!selected && round >= 2 && attempt === 1 && reviewDefects.length && currentDirection) {
            // common defect classes are fixed in code first (free); only what is left goes to the repair model
            const fx = fixReviewDefects(currentDirection, reviewDefects);
            if (fx.fixed.length) {
              preFixed = fx.direction; codeFixedLast = fx.fixed; reviewDefects = fx.remaining;
              writeJson(dirFile, preFixed);
              event('review-fix', { fixed: fx.fixed, left: fx.remaining.length });
            }
          }
          const defectImages = reviewDefects.length ? await loadDefectImages(paths, reviewDefects) : [];
          const role = (attempt >= 2 || round >= 2) ? 'director-repair' : 'director';
          const promptChars = (briefRes.dynamicMarkdown ?? briefRes.markdown ?? '').length + (briefRes.systemGuide ?? '').length + JSON.stringify(currentDirection ?? '').length;
          const resumed = resumeApplied && round === 1 && attempt === 1;
          if (resumed) event('resume', { from: prevCheckpoint.step, round: prevCheckpoint.round });
          // every defect of this round was fixed in code: no repair call
          const codeOnly = Boolean(preFixed) && !reviewDefects.length && !guardErrors.length;
          const dirOut = selected ? { direction: selected } : resumed ? { direction: currentDirection } : codeOnly ? { direction: preFixed } : await callLlm({
            role, sceneId, round, attempt, estimateInput: Math.ceil(promptChars / 3),
            run: () => activeProvider.directScene({
              sceneId,
              briefMarkdown: briefRes.dynamicMarkdown ?? briefRes.markdown,
              systemGuide: briefRes.systemGuide,
              outputSchema: briefRes.outputSchema,
              currentDirection: preFixed ?? currentDirection,
              storyboard,
              guardErrors,
              reviewDefects,
              ...(defectImages.length ? { defectImages } : {}),
              palettes: castPalettes(currentDirection, readJson(inputs.castingLock, null)),
              storyQuotes,
              round,
              attempt,
            }),
          });
          selected = null;
          const noop = attempt >= 2 && JSON.stringify(dirOut.direction) === JSON.stringify(preFixed ?? currentDirection);
          let direction = dirOut.direction;
          writeJson(dirFile, direction);

          // the draft review (on by default) has Studio compile the draft and measures every camera key: a defect it finds
          // goes back to the director here, before apply, capture or a vision-reviewer call is spent on it
          const runGuard = async () => {
            const res = await stage4.main({ flags: makeFlags({ scene: sceneId, ...(options.draftReview !== false ? { 'draft-review': 'if-available' } : {}) }) }, { client, log });
            const dr = res?.[0]?.draftReview;
            if (dr) event('draft-review', { attempt, score: dr.score, errors: dr.errors.length, warnings: dr.warnings.length, rules: [...new Set(dr.findings.map(f => f.rule))] });
            const transition = res?.[0]?.transition;
            if (transition) state.continuity = { scene: sceneId, errors: transition.errors.length, warnings: transition.warnings.length, transitions: [transition] };
            process.exitCode = 0; // internal retry loop handles guard errors explicitly
            return { errors: res?.[0]?.errors ?? [], warnings: res?.[0]?.warnings?.length ?? 0, findings: res?.[0]?.warnings ?? [], planInvalid: Boolean(res?.[0]?.planInvalid) };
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
              stableDirection = structuredClone(direction);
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
          const step = keepBestAttempt(best, { attempt, errors: errs, direction, planInvalid: guard.planInvalid || errs !== guard.errors });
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
          if (stableDirection) writeJson(dirFile, stableDirection);
          finalSceneState = { status: 'blocked-guard', rounds: round, errors: guardErrors, defects: [], ...(stableDirection ? { keptAppliedRevision: true } : {}) };
          break;
        }

        // (applied to Studio 3022 inside the guard loop above)

        // Stage 5 Tier-2 capture + review-packet (serialized 1 slot at a time to avoid 429 busy)
        await withWatchdog(captureQueue.run(() => stage5.main({ flags: makeFlags({ project: projectId, scene: sceneId, 'every-cut': true }) }, { client, log })), stepTimeoutMs, `capture ${sceneId}`);
        checkpoint('captured', { directionSha: directionSha(readJson(dirFile, null)) });
        const packet = readJson(join(paths.scenesDir, `${sceneId}.review-packet.json`));
        const boardImages = await loadBoardImages(paths, packet, options.v3c ? { maxCuts: 32, cutWidth: 512 } : {});
        event('capture', { documentRevision: packet.documentRevision, images: boardImages.length, pixelFindings: (packet.pixelFindings ?? []).length });

        const revOut = await callLlm({
          role: 'vision-reviewer', sceneId, round, attempt: 1, estimateInput: 1200 + boardImages.length * 300,
          run: () => activeProvider.reviewScene({ sceneId, packet, boardImages, round, validationErrors: reviewValidationErrors, ...(sentToRepair.length ? { recheck: sentToRepair.map(d => ({ cutId: d.cutId, ruleId: d.ruleId, observed: d.observed })) } : {}) }),
        });
        writeJson(revFile, revOut.review);

        const valRes = await stage5.main({ flags: makeFlags({ 'validate-review': sceneId }) }, { log });
        process.exitCode = 0;
        const valid = valRes?.[0]?.ok;
        reviewValidationErrors = valid ? [] : (valRes?.[0]?.errors ?? []);
        const pixelDefects = (packet.pixelFindings ?? []).filter(f => f.severity !== 'minor').map(f => ({ cutId: f.cutId, ruleId: f.ruleId, severity: f.severity, observed: `[pixel:${f.check}] ${f.observed}`, fixHint: 'Kiểm lại layer/ánh sáng/khung của cut này' }));
        // each defect is anchored to its cut of the direction and to the frame the reviewer saw
        const allDefects = valid ? anchorDefects([...(revOut.review.defects ?? []), ...pixelDefects], { direction: readJson(dirFile, null), cutImages: packet.boards?.cutImages }) : runDefects;
        if (valid && sentToRepair.length) {
          // re-check on the same cut: what the last repair (code or model) fixed, what is still there, what is new
          const rc = recheckDefects(sentToRepair, allDefects);
          lastRecheck = { round, fixed: rc.fixed.map(d => `${d.cutId} ${d.ruleId}`), persisted: rc.persisted.map(d => `${d.cutId} ${d.ruleId}`), added: rc.added.map(d => `${d.cutId} ${d.ruleId}`), codeFixed: codeFixedLast.map(f => `${f.cutId} ${f.ruleId}: ${f.how}`) };
          event('recheck', lastRecheck);
        }
        // route: only what the director can change goes back into a repair round
        const routed = valid ? routeDefects(allDefects, { planFindings: lastGuardFindings, previous: prevReviewDefects, trust: trustPolicy }) : { director: allDefects, story: [], asset: [], human: [] };
        runDefects = routed.director;
        sentToRepair = routed.director; codeFixedLast = [];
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
        // Search once after the first validated review. The next round runs the
        // normal draft guard, apply, Tier-2 review and best-round rollback.
        if (options.v3c && valid && round === 1 && budget.maxRepairRounds > 0 &&
            !handOff.length && (runDefects.length || revOut.review.verdict === 'pass') &&
            budget.sceneCallsInRun(sceneId) + 3 <= budget.maxSceneCalls && budget.totalCalls + 3 <= budget.maxTotalCalls) {
          const folder = join(paths.scenesDir, '_v3c', sceneId, String(packet.documentRevision));
          const { direction: choice, ...report } = await exploreCuts({
            folder, packet, direction: readJson(dirFile), defects: runDefects, quotes: storyQuotes,
            guide, images: boardImages,
            maxCuts: options.v3cCuts ?? 4,
            ask: async (kind, prompt, images) => (await callLlm({
              role: 'v3c-' + kind, sceneId, round, attempt: 1,
              estimateInput: Math.ceil(prompt.length / 2) + images.length * 1200,
              run: () => activeProvider.compareCuts({ prompt, images }),
            })).json,
            compile: async candidate => {
              const [trial] = await stage4.main({ flags: makeFlags({ scene: sceneId }) }, { candidate: structuredClone(candidate), client, log });
              return trial.errors.length ? null : trial.plan;
            },
            preview: async (plan, frames) => {
              const res = await withWatchdog(client.json('/api/scene-plans/preview', { method: 'POST', body: { plan, frames } }), stepTimeoutMs, 'V3-C preview');
              return frames.map(frame => Buffer.from(res.frames.find(f => f.frame === frame).pngBase64, 'base64'));
            },
          });
          event('v3c', report);
          if (report.changed.length) {
            selected = choice;
            continue;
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
      // Never leave an un-guarded repair draft overwriting a previously applied direction on disk (keeps checkpoint.directionSha aligned).
      if (stableDirection) writeJson(dirFile, stableDirection);
      // Save a recoverable status for this scene after a provider or budget failure.
      if (err?.code === 'BUDGET_EXCEEDED') {
        budgetPaused = err;
        finalSceneState = { status: 'paused-budget', rounds: round, note: err.message, reason: err.details?.reason ?? null, defects: [] };
      } else {
        finalSceneState = { status: 'failed', rounds: round, error: { code: err?.code ?? 'ERROR', message: String(err?.message ?? err).slice(0, 500) }, defects: [] };
      }
    }

    const keepCheckpoint = ['failed', 'paused-budget'].includes(finalSceneState.status) ? state.scenes[sceneId]?.checkpoint : null;
    if (lastRecheck) finalSceneState = { ...finalSceneState, recheck: lastRecheck };
    state.scenes[sceneId] = { ...finalSceneState, ...(assetGaps.length ? { assetRequests: assetGaps } : {}), ...(keepCheckpoint ? { checkpoint: keepCheckpoint } : {}) };
    event('scene-end', { status: finalSceneState.status, ...(finalSceneState.error ? { error: finalSceneState.error } : {}) });
    saveState({});
  }
  await directScene(id);

  if (budgetPaused) {
    const reason = budgetPaused.details?.reason === 'sceneTokens' ? '' : budgetPaused.details?.reason === 'maxSceneCalls'
      ? `--max-scene-calls=${(budget.maxSceneCalls || 12) * 2}`
      : budgetPaused.details?.reason === 'maxTotalCalls'
        ? `--max-calls=${budget.maxTotalCalls * 2}`
        : `--max-cost=${Math.max(1, Math.ceil(budget.maxCostUsd * 2))}`;
    const nextCommand = options.v3c
      ? `npm.cmd run agent:produce -- --series=${series} --episode=${episode} --scene=${id} --preflight ${reason}`
      : `node visual-editor/agent-runtime/orchestrator.mjs --series=${series} --episode=${episode} --scene=${id} --retry-failed ${reason}`;
    const paused = saveState({ state: 'paused-budget', projectId, nextCommand });
    appendAgentEvent(paths, { type: 'run-paused', reason: budgetPaused.details?.reason ?? null, costUsd: budget.estimatedCostUsd });
    log(`⏸ Dừng vì ngân sách: ${budgetPaused.message}\n  Tiếp tục khi đồng ý nâng trần: ${nextCommand}`);
    return { ...paused, paused: true, nextCommand };
  }

  // Stop after this scene for human review (Rule A1 — never auto-export MP4)
  if (state.continuity?.scene === id) appendAgentEvent(paths, { type: 'continuity', ...state.continuity });
  const finalState = saveState({ state: 'awaiting-scene-approval', awaitingScene: id, nextCommand: check });
  appendAgentEvent(paths, { type: 'run-end', scene: id, state: finalState.state, costUsd: budget.estimatedCostUsd, calls: budget.totalCalls });
  log(`Kết quả ${id}: ${state.scenes[id]?.status}. Xem bước tiếp theo bằng ${check}`);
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
    for (const id of ids) { const r = await sceneNextStep({ series: flags.series, episode: flags.episode, sceneId: id, root: flags.root ? resolve(flags.root) : undefined }); rows.push(r); log(`${id.padEnd(5)} → ${r.next.padEnd(20)} ${r.why}${r.command ? `\n  ${r.command}` : ""}`); }
    process.exitCode = 0;
    return rows;
  }
  // IDE-only by default: the autonomous loop calls a paid model only with an explicit --real-api opt-in
  // (keys may still sit in env or ~/.doyin/gemini-keys.txt, so the presence of a key is NOT consent).
  const wanted = String(flags.provider ?? 'mock').toLowerCase();
  if (wanted !== 'mock' && flags['real-api'] !== true && !deps.provider) fail(`Provider "${wanted}" gọi model trả phí — cần thêm cờ --real-api để xác nhận. Không dùng API thì dùng chế độ IDE: agent (Antigravity/Claude Code/Codex) gọi MCP scene_next_step, hoặc chạy agent:run -- --next để xem bước kế tiếp từng cảnh.`, { code: 'REAL_API_NOT_ALLOWED' });
  const num = key => flags[key] !== undefined ? Number(flags[key]) : undefined;
  const v3c = Boolean(flags.v3c);
  const v3cCuts = num('v3c-cuts') ?? 4;
  if (v3c && (!Number.isInteger(v3cCuts) || v3cCuts < 1 || v3cCuts > 4)) fail('--v3c-cuts cần từ 1 đến 4');
  if (v3c && !deps.provider && !['anthropic', 'anthropic-compatible'].includes(wanted)) fail('--v3c cần --provider=anthropic');
  return runAgentEpisode({
    v3c, v3cCuts,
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
    concurrency: flags.concurrency ? Number(flags.concurrency) : 1,
    batch: Boolean(flags.batch || flags['all-scenes']),
    allowUnapprovedPrevious: Boolean(flags['allow-unapproved-prev']),
    pauseOnAssetGaps: Boolean(flags['pause-on-gaps']),
    resourceGate: !flags['no-resource-gate'],
    archive: flags['no-archive'] ? null : await openPsdArchive(),
    // caps left undefined fall back to the saved run, then to defaults (CLI always wins when given)
    maxRepairRounds: num('max-rounds'),
    maxGuardRetries: num('max-guard-retries'),
    maxCostUsd: num('max-cost'),
    maxTotalCalls: num('max-calls'),
    maxSceneCalls: num('max-scene-calls') ?? 12,
    providerName: flags.provider ?? 'mock',
    model: flags.model ?? (v3c ? 'deepseek-v4-pro' : undefined),
    directorModel: flags['director-model'],
    repairModel: flags['repair-model'] ?? (v3c ? 'claude-sonnet-4-6' : undefined),
    reviewerModel: flags['reviewer-model'] ?? (v3c ? 'claude-sonnet-4-6' : undefined),
    baseUrl: flags['base-url'],
    structuredOutput: flags['no-structured'] ? false : undefined,
    fallbackModels: flags['fallback-models'] !== undefined ? String(flags['fallback-models']).split(',').map(s => s.trim()).filter(Boolean) : undefined,
  }, deps);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
