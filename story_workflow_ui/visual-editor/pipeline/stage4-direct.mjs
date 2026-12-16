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
import { authorLabel, authorNameOf } from './author-names.mjs';
import { renderResourceBrief, resolveSceneResources, resourceProposals, withArchiveMeta } from './resource-resolver.mjs';
import { declinedKeys, readDecisions, standInKeys } from './resource-gate.mjs';
import { directionSha } from '../agent-runtime/events.mjs';
import { expandRecipes, RECIPE_KEYS, renderRecipeMenu } from './shot-recipes.mjs';
import { checkDirectionResources } from './resource-check.mjs';
import { expandStagedDirection, isDslStage, validateStageFlags } from './direction-dsl.mjs';
import { directorToolExamples, dslFieldLines, dslSampleDirection, misplacedRecipeMessage } from './dsl-spec.mjs';
import { dialogueChecks } from './dialogue-checks.mjs';
import { resolveWordAnchors, wordTimingsPath } from './word-timing.mjs';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { directorOutputSchema } from '../agent-runtime/output-schemas.mjs';
import { buildEpisodeWorldStates, renderWorldStateBriefSection, validateWorldTransition } from '../world-state.mjs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { draftReview, reapplySeparation, separateOverlaps } from './draft-review.mjs';
import { StudioClient, episodePaths, fail, loadEpisodeConfig, loadSeriesBible, readJson, rel, runCli, stableStringify, writeBytes, writeJson, writeText } from './common.mjs';
import { requireApprovedBeats, extractDialogue } from './stage1-beats.mjs';
import { countMentions } from './stage2-casting.mjs';
import { main as runStage3 } from './stage3-timing.mjs';
import { contactSheet } from './board.mjs';
import { ruleChecks, detectPhysicalActions, mentionedPropChecks, bodyPathChecks } from './rule-guards.mjs';
import { critiqueScene } from '../critic/index.mjs';
import { rhythmWarnings } from '../rhythm/index.mjs';
import { setContinuityCheck, setTimelineBefore, renderSetLayoutSection } from './set-continuity.mjs';
import { probeDocument, DEFAULT_MEDIA } from './layout-probe.mjs';
import { readLessons, recordGuardRound, renderLessonsSection } from '../memory/lessons.mjs';
import { sceneInputs, selectScene, timingReady } from './scene-scope.mjs';
import { appendMetric, extractRuleCodes } from './metrics.mjs';
import { storyboardPath, scaffoldStoryboard, validateStoryboard, renderStoryboardBriefSection, storyboardActions, storyboardShows } from './storyboard.mjs';
import { arcEntryFor, renderArcBriefSection, scaffoldEpisodeArc, validateEpisodeArc } from './episode-arc.mjs';
import { expandRagQuery, retrieveSceneContext } from '../memory/knowledge-rag.mjs';
import { resolveEmbedder } from '../memory/embedder.mjs';
import { menuText as ontologyMenuText } from '../ontology/index.mjs';
import { validatePlan, validatePlanAll, expandBeatCuts, DEFAULT_STAGE, propsOverFeet, propOverFeetMessage } from '../scene-plan.mjs';
import { Z } from '../scene-compiler/constants.mjs';
import { loadSemanticRegistry, loadTranslations, locationStageFor, poseBlacklistFor, propMetaFor } from '../semantic-catalog.mjs';

export const MAX_CUT_FRAMES = 195, LONG_CUT_FRAMES = 105, MAX_AUTHORING_OPS = 200, OPS_WARN = 160;
export const STILL_RATIO_MIN = 0.3, STILL_MIN_CUTS = 4;
export const MIN_CUT_SEC = 2.5, MAX_CUT_SEC = 5.5, MIN_INTENT_CHARS = 8, INTENT_PLACEHOLDER = '<điền ý đồ góc máy & cảm xúc>';
const SHOT_CYCLE = ['wide', 'medium', 'close', 'medium'];
import { beatFxGaps, foldText, isFxProp, matchSceneProps, scenePropsFor } from './scene-props.mjs';
export { matchSceneProps, scenePropsFor };

const isRealAlias = (castingLock, a) => typeof a === 'string' && !a.startsWith('<') && Boolean(castingLock?.cast?.[a]);

/**
 * Cast of ONE scene: aliases named in its text, narrowed so that several costume variants sharing a name
 * (naruto, narutoKid, narutoCoat…) collapse to the ones this scene really continues with — those already in the
 * direction or on stage at the end of the previous scene — else to the first variant. Direction cast always stays.
 */
export function sceneCastFor({ text = '', castingLock, direction = null, previousCast = [] }) {
  // an untouched scaffold (every cut still has the placeholder intent) listed the old, unscoped cast: ignore it
  const cuts = (direction?.beats ?? []).flatMap(b => b.cuts ?? []);
  if (cuts.length && cuts.every(c => !c._intent || c._intent === INTENT_PLACEHOLDER)) direction = null;
  const aliases = Object.keys(castingLock?.cast ?? {});
  const keep = new Set([...(direction?.cast ?? []), ...previousCast].filter(a => isRealAlias(castingLock, a)));
  const named = aliases.filter(a => { const e = castingLock.cast[a]; return countMentions(text, [e.name, ...(e.names ?? []), a].filter(Boolean)) > 0; });
  const baseName = a => foldText(String(castingLock.cast[a].name ?? a).replace(/\s*\(.*?\)\s*/g, ' ').trim());
  const groups = new Map();
  for (const a of named) {
    const key = baseName(a);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a);
  }
  const keptNames = new Set([...keep].map(baseName));
  const picked = [];
  for (const [key, group] of groups) {
    const continuing = group.filter(a => keep.has(a));
    if (!continuing.length && keptNames.has(key)) continue; // another variant of this name already continues
    picked.push(...(continuing.length ? continuing : group.slice(0, 1)));
  }
  const directed = (direction?.cast ?? []).filter(a => isRealAlias(castingLock, a));
  return [...new Set([...directed, ...picked])];
}

function precedingScenes(paths, sceneId) {
  const order = paths.storyBeats && readJson(paths.storyBeats, null)?.scenes?.map(s => s.id);
  if (order?.includes(sceneId)) return order.slice(0, order.indexOf(sceneId));
  return listSceneFiles(paths).map(f => f.replace(/\.json$/, '')).filter(id => id.localeCompare(sceneId, 'en', { numeric: true }) < 0);
}

/** Cast on stage and props used in the scene before `sceneId` (for scoping the next scene's resource menu). */
export function previousSceneResources(paths, sceneId) {
  const files = precedingScenes(paths, sceneId);
  for (let j = files.length - 1; j >= 0; j--) {
    const d = readJson(join(paths.scenesDir, `${files[j]}.json`), null);
    const staged = isDslStage(d);
    // a staged scene has no cast list: its cast is who stands in stage.blocking
    const cast = (staged ? Object.keys(d.stage?.blocking ?? {}) : (d?.cast ?? [])).filter(a => typeof a === 'string' && !a.startsWith('<'));
    if (!cast.length) continue;
    const props = new Set();
    for (const b of d.beats ?? []) for (const c of [b, ...(b.cuts ?? [])]) for (const p of c.props ?? []) if (typeof p.prop === 'string') props.add(p.prop);
    // a real, guard-passing scene of the same episode is the best format example for a model director — but only a
    // staged one: an actors[] file would teach the form the brief no longer teaches (the model copies examples)
    const beat = staged ? (d.beats ?? []).find(b => Array.isArray(b.cuts) && b.cuts.length && b.cuts.every(c => !String(c?._intent ?? '').startsWith('<'))) : undefined;
    const example = beat ? { scene: files[j], stage: d.stage ?? null, cast, beat: { ...beat, cuts: beat.cuts.slice(0, 2) } } : null;
    return { cast, props: [...props], example };
  }
  return { cast: [], props: [], example: null };
}

/** Resolve speakerHint to either a cast alias or a speakerBindings prop speaker. */
export function resolveSpeakerAlias(speakerHint, castingLock) {
  if (!speakerHint) return null;
  const target = foldText(speakerHint);
  for (const [alias, entry] of Object.entries(castingLock?.cast ?? {})) {
    if ([alias, entry.name, ...(entry.names ?? [])].filter(Boolean).some(n => foldText(n) === target)) return { type: 'cast', who: alias };
  }
  for (const [name, b] of Object.entries(castingLock?.speakerBindings ?? {})) {
    if (foldText(name) === target) return { type: 'binding', prop: b.prop, title: name, location: b.location };
  }
  return null;
}

/** Cuts a beat of `frames` frames should be split into so every cut lands in 2.5s-5.5s (and never above 6.5s). */
export function recommendCuts(frames, fps = 30) {
  const sec = frames / fps;
  const min = Math.max(1, Math.ceil(sec / MAX_CUT_SEC - 1e-9));
  const max = Math.max(min, Math.floor(sec / MIN_CUT_SEC + 1e-9));
  return { min, max, seconds: +sec.toFixed(1) };
}
const DIRECTION_ONLY_KEYS = ['version', 'scene', 'planId', 'title', 'location', 'stage', 'captionStyle', 'persistStage', 'flatCamera', 'lockedStage', 'camera', 'transitions', 'bgm', 'ambience', 'ambientGrade', 'cast', 'beats'];
const FORBIDDEN_BEAT_KEYS = ['id', 'quote', 'frames'];
const LOOP_KEYS = ['repeat', 'repeats', 'loop', 'loops', 'autoLoop'];
const stripNotes = value => {
  if (Array.isArray(value)) return value.map(stripNotes);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => !k.startsWith('_')).map(([k, v]) => [k, stripNotes(v)]));
  return value;
};

const stripQuotes = t => String(t ?? '').replace(/^[“"]|[”"]$/g, '').trim();

/**
 * Scaffold a direction file. With timingLock + castingLock it fills real cut slots (2.5s-5.5s each), detected cast,
 * auto audio and starter speech slots while keeping `_intent` placeholders for the artistic director.
 */
