import { join } from 'node:path';
import { readJson } from './common.mjs';
import { isDslStage, expandStagedDirection } from './direction-dsl.mjs';
import {
  resolveSpeakerAlias,
  MAX_CUT_FRAMES,
  LONG_CUT_FRAMES,
  MAX_AUTHORING_OPS,
  OPS_WARN,
  MIN_INTENT_CHARS,
} from './direction-rules.mjs';
import { expandRecipes } from './shot-recipes.mjs';
import { resolveWordAnchors, wordTimingsPath } from './word-timing.mjs';
import { statSync } from 'node:fs';
import { sceneInputs } from './scene-scope.mjs';
import {
  buildEpisodeWorldStates,
  validateWorldTransition,
} from '../../../projects/src/production/world-state.mjs';
import {
  loadSemanticRegistry,
  locationStageFor,
  poseBlacklistFor,
} from '../../../assets/src/semantic-catalog.mjs';
import {
  containsLoopKey,
  cutSignature,
  hasMovement,
  estimateAuthoringOps,
  propOverFeetWarnings,
  stillSceneWarning,
} from './direction-motion.mjs';
import { validatePlanAll, expandBeatCuts, DEFAULT_STAGE } from '../../../studio/src/scene-plan.mjs';
import { extractDialogue } from './stage1-beats.mjs';
import { assetNameOf } from './direction-plan.mjs';
import { ruleChecks, mentionedPropChecks, bodyPathChecks } from './rule-guards.mjs';
import { storyboardActions, storyboardShows } from './storyboard.mjs';
import { beatFxGaps } from './scene-props.mjs';
import { dialogueChecks } from './dialogue-checks.mjs';
import { rhythmWarnings } from '../../../studio/src/rhythm/index.mjs';
import { critiqueScene } from '../critic/index.mjs';

/**
 * Auto-Guard. Returns {errors[], warnings[], stats}. Errors block `--apply`.
 * plan: composed plan; timingLock supplies each beat's total frames (pauses included).
 */
/** One line per structured schema error: "Kế hoạch cảnh: <path>: <message> → <fix>". */
export const formatPlanError = (e) =>
  `Kế hoạch cảnh: [${e.code}] ${e.path}: ${e.message}${e.fix ? ` → ${e.fix}` : ''}`;

/** World state at the start of `sceneId`: fold the unbroken run of earlier scenes (story order) that already have a
 *  direction file. If the scene right before is not directed yet there is no trustworthy state, so this returns null. */
/** Read a scene direction with Shot Recipes expanded into plain cuts (authoring stays compact on disk). */
export function readDirection(
  paths,
  sceneId,
  { castingLock, storyBeats, prevState, timingLock, candidate } = {},
  fallback = null,
) {
  const file = join(paths.scenesDir, `${sceneId}.json`);
  const raw = candidate ?? readJson(file, fallback);
  if (!raw || typeof raw !== 'object') return raw;
  const staging = isDslStage(raw)
    ? expandStagedDirection(raw, { castingLock, storyBeats, sceneId, resolveSpeaker: resolveSpeakerAlias })
    : null;
  const res = staging ?? expandRecipes(raw, { castingLock, storyBeats, prevState });
  let doc = res.direction;
  const errors = [...res.errors];
  // word anchors (atWord / cutAtWords) → ratios and frames from word-timings.json; unresolved anchors are errors
  if (JSON.stringify(doc).includes('"atWord"') || JSON.stringify(doc).includes('"cutAtWords"')) {
    const w = resolveWordAnchors(
      doc,
      readJson(wordTimingsPath(paths), null),
      timingLock ?? readJson(paths.timingLock, null),
    );
    doc = w.direction;
    errors.push(...w.unresolved.map((u) => `[B7] ${u} — chạy word-timing.mjs --align hoặc bỏ mốc chữ`));
  }
  if (staging) {
    const directionBytes =
      statSync(file, { throwIfNoEntry: false })?.size ?? Buffer.byteLength(JSON.stringify(raw));
    return Object.defineProperty(doc, '_staging', {
      value: { ...staging, direction: doc, directionBytes, errors },
      enumerable: false,
    });
  }
  return errors.length || res.expanded.length || doc !== res.direction
    ? Object.defineProperty(doc, '_recipes', { value: { ...res, errors }, enumerable: false })
    : raw;
}

