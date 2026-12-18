import { countMentions } from './stage2-casting.mjs';
import { foldText } from './scene-props.mjs';
import { readJson } from './common.mjs';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDslStage } from './direction-dsl.mjs';


export const MAX_CUT_FRAMES = 195, LONG_CUT_FRAMES = 105, MAX_AUTHORING_OPS = 200, OPS_WARN = 160;
export const STILL_RATIO_MIN = 0.3, STILL_MIN_CUTS = 4;
export const MIN_CUT_SEC = 2.5, MAX_CUT_SEC = 5.5, MIN_INTENT_CHARS = 8, INTENT_PLACEHOLDER = '<điền ý đồ góc máy & cảm xúc>';
export const SHOT_CYCLE = ['wide', 'medium', 'close', 'medium'];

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

export function precedingScenes(paths, sceneId) {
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
export const DIRECTION_ONLY_KEYS = ['version', 'scene', 'planId', 'title', 'location', 'stage', 'captionStyle', 'persistStage', 'flatCamera', 'lockedStage', 'camera', 'transitions', 'bgm', 'ambience', 'ambientGrade', 'cast', 'beats'];
export const FORBIDDEN_BEAT_KEYS = ['id', 'quote', 'frames'];
export const LOOP_KEYS = ['repeat', 'repeats', 'loop', 'loops', 'autoLoop'];
export const stripNotes = value => {
  if (Array.isArray(value)) return value.map(stripNotes);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => !k.startsWith('_')).map(([k, v]) => [k, stripNotes(v)]));
  return value;
};

export const stripQuotes = t => String(t ?? '').replace(/^[“"]|[”"]$/g, '').trim();

export function listSceneFiles(paths) {
  if (!existsSync(paths.scenesDir)) return [];
  return readdirSync(paths.scenesDir).filter(f => /^[\w-]+\.json$/.test(f)).sort();
}