export function scaffoldDirection({ storyBeats, sceneId, planId, castAliases = [], castingLock, timingLock, seriesBible, previousCast = [], previousLocation = null, fps = 30 }) {
  const scene = storyBeats.scenes.find(s => s.id === sceneId);
  if (!scene) fail(`Không có cảnh "${sceneId}" trong story-beats.json (có: ${storyBeats.scenes.map(s => s.id).join(', ')})`);
  const sceneText = scene.beats.map(b => b.quote).join('\n');
  const resolvedCast = castAliases.length ? castAliases : sceneCastFor({ text: sceneText, castingLock, previousCast });
  const locKeys = Object.keys(castingLock?.locations ?? {});
  const defaultLoc = locKeys.length === 1 ? locKeys[0] : (previousLocation && castingLock?.locations?.[previousLocation] ? previousLocation : '<khóa bối cảnh trong casting-lock hoặc tên asset>');
  const beats = scene.beats.map((b, bi) => {
    const entry = timingLock?.beats?.[b.id];
    const n = entry?.frames ? recommendCuts(entry.frames, fps).min : 1;
    const cuts = Array.from({ length: n }, (_, i) => ({ _intent: INTENT_PLACEHOLDER, ...(entry?.frames ? { _durationSec: +(entry.frames / fps / n).toFixed(1) } : {}), ratio: +(1 / n).toFixed(3), shot: SHOT_CYCLE[(bi + i) % SHOT_CYCLE.length], camera: 'drift', actors: [] }));
    const quotedSegs = extractDialogue(b.quote ?? '').filter(s => s.quoted);
    let beatSpeech, speechNote;
    if (castingLock && quotedSegs.length === 1) {
      const sp = resolveSpeakerAlias(b.speakerHint, castingLock);
      if (sp?.type === 'cast') beatSpeech = { who: sp.who, fromQuote: true };
      else if (sp?.type === 'binding') beatSpeech = { prop: sp.prop, title: sp.title, color: '#dc2626', text: stripQuotes(quotedSegs[0].text) };
    } else if (castingLock && quotedSegs.length >= 2) {
      const sp = resolveSpeakerAlias(b.speakerHint, castingLock);
      const fallbackWho = (sp?.type === 'cast' ? sp.who : resolvedCast[0]) ?? '<alias>';
      quotedSegs.forEach((seg, qi) => {
        const ci = Math.min(qi, cuts.length - 1), qText = stripQuotes(seg.text);
        if (!cuts[ci].speech) cuts[ci].speech = { who: fallbackWho, text: qText };
        else if (cuts[ci].speech.chunks) cuts[ci].speech.chunks.push(qText);
        else { cuts[ci].speech = { ...cuts[ci].speech, chunks: [cuts[ci].speech.text, qText] }; delete cuts[ci].speech.text; }
      });
      speechNote = 'Kiểm lại đúng người nói (hoặc prop/speakerBindings) cho từng câu thoại trong cuts[]';
    }
    return { ref: b.id, _quote: b.quote.slice(0, 90), ...(entry?.frames ? { _durationSec: +(entry.frames / fps).toFixed(1) } : {}), ...(beatSpeech ? { speech: beatSpeech } : {}), ...(speechNote ? { _speechNote: speechNote } : {}), cuts };
  });
  const voiceSfxOnly = seriesBible?.audioPolicy?.mode === 'voice-sfx-only';
  return { version: 1, scene: sceneId, planId, title: scene.title, location: defaultLoc, persistStage: true, flatCamera: true, lockedStage: true, captionStyle: 'classic', ...(castingLock && !voiceSfxOnly ? { bgm: 'auto', ambience: 'auto' } : {}), cast: resolvedCast, beats };
}

const resolveAsset = (ref, table) => typeof ref === 'string' && table?.[ref]?.asset ? table[ref].asset : ref;
const assetNameOf = (ref, castingLock) => castingLock.locations?.[ref]?.assetName ?? (typeof ref === 'string' ? ref : undefined);

/** Merge a direction file with the three locks into a full scene plan (the format scene-plan.mjs already compiles). */
/** Studio scene ids are global across projects. pipeline.json `planNamespace` (e.g. "TRIAL") prefixes the plan id so a
 *  trial/sandbox copy of an episode never collides with the real project's scenes (Studio answers 409 otherwise). */
export function namespacedPlanId(planId, config) {
  const ns = String(config?.planNamespace ?? '').trim();
  if (!ns) return planId;
  if (!/^[A-Za-z0-9_-]{1,24}$/.test(ns)) fail('pipeline.json planNamespace không hợp lệ (chữ, số, _ hoặc -, tối đa 24 ký tự)');
  return planId.startsWith(ns + '-') ? planId : `${ns}-${planId}`;
}

export function composePlan({ direction, storyBeats, castingLock, timingLock, paths, config }) {
  // poses, faces, props and locations are checked on the raw direction first, so they come in the same round as the
  // structure errors below (before, a missing face surfaced only when the compiler or Studio rejected it)
  const resourceErrors = castingLock ? checkDirectionResources(direction, castingLock).errors : [];
  const staging = isDslStage(direction)
    ? expandStagedDirection(direction, { castingLock, storyBeats, sceneId: storyBeats.scenes.length === 1 ? storyBeats.scenes[0].id : undefined, resolveSpeaker: resolveSpeakerAlias })
    : direction._staging;
  let stageFlags = null;
  if (staging) direction = staging.direction;
  else if (Object.hasOwn(direction, 'stage')) stageFlags = validateStageFlags(direction.stage);
  const recipeExpansion = !staging && (direction.beats ?? []).some(b => b?.recipe)
    ? expandRecipes(direction, { castingLock, storyBeats })
    : null;
  if (recipeExpansion) {
    direction = recipeExpansion.direction;
    if (Object.hasOwn(direction, 'stage') && !stageFlags) stageFlags = validateStageFlags(direction.stage);
  }
  const { errors: stagingErrors = [], warnings = [], rawMarks } = staging ?? {};
  const errors = [...resourceErrors, ...stagingErrors, ...(stageFlags?.errors ?? []), ...(recipeExpansion?.errors ?? [])];
  const extra = Object.keys(direction).filter(k => !DIRECTION_ONLY_KEYS.includes(k) && !k.startsWith('_'));
  if (extra.length) errors.push(`file đạo diễn có trường lạ: ${extra.join(', ')} (chỉ nhận ${DIRECTION_ONLY_KEYS.join(', ')})`);
  const scene = storyBeats.scenes.find(s => s.id === direction.scene);
  if (!scene) return { errors: [...errors, `cảnh "${direction.scene}" không có trong story-beats.json`] };
  if (stagingErrors.length || stageFlags?.errors?.length) return { errors, warnings, sceneStory: scene };
  const cast = {};
  for (const alias of direction.cast ?? []) {
    const entry = castingLock.cast?.[alias];
    if (!entry) { errors.push(`cast "${alias}" chưa có trong casting-lock.json (chạy stage2 hoặc sửa alias)`); continue; }
    cast[alias] = { asset: entry.asset, ...(entry.faceStyle ? { faceStyle: entry.faceStyle } : {}), ...(entry.name ? { name: entry.name } : {}), ...(entry.color ? { color: entry.color } : {}) };
  }
  const beatsByRef = new Map(scene.beats.map(b => [b.id, b])), directed = new Set();
  const beats = [];
  for (const raw of direction.beats ?? []) {
    const d = stripNotes(raw), story = beatsByRef.get(d.ref);
    if (!story) { errors.push(`beat ref "${d.ref}" không thuộc cảnh ${direction.scene}`); continue; }
    for (const key of FORBIDDEN_BEAT_KEYS) if (key in d) errors.push(`beat ${d.ref}: không được tự đặt "${key}" (lấy từ story-beats/timing-lock)`);
    if (directed.has(d.ref)) errors.push(`beat ${d.ref} khai báo hai lần`); directed.add(d.ref);
    const { ref, ...rest } = d;
    // a recipe that failed to expand already has its error: its recipe/with left on the beat would only add
    // "trường lạ: recipe" on top (the same mistake reported twice, the second time with the wrong fix)
    if (rest.recipe !== undefined && recipeExpansion?.errors?.length) for (const k of RECIPE_KEYS) delete rest[k];
    for (const [ci, cut] of (Array.isArray(rest.cuts) ? rest.cuts : []).entries()) {
      const misplaced = RECIPE_KEYS.filter(k => cut && typeof cut === 'object' && k in cut);
      if (!misplaced.length) continue;
      errors.push(misplacedRecipeMessage(`beat ${ref}[${ci}]`, misplaced, ref));
      rest.cuts = rest.cuts.map((c, i) => i === ci ? Object.fromEntries(Object.entries(c).filter(([k]) => !RECIPE_KEYS.includes(k))) : c);
    }
    const normLocation = l => l === undefined ? undefined : typeof l === 'string' ? { asset: resolveAsset(l, castingLock.locations) } : { ...l, asset: resolveAsset(l.asset, castingLock.locations) };
    const fixProps = props => props?.map(p => ({ ...p, prop: resolveAsset(p.prop, castingLock.props) }));
    const fixCut = c => ({ ...c, ...(c.location !== undefined ? { location: normLocation(c.location) } : {}), ...(c.props ? { props: fixProps(c.props) } : {}) });
    beats.push({ id: ref, quote: story.quote, ...fixCut(rest), ...(rest.cuts ? { cuts: rest.cuts.map(fixCut) } : {}) });
  }
  for (const b of scene.beats) if (!directed.has(b.id)) errors.push(`beat ${b.id} (${b.quote.slice(0, 40)}…) chưa được đạo diễn`);
  const order = new Map(scene.beats.map((b, i) => [b.id, i]));
  if (beats.some((b, i) => i && order.get(b.id) < order.get(beats[i - 1].id))) errors.push('thứ tự beat trong file đạo diễn phải theo đúng thứ tự truyện');
  const hintBgm = timingLock.scenes?.[direction.scene], audioOf = (value, key) => value === 'auto' ? hintBgm?.[key] : value;
  const planStage = staging?.planStage ?? stageFlags?.planStage;
  const plan = {
    version: 1, id: namespacedPlanId(direction.planId ?? `${storyBeats.episode}-${direction.scene}`, config), title: direction.title ?? scene.title,
    location: { asset: resolveAsset(direction.location, castingLock.locations) },
    ...(direction.captionStyle ? { captionStyle: direction.captionStyle } : {}),
    ...(direction.persistStage !== undefined ? { persistStage: direction.persistStage } : {}),
    ...(direction.flatCamera !== undefined ? { flatCamera: direction.flatCamera } : {}),
    ...(direction.lockedStage !== undefined ? { lockedStage: direction.lockedStage } : {}),
    ...(planStage ? { stage: planStage } : {}),
    ...(staging ? { stageContinuity: true } : {}),
    ...(direction.camera !== undefined ? { camera: direction.camera } : {}),
    ...(direction.transitions ? { transitions: direction.transitions } : {}),
    ...(direction.ambientGrade !== undefined ? { ambientGrade: direction.ambientGrade } : {}),
    timing: { mode: 'timing-lock', lockFile: paths.timingLock, fps: timingLock.fps ?? 30, padFrames: timingLock.padFrames ?? 10, voiceId: timingLock.voiceId, ...(timingLock.speed ? { speed: timingLock.speed } : {}) },
    ...(audioOf(direction.bgm, 'bgm') ? { bgm: audioOf(direction.bgm, 'bgm') } : {}),
    ...(audioOf(direction.ambience, 'ambience') ? { ambience: audioOf(direction.ambience, 'ambience') } : {}),
    cast, beats,
  };
  // `timing.voiceId` is informational only for timing-lock; the resolver reads the lock, but the schema allows the key.
  return { plan, errors, warnings, rawMarks, sceneStory: scene };
}

