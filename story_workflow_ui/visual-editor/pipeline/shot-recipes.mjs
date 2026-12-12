// Shot Recipes: parameterised director techniques. A director beat may say
//   { "ref": "b3", "recipe": "table_dialogue", "with": { "speaker": "naruto", "listener": "tsunade", "emotion": "tense" },
//     "poses": { "naruto": { "pose": "双手抱胸", "face": "狡猾" } }, "_intent": "Naruto gài Tsunade" }
// and `expandRecipes` turns it into ordinary `cuts` (camera, angle, focus, FX, SFX, speech) before compose/guard,
// so the plan, the guards and Studio only ever see plain cuts. Recipes follow the handbook by construction:
//   - nobody is hidden: focus (camera only) instead of solo, everyone keeps standing (C1, focus-without-ghosting)
//   - actors already on stage stay where they are (at:"keep"), new ones get a slot once (no position jumps)
//   - one size per actor (no height/scale changes, C3); shot sizes vary like a real camera (C2)
//   - a bubble only when the story beat is quoted speech (E4); loud FX only in action recipes (E2)
//   - every name used is an ontology term (camera, angle, sfx, signatureFx, emote, mood…), checked in tests.

import { walkExitX } from '../scene-compiler/motions.mjs';
import { Z } from '../scene-compiler/constants.mjs';

