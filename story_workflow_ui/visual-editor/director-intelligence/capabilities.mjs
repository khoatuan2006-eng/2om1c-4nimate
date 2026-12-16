// What the engine and the scene's real resources can show, read from code and from the casting lock — never assumed.
//
// Two sources only:
//   1. code: the DSL closed lists (motion presets, emotes, recipes, slots, attach points) imported from the modules
//      that define them, so a new preset shows up here without an edit;
//   2. resources: each actor's posePalette/facePalette (or inventory) and the scene's props in the casting lock.
// A pose name is mapped to what the body does ("point", "grab", "sit") by a short table of the asset library's shared
// Chinese pose words (POSE_TAG_WORDS). The table names body actions of the library, not characters or a series: a new
// character whose asset has 坐 in a pose name gets `sit` with no edit here. Unknown names get no tag (not a guess).
import { MOTION_PRESETS, DEFAULT_STAGE } from '../scene-compiler/constants.mjs';
import { EMOTE_NAMES, PARTICLE_NAMES, MOOD_NAMES, LIGHTING_NAMES } from '../fx-presets.mjs';
import { ACTING_MOTIONS } from '../ontology/index.mjs';
import { RECIPE_NAMES } from '../pipeline/shot-recipes.mjs';
import { ANCHOR_POINTS } from '../pose-anchors.mjs';
import { ACT_FIELDS, DSL_CUT_FIELDS } from '../pipeline/dsl-spec.mjs';

/** Body-action tags by pose-name word. Order matters only for readability; a name can carry several tags. */
export const POSE_TAG_WORDS = Object.freeze([
  ['grab', ['抓', '揪', '拽', '掐', '扯']],
  ['push', ['推']],
  ['pull', ['拉', '拖']],
  ['give', ['递', '给予', '送']],
  ['hold', ['拿', '持', '端', '捧']],
  ['punch', ['出拳', '拳击']],
  ['kick', ['踢']],
  ['raise_fist', ['举起拳头', '握拳']],
  ['point', ['指向', '指点', '手指向前', '指责', '向前']],
  ['reach', ['伸手', '伸展', '抬手', '向前']],
  ['present', ['介绍', '请进']],
  ['open_hands', ['摊开', '摊手']],
  ['raise_hand', ['举手', '高抬手', '抬手']],
  ['beckon', ['勾手指']],
  ['wave', ['打招呼']],
  ['salute', ['拱手']],
  ['pray', ['祈祷']],
  ['hand_seal', ['结印']],
  ['arms_crossed', ['抱胸']],
  ['hands_on_hips', ['叉腰']],
  ['cover_mouth', ['捂嘴']],
  ['hold_head', ['抱头']],
  ['rub_head', ['摸头', '摸摸头']],
  ['think', ['思考']],
  ['phone', ['电话']],
  ['run', ['逃跑', '奔跑', '跑']],
  ['sit', ['坐']],
  ['kneel', ['跪']],
  ['lie', ['躺', '卧']],
  ['bow', ['鞠躬']],
  ['unzip', ['拉链']],
  ['undress', ['脱']],
  ['dress', ['穿衣', '穿上']],
  ['wipe', ['擦']],
  ['stand', ['站立', '站']],
  ['rude', ['竖中指']],
]);
/** Poses that read as a hand stretched toward someone: the accepted stand-in for a contact action with no exact pose. */
export const REACH_TAGS = Object.freeze(['grab', 'push', 'pull', 'reach', 'point', 'present', 'open_hands', 'give']);

/** Face families by the library's shared face words; an emotion intent is covered by any face of its family. */
export const FACE_FAMILY_WORDS = Object.freeze({
  anger: ['生气', '怒', '大喊', '瞪眼', '皱眉', '愤怒'],
  surprise: ['惊讶', '惊吓', '完蛋了', '吓', '震惊', '斗鸡眼'],
  worry: ['为难', '尴尬', '迷惑', '叹气', '担心', '紧张'],
  joy: ['微笑', '龇牙笑', '偷笑', '憋笑', '崇拜笑', '天才笑', '大笑', '舒服', '舒坦', '享受', '感动', '开心'],
  calm: ['无表情', '认真', '严肃', '冷漠', '冥想', '麻木', '平静'],
  contempt: ['嫌弃', '鄙视'],
  cunning: ['狡猾', '恶魔笑', '坏笑'],
  sad: ['哭', '伤心', '难过'],
  confident: ['自信', '天才笑', '得意'],
  relief: ['舒坦', '舒服', '微笑', '叹气'],
  defiant: ['怒视', '瞪眼', '嫌弃', '狡猾', '大喊', '自信'],
  fear: ['吓哭', '惊吓', '完蛋了', '害怕'],
});
export const EMOTIONS = Object.freeze(Object.keys(FACE_FAMILY_WORDS));
/** Emotes that read as an emotion family (fx-presets EMOTE_NAMES). */
export const EMOTE_FAMILY = Object.freeze({ anger: ['anger'], surprise: ['shock', 'question'], worry: ['sweat', 'question'], fear: ['shock', 'sweat'], defiant: ['anger'], joy: ['spark'], confident: ['spark'], calm: ['silence'], sad: ['silence'] });
/** Motion presets that read as a reaction (ontology ACTING_MOTIONS minus the walk-ins). */
export const REACTION_MOTIONS = Object.freeze(ACTING_MOTIONS.filter(m => !m.startsWith('walk-in')));