const MOVEMENT_FIELDS = ['eyeCut', 'reactionCorner', 'focusRack', 'cameraShake', 'shake', 'lines', 'particles', 'swarm', 'impact', 'lightning'];
function hasMovement(cut, beat, plan) {
  const cam = cut.camera ?? beat.camera ?? plan.camera, camType = typeof cam === 'string' ? cam : cam?.type;
  if (camType && camType !== 'off') return true;
  if (MOVEMENT_FIELDS.some(f => cut[f] !== undefined && cut[f] !== false)) return true;
  if ((cut.actors ?? []).some(a => (a.motion && a.motion !== 'none') || a.faceSteps?.length)) return true;
  return (cut.props ?? []).some(p => p.motion && p.motion !== 'none');
}
/** A cut that visibly moves on screen: camera move, camera shake, a moving prop, SFX lettering or speed lines. */
export function cutHasScreenMotion(cut, beat = {}, plan = {}) {
  const cam = cut.camera ?? beat.camera ?? plan.camera, camType = typeof cam === 'string' ? cam : cam?.type;
  if (camType && camType !== 'off') return true;
  const on = v => v !== undefined && v !== null && v !== false && !(Array.isArray(v) && !v.length);
  if (on(cut.cameraShake) || on(cut.sfxText) || on(cut.lines)) return true;
  return (cut.props ?? []).some(p => p.motion && p.motion !== 'none');
}

/** Scene-level "frozen frame" check: too few cuts carry any on-screen motion. flat: [{beat, cut}]. */
export function stillSceneWarning(flat, plan = {}, { minRatio = STILL_RATIO_MIN, minCuts = STILL_MIN_CUTS } = {}) {
  if (flat.length < minCuts) return null;
  const moving = flat.filter(({ beat, cut }) => cutHasScreenMotion(cut, beat, plan)).length, ratio = moving / flat.length;
  if (ratio >= minRatio) return null;
  return `[still] chỉ ${moving}/${flat.length} cut (${Math.round(ratio * 100)}%) có camera/cameraShake/prop.motion/sfxText/lines (< ${Math.round(minRatio * 100)}%) — cảnh dễ "đứng hình"; thêm camera move, rung máy, chữ SFX hoặc speed lines ở các cut nhấn`;
}

/**
 * Plan-time estimate of compiled stage positions (feet line, height, z) to catch free-standing props painted over
 * the feet of actors standing level with/in front of them. Mirrors scene-plan.mjs placement for full framing;
 * reverse/OTS cuts and unlocked close shots are reframed by the compiler and skipped. Returns warning strings.
 */
export function propOverFeetWarnings({ plan, flat, castingLock, registry }) {
  const warnings = [], seen = new Set(), locked = plan.lockedStage === true;
  const propNameOf = asset => Object.values(castingLock?.props ?? {}).find(e => e.asset === asset)?.assetName ?? asset;
  const locNameOf = asset => assetNameOf(Object.keys(castingLock?.locations ?? {}).find(k => castingLock.locations[k].asset === asset) ?? asset, castingLock ?? {});
  let segLoc, stageActors = new Map(), stageProps = new Map();
  for (const { beat, cut, label } of flat) {
    const loc = (cut.location ?? beat.location)?.asset ?? plan.location?.asset;
    if (loc !== segLoc) { segLoc = loc; stageActors = new Map(); stageProps = new Map(); }
    for (const w of [].concat(cut.leave ?? [])) stageActors.delete(w);
    for (const id of [].concat(cut.leaveProps ?? [])) stageProps.delete(id);
    const reframed = cut.angle === 'reverse' || cut.angle === 'ots';
    const carry = plan.persistStage && !cut.solo && !reframed;
    const actors = new Map(carry ? stageActors : []);
    for (const a of cut.actors ?? []) {
      const prev = stageActors.get(a.who) ?? {};
      const merged = { ...prev, ...a, at: a.at === undefined || a.at === 'keep' ? prev.at : a.at };
      actors.set(a.who, merged);
      if (!reframed) stageActors.set(a.who, merged);
    }
    const props = new Map(carry ? stageProps : []);
    for (const p of cut.props ?? []) { const k = p.id ?? `${p.prop}:${p.item ?? 0}`; props.set(k, p); if (!reframed) stageProps.set(k, p); }
    if (reframed || (!locked && cut.shot === 'close')) continue;
    const locStage = locationStageFor(locNameOf(loc), registry) ?? {};
    const S = { ...DEFAULT_STAGE, ...locStage, shots: { ...DEFAULT_STAGE.shots, ...locStage.shots }, slots: { ...DEFAULT_STAGE.slots, ...locStage.slots }, depth: { ...DEFAULT_STAGE.depth, ...locStage.depth } };
    const baseH = locked ? (S.actorHeight ?? Math.round(S.shots.medium / 1.15)) : S.shots[cut.shot ?? 'medium'];
    const placedActors = [];
    for (const a of actors.values()) {
      if (a.framing && a.framing !== 'full') continue;
      const x = typeof a.at === 'number' ? a.at : S.slots[a.at ?? 'center'];
      if (!Number.isFinite(x)) continue;
      const depth = a.depth ?? 'near';
      const z = Z.ACTOR_BASE + (depth === 'far' ? Z.ACTOR_DEPTH_OFFSET.far : depth === 'mid' ? Z.ACTOR_DEPTH_OFFSET.mid : Z.ACTOR_DEPTH_OFFSET.near);
      placedActors.push({ who: a.who, x, y: S.groundY + (a.yOffset ?? 0), h: a.height ?? Math.round(baseH * (S.depth[depth] ?? 1) * (a.scale ?? 1)), z });
    }
    for (const [id, p] of props) {
      if (p.attach) continue;
      const meta = propMetaFor(propNameOf(p.prop), registry);
      const x = typeof p.at === 'number' ? p.at : S.slots[p.at ?? 'center'];
      const z = p.z ?? meta?.defaultZ ?? (placedActors.some(a => Math.abs(a.x - x) < 210) ? Z.PROP_BEHIND_CAST : Z.PROP_FREE);
      for (const hit of propsOverFeet([{ id, x, y: p.y ?? meta?.defaultY ?? S.groundY, h: p.height ?? meta?.defaultHeight ?? 280, z }], placedActors)) {
        const key = hit.prop + '>' + hit.who;
        if (!seen.has(key)) { seen.add(key); warnings.push(propOverFeetMessage(label, hit)); }
      }
    }
  }
  return warnings;
}
const SIGNATURE_IGNORE = ['ratio', 'frames', 'index', 'speech', 'panel', 'speaker', 'sfxText', 'highlightColor'];
const cutSignature = cut => stableStringify(Object.fromEntries(Object.entries(cut).filter(([k]) => !SIGNATURE_IGNORE.includes(k))));
const containsLoopKey = value => {
  if (Array.isArray(value)) return value.some(containsLoopKey);
  if (value && typeof value === 'object') return Object.entries(value).some(([k, v]) => LOOP_KEYS.includes(k) || containsLoopKey(v));
  return false;
};

/** Pure estimate of how many authoring ops the compiler will emit (Studio caps one batch at 200). */
export function estimateAuthoringOps(plan, timedBeats = plan.beats) {
  let ops = 0, segmentKey = null, stage = new Set(), stageProps = new Set();
  const planLoc = plan.location?.asset;
  for (const beat of timedBeats) {
    for (const cut of expandBeatCuts(beat)) {
      const loc = (cut.location ?? beat.location)?.asset ?? planLoc;
      if (loc !== segmentKey) { segmentKey = loc; ops++; stage = new Set(); stageProps = new Set(); }
      const explicit = new Set((cut.actors ?? []).map(a => a.who));
      for (const w of [].concat(cut.leave ?? [])) stage.delete(w);
      for (const id of [].concat(cut.leaveProps ?? [])) stageProps.delete(id);
      const carried = plan.persistStage && !cut.solo && cut.angle !== 'reverse' ? [...stage].filter(w => !explicit.has(w)) : [];
      ops += carried.length;
      for (const a of cut.actors ?? []) {
        ops += 1 + (a.faceSteps?.length ?? 0);
        if (a.enter === 'pop-in' || a.enter === 'fade-in') ops++;
        if (a.exit) ops++;
        if (cut.shake) ops += 1 + (a.faceSteps?.length ?? 0);
        stage.add(a.who);
      }
      if (cut.eyeCut?.face !== undefined) ops++;
      if (cut.reactionCorner && (cut.reactionCorner.face !== undefined || cut.reactionCorner.pose !== undefined)) ops++;
      const explicitProps = (cut.props ?? []);
      for (const p of explicitProps) { ops += 1 + ((p.enter && p.enter !== 'drop-in') || p.exit ? 1 : 0); stageProps.add(p.id ?? `${p.prop}:${p.item ?? 0}`); }
      if (plan.persistStage && !cut.solo && cut.angle !== 'reverse') ops += [...stageProps].filter(k => !explicitProps.some(p => (p.id ?? `${p.prop}:${p.item ?? 0}`) === k)).length;
      ops += (cut.fx?.length ?? 0);
    }
  }
  return ops;
}

/**
 * Auto-Guard. Returns {errors[], warnings[], stats}. Errors block `--apply`.
 * plan: composed plan; timingLock supplies each beat's total frames (pauses included).
 */
/** One line per structured schema error: "Kế hoạch cảnh: <path>: <message> → <fix>". */
export const formatPlanError = e => `Kế hoạch cảnh: [${e.code}] ${e.path}: ${e.message}${e.fix ? ` → ${e.fix}` : ''}`;

/** World state at the start of `sceneId`: fold the unbroken run of earlier scenes (story order) that already have a
 *  direction file. If the scene right before is not directed yet there is no trustworthy state, so this returns null. */