const QUOTE_RE = /["“”「」『』]/;
/** Quoted sentences of a story quote, in order. */
export const quotedLines = quote => [...String(quote ?? '').matchAll(/["“「『]([^"”」』]+)["”」』]/g)].map(m => m[1].trim()).filter(Boolean);
export const RECIPE_KEYS = Object.freeze(['recipe', 'with', 'poses', 'ratios', 'set']);

const EMOTION = Object.freeze({
  calm: { camera: 'drift', mood: undefined, sfx: undefined, emote: undefined },
  warm: { camera: 'drift', mood: undefined, sfx: undefined, emote: undefined },
  tense: { camera: 'push-in', mood: 'tension', sfx: 'tension-hit', emote: 'sweat' },
  angry: { camera: 'push-snap', mood: 'tension', sfx: 'tension-hit', emote: 'anger' },
  shock: { camera: 'zoom-punch', mood: 'tension', sfx: 'tension-hit', emote: 'shock' },
  sad: { camera: 'pull-out', mood: undefined, sfx: 'breath', emote: 'silence' },
  danger: { camera: 'push-in', mood: 'danger', sfx: 'heartbeat', emote: 'sweat' },
  comic: { camera: 'off', mood: undefined, sfx: undefined, emote: 'sweat' },
});
export const EMOTIONS = Object.freeze(Object.keys(EMOTION));

const pick = (obj, keys) => Object.fromEntries(keys.filter(k => obj[k] !== undefined).map(k => [k, obj[k]]));
const clean = cut => Object.fromEntries(Object.entries(cut).filter(([, v]) => v !== undefined));

/** Recipe catalogue: roles it needs, a one-line purpose for the brief, and the cut builder. */
export const SHOT_RECIPES = Object.freeze({
  establishing: {
    roles: [], purpose: 'mở bối cảnh: toàn cảnh mọi người đang có mặt, máy lướt chậm',
    build: ({ all, emo }) => [{ shot: 'wide', camera: 'pan-right', actors: all(), mood: emo.mood }],
  },
  two_shot_talk: {
    roles: ['speaker', 'listener'], purpose: 'hai người nói chuyện: trung cảnh cả hai, rồi cận người nói',
    build: ({ all, r, emo, speech }) => [
      { shot: 'medium', camera: 'drift', actors: all(), speech: speech(r.speaker) },
      { shot: 'close', camera: emo.camera === 'off' ? 'off' : 'push-in', focus: r.speaker, actors: all(), mood: emo.mood },
    ],
  },
  table_dialogue: {
    roles: ['speaker', 'listener'], purpose: 'đối thoại qua bàn/quầy: toàn có bàn lớp trước, qua vai người nói, cận phản ứng người nghe',
    build: ({ all, r, emo, speech, table }) => [
      { shot: 'wide', camera: 'drift', actors: all(), props: table() },
      { shot: 'medium', angle: 'ots', camera: emo.camera, focus: r.speaker, actors: all(), props: table(), speech: speech(r.speaker) },
      { shot: 'close', camera: 'off', focus: r.listener, actors: all({ [r.listener]: { emote: emo.emote } }), props: table(), sfx: emo.sfx },
    ],
    ratios: [0.3, 0.45, 0.25],
  },
  whisper_tension: {
    roles: ['speaker', 'listener'], purpose: 'thì thầm căng thẳng: cận hai người nghiêng vào nhau, khung letterbox, nhịp tim',
    build: ({ all, r, speech }) => [
      { shot: 'close', camera: 'push-in', letterbox: true, mood: 'tension', focus: [r.speaker, r.listener], actors: all({ [r.speaker]: { motion: 'lean-in' } }), speech: speech(r.speaker, 'whisper'), sfx: 'heartbeat' },
    ],
  },
  reaction_shock: {
    roles: ['speaker', 'reactor'], purpose: 'lời nói gây sốc: trung cảnh người nói, giật cận người phản ứng',
    build: ({ all, r, speech }) => [
      { shot: 'medium', camera: 'drift', actors: all(), speech: speech(r.speaker) },
      { shot: 'close', camera: 'zoom-punch', lines: 'focus', focus: r.reactor, actors: all({ [r.reactor]: { emote: 'shock', motion: 'jump-shock' } }), sfx: 'tension-hit' },
    ],
    ratios: [0.55, 0.45],
  },
  crowd_reaction: {
    roles: ['speaker'], purpose: 'cả nhóm phản ứng: toàn cảnh kéo ra, người nghe đồng loạt biểu cảm',
    build: ({ all, r, emo, speech, cast }) => [
      { shot: 'wide', camera: 'pull-out', actors: all(Object.fromEntries(cast.filter(w => w !== r.speaker).map(w => [w, { emote: emo.emote ?? 'question' }]))), speech: speech(r.speaker) },
    ],
  },
  sharingan_reveal: {
    roles: ['who'], purpose: 'lộ Sharingan: trung cảnh căng, giật cận mắt với đèn đỏ',
    build: ({ all, r }) => [
      { shot: 'medium', camera: 'drift', mood: 'tension', actors: all() },
      { shot: 'close', camera: 'push-snap', mood: 'danger', focus: r.who, actors: all(), eyeCut: { who: r.who, side: 'top', style: 'slash', atRatio: 0.35 }, signatureFx: { type: 'sharingan', who: r.who }, lighting: { type: 'point', x: 960, y: 420, color: '#ef4444', intensity: 0.7 }, sfx: 'sharingan' },
    ],
    ratios: [0.4, 0.6],
  },
  genjutsu_trap: {
    roles: ['caster', 'victim'], purpose: 'ảo thuật: kẻ thi triển cận mắt, nạn nhân run rẩy trong không gian đỏ',
    build: ({ all, r }) => [
      { shot: 'close', camera: 'push-in', mood: 'danger', focus: r.caster, actors: all(), signatureFx: { type: 'genjutsu-vortex', who: r.caster }, sfx: 'tension-hit' },
      { shot: 'medium', camera: 'handheld', mood: 'danger', focus: r.victim, actors: all({ [r.victim]: { motion: 'tremble', emote: 'sweat' } }), impactFrame: { at: 4, frames: 2, style: 'crimson' }, sfx: 'heartbeat' },
    ],
    ratios: [0.45, 0.55],
  },
  action_substitute: {
    roles: ['attacker', 'target'], purpose: 'thế thân: đòn trúng, khói bùng, mục tiêu đã thoát',
    build: ({ all, r }) => [
      { shot: 'medium', camera: 'whip-right', lines: 'speed', actors: all({ [r.attacker]: { motion: 'dash-right' } }), impact: { at: 8, x: 1200, y: 520, color: 'white' }, impactFrame: { at: 8, frames: 2, style: 'invert' }, cameraShake: { at: 8, frames: 12, intensity: 8 }, sfx: 'melee-hit' },
      { shot: 'wide', camera: 'pull-out', actors: all(), particles: 'smoke', sfxText: { text: 'BỤP', style: 'impact', at: 'top-right', start: 2 }, sfx: 'smoke-poof' },
    ],
    ratios: [0.5, 0.5],
  },
  flashback_cut: {
    roles: [], purpose: 'hồi ức: chuyển tan, tông hồi ức, máy trôi chậm',
    build: ({ all }) => [{ shot: 'medium', camera: 'drift', mood: 'flashback', cutTransition: { type: 'dissolve' }, filmBurn: 'warm', actors: all(), sfx: 'flashback' }],
  },
  hero_entrance: {
    roles: ['who'], purpose: 'xuất hiện: góc thấp anh hùng, nhân vật bước vào, máy đẩy tới',
    build: ({ all, r }) => [
      { shot: 'wide', angle: 'hero-low', camera: 'push-in', focus: r.who, actors: all({ [r.who]: { motion: 'walk-in-left' } }), foreground: 'sunbeams', sfx: 'whoosh' },
    ],
  },
  walk_out: {
    roles: ['who'], purpose: 'nhân vật bước ra khỏi sân khấu theo lối đã chọn',
    build: ({ all, r }) => {
      const side = r.exit ?? 'left';
      return [{ shot: 'wide', camera: 'off', actors: all({ [r.who]: { look: side, motion: { type: `walk-in-${side}`, toX: walkExitX(side) } } }) }];
    },
  },
  comic_beat: {
    roles: ['who'], purpose: 'nhịp hài: máy đứng yên, biểu cảm toát mồ hôi, không hiệu ứng nổ',
    build: ({ all, r, speech }) => [{ shot: 'medium', camera: 'off', focus: r.who, actors: all({ [r.who]: { emote: 'sweat', motion: 'sigh' } }), speech: speech(r.who) }],
  },
});
export const RECIPE_NAMES = Object.freeze(Object.keys(SHOT_RECIPES));

const SLOTS = ['left', 'right', 'center', 'far-left', 'far-right', 'center-left', 'center-right'];

/** Expand every `recipe` beat of a direction into plain cuts. Returns { direction, expanded, errors }. */
export function expandRecipes(direction, { castingLock = null, storyBeats = null, prevState = null, staged = false } = {}) {
  if (!(direction?.beats ?? []).some(b => b?.recipe)) return { direction, expanded: [], errors: [] };
  const doc = structuredClone(direction), errors = [], expanded = [];
  const story = (storyBeats?.scenes ?? []).find(s => s.id === doc.scene);
  const quoteOf = ref => story?.beats?.find(b => b.id === ref)?.quote;
  const placed = new Set(), takenSlots = new Set();
  const firstName = p => (p ? Object.keys(p)[0] : undefined);
  const defaultLook = who => {
    const c = castingLock?.cast?.[who];
    return { pose: firstName(c?.posePalette), ...(c?.omitFace ? {} : { face: firstName(c?.facePalette) }) };
  };
  const remember = actors => (actors ?? []).forEach(a => {
    if (!a?.who) return;
    placed.add(a.who);
    if (typeof a.at === 'string' && a.at !== 'keep') takenSlots.add(a.at);
  });

  for (const beat of doc.beats ?? []) {
    if (!beat?.recipe) { (Array.isArray(beat?.cuts) && beat.cuts.length ? beat.cuts : [beat]).forEach(c => remember(c?.actors)); continue; }
    const where = `beat ${beat.ref}`, name = beat.recipe;
    const recipe = Object.hasOwn(SHOT_RECIPES, name) ? SHOT_RECIPES[name] : null;
    if (!recipe) { errors.push(`${where}: recipe "${beat.recipe}" không có (có: ${RECIPE_NAMES.join(', ')})`); continue; }
    if (beat.cuts) { errors.push(`${where}: dùng recipe thì không tự viết cuts`); continue; }
    const r = { ...(beat.with ?? {}) };
    const missing = recipe.roles.filter(role => !r[role]);
    if (missing.length) { errors.push(`${where}: recipe ${beat.recipe} thiếu vai ${missing.join(', ')} trong "with"`); continue; }
    if (beat.recipe === 'table_dialogue' && !r.table) { errors.push(`${where}: table_dialogue cần with.table (prop bàn/quầy trong casting); bối cảnh không có bàn thì dùng two_shot_talk, hoặc mở yêu cầu A2 cho đạo cụ bàn`); continue; }
    if (name === 'walk_out' && r.exit !== undefined && !['left', 'right'].includes(r.exit)) { errors.push(`${where}: walk_out cần with.exit là left hoặc right`); continue; }
    if (r.staging !== undefined && r.staging !== 'depth') { errors.push(`${where}: with.staging chỉ nhận "depth"`); continue; }
    if (staged && r.table && !Object.hasOwn(doc.stage.props ?? {}, r.table)) { errors.push(`${where}: with.table "${r.table}" chưa có trong stage.props`); continue; }
    const emo = EMOTION[r.emotion ?? 'calm'];
    if (!emo) { errors.push(`${where}: emotion "${r.emotion}" không có (có: ${EMOTIONS.join(', ')})`); continue; }
    const cast = [...new Set([...recipe.roles.map(role => r[role]), ...(r.others ?? []), ...(doc.cast ?? []).filter(w => staged || placed.has(w))])];
    const unknown = cast.filter(w => !(doc.cast ?? []).includes(w));
    if (unknown.length) { errors.push(`${where}: ${unknown.join(', ')} chưa có trong cast của cảnh`); continue; }
    let depthOf = null;
    if (r.staging === 'depth') {
      doc.stage = { ...(doc.stage ?? {}), placement: 'depth' };
      const primary = r.speaker ?? r.who ?? r.attacker ?? r.caster ?? cast[0];
      const secondary = r.listener ?? r.reactor ?? r.defender ?? r.target ?? r.victim ?? cast.find(w => w !== primary);
      depthOf = who => {
        if (who === primary) return 'near';
        if (who === secondary && cast.length >= 2) return 'mid';
        return cast.length >= 3 ? 'far' : 'mid';
      };
    }
    const look = who => ({ ...(staged ? {} : defaultLook(who)), ...(beat.poses?.[who] ?? {}) });
    const slotFor = who => {
      if (placed.has(who)) return 'keep';
      // World State: someone still standing in the same place since the previous scene keeps that x (no W3 jump)
      const prev = prevState?.actors?.[who];
      if (!r.at?.[who] && prev?.present && Number.isFinite(prev.x) && prevState.location && prevState.location === (doc.location?.asset ?? doc.location)) return prev.x;
      const slot = (r.at?.[who]) ?? SLOTS.find(s => !takenSlots.has(s)) ?? 'center';
      takenSlots.add(slot);
      return slot;
    };
    const atOf = staged ? {} : Object.fromEntries(cast.map(w => [w, slotFor(w)]));
    const all = (extra = {}) => cast.map(who => {
      const lk = look(who);
      const mergedExtra = extra[who] ?? {};
      const autoDepth = depthOf && lk.depth === undefined && lk.stageDepth === undefined && mergedExtra.depth === undefined
        ? depthOf(who)
        : undefined;
      return clean({ who, ...lk, ...(autoDepth ? { depth: autoDepth } : {}), at: atOf[who], ...mergedExtra });
    });
    const quoted = QUOTE_RE.test(String(quoteOf(beat.ref) ?? ''));
    const speech = (who, variant) => (quoted && r.speech !== false ? clean({ who, fromQuote: true, variant }) : undefined);
    const table = () => (r.table && !staged ? [{ prop: r.table, id: r.table, at: 'center', z: Z.FRONT_PROP_MIN }] : undefined);
    const cuts = recipe.build({ all, r, emo, speech, table, cast }).map(clean);
    // beats with >= 2 quoted sentences: one bubble per sentence, in order, spread over the recipe's cuts
    const lines = quotedLines(quoteOf(beat.ref));
    if (lines.length >= 2 && r.speech !== false && name !== 'walk_out') {
      const who = i => r.lines?.[i] ?? (i % 2 ? (r.listener ?? r.reactor ?? r.speaker) : (r.speaker ?? r.who)) ?? cast[0];
      const unknownLine = (r.lines ?? []).filter(w => !cast.includes(w));
      if (unknownLine.length) { errors.push(`${where}: with.lines có ${unknownLine.join(', ')} không đứng trong cut`); continue; }
      while (cuts.length < lines.length) {
        const last = cuts[cuts.length - 1];
        cuts.push(clean({ ...last, shot: last.shot === 'close' ? 'medium' : 'close', angle: undefined, camera: 'off', focus: who(cuts.length), sfx: undefined, speech: undefined }));
      }
      cuts.forEach((c, i) => { delete c.speech; if (lines[i]) c.speech = { who: who(i), text: lines[i] }; });
    }
    const ratios = beat.ratios ?? (recipe.ratios?.length === cuts.length ? recipe.ratios : cuts.map(() => +(1 / cuts.length).toFixed(3)));
    const intent = beat._intent ?? '';
    beat.cuts = cuts.map((c, i) => clean({ _intent: `${intent ? intent + ' · ' : ''}${name} ${i + 1}/${cuts.length}: ${recipe.purpose}`, ratio: ratios[i], ...c, ...(beat.set ?? {}) }));
    for (const k of RECIPE_KEYS) delete beat[k];
    delete beat._intent;
    for (const c of beat.cuts) remember(c.actors);
    if (name === 'walk_out') placed.delete(r.who);
    // focus is camera-only under lockedStage (never ghosting)
    if (beat.cuts.some(c => c.focus !== undefined)) doc.lockedStage = true;
    expanded.push({ ref: beat.ref, recipe: name, cuts: beat.cuts.length });
  }
  return { direction: doc, expanded, errors };
}

/** Short recipe menu for the director brief/guide. */
export function renderRecipeMenu() {
  return [
    'SHOT RECIPES (khuyên dùng: chỉ chọn recipe + vai + cảm xúc, code tự bung cut/camera/FX/SFX; viết "cuts" tay khi cần thủ pháp riêng):',
    ...RECIPE_NAMES.map(n => `- ${n}(${SHOT_RECIPES[n].roles.join(', ') || '—'}): ${SHOT_RECIPES[n].purpose}`),
    `  cách viết: {"ref":"b3","recipe":"table_dialogue","with":{"speaker":"<alias>","listener":"<alias>","emotion":"${EMOTIONS.join('|')}","others"?:[...],"table"?:"<prop alias>","staging"?:"depth"},"poses"?:{"<alias>":{"pose":"…","face":"…"}},"ratios"?:[…],"_intent":"…"}`,
  ].join('\n');
}

// Cheap planner: suggest a recipe per story beat from its wording (the director is free to ignore it).
const SUGGEST = [
  [/sharingan|mangekyou|mắt đỏ|写轮眼/i, 'sharingan_reveal', 'who'],
  [/ảo thuật|genjutsu|幻术/i, 'genjutsu_trap', 'caster'],
  [/thế thân|khúc gỗ|替身/i, 'action_substitute', 'attacker'],
  [/hồi ức|nhớ lại|năm xưa|ngày ấy|hồi đó/i, 'flashback_cut', null],
  [/thì thầm|thì thào|ghé tai|nói nhỏ/i, 'whisper_tension', 'speaker'],
  [/sững|sốc|giật mình|kinh ngạc|chết lặng|tái mặt|trợn/i, 'reaction_shock', 'reactor'],
  [/mọi người|cả bọn|đám đông|ai nấy|cả quán|tất cả/i, 'crowd_reaction', 'speaker'],
  [/bước vào|xuất hiện|đáp xuống|hiện ra/i, 'hero_entrance', 'who'],
  [/bàn|quầy|ngồi đối diện|chén|bát mì/i, 'table_dialogue', 'speaker'],
];
export function suggestRecipes(storyScene) {
  return (storyScene?.beats ?? []).map((b, i) => {
    const q = String(b.quote ?? '');
    const hit = SUGGEST.find(([re]) => re.test(q));
    const recipe = hit ? hit[1] : i === 0 ? 'establishing' : quotedLines(q).length ? 'two_shot_talk' : 'comic_beat';
    return { ref: b.id, recipe, roles: SHOT_RECIPES[recipe].roles, why: hit ? `lời kể khớp "${q.match(hit[0])[0]}"` : i === 0 ? 'beat mở cảnh' : quotedLines(q).length ? 'có lời thoại' : 'lời dẫn ngắn' };
  });
}