export function worldStateBefore(paths, { storyBeats, castingLock, sceneId, series, episode }) {
  const order = (storyBeats?.scenes ?? []).map((s) => s.id),
    idx = order.indexOf(sceneId);
  if (idx <= 0) return null;
  const run = [],
    locks = new Map();
  for (let i = idx - 1; i >= 0; i--) {
    const previous = sceneInputs(paths, order[i]);
    const lock = previous.castingLock ? readJson(previous.castingLock, castingLock) : castingLock;
    locks.set(order[i], lock);
    const d = readDirection(previous, order[i], { castingLock: lock, storyBeats });
    if (!d) break;
    run.unshift(d);
  }
  if (!run.length) return null;
  try {
    return buildEpisodeWorldStates(run, { series, episode, castingLock, storyBeats, sceneLocks: locks })
      .finalState;
  } catch {
    return null;
  }
}

/** W1–W5 continuity of one scene against the state left by the previous scene ([] when there is none). */
export function worldContinuityCheck({ prevState, direction, castingLock, storyScene }) {
  if (!prevState?.sceneId) return { errors: [], warnings: [] };
  try {
    const r = validateWorldTransition(prevState, direction, { castingLock, storyScene });
    return { errors: r.errors, warnings: r.warnings };
  } catch (err) {
    return { errors: [], warnings: [`[world-state] không tính được trạng thái liên cảnh: ${err.message}`] };
  }
}

/** Episode-wide continuity pass over every directed scene in story order. */
export function episodeContinuity(paths, { storyBeats, castingLock, series, episode }) {
  const locks = new Map();
  const directions = (storyBeats?.scenes ?? [])
    .map((s) => {
      const inputs = sceneInputs(paths, s.id);
      const lock = inputs.castingLock ? readJson(inputs.castingLock, castingLock) : castingLock;
      locks.set(s.id, lock);
      return readDirection(inputs, s.id, { castingLock: lock, storyBeats });
    })
    .filter(Boolean);
  if (directions.length < 2) return { transitions: [], totalErrors: 0, totalWarnings: 0 };
  const r = buildEpisodeWorldStates(directions, {
    series,
    episode,
    castingLock,
    storyBeats,
    sceneLocks: locks,
  });
  return { transitions: r.transitions, totalErrors: r.totalErrors, totalWarnings: r.totalWarnings };
}