/** Read a scene direction with Shot Recipes expanded into plain cuts (authoring stays compact on disk). */
export function readDirection(paths, sceneId, { castingLock, storyBeats, prevState, timingLock } = {}, fallback = null) {
  const file = join(paths.scenesDir, `${sceneId}.json`);
  const raw = readJson(file, fallback);
  if (!raw || typeof raw !== 'object') return raw;
  const staging = isDslStage(raw)
    ? expandStagedDirection(raw, { castingLock, storyBeats, sceneId, resolveSpeaker: resolveSpeakerAlias })
    : null;
  const res = staging ?? expandRecipes(raw, { castingLock, storyBeats, prevState });
  let doc = res.direction;
  const errors = [...res.errors];
  // word anchors (atWord / cutAtWords) → ratios and frames from word-timings.json; unresolved anchors are errors
  if (JSON.stringify(doc).includes('"atWord"') || JSON.stringify(doc).includes('"cutAtWords"')) {
    const w = resolveWordAnchors(doc, readJson(wordTimingsPath(paths), null), timingLock ?? readJson(paths.timingLock, null));
    doc = w.direction;
    errors.push(...w.unresolved.map(u => `[B7] ${u} — chạy word-timing.mjs --align hoặc bỏ mốc chữ`));
  }
  if (staging) {
    const directionBytes = statSync(file, { throwIfNoEntry: false })?.size ?? Buffer.byteLength(JSON.stringify(raw));
    return Object.defineProperty(doc, '_staging', { value: { ...staging, direction: doc, directionBytes, errors }, enumerable: false });
  }
  return errors.length || res.expanded.length || doc !== res.direction ? Object.defineProperty(doc, '_recipes', { value: { ...res, errors }, enumerable: false }) : raw;
}

export function worldStateBefore(paths, { storyBeats, castingLock, sceneId, series, episode }) {
  const order = (storyBeats?.scenes ?? []).map(s => s.id), idx = order.indexOf(sceneId);
  if (idx <= 0) return null;
  const run = [], locks = new Map();
  for (let i = idx - 1; i >= 0; i--) {
    const previous = sceneInputs(paths, order[i]);
    const lock = previous.castingLock ? readJson(previous.castingLock, castingLock) : castingLock;
    locks.set(order[i], lock);
    const d = readDirection(previous, order[i], { castingLock: lock, storyBeats });
    if (!d) break;
    run.unshift(d);
  }
  if (!run.length) return null;
  try { return buildEpisodeWorldStates(run, { series, episode, castingLock, storyBeats, sceneLocks: locks }).finalState; } catch { return null; }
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
  const directions = (storyBeats?.scenes ?? []).map(s => {
    const inputs = sceneInputs(paths, s.id);
    const lock = inputs.castingLock ? readJson(inputs.castingLock, castingLock) : castingLock;
    locks.set(s.id, lock);
    return readDirection(inputs, s.id, { castingLock: lock, storyBeats });
  }).filter(Boolean);
  if (directions.length < 2) return { transitions: [], totalErrors: 0, totalWarnings: 0 };
  const r = buildEpisodeWorldStates(directions, { series, episode, castingLock, storyBeats, sceneLocks: locks });
  return { transitions: r.transitions, totalErrors: r.totalErrors, totalWarnings: r.totalWarnings };
}

export function guardScene({ plan, timingLock, castingLock, seriesBible, registry = loadSemanticRegistry(), rawMarks, compiled, stageIR, document, criticOptions, storyboard = null }) {
  const errors = [], warnings = [];
  // Auto-loop keys are reported first and by name: the schema would also reject them, but only as "unknown field".
  for (const beat of plan.beats ?? []) for (const [ci, cut] of (beat.cuts ?? [beat]).entries()) if (containsLoopKey(cut)) errors.push(`beat ${beat.id}${beat.cuts ? `[${ci}]` : ''}: cấm repeats/loop tự lặp cut; hãy đạo diễn từng cut khác nhau`);
  { const v = validatePlanAll(plan); if (!v.ok) return { errors: [...errors, ...v.errors.map(formatPlanError)], warnings, stats: {}, planErrors: v.errors }; }
  const timedBeats = [];
  for (const beat of plan.beats) {
    const entry = timingLock.beats?.[beat.id];
    if (!entry) { errors.push(`beat ${beat.id}: thiếu trong timing-lock (chạy stage3)`); continue; }
    timedBeats.push({ ...beat, frames: entry.frames });
  }
  const flat = [];
  for (const beat of timedBeats) for (const cut of expandBeatCuts(beat)) flat.push({ beat, cut, label: `beat ${beat.id}${beat.cuts ? `[${cut.index}]` : ''}` });
  let longest = { frames: 0, label: '' }, wideStreak = 0;
  flat.forEach(({ beat, cut, label }, i) => {
    if (i > 0 && cutSignature(cut) === cutSignature(flat[i - 1].cut)) errors.push(`${label}: trùng hệt cấu hình của cut liền trước (${flat[i - 1].label}) — đổi shot/camera/diễn xuất hoặc gộp thành một cut`);
    if (cut.frames > MAX_CUT_FRAMES) errors.push(`${label}: dài ${cut.frames}f (${(cut.frames / 30).toFixed(1)}s) > ${MAX_CUT_FRAMES}f — chia thêm cut trong beat.cuts[]`);
    else if (cut.frames > LONG_CUT_FRAMES && !hasMovement(cut, beat, plan)) warnings.push(`${label}: dài ${(cut.frames / 30).toFixed(1)}s (> 3.5s) mà không có camera/chuyển động/faceSteps — dễ thành slideshow`);
    const isStaticWide = (cut.shot ?? 'medium') === 'wide' && !cut.angle && !cut.eyeCut && !cut.reactionCorner && !cut.focusRack;
    wideStreak = isStaticWide ? wideStreak + 1 : 0;
    if (wideStreak >= 3) warnings.push(`${label}: ${wideStreak} cut liên tiếp đều dùng shot="wide" tĩnh — đổi sang medium/close/ots/reverse/eyeCut để tránh khung hình đứng đều`);
    if (cut.frames > longest.frames) longest = { frames: cut.frames, label };
  });
  const ops = estimateAuthoringOps(plan, timedBeats);
  if (ops > MAX_AUTHORING_OPS) errors.push(`ước tính ${ops} authoring ops > ${MAX_AUTHORING_OPS}/cảnh — chia cảnh thành hai file`);
  else if (ops > OPS_WARN) warnings.push(`ước tính ${ops} authoring ops (giới hạn ${MAX_AUTHORING_OPS}) — sắp chạm trần`);
  const movingCam = c => (typeof c.camera === 'string' ? c.camera : c.camera?.type) && (typeof c.camera === 'string' ? c.camera : c.camera?.type) !== 'off';
  if (plan.persistStage && plan.flatCamera !== true && plan.lockedStage !== true && (plan.beats ?? []).some(b => (b.cuts ?? [b]).some(movingCam))) warnings.push('[D3] persistStage có camera chuyển động nhưng chưa bật "flatCamera": true — khi zoom, nền/đạo cụ/nhân vật sẽ trượt lệch nhau (parallax)');
  // speech vs. the verbatim quote
  for (const beat of timedBeats) {
    const quotedSegs = extractDialogue(beat.quote ?? '').filter(seg => seg.quoted);
    const quoted = quotedSegs.length > 0;
    const hasCutSpeech = Boolean(beat.cuts?.some(c => c.speech !== undefined));
    const speeches = [beat.speech, ...(beat.cuts ?? []).map(c => c.speech)].filter(v => v !== undefined);
    if (!quoted && speeches.some(sp => sp && typeof sp === 'object' && sp.fromQuote === true)) errors.push(`beat ${beat.id}: là lời dẫn (không có câu trong ngoặc kép) nhưng gắn speech.fromQuote — bỏ speech hoặc dùng speech.text`);
    if (quotedSegs.length >= 2 && beat.speech && typeof beat.speech === 'object' && beat.speech.fromQuote === true && !hasCutSpeech) errors.push(`beat ${beat.id}: có ${quotedSegs.length} câu thoại "..." (có thể thuộc 2 người nói khác nhau) nhưng dùng chung 1 beat.speech.fromQuote — hãy chuyển speech vào từng cut với {"who":"…","text":"…"} (hoặc {"prop":"<propId>","title":"…","color":"#dc2626","text":"…"}) để đúng người nói`);
    if (quoted && !speeches.length) warnings.push(`beat ${beat.id}: có câu thoại trong ngoặc kép nhưng chưa khai báo speech (ví dụ {"who":"…","fromQuote":true})`);
  }
  // poseBlacklist + stage geometry + spatial continuity
  const MOVE_MOTIONS = new Set(['dash-left', 'dash-right', 'run-left', 'run-right', 'slide-in-left', 'slide-in-right', 'step-in', 'leap-out-left', 'leap-out-right', 'drop-in', 'walk-in-left', 'walk-in-right']);
  const lastActorPos = new Map();
  for (const { beat, cut, label } of flat) {
    const locAsset = (cut.location ?? beat.location)?.asset ?? plan.location.asset;
    const locName = assetNameOf(Object.keys(castingLock.locations ?? {}).find(k => castingLock.locations[k].asset === locAsset) ?? locAsset, castingLock);
    const stageEntry = locationStageFor(locName, registry) ?? {};
    const [minX, maxX] = Array.isArray(stageEntry.walkableX) && stageEntry.walkableX.length === 2 ? stageEntry.walkableX : [180, 1740];
    const slots = { ...DEFAULT_STAGE.slots, ...stageEntry.slots };
    const isAngleCut = cut.angle === 'reverse' || cut.angle === 'ots';
    for (const a of cut.actors ?? []) {
      const castEntry = castingLock.cast?.[a.who], assetName = castEntry?.assetName;
      const faces = [a.face, ...(a.faceSteps ?? []).map(f => f.face)].filter(f => f !== undefined);
      if (castEntry?.omitFace && faces.length) errors.push(`${label}: ${a.who} có omitFace (mặt nạ/không đè mặt) nhưng cut vẫn gán face "${faces[0]}" — bỏ face và faceSteps.face`);
      const outside = (value, palette, all) => typeof value === 'string' && palette && Object.keys(palette).length > 0 && !Object.entries(palette).some(([k, v]) => k === value.trim() || String(v).toLowerCase() === value.trim().toLowerCase()) && !(all ?? []).includes(value.trim());
      for (const pose of [a.pose, ...(a.faceSteps ?? []).map(f => f.pose)]) if (outside(pose, castEntry?.posePalette, castEntry?.inventory?.poses)) warnings.push(`${label}: pose "${pose}" của ${a.who} không có trong asset (ngoài palette và inventory) — Reviewer cần xem kỹ`);
      if (!castEntry?.omitFace) for (const face of faces) if (outside(face, castEntry?.facePalette, castEntry?.inventory?.faces)) warnings.push(`${label}: face "${face}" của ${a.who} không có trong asset (ngoài palette và inventory) — Reviewer cần xem kỹ`);
      const poses = [a.pose, ...(a.faceSteps ?? []).map(s => s.pose)].filter(p => typeof p === 'string');
      for (const pose of poses) if (poseBlacklistFor(assetName, registry).includes(pose.trim())) errors.push(`${label}: pose "${pose}" của ${a.who} (${assetName}) nằm trong poseBlacklist`);
      if (Array.isArray(a.path) && a.path.length >= 2 && Number.isFinite(a.path.at(-1)?.x)) {
        lastActorPos.set(a.who, { loc: locAsset, x: a.path.at(-1).x, label });
      }
      if (a.at === undefined || a.at === 'keep') continue;
      const x = typeof a.at === 'number' ? a.at : slots[a.at];
      if (!Number.isFinite(x)) continue;
      const positionFindings = rawMarks?.has(`${label}:${a.who}`) ? warnings : errors;
      if (x < minX || x > maxX) positionFindings.push(`${label}: ${a.who} đứng x=${x} ngoài walkableX [${minX}, ${maxX}] của "${locName}"`);
      for (const z of stageEntry.forbiddenZones ?? []) if (x >= z.xMin && x <= z.xMax) positionFindings.push(`${label}: ${a.who} đứng x=${x} trong vùng cấm "${z.label ?? 'vật cản'}" [${z.xMin}..${z.xMax}]`);
      const prev = lastActorPos.get(a.who);
      const hasMoveMotion = Array.isArray(a.motion)
        ? a.motion.some(m => MOVE_MOTIONS.has(typeof m === 'string' ? m : m?.type))
        : MOVE_MOTIONS.has(typeof a.motion === 'string' ? a.motion : a.motion?.type);
      const hasPath = Array.isArray(a.path) && a.path.length >= 2;
      if (prev && prev.loc === locAsset && !isAngleCut && !a.enter && !hasMoveMotion && !hasPath) {
        const delta = Math.abs(x - prev.x);
        if (delta >= 450 || (delta >= 220 && (cut.shot ?? 'medium') !== 'close')) {
          positionFindings.push(`${label}: ${a.who} nhảy vị trí đột ngột (x=${prev.x} → x=${x}) trên cùng bối cảnh "${locName}" — giữ nguyên "at" (hoặc "keep") để ổn định trục không gian, chỉ đổi vị trí khi có motion di chuyển (step-in/dash-*/run-*/slide-in-*) hoặc đổi bối cảnh`);
        }
      }
      lastActorPos.set(a.who, { loc: locAsset, x: hasPath && Number.isFinite(a.path.at(-1)?.x) ? a.path.at(-1).x : x, label });
    }
    for (const w of [].concat(cut.leave ?? [])) lastActorPos.delete(w);
    for (const w of [].concat(cut.eyeCut?.who ?? [])) if (!(cut.actors ?? []).some(a => a.who === w) && !plan.persistStage) warnings.push(`${label}: eyeCut.who "${w}" không đứng trong cut`);
    if (plan.persistStage && (cut.props?.length > 0) && !(cut.actors?.length) && !cut.solo && !(plan.lockedStage && cut.focusProp) && !(cut.leave?.length)) {
      errors.push(`${label}: cut đặc tả đạo cụ (actors: []) khi persistStage=true nhưng thiếu "solo": true — nhân vật cut trước sẽ bị kéo sang đứng đè sau đạo cụ; hãy thêm "solo": true`);
    }
  }
  const ir = stageIR ?? compiled?.stageIR;
  const doc = document ?? compiled?.document;
  { const locationNameOf = asset => (castingLock ? assetNameOf(Object.keys(castingLock.locations ?? {}).find(k => castingLock.locations[k]?.asset === asset) ?? asset, castingLock) : asset); const r = ruleChecks(plan, flat, DEFAULT_STAGE.groundY, { seriesBible, locationNameOf, stageIR: ir, actions: storyboardActions(storyboard) }); errors.push(...r.errors); warnings.push(...r.warnings); }
  if (castingLock) errors.push(...beatFxGaps({ plan, castingLock, seriesBible }));
  if (castingLock) warnings.push(...mentionedPropChecks(plan, flat, { castingLock, seriesBible, shows: storyboardShows(storyboard) }));
  warnings.push(...bodyPathChecks(plan, flat));
  { const d = dialogueChecks(flat, { fps: timingLock.fps ?? 30 }); warnings.push(...d.warnings); }
  warnings.push(...propOverFeetWarnings({ plan, flat, castingLock, registry }));
  { const still = stillSceneWarning(flat, plan); if (still) warnings.push(still); }
  const rRes = rhythmWarnings({ ...plan, beats: timedBeats }, { timingLock, fps: timingLock.fps ?? 30 });
  warnings.push(...rRes.warnings);
  let critic = null;
  if (ir) {
    const t0 = performance.now();
    const criticRes = critiqueScene({ stageIR: ir, document: doc }, { plan, skipCameraJump: true, ...criticOptions });
    const elapsedMs = +(performance.now() - t0).toFixed(2);
    for (const issue of criticRes.issues) {
      const cutLabel = issue.cut ?? 'scene';
      const prefix = issue.cut ? new RegExp(`^${issue.cut.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*`) : null;
      const body = prefix ? issue.message.replace(prefix, '') : issue.message;
      warnings.push(`[CRITIC:${issue.code}] ${cutLabel}: ${body}`);
    }
    critic = { ...criticRes, elapsedMs };
  }
  return { errors, warnings, stats: { cuts: flat.length, beats: timedBeats.length, longestCutFrames: longest.frames, longestCut: longest.label, authoringOps: ops, rhythmElapsedMs: rRes.elapsedMs }, ...(critic ? { critic } : {}) };
}

