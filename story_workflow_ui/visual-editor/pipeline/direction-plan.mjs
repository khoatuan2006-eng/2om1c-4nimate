import { fail } from './common.mjs';
import { sceneCastFor, recommendCuts, INTENT_PLACEHOLDER, SHOT_CYCLE, resolveSpeakerAlias, stripQuotes, DIRECTION_ONLY_KEYS, stripNotes, FORBIDDEN_BEAT_KEYS } from './direction-rules.mjs';
import { extractDialogue } from './stage1-beats.mjs';
import { checkDirectionResources } from './resource-check.mjs';
import { isDslStage, expandStagedDirection, validateStageFlags } from './direction-dsl.mjs';
import { expandRecipes, RECIPE_KEYS } from './shot-recipes.mjs';
import { misplacedRecipeMessage } from './dsl-spec.mjs';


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
export const assetNameOf = (ref, castingLock) => castingLock.locations?.[ref]?.assetName ?? (typeof ref === 'string' ? ref : undefined);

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