const has = (name, words) => words.some(w => String(name).includes(w));
/** Body-action tags of one pose name ([] when the name has no known word). */
export function poseTags(name) {
  if (!name) return [];
  const tags = POSE_TAG_WORDS.filter(([, words]) => has(name, words)).map(([t]) => t);
  // 握拳 (fist) is not 握 (hold): the hold words above deliberately leave 握 out
  return [...new Set(tags)];
}
/** Emotion families a face name belongs to. */
export function faceFamilies(name) {
  if (!name) return [];
  return EMOTIONS.filter(e => has(name, FACE_FAMILY_WORDS[e]));
}

/** The DSL's own closed lists, from code. */
export function dslCapabilities() {
  return {
    actFields: [...ACT_FIELDS], cutFields: [...DSL_CUT_FIELDS],
    motions: [...MOTION_PRESETS], emotes: [...EMOTE_NAMES], particles: [...PARTICLE_NAMES], moods: [...MOOD_NAMES], lighting: [...LIGHTING_NAMES],
    recipes: [...RECIPE_NAMES], slots: Object.keys(DEFAULT_STAGE.slots), attachPoints: [...ANCHOR_POINTS],
    // what the DSL has no word for (checked in code: move takes a slot or {to:x}, never a person; no hand-to-body attach)
    missing: [
      'move tới một người (approach target): move chỉ nhận tên chỗ hoặc {to: x}',
      'nắm/túm người khác: attach chỉ gắn đạo cụ vào người hoặc vào đạo cụ, không gắn tay người vào người',
      'trao vật giữa hai người trong một cut: phải đổi attach.who qua hai cut',
    ],
  };
}

const paletteNames = entry => {
  const fromPalette = p => Array.isArray(p) ? p : (p && typeof p === 'object' ? Object.keys(p) : []);
  const inv = entry?.inventory ?? {};
  return {
    poses: [...new Set([...fromPalette(entry?.posePalette), ...fromPalette(inv.poses)])],
    faces: [...new Set([...fromPalette(entry?.facePalette), ...fromPalette(inv.faces)])],
  };
};

/**
 * Capabilities of one scene: per actor the real poses/faces and their tags, the props with their names, plus the DSL
 * lists. `cast` limits the actors (the scene's own cast), default every cast entry of the lock.
 */
export function sceneCapabilities(castingLock = {}, { cast = null } = {}) {
  const actors = {};
  for (const [who, entry] of Object.entries(castingLock.cast ?? {})) {
    if (cast && !cast.includes(who)) continue;
    const { poses, faces } = paletteNames(entry);
    const poseTagMap = Object.fromEntries(poses.map(p => [p, poseTags(p)]));
    const faceFamilyMap = Object.fromEntries(faces.map(f => [f, faceFamilies(f)]));
    actors[who] = {
      name: entry?.name ?? who, poses, faces, poseTagMap, faceFamilyMap,
      tags: [...new Set(Object.values(poseTagMap).flat())],
      families: [...new Set(Object.values(faceFamilyMap).flat())],
      gloss: { ...(entry?.posePalette && !Array.isArray(entry.posePalette) ? entry.posePalette : {}), ...(entry?.facePalette && !Array.isArray(entry.facePalette) ? entry.facePalette : {}) },
    };
  }
  const props = Object.fromEntries(Object.entries(castingLock.props ?? {}).map(([id, p]) => [id, { id, name: p?.assetName ?? p?.name ?? id }]));
  return { actors, props, dsl: dslCapabilities() };
}

/** Poses of `who` carrying one of `tags` (real names, for a suggestion). */
export function posesWithTags(caps, who, tags) {
  const a = caps.actors[who];
  if (!a) return [];
  return a.poses.filter(p => a.poseTagMap[p].some(t => tags.includes(t)));
}
/** Faces of `who` in an emotion family. */
export function facesOfFamily(caps, who, family) {
  const a = caps.actors[who];
  if (!a) return [];
  return a.faces.filter(f => a.faceFamilyMap[f].includes(family));
}