/**
 * Raw-direction checks, run BEFORE stripNotes drops `_` keys: every cut needs a real, distinct `_intent`.
 * Separate from guardScene so plan-only callers (older tests, tools) are unaffected.
 */
export function guardDirection(direction) {
  const errors = []; let previous = null;
  for (const beat of direction.beats ?? []) {
    const units = beat.cuts?.length ? beat.cuts : [beat];
    units.forEach((unit, i) => {
      const label = `beat ${beat.ref}${beat.cuts?.length ? `[${i}]` : ''}`, intent = typeof unit._intent === 'string' ? unit._intent.trim() : '';
      if (!intent) errors.push(`${label}: thiếu "_intent" (ý đồ góc máy & cảm xúc của cut)`);
      else if (/<[^>]*>/.test(intent)) errors.push(`${label}: "_intent" còn là placeholder — viết ý đồ thật`);
      else if (intent.length < MIN_INTENT_CHARS) errors.push(`${label}: "_intent" quá ngắn (< ${MIN_INTENT_CHARS} ký tự)`);
      else if (previous !== null && intent.toLowerCase() === previous) errors.push(`${label}: "_intent" trùng hệt cut liền trước — mỗi cut cần một ý đồ riêng`);
      previous = intent ? intent.toLowerCase() : null;
    });
  }
  return { errors };
}