export function guardScene({
  plan,
  timingLock,
  castingLock,
  seriesBible,
  registry = loadSemanticRegistry(),
  rawMarks,
  compiled,
  stageIR,
  document,
  criticOptions,
  storyboard = null,
}) {
  const errors = [],
    warnings = [];
  // Auto-loop keys are reported first and by name: the schema would also reject them, but only as "unknown field".
  for (const beat of plan.beats ?? [])
    for (const [ci, cut] of (beat.cuts ?? [beat]).entries())
      if (containsLoopKey(cut))
        errors.push(
          `beat ${beat.id}${beat.cuts ? `[${ci}]` : ''}: cấm repeats/loop tự lặp cut; hãy đạo diễn từng cut khác nhau`,
        );
  {
    const v = validatePlanAll(plan);
    if (!v.ok)
      return {
        errors: [...errors, ...v.errors.map(formatPlanError)],
        warnings,
        stats: {},
        planErrors: v.errors,
      };
  }
  const timedBeats = [];
  for (const beat of plan.beats) {
    const entry = timingLock.beats?.[beat.id];
    if (!entry) {
      errors.push(`beat ${beat.id}: thiếu trong timing-lock (chạy stage3)`);
      continue;
    }
    timedBeats.push({ ...beat, frames: entry.frames });
  }
  const flat = [];
  for (const beat of timedBeats)
    for (const cut of expandBeatCuts(beat))
      flat.push({ beat, cut, label: `beat ${beat.id}${beat.cuts ? `[${cut.index}]` : ''}` });
  let longest = { frames: 0, label: '' },
    wideStreak = 0;
  flat.forEach(({ beat, cut, label }, i) => {
    if (i > 0 && cutSignature(cut) === cutSignature(flat[i - 1].cut))
      errors.push(
        `${label}: trùng hệt cấu hình của cut liền trước (${flat[i - 1].label}) — đổi shot/camera/diễn xuất hoặc gộp thành một cut`,
      );
    if (cut.frames > MAX_CUT_FRAMES)
      errors.push(
        `${label}: dài ${cut.frames}f (${(cut.frames / 30).toFixed(1)}s) > ${MAX_CUT_FRAMES}f — chia thêm cut trong beat.cuts[]`,
      );
    else if (cut.frames > LONG_CUT_FRAMES && !hasMovement(cut, beat, plan))
      warnings.push(
        `${label}: dài ${(cut.frames / 30).toFixed(1)}s (> 3.5s) mà không có camera/chuyển động/faceSteps — dễ thành slideshow`,
      );
    const isStaticWide =
      (cut.shot ?? 'medium') === 'wide' && !cut.angle && !cut.eyeCut && !cut.reactionCorner && !cut.focusRack;
    wideStreak = isStaticWide ? wideStreak + 1 : 0;
    if (wideStreak >= 3)
      warnings.push(
        `${label}: ${wideStreak} cut liên tiếp đều dùng shot="wide" tĩnh — đổi sang medium/close/ots/reverse/eyeCut để tránh khung hình đứng đều`,
      );
    if (cut.frames > longest.frames) longest = { frames: cut.frames, label };
  });
  const ops = estimateAuthoringOps(plan, timedBeats);
  if (ops > MAX_AUTHORING_OPS)
    errors.push(`ước tính ${ops} authoring ops > ${MAX_AUTHORING_OPS}/cảnh — chia cảnh thành hai file`);
  else if (ops > OPS_WARN)
    warnings.push(`ước tính ${ops} authoring ops (giới hạn ${MAX_AUTHORING_OPS}) — sắp chạm trần`);
  const movingCam = (c) =>
    (typeof c.camera === 'string' ? c.camera : c.camera?.type) &&
    (typeof c.camera === 'string' ? c.camera : c.camera?.type) !== 'off';
  if (
    plan.persistStage &&
    plan.flatCamera !== true &&
    plan.lockedStage !== true &&
    (plan.beats ?? []).some((b) => (b.cuts ?? [b]).some(movingCam))
  )
    warnings.push(
      '[D3] persistStage có camera chuyển động nhưng chưa bật "flatCamera": true — khi zoom, nền/đạo cụ/nhân vật sẽ trượt lệch nhau (parallax)',
    );
  // speech vs. the verbatim quote
  for (const beat of timedBeats) {
    const quotedSegs = extractDialogue(beat.quote ?? '').filter((seg) => seg.quoted);
    const quoted = quotedSegs.length > 0;
    const hasCutSpeech = Boolean(beat.cuts?.some((c) => c.speech !== undefined));
    const speeches = [beat.speech, ...(beat.cuts ?? []).map((c) => c.speech)].filter((v) => v !== undefined);
    if (!quoted && speeches.some((sp) => sp && typeof sp === 'object' && sp.fromQuote === true))
      errors.push(
        `beat ${beat.id}: là lời dẫn (không có câu trong ngoặc kép) nhưng gắn speech.fromQuote — bỏ speech hoặc dùng speech.text`,
      );
    if (
      quotedSegs.length >= 2 &&
      beat.speech &&
      typeof beat.speech === 'object' &&
      beat.speech.fromQuote === true &&
      !hasCutSpeech
    )
      errors.push(
        `beat ${beat.id}: có ${quotedSegs.length} câu thoại "..." (có thể thuộc 2 người nói khác nhau) nhưng dùng chung 1 beat.speech.fromQuote — hãy chuyển speech vào từng cut với {"who":"…","text":"…"} (hoặc {"prop":"<propId>","title":"…","color":"#dc2626","text":"…"}) để đúng người nói`,
      );
    if (quoted && !speeches.length)
      warnings.push(
        `beat ${beat.id}: có câu thoại trong ngoặc kép nhưng chưa khai báo speech (ví dụ {"who":"…","fromQuote":true})`,
      );
  }
  // poseBlacklist + stage geometry + spatial continuity
  const MOVE_MOTIONS = new Set([
    'dash-left',
    'dash-right',
    'run-left',
    'run-right',
    'slide-in-left',
    'slide-in-right',
    'step-in',
    'leap-out-left',
    'leap-out-right',
    'drop-in',
    'walk-in-left',
    'walk-in-right',
  ]);
  const lastActorPos = new Map();
  for (const { beat, cut, label } of flat) {
    const locAsset = (cut.location ?? beat.location)?.asset ?? plan.location.asset;
    const locName = assetNameOf(
      Object.keys(castingLock.locations ?? {}).find((k) => castingLock.locations[k].asset === locAsset) ??
        locAsset,
      castingLock,
    );
    const stageEntry = locationStageFor(locName, registry) ?? {};
    const [minX, maxX] =
      Array.isArray(stageEntry.walkableX) && stageEntry.walkableX.length === 2
        ? stageEntry.walkableX
        : [180, 1740];
    const slots = { ...DEFAULT_STAGE.slots, ...stageEntry.slots };
    const isAngleCut = cut.angle === 'reverse' || cut.angle === 'ots';
    for (const a of cut.actors ?? []) {
      const castEntry = castingLock.cast?.[a.who],
        assetName = castEntry?.assetName;
      const faces = [a.face, ...(a.faceSteps ?? []).map((f) => f.face)].filter((f) => f !== undefined);
      if (castEntry?.omitFace && faces.length)
        errors.push(
          `${label}: ${a.who} có omitFace (mặt nạ/không đè mặt) nhưng cut vẫn gán face "${faces[0]}" — bỏ face và faceSteps.face`,
        );
      const outside = (value, palette, all) =>
        typeof value === 'string' &&
        palette &&
        Object.keys(palette).length > 0 &&
        !Object.entries(palette).some(
          ([k, v]) => k === value.trim() || String(v).toLowerCase() === value.trim().toLowerCase(),
        ) &&
        !(all ?? []).includes(value.trim());
      for (const pose of [a.pose, ...(a.faceSteps ?? []).map((f) => f.pose)])
        if (outside(pose, castEntry?.posePalette, castEntry?.inventory?.poses))
          warnings.push(
            `${label}: pose "${pose}" của ${a.who} không có trong asset (ngoài palette và inventory) — Reviewer cần xem kỹ`,
          );
      if (!castEntry?.omitFace)
        for (const face of faces)
          if (outside(face, castEntry?.facePalette, castEntry?.inventory?.faces))
            warnings.push(
              `${label}: face "${face}" của ${a.who} không có trong asset (ngoài palette và inventory) — Reviewer cần xem kỹ`,
            );
      const poses = [a.pose, ...(a.faceSteps ?? []).map((s) => s.pose)].filter((p) => typeof p === 'string');
      for (const pose of poses)
        if (poseBlacklistFor(assetName, registry).includes(pose.trim()))
          errors.push(`${label}: pose "${pose}" của ${a.who} (${assetName}) nằm trong poseBlacklist`);
      if (Array.isArray(a.path) && a.path.length >= 2 && Number.isFinite(a.path.at(-1)?.x)) {
        lastActorPos.set(a.who, { loc: locAsset, x: a.path.at(-1).x, label });
      }
      if (a.at === undefined || a.at === 'keep') continue;
      const x = typeof a.at === 'number' ? a.at : slots[a.at];
      if (!Number.isFinite(x)) continue;
      const positionFindings = rawMarks?.has(`${label}:${a.who}`) ? warnings : errors;
      if (x < minX || x > maxX)
        positionFindings.push(
          `${label}: ${a.who} đứng x=${x} ngoài walkableX [${minX}, ${maxX}] của "${locName}"`,
        );
      for (const z of stageEntry.forbiddenZones ?? [])
        if (x >= z.xMin && x <= z.xMax)
          positionFindings.push(
            `${label}: ${a.who} đứng x=${x} trong vùng cấm "${z.label ?? 'vật cản'}" [${z.xMin}..${z.xMax}]`,
          );
      const prev = lastActorPos.get(a.who);
      const hasMoveMotion = Array.isArray(a.motion)
        ? a.motion.some((m) => MOVE_MOTIONS.has(typeof m === 'string' ? m : m?.type))
        : MOVE_MOTIONS.has(typeof a.motion === 'string' ? a.motion : a.motion?.type);
      const hasPath = Array.isArray(a.path) && a.path.length >= 2;
      if (prev && prev.loc === locAsset && !isAngleCut && !a.enter && !hasMoveMotion && !hasPath) {
        const delta = Math.abs(x - prev.x);
        if (delta >= 450 || (delta >= 220 && (cut.shot ?? 'medium') !== 'close')) {
          positionFindings.push(
            `${label}: ${a.who} nhảy vị trí đột ngột (x=${prev.x} → x=${x}) trên cùng bối cảnh "${locName}" — giữ nguyên "at" (hoặc "keep") để ổn định trục không gian, chỉ đổi vị trí khi có motion di chuyển (step-in/dash-*/run-*/slide-in-*) hoặc đổi bối cảnh`,
          );
        }
      }
      lastActorPos.set(a.who, {
        loc: locAsset,
        x: hasPath && Number.isFinite(a.path.at(-1)?.x) ? a.path.at(-1).x : x,
        label,
      });
    }
    for (const w of [].concat(cut.leave ?? [])) lastActorPos.delete(w);
    for (const w of [].concat(cut.eyeCut?.who ?? []))
      if (!(cut.actors ?? []).some((a) => a.who === w) && !plan.persistStage)
        warnings.push(`${label}: eyeCut.who "${w}" không đứng trong cut`);
    if (
      plan.persistStage &&
      cut.props?.length > 0 &&
      !cut.actors?.length &&
      !cut.solo &&
      !(plan.lockedStage && cut.focusProp) &&
      !cut.leave?.length
    ) {
      errors.push(
        `${label}: cut đặc tả đạo cụ (actors: []) khi persistStage=true nhưng thiếu "solo": true — nhân vật cut trước sẽ bị kéo sang đứng đè sau đạo cụ; hãy thêm "solo": true`,
      );
    }
  }
  const ir = stageIR ?? compiled?.stageIR;
  const doc = document ?? compiled?.document;
  {
    const locationNameOf = (asset) =>
      castingLock
        ? assetNameOf(
            Object.keys(castingLock.locations ?? {}).find((k) => castingLock.locations[k]?.asset === asset) ??
              asset,
            castingLock,
          )
        : asset;
    const r = ruleChecks(plan, flat, DEFAULT_STAGE.groundY, {
      seriesBible,
      locationNameOf,
      stageIR: ir,
      actions: storyboardActions(storyboard),
    });
    errors.push(...r.errors);
    warnings.push(...r.warnings);
  }
  if (castingLock) errors.push(...beatFxGaps({ plan, castingLock, seriesBible }));
  if (castingLock)
    warnings.push(
      ...mentionedPropChecks(plan, flat, { castingLock, seriesBible, shows: storyboardShows(storyboard) }),
    );
  warnings.push(...bodyPathChecks(plan, flat));
  {
    const d = dialogueChecks(flat, { fps: timingLock.fps ?? 30 });
    warnings.push(...d.warnings);
  }
  warnings.push(...propOverFeetWarnings({ plan, flat, castingLock, registry }));
  {
    const still = stillSceneWarning(flat, plan);
    if (still) warnings.push(still);
  }
  const rRes = rhythmWarnings({ ...plan, beats: timedBeats }, { timingLock, fps: timingLock.fps ?? 30 });
  warnings.push(...rRes.warnings);
  let critic = null;
  if (ir) {
    const t0 = performance.now();
    const criticRes = critiqueScene(
      { stageIR: ir, document: doc },
      { plan, skipCameraJump: true, ...criticOptions },
    );
    const elapsedMs = +(performance.now() - t0).toFixed(2);
    for (const issue of criticRes.issues) {
      const cutLabel = issue.cut ?? 'scene';
      const prefix = issue.cut
        ? new RegExp(`^${issue.cut.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*`)
        : null;
      const body = prefix ? issue.message.replace(prefix, '') : issue.message;
      warnings.push(`[CRITIC:${issue.code}] ${cutLabel}: ${body}`);
    }
    critic = { ...criticRes, elapsedMs };
  }
  return {
    errors,
    warnings,
    stats: {
      cuts: flat.length,
      beats: timedBeats.length,
      longestCutFrames: longest.frames,
      longestCut: longest.label,
      authoringOps: ops,
      rhythmElapsedMs: rRes.elapsedMs,
    },
    ...(critic ? { critic } : {}),
  };
}