const cell = text => String(text ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
/** Full inventory names with their Vietnamese gloss, palette entries left out (already listed as suggestions). */
function inventoryLine(names, palette) {
  const tr = loadTranslations(), skip = new Set(Object.keys(palette ?? {}));
  return names.filter(n => !skip.has(n)).map(n => { const vi = tr.get(n)?.vi?.[0]; return vi ? `${n}=${vi}` : n; }).join(' · ') || '(như gợi ý)';
}
const paletteLine = (palette = {}) => Object.entries(palette).map(([k, v]) => k === v ? k : `${k} (${v})`).join(' · ') || '—';

/** One-scene director brief: beats + real timing + recommended cuts, trimmed asset menu, rules and a JSON template. */
/** Locations worth listing for this scene: those the direction uses, else those the narration names, else all. */
export function sceneLocations({ direction, castingLock, text = '', previous = null }) {
  const all = Object.keys(castingLock.locations ?? {});
  const used = new Set();
  const add = l => { if (typeof l === 'string' && castingLock.locations?.[l]) used.add(l); };
  add(direction?.location);
  for (const b of direction?.beats ?? []) { add(b.location); for (const c of b.cuts ?? []) add(c.location); }
  if (used.size) return [...used];
  // Not directed yet: story continues where the previous scene ended, then places the narration names.
  const named = all.filter(k => { const l = castingLock.locations[k]; return countMentions(text, [k, l.name, ...(l.names ?? [])].filter(Boolean)) > 0; });
  const ordered = [...new Set([...(previous && castingLock.locations?.[previous] ? [previous] : []), ...named])];
  return ordered.length ? ordered : all;
}

/** Location of the last cut of the scene before `sceneId` in this episode (null if none/undirected). */
export function previousSceneLocation(paths, sceneId) {
  const files = precedingScenes(paths, sceneId);
  for (let j = files.length - 1; j >= 0; j--) {
    const d = readJson(join(paths.scenesDir, `${files[j]}.json`), null);
    let loc = d?.location ?? null;
    for (const b of d?.beats ?? []) { loc = b.location ?? loc; for (const c of b.cuts ?? []) loc = c.location ?? loc; }
    if (typeof loc === 'string' && !loc.startsWith('<')) return loc;
  }
  return null;
}

/** Rough token estimate for Vietnamese/markdown prompts (≈3 chars per token); good enough for budgeting, not billing. */
export const estimateTokens = text => Math.ceil(String(text ?? '').length / 3);

/** Split a brief into "## " sections; ids are the heading number ("0", "1", "2d", "3b") or "head". */
export function splitBriefSections(markdown) {
  const out = [];
  for (const part of String(markdown).split(/\n(?=## )/)) {
    const m = /^## ([0-9]+[a-z]?)\.?\s/.exec(part);
    out.push({ id: !part.startsWith('## ') ? (out.length ? 'section' + out.length : 'head') : (m ? m[1].toLowerCase() : 'section' + out.length), text: part });
  }
  return out;
}

/** Sections trimmed first when the brief is over budget (beats, defects and assets are never dropped). */
// §2g (World State) is never dropped: like beats and defects it is a hard constraint, not a suggestion
export const BRIEF_TRIM_ORDER = Object.freeze(['2f', '2d', '2e', '2b']);

/** Two actors on top of each other: the engine knows both boxes, so it moves one and recompiles the draft. Kept only
 *  when the blocking draft errors drop; the move is reported as a warning (never silent) and the plan file rewritten. */
async function separateIfOverlapping(client, r, compiled, review, { log, paths }) {
  if (!review?.errors.length) return review;
  const sep = separateOverlaps({ stageIR: compiled.stageIR, document: compiled.document, plan: r.plan, review });
  if (!sep.moves.length) return review;
  const again = await client.json('/api/scene-plans/preview', { method: 'POST', body: { plan: sep.plan, probe: true, stageIR: true } });
  const review2 = again.stageIR ? draftReview({ stageIR: again.stageIR, document: again.document, plan: sep.plan }) : null;
  if (!review2 || review2.errors.length >= review.errors.length) return review;
  r.plan = sep.plan;
  writeJson(join(paths.scenesDir, '_composed', `${r.scene}.plan.json`), r.plan);
  r.warnings.push(...sep.moves.map(m => m.message));
  for (const m of sep.moves) log(`  ↔ ${m.message}`);
  return { ...review2, separated: sep.moves };
}

/** Fit a brief under maxTokens: shorten RAG bullets, then drop low-priority sections; returns per-section stats. */
export function budgetBrief(markdown, { maxTokens = 10000 } = {}) {
  let sections = splitBriefSections(markdown);
  const before = Object.fromEntries(sections.map(sec => [sec.id, { chars: sec.text.length, tokens: estimateTokens(sec.text) }]));
  const total = () => estimateTokens(sections.map(sec => sec.text).join('\n'));
  const trimmed = [];
  if (total() > maxTokens) {
    sections = sections.map(sec => ['2d', '2e', '2f'].includes(sec.id)
      ? { ...sec, text: sec.text.split('\n').map(line => line.length > 240 ? line.slice(0, 237) + '…' : line).join('\n') }
      : sec);
    trimmed.push('rag-bodies');
  }
  for (const id of BRIEF_TRIM_ORDER) {
    if (total() <= maxTokens) break;
    const i = sections.findIndex(sec => sec.id === id);
    if (i < 0) continue;
    sections[i] = { ...sections[i], text: `## ${id}. (đã lược bớt để vừa ngân sách token)\n` };
    trimmed.push(id);
  }
  const text = sections.map(sec => sec.text).join('\n');
  const tokens = estimateTokens(text);
  return { markdown: text, stats: { maxTokens, tokens, chars: text.length, overBudget: tokens > maxTokens, trimmed, sections: before } };
}

/** Static director guide (§3 rules + §3b ontology menu). With default placeholders it is byte-identical for every scene,
 *  so providers can put it in the system instruction as a stable prefix (provider-side implicit prompt caching). */
/** 2b hints: jutsu effects (put in the cut of the technique, make them travel) apart from set objects, each with the
 *  cut-level syntax filled in with a real alias — a model that only sees alias names leaves effects off screen. */
export function renderScenePropHints(sceneProps) {
  if (!sceneProps.length) return ['- Không phát hiện đạo cụ đặc thù bắt buộc trong lời kể; tập trung bố cục & diễn xuất.'];
  const fx = sceneProps.filter(([k]) => isFxProp(k)), objects = sceneProps.filter(([k]) => !isFxProp(k));
  const out = [];
  if (fx.length) {
    const a = fx[0][0];
    out.push(`- **Hiệu ứng chiêu thức có sẵn (BẮT BUỘC đưa lên hình khi lời kể có chiêu đó):** ${fx.map(([k, p]) => `\`${k}\` (${p.assetName})`).join(', ')}.`,
      `  Đặt vào \`props\` của đúng cut chiêu thức xảy ra; cho bay về phía mục tiêu bằng \`motion\`, rồi gỡ ở cut sau bằng \`leaveProps\`:`,
      `  \`"props": [{ "id": "fx1", "prop": "${a}", "at": 700, "height": 360, "enter": "pop-in", "motion": { "type": "throw-right", "distance": 600, "spin": 0, "arcHeight": 0, "frames": 14 } }]\` · cut sau: \`"leaveProps": ["fx1"]\`.`,
      '  Va chạm giữa hai chiêu: thêm `impact`/`impactFrame`/`hitstop` ở cut chạm nhau. Particles hay ánh sáng chỉ là phụ, không thay được hiệu ứng chiêu thức.');
  }
  if (objects.length) out.push(`- **Đồ vật liên quan (đặt gọn trong khung hoặc cắt cận \`dof: "strong"\`, KHÔNG bỏ quên):** ${objects.map(([k, p]) => `\`${k}\` (${p.assetName})`).join(', ')} — trong cut: \`"props": [{ "prop": "${objects[0][0]}", "at": 900 }]\`.`);
  return out;
}

export function renderDirectorGuide({ sceneId = '<sceneId>', series = '<series>', episode = '<episode>', includeRecipes = false } = {}) {
  return ['', '## 3. Quy tắc', '', ...(includeRecipes ? [renderRecipeMenu(), ''] : []),
    `- \`scenes/${sceneId}.json\` là **JSON thuần**: không code, không vòng lặp, không \`repeat/repeats/loop\`; không tự gõ \`quote\`/\`frames\`/\`id\` (lấy từ story-beats và timing-lock). Khi sửa hãy ghi mới hoàn toàn file sạch, không để trùng khóa.`,
    '- **Trước khi dựng, viết `_understanding` ở đầu file** (2–4 câu, ≥ 60 ký tự, bằng lời của bạn): cảnh này kể gì, cảm xúc chính, ai đối đầu ai ở đâu, và điểm nào dễ hiểu sai. Thiếu thì `scene_apply` từ chối.',
    '- **Mỗi cut bắt buộc có `_intent`** ở đầu: ≥ 8 ký tự, ý đồ góc máy & cảm xúc thật, không để `<điền…>`, không trùng cut liền trước. Khóa `_` chỉ là ghi chú, bị bỏ khi ghép.',
    '- **Chỉ viết DSL dàn cảnh.** Chỗ đứng khai một lần ở `stage.blocking` (`"under:table"`/`"behind:table"` cho quan hệ với đạo cụ), chỉ đổi bằng `move`; cắt `wide → close` là máy quay tiến lại, người không nhảy chỗ. `on` nhận hai alias cho `two-shot`. Đích dưới 5 KB.',
    ...dslFieldLines({ recipeMenuShown: includeRecipes }),
    '- **Cú pháp DSL mở rộng:** `act.<who>.motion` nhận mảng nối bước có `at`/`frames`/`"stop"` (vd `[{type:"walk-in-left",frames:24,toX:900},{type:"stop",frames:8}]`); `path` đặt quỹ đạo `[{x:400,y:960,at:0},{x:900,y:960,at:24}]` và `attach` hỗ trợ gắn lên đạo cụ `{"prop":"table","point":"top"}` hoặc 2 điểm neo `{"who":"a","points":["hand","hand2"]}`; chiều sâu bật bằng `stage.placement:"depth"` kèm `blocking:{a:{at:"left",depth:"near"}}`/`stageDepth`/`move:{a:{to:"right",toDepth:0.7}}` hoặc recipe ≥ 3 người `with.staging:"depth"`; bật solver chống đè chữ bằng `stage.layout:"solve"`.',
    '- Chỉ chọn `pose`/`face` trong thực đơn ở mục 2 (ngoài thực đơn = cảnh báo cho Reviewer; trong `poseBlacklist`, hoặc có `face` ở nhân vật `omitFace` = lỗi chặn).',
    '- Không hai cut liền nhau trùng cấu hình; không giữ ≥ 3 cut liên tiếp dùng `shot: "wide"` tĩnh; cut > 3.5s phải có camera hoặc chuyển động (`act.<who>.motion`).',
    '- **Đạo cụ trong một cut:** `"props": [{ "id"?, "prop": "<alias>", "at": <x 0–1920>, "y"?, "height"?, "enter"?: "pop-in|fade-in|drop-in", "exit"?: "fade-out", "motion"?: "throw-right|throw-left|arc|float|spin" hoặc {"type":"throw-right","distance":600,"spin":0,"arcHeight":0,"frames":14} }]`. Hiệu ứng chiêu thức (lửa, nước, gió, đao khí, khói) cũng là đạo cụ: đặt vào cut chiêu xảy ra và cho bay bằng `motion`; gỡ bằng `leaveProps: ["<id>"]`.',
    '- Đặc tả đạo cụ bằng `on: "aliasDaoCu"`. Đạo cụ tạm thời có `id` đi theo đến khi khai `leaveProps`.',
    '- `ambientGrade` / `eyeCut` / `reactionCorner` / `focusRack` chỉ dùng đúng cao trào hoặc điểm phản ứng, không rải đều.',
    '- Beat có 1 câu `"…"` khai `speech` (`{"who":"alias","fromQuote":true}`); beat có ≥ 2 câu `"…"` **bắt buộc** gắn `speech: {"who":"…","text":"…"}` trên từng cut ứng với đúng người nói (không đặt `beat.speech.fromQuote` ở cấp beat); beat thuần lời dẫn **không** gắn `speech.fromQuote`.',
    '- **Diễn hành động thuần 2D trên sprite PSD gốc (CẤM vẽ tranh hành động AI)**: Mọi hành động (nhảy lao đi, đáp đất, bước đi, lùi, vọt tới) đều dựng trực tiếp trên sprite PSD gốc bằng `motion` (`leap-out-left/right`, `drop-in`, `walk-in-left/right`, `dash-left/right`, `run-left/right`, `recoil`) kết hợp `trail`, `lines`, `cameraShake`, `sfx`.',
    `- Chạy \`node visual-editor/pipeline/stage4-direct.mjs --series=${series} --episode=${episode} --scene=${sceneId}\` đến khi hết lỗi, rồi \`--tier1\`.`, '',
    '## 3b. Gia vị điện ảnh có sẵn (đừng để cảnh khô/tĩnh)', '',
    '- Cách viết: `cameraShake`: `true` hoặc `{"intensity":12,"frames":8}` · `cutTransition` có thể là `{"type":"shutter","sfx":"whoosh"}` · người nói tự nhép miệng theo `speech.who` · `bgm`/`ambience` bỏ trống nếu chỉ dùng thoại + SFX.',
    '- **Phối âm theo đoạn [E6]**: Nếu có dùng nhạc, `"bgm": [{"preset":"naruto-sorrow"},{"at":"b4.1","preset":"naruto-resolve"}]` — đổi nhạc chỉ ở chỗ truyện đổi cảm xúc (2–5 đoạn/cảnh); `ambience` viết cùng kiểu, đổi theo bối cảnh. Nếu người dùng muốn bản sạch chỉ thoại + SFX, bỏ hẳn `bgm` & `ambience`. Mỗi `sfx` phải gắn với một hành động thấy được; để mặc định âm lượng; không dùng âm thanh meme.',
    '- Thực đơn đầy đủ (sinh từ ontology — chỉ dùng đúng các tên này):',
    ontologyMenuText(), ''];
}