/**
 * Raw-direction checks, run BEFORE stripNotes drops `_` keys: every cut needs a real, distinct `_intent`.
 * Separate from guardScene so plan-only callers (older tests, tools) are unaffected.
 */
export function guardDirection(direction) {
  const errors = [];
  let previous = null;
  for (const beat of direction.beats ?? []) {
    const units = beat.cuts?.length ? beat.cuts : [beat];
    units.forEach((unit, i) => {
      const label = `beat ${beat.ref}${beat.cuts?.length ? `[${i}]` : ''}`,
        intent = typeof unit._intent === 'string' ? unit._intent.trim() : '';
      if (!intent) errors.push(`${label}: thiếu "_intent" (ý đồ góc máy & cảm xúc của cut)`);
      else if (/<[^>]*>/.test(intent)) errors.push(`${label}: "_intent" còn là placeholder — viết ý đồ thật`);
      else if (intent.length < MIN_INTENT_CHARS)
        errors.push(`${label}: "_intent" quá ngắn (< ${MIN_INTENT_CHARS} ký tự)`);
      else if (previous !== null && intent.toLowerCase() === previous)
        errors.push(`${label}: "_intent" trùng hệt cut liền trước — mỗi cut cần một ý đồ riêng`);
      previous = intent ? intent.toLowerCase() : null;
    });
  }
  return { errors };
}