/**
 * The few hard limits that cost the most guard rounds, first thing in the brief (the full detail stays in §2).
 * Short on purpose: a 250-line brief buries exactly these.
 */
export function renderHardLimits({ locations = [], castingLock, registry, seriesBible }) {
  const L = ['## ⛔ Giới hạn cứng — đọc trước khi viết', ''];
  for (const key of locations) {
    const loc = castingLock?.locations?.[key]; if (!loc) continue;
    const stage = locationStageFor(loc.assetName, registry) ?? {};
    const x = Array.isArray(stage.walkableX) ? stage.walkableX.join('–') : '180–1740';
    L.push(`- Bối cảnh \`${key}\`: chân nhân vật chỉ được ở x ${x}${(stage.forbiddenZones ?? []).length ? `, tránh ${(stage.forbiddenZones).map(z => `${z.xMin}–${z.xMax}`).join(', ')}` : ''}.`);
  }
  if (seriesBible?.forbiddenSfx?.length) L.push(`- SFX cấm: ${seriesBible.forbiddenSfx.map(s => `\`${s}\``).join(', ')}.`);
  if (seriesBible?.audioPolicy?.mode) L.push(`- Âm thanh: ${seriesBible.audioPolicy.mode}${seriesBible.audioPolicy.note ? ` — ${seriesBible.audioPolicy.note}` : ''}.`);
  L.push(
    '- Bong bóng kiểu phim Douyin (E8): **đủ nguyên** lời trong "…", hiện từng vế theo giọng đọc (mỗi lúc ≤ 3 dòng), không ghi tên người nói. Beat một người nói: `speech: {"who":"…","fromQuote":true}` ở **cấp beat** (bong bóng tự nối qua các cut). Beat ≥ 2 người nói: `speech.text` nguyên câu trên cut của từng người. Không viết cả `text` lẫn `chunks` (compiler bỏ `text`).',
    '- Đối thoại (C12): người nói quay về người nghe, người nghe quay về người nói — dùng `"faceTo": "<alias>"` thay `look` cố định (tự đổi khi có người đi sang phía bên kia).',
    '- Cùng bối cảnh, dời một người quá 220px phải dùng motion đi/chạy (`walk-in-*`, `step-in`, `dash-*`, `run-*`, `slide-in-*`, `leap-out-*`, `drop-in`); không "dịch chuyển tức thời".',
    '- Đứng yên cạnh nhau cách ≥ 160px và **cùng `depth`** (khác depth = khác cỡ, C11). `depth` đổi cả cỡ lẫn lớp vẽ (near trên mid trên far).',
    '- Giữ khung chính: cut cùng cỡ cảnh không để camera trôi quá 120px (C2); cận một người rồi trở về đúng khung chính.',
    '- Đạo cụ cố định đặt đúng bố trí hiện tại của bối cảnh (C10, mục "Bố trí bối cảnh hiện tại"); đổi phải khai `_setChange`.',
    '- Người rời cảnh mà còn đạo cụ gắn theo (`attach`) thì khai cả `exit` và `leaveProps`.',
    '- Trước khi apply: `--probe` (hoặc tool `scene_layout_probe`) đo thật ai che mặt ai, mặt ai bị cắt khung — đừng đoán thứ tự lớp.',
  );
  return L;
}

export function renderBrief({ sceneId, episode, series, storyBeats, castingLock, timingLock, registry, direction, seriesBible, storyboard, episodeArc, reviewReport, ragContext, worldState = null, setLayout = [], lessons = [], previousLocation = null, previousCast = [], previousProps = [], previousExample = null, fps = 30, omitGuide = false, includeRecipes = false, resources = null, resourceDecisions = [] }) {
  const scene = storyBeats.scenes.find(s => s.id === sceneId);
  if (!scene) fail(`Không có cảnh "${sceneId}" trong story-beats.json (có: ${storyBeats.scenes.map(s => s.id).join(', ')})`);
  const text = scene.beats.map(b => b.quote).join('\n');
  const aliases = Object.keys(castingLock.cast ?? {});
  // same set as the previous scene → whoever stood there is still on stage, named in this text or not
  const sameSet = previousLocation && sceneLocations({ direction, castingLock, text, previous: previousLocation })[0] === previousLocation;
  const cast = [...new Set([...sceneCastFor({ text, castingLock, direction, previousCast }), ...(sameSet ? previousCast.filter(a => castingLock.cast?.[a]) : [])])];
  const shownCast = cast.length ? cast : aliases;
  const total = scene.beats.reduce((n, b) => n + (timingLock.beats?.[b.id]?.frames ?? 0), 0);
  const L = [`# Hồ sơ đạo diễn — ${sceneId}${scene.title ? ` · ${scene.title}` : ''}`, '',
  `Series \`${series}\` / \`${episode}\` · ${scene.beats.length} beat · tổng ${(total / fps).toFixed(1)}s (${total}f @${fps}fps). Giao cho **một** agent đạo diễn **duy nhất cảnh này**; chỉ sửa \`scenes/${sceneId}.json\`.`, ''];
  L.push(...renderHardLimits({ locations: sceneLocations({ direction, castingLock, text, previous: previousLocation }), castingLock, registry, seriesBible }), '');
  if (lessons.length) L.push(...renderLessonsSection(lessons), '');
  if (reviewReport?.defects?.length) {
    L.push('## 0. Phản hồi từ Reviewer Độc lập (cần vá trước khi apply lại)', '',
      `Phiên bản đánh giá: \`documentRevision=${reviewReport.documentRevision ?? '—'}\` · verdict: **${reviewReport.verdict ?? 'revise'}**`, '');
    for (const d of reviewReport.defects) {
      L.push(`- **[${d.severity}][${d.ruleId}] \`${d.cutId}\`**: ${d.observed} → *Gợi ý sửa:* ${d.fixHint}`);
    }
    L.push('');
  }
  L.push('## 1. Beat (nguyên văn không được sửa)', '',
    '| ref | Thời lượng | Audio | Cut khuyến nghị | Nguyên văn `quote` | Thoại "…" · speakerHint |', '|---|---:|---:|---:|---|---|');
  const missing = [];
  for (const b of scene.beats) {
    const t = timingLock.beats?.[b.id];
    if (!t) { missing.push(b.id); L.push(`| ${b.id} | — | — | — | ${cell(b.quote)} | — |`); continue; }
    const rec = recommendCuts(t.frames, fps), quoted = (b.dialogue ?? []).filter(d => d.quoted).map(d => d.text);
    const actions = detectPhysicalActions(b.quote);
    L.push(`| ${b.id} | ${(t.frames / fps).toFixed(1)}s (${t.frames}f) | ${t.durationSec}s · ${t.audioFrames}f | ${rec.min === rec.max ? rec.min : `${rec.min}..${rec.max}`} | ${cell(b.quote)} | ${quoted.length ? cell(quoted.join(' ')) : '(lời dẫn)'}${b.speakerHint ? ` · **${cell(b.speakerHint)}**` : ''}${quoted.length >= 2 ? ` · ⚠ **${quoted.length} câu thoại — đặt speech riêng trên từng cut (\`who\` + \`text\`), KHÔNG dùng \`beat.speech.fromQuote\`**` : ''}${actions.length ? ` · 🎬 **hành động (${actions.join(', ')}):** dựng motion/SFX+cận cảnh hoặc \`clips\`/\`signatureFx\`, KHÔNG bỏ qua` : ''} |`);
  }
  if (missing.length) L.push('', `> ⚠ Thiếu trong timing-lock: ${missing.join(', ')} — chạy stage3 trước khi đạo diễn.`);
  L.push('', `Mỗi cut phải dài ${MIN_CUT_SEC}s–${MAX_CUT_SEC}s, tuyệt đối không quá ${MAX_CUT_FRAMES / fps}s (${MAX_CUT_FRAMES}f). Số cut = cột "Cut khuyến nghị".`);
  if (storyboard) L.push(...renderStoryboardBriefSection(storyboard));
  if (episodeArc) L.push(...renderArcBriefSection(sceneId, episodeArc));
  const actionChecklist = [];
  for (const b of scene.beats) {
    let n = 0;
    const parts = (b.dialogue?.length ? b.dialogue : [{ text: b.quote ?? '', quoted: false }]).flatMap(d => d.quoted
      ? [String(d.text).trim()]
      : String(d.text).split(/;|(?<=[.!?])\s+/).map(t => t.trim()));
    for (const part of parts) if (part.replace(/[^\p{L}]/gu, '').length >= 10) actionChecklist.push(`- \`${b.id}.a${++n}\`: ${part}`);
  }
  if (actionChecklist.length >= 2) {
    L.push('', '### 1a. Tình tiết bắt buộc phải thấy trên hình (Checklist đối chiếu khi review)', '',
      'Mỗi dòng dưới đây phải được diễn rõ ở một cut cụ thể (đúng chủ thể, hướng trước/sau, nhân quả với dòng liền sau):', '',
      ...actionChecklist);
  }
  L.push('', '## 2. Thực đơn tài nguyên của cảnh', '', '### Nhân vật', '');
  const printedInventoryByAsset = new Map();
  for (const alias of shownCast) {
    const e = castingLock.cast[alias], bl = poseBlacklistFor(e.assetName, registry);
    const assetKey = `${e.asset ?? e.assetName ?? alias}|${Boolean(e.omitFace)}`;
    L.push(`- **\`${alias}\`** ${e.name ?? ''} — asset \`${e.assetName ?? e.asset}\`${e.faceStyle ? ` · kiểu mặt ${e.faceStyle}` : ''}`);
    if (printedInventoryByAsset.has(assetKey)) {
      L.push(`  - *(dùng chung toàn bộ bảng pose & nét mặt như \`${printedInventoryByAsset.get(assetKey)}\` ở trên)*`);
      continue;
    }
    printedInventoryByAsset.set(assetKey, alias);
    L.push(`  - pose gợi ý: ${paletteLine(e.posePalette)}`);
    if (e.inventory?.poses?.length) L.push(`  - **toàn bộ ${e.inventory.poses.length} pose có thật** (dùng được hết): ${inventoryLine(e.inventory.poses, e.posePalette)}`);
    L.push(e.omitFace ? '  - face: **KHÔNG gán `face`** (omitFace: mặt nạ/không đè mặt lên đầu) — không dùng `face` cho nhân vật này' : `  - face gợi ý: ${paletteLine(e.facePalette)}`);
    if (!e.omitFace && e.inventory?.faces?.length) L.push(`  - **toàn bộ ${e.inventory.faces.length} nét mặt có thật**: ${inventoryLine(e.inventory.faces, e.facePalette)}`);
    if (bl.length) L.push(`  - ⛔ poseBlacklist: ${bl.join(', ')}`);
  }
  const wanted = sceneLocations({ direction, castingLock, text, previous: previousLocation });
  L.push('', '### Bối cảnh', '');
  for (const key of wanted) {
    const loc = castingLock.locations[key], stage = locationStageFor(loc.assetName, registry) ?? {};
    const x = Array.isArray(stage.walkableX) ? `walkableX [${stage.walkableX.join(', ')}]` : 'walkableX mặc định [180, 1740]';
    const zones = (stage.forbiddenZones ?? []).map(z => `${z.label ?? 'cấm'} [${z.xMin}..${z.xMax}]`);
    L.push(`- **\`${key}\`** ${loc.assetName ?? loc.asset} · ${x}${stage.groundY !== undefined ? ` · groundY ${stage.groundY}` : ''}${zones.length ? ` · vùng cấm: ${zones.join(', ')}` : ''}`);
  }
  const props = scenePropsFor({ text, castingLock, seriesBible, direction, previousProps });
  if (props.length) L.push('', '### Đạo cụ', '', ...props.map(([k, p]) => {
    const pm = propMetaFor(p.assetName, registry);
    const author = authorLabel(p.asset);
    return `- \`${k}\` ${p.assetName ?? p.asset}${author && !String(p.assetName ?? '').includes(authorNameOf(p.asset)) ? ` · tên tác giả: ${author}` : ''}${pm ? ` · mặc định height ${pm.defaultHeight}, y ${pm.defaultY}${pm.note ? ` — ${pm.note}` : ''}` : ''}`;
  }));
  if (resources?.length) L.push(...renderResourceBrief(resources, { declined: declinedKeys(resourceDecisions ?? []), standIn: standInKeys(resourceDecisions ?? []) }));
  const bindings = Object.entries(castingLock.speakerBindings ?? {});
  if (bindings.length) L.push('', '### Nhân vật ngoài cast (speakerBindings)', '', ...bindings.map(([who, b]) => `- **${who}**: dùng \`speech: {"prop":"${b.prop}","title":"${who}","color":"#dc2626","text":"…"}\` trong \`${b.location ?? 'cảnh liên quan'}\``));
  const sceneProps = matchSceneProps(text, castingLock, seriesBible);
  L.push('', '## 2b. Đạo cụ gợi ý cho cảnh & Cổng yêu cầu ảnh GPT', '',
    ...renderScenePropHints(sceneProps),
    '- **Cổng yêu cầu ảnh GPT (chỉ 3 loại tài nguyên tĩnh — TUYỆT ĐỐI CẤM vẽ hành động AI):**\n' +
    '  1. **Sửa đè lên chính sprite PSD gốc** để thêm trang phục/phụ kiện (vd: đội nón lá / khoác áo tơi, giữ nguyên 100% tỷ lệ & nét chibi gốc).\n' +
    '  2. **Đạo cụ PNG nền trong suốt** (dây chuyền, ví cóc, bát xúc xắc…).\n' +
    '  3. **Nền bối cảnh tĩnh 1920×1080 KHÔNG có người**.\n' +
    '  **TUYỆT ĐỐI CẤM nhờ AI vẽ tranh hành động 16:9 có nhân vật hay tự bịa pose hành động từ đầu** (tránh cảm giác phim AI); nếu thiếu tài nguyên tĩnh hợp lệ thì **DỪNG trước khi `--apply`**, xuất Phiếu yêu cầu cho GPT tạo trước và cập nhật `casting-lock.json`.');
  L.push(...directorToolExamples({ a: shownCast[0], b: shownCast[1] ?? shownCast[0], prop: sceneProps[0]?.[0] }));
  const charRulesAll = Object.entries(seriesBible?.characterRules ?? {});
  const matchedCharRules = charRulesAll.filter(([k]) => shownCast.some(a => a.toLowerCase().includes(k.toLowerCase())));
  const shownCharRules = matchedCharRules.length ? matchedCharRules : charRulesAll;
  const hasBible = Boolean(seriesBible?.audioPolicy || seriesBible?.forbiddenSfx?.length || shownCharRules.length || seriesBible?.rules?.length);
  if (hasBible) {
    L.push('', `## 2c. Luật riêng của series (${series})`, '');
    if (seriesBible.audioPolicy?.note) L.push(`- **Âm thanh (${seriesBible.audioPolicy.mode ?? 'policy'}):** ${seriesBible.audioPolicy.note}`);
    if (seriesBible.forbiddenSfx?.length) {
      const sfxList = seriesBible.forbiddenSfx.map(s => `\`${s}\`${seriesBible.forbiddenSfxNotes?.[s] ? ` (${seriesBible.forbiddenSfxNotes[s]})` : ''}`).join(', ');
      L.push(`- **SFX bị cấm:** ${sfxList}`);
    }
    for (const [k, rule] of shownCharRules) L.push(`- **Nhân vật \`${k}\`:** ${rule}`);
    for (const r of seriesBible.rules ?? []) L.push(`- ${r}`);
  }
  if (ragContext?.continuity?.length) {
    L.push('', '## 2d. Ký ức liên tập (Continuity RAG)', '');
    for (const item of ragContext.continuity) {
      L.push(`- **[${item.episode || item.category}${item.scene ? `/${item.scene}` : ''}] ${item.title}:** ${item.body}`);
    }
  }
  if (ragContext?.creative?.length) {
    L.push('', '## 2e. Gợi ý đạo diễn từ bộ nhớ sáng tạo (Creative RAG)', '');
    for (const item of ragContext.creative) {
      const jsonHint = item.category === 'gold-snippet' && item.metadata?.snippet
        ? ` JSON mẫu: \`${JSON.stringify(item.metadata.snippet)}\``
        : '';
      L.push(`- **[${item.category}] ${item.title}:** ${item.body}${jsonHint}`);
    }
  }
  if (ragContext?.capability?.length) {
    L.push('', '## 2f. Công cụ & Animation gợi ý cho cảnh (Capability RAG)', '');
    for (const item of ragContext.capability) {
      L.push(`- **[${item.category}] ${item.title}** — ${item.body}`);
    }
  }
  if (setLayout.length) L.push('', ...setLayout);
  if (worldState?.sceneId) L.push('', ...renderWorldStateBriefSection(worldState).trimEnd().split(/\r?\n/), '', '> Giữ liên tục với trạng thái trên (luật W1–W5): cùng bối cảnh thì giữ biến thể nhân vật, đạo cụ đang cầm, vị trí và chỗ đứng sau bàn; muốn đổi phải có lối vào, `exit`/`leaveProps` hoặc lời dẫn giải thích.');
  const sampleCast = shownCast.slice(0, 2).map(who => {
    const e = castingLock.cast?.[who] ?? {};
    const faces = e.omitFace ? [] : Object.keys(e.facePalette ?? {});
    return { who, pose: Object.keys(e.posePalette ?? {})[0], face: faces[0], faces, omitFace: Boolean(e.omitFace) };
  });
  const sample = dslSampleDirection({ sceneId, planId: `${episode.toUpperCase()}-${sceneId}`, title: scene.title, location: wanted[0] ?? '<khóa bối cảnh>', beatIds: scene.beats.map(b => b.id), cast: sampleCast });
  if (!omitGuide) L.push(...renderDirectorGuide({ sceneId, series, episode, includeRecipes }));
  else L.push('', '## 3. Quy tắc & thực đơn', '', '- Xem phần hướng dẫn cố định trong system instruction (quy tắc §3, thực đơn §3b sinh từ ontology).', '');
  L.push(
    `## 4. Mẫu \`scenes/${sceneId}.json\``, '', '```json', JSON.stringify(sample, null, 2), '```', '');
  // only a staged scene is shown (previousSceneResources gives no other): its stage sets who stands where
  if (previousExample?.beat && previousExample.stage?.blocking && isDslStage(previousExample)) L.push(`### Ví dụ ĐÚNG CHUẨN từ cảnh trước (${previousExample.scene}, đã qua guard)`, '',
    '- Cùng DSL như mẫu trên: `stage.blocking` đặt chỗ đứng, cut chỉ khai `on` và thay đổi `act`/`move`/`exit`. Giá trị trong `blocking` là VỊ TRÍ SÂN KHẤU (left, center-left, center, center-right, right) hoặc {at, depth}, KHÔNG phải alias.', '',
    '```json', JSON.stringify({ stage: previousExample.stage, beats: [previousExample.beat] }), '```', '');
  return L.join('\n');
}

export function listSceneFiles(paths) {
  if (!existsSync(paths.scenesDir)) return [];
  return readdirSync(paths.scenesDir).filter(f => /^[\w-]+\.json$/.test(f)).sort();
}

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

export async function main({ flags }, { client, prepareAudio, log = console.log, archive = null } = {}) {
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
    const direction = readDirection(paths, sceneKey, { castingLock: ctx.castingLock, storyBeats: ctx.storyBeats, prevState });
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
        r.draftReview = await separateIfOverlapping(client, r, compiled, r.draftReview, { log, paths });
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
        // apply recomposes the plan from the direction: re-apply the engine's overlap separation recorded by the draft
        // review of this same direction (no extra compile); a move whose actor stands elsewhere now is dropped
        const sepFile = join(paths.scenesDir, '_composed', `${r.scene}.draft-review.json`);
        const recorded = readJson(sepFile, null)?.separated ?? [];
        if (recorded.length) {
          const again = reapplySeparation(r.plan, recorded);
          if (again.applied.length) {
            r.plan = again.plan;
            for (const m of again.applied) log(`  ↔ ${m.message}`);
          }
        }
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
