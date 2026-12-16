// Shared by casting and direction. Neither CLI should wait on the other CLI entry point.
import { authorGloss, authorNameOf } from './author-names.mjs';
export const foldText = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

const ELEMENT_PROP_SYNONYMS = [
  [/^wind/i, ['phong don', 'he phong', 'chakra phong', 'luoi gio', 'dao gio', 'luong gio']],
  [/^water/i, ['thuy don', 'he thuy', 'thuy lao', 'thuy tuong']],
  [/^fire/i, ['hoa don', 'he hoa', 'hao hoa', 'bien lua', 'viem hai']],
  [/^slash(?!ed)/i, ['chem', 'dao khi', 'duong chem', 'vung dao']],
  [/^smoke/i, ['khoi trang', 'bung khoi', 'anh phan than', 'phan than chi thuat']],
];

/** Match locked props likely needed in this scene from quote keywords, asset names, and series-bible propKeywords. */
const escapeRe = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whole words only: "chakra do" must not match inside "chakra doi dao". */
const hasPhrase = (text, phrase) => new RegExp(`(^|[^a-z0-9])${escapeRe(phrase)}($|[^a-z0-9])`).test(text);

/** An archive PSD is matched by its author's name only (alias + faithful translation): labels and keywords an agent
 *  put on it later are ignored. Translations are matched WITH diacritics, so "tiền" (money) is not "tiên"/"tiến";
 *  Sino-Vietnamese words where the syllable means something else are skipped ("tiền bối" = senior, not money).
 *  Returns null for our own images (custom_*, supplemental-*), which keep their keywords. */
const HOMONYMS = { 'tiền': /tiền\s+(?:bối|đề|tuyến|nhiệm|lệ|sảnh|kiếp|đồ|định|phong|đạo)/giu };
const hasWord = (text, w) => new RegExp(`(?<!\\p{L})${escapeRe(w)}(?!\\p{L})`, 'iu').test(text);
export function authorNamesProp(rawText, alias, prop) {
  const name = authorNameOf(prop?.asset);
  if (!name) return null;
  if (hasPhrase(foldText(rawText), foldText(alias))) return true;
  const text = String(rawText ?? '').toLowerCase();
  return authorGloss(name).some(g => {
    const w = g.toLowerCase();
    return hasWord(HOMONYMS[w] ? text.replace(HOMONYMS[w], ' ') : text, w);
  });
}

export function matchSceneProps(sceneText, castingLock, seriesBible = {}) {
  const hay = foldText(sceneText), hits = [];
  if (!hay.trim()) return hits;
  const bibleKeywords = seriesBible?.propKeywords ?? {};
  for (const [k, p] of Object.entries(castingLock?.props ?? {})) {
    const own = authorNamesProp(sceneText, k, p);
    if (own !== null) { if (own) hits.push([k, p]); continue; }
    const segs = String(p.assetName ?? '')
      .split(/[·/()]+/)
      .map(s => foldText(s).trim())
      // a single word in an asset name is an owner or a state ("Naruto", "Đóng"), not what the prop is: it matched
      // "đồng thời" and every line naming Naruto. Phrases stay; the alias itself is still a key.
      .filter(s => s.length >= 4 && s.includes(' ') && !/^(chua duyet|tach nen|lop truoc|lop phu|tach rieng psd|kinh ngac)$/.test(s));
    const elem = ELEMENT_PROP_SYNONYMS.filter(([re]) => re.test(k)).flatMap(([, syns]) => syns);
    const keys = [k, p.assetName, ...segs, ...elem, ...(p.keywords ?? []), ...(bibleKeywords[k] ?? [])].filter(Boolean).map(foldText);
    if (keys.some(tok => tok.length >= 3 && hasPhrase(hay, tok))) hits.push([k, p]);
  }
  return hits;
}

/** Props of ONE scene: named in its text/bible keywords, already used by the direction, or left on the set by the previous scene. */
export function scenePropsFor({ text = '', castingLock, seriesBible = {}, direction = null, previousProps = [] }) {
  const all = castingLock?.props ?? {};
  const used = new Set();
  for (const b of direction?.beats ?? []) for (const c of [b, ...(b.cuts ?? [])]) for (const p of c.props ?? []) if (all[p.prop]) used.add(p.prop);
  for (const [k] of matchSceneProps(text, castingLock, seriesBible)) used.add(k);
  for (const k of previousProps) if (all[k]) used.add(k);
  return [...used].map(k => [k, all[k]]);
}

/** Jutsu/element effects drawn as props (fire, water, wind, slash qi, smoke, chakra…): they belong in the cut where
 *  the technique happens and usually travel (`motion`), unlike set objects that sit on a table. */
const FX_PROP_RE = /^(fire|water|wind|slash(?!ed)|smoke|lightning|chakra|rasengan|kuramaChakra|sakuraPetals|sweatDrops)|(burst|breath|ball|blades?|qi|poof|wave|sea|beam|shark|drill|glow)$/i;
export const isFxProp = alias => FX_PROP_RE.test(String(alias ?? ''));

/** Element family of an effect prop: props of one family stand in for each other ("cầu lửa" is met by any fire prop). */
export const fxFamily = alias => String(alias ?? '').match(/^(fire|water|wind|slash(?!ed)|smoke|lightning)/i)?.[1].toLowerCase() ?? String(alias);
/** What else shows a technique when there is no prop of its family on screen. */
const FX_FAMILY_SUBSTITUTES = { fire: ['clips', 'signatureFx'], water: ['clips', 'signatureFx', 'lottieFx', 'impact', 'impactFrame'], wind: ['slashWave', 'clips', 'signatureFx'], slash: ['slashWave', 'clips', 'signatureFx'], smoke: ['lottieFx', 'clips'], lightning: ['lightning', 'clips', 'signatureFx'] };

/** Strict keys of one prop for the per-beat check: alias, multi-word phrases of its asset name, curated keywords and
 *  series-bible propKeywords — NOT the broad element synonyms ("thủy độn" names many techniques, not this prop). */
function strictKeys(alias, prop, seriesBible) {
  // curated keywords win: an asset name like "cá mập nước (Thủy Độn)" names the element, not this technique
  const curated = seriesBible?.propKeywords?.[alias];
  if (curated?.length) return [alias, ...curated, ...(prop?.keywords ?? [])].map(foldText).filter(t => t.length >= 3);
  const segs = String(prop?.assetName ?? '').split(/[·/()]+/).map(x => foldText(x).trim()).filter(x => x.length >= 4 && x.includes(' '));
  return [alias, ...segs, ...(prop?.keywords ?? []), ...(seriesBible?.propKeywords?.[alias] ?? [])].filter(Boolean).map(foldText).filter(t => t.length >= 3);
}


/** Does this text name the prop strictly? Archive PSDs by their author's name, our own images by their keys. */
function namesStrictly(rawText, folded, alias, prop, seriesBible) {
  const own = authorNamesProp(rawText, alias, prop);
  return own !== null ? own : strictKeys(alias, prop, seriesBible).some(w => hasPhrase(folded, w));
}

/** Technique props the text names strictly (whole words; curated keywords win over element words): the same test as
 *  [A5], so the brief, the resource table and the guard agree on what a beat asks for. */
export function namedFxProps(text, castingLock, seriesBible = {}) {
  const t = foldText(text ?? '');
  return Object.entries(castingLock?.props ?? {}).filter(([k, p]) => isFxProp(k) && namesStrictly(text, t, k, p, seriesBible)).map(([k]) => k);
}

/** [A5] A beat whose narration names a technique that has an effect prop must show it in that beat: a prop of the same
 *  family in the beat or one of its cuts (or a family substitute such as slashWave for wind). Plan props carry asset ids. */
export function beatFxGaps({ plan, castingLock, seriesBible = {} }) {
  const errors = [];
  const fx = Object.entries(castingLock?.props ?? {}).filter(([k]) => isFxProp(k));
  if (!fx.length) return errors;
  const aliasOf = new Map(fx.map(([k, p]) => [p.asset ?? k, k]));
  for (const beat of plan?.beats ?? []) {
    const text = foldText(beat.quote ?? '');
    if (!text.trim()) continue;
    const named = fx.filter(([k, p]) => namesStrictly(beat.quote ?? '', text, k, p, seriesBible));
    if (!named.length) continue;
    const units = [beat, ...(beat.cuts ?? [])];
    const shown = new Set(units.flatMap(u => (u.props ?? []).map(p => aliasOf.get(p.prop) ?? p.prop)).filter(a => isFxProp(a)).map(fxFamily));
    const families = [...new Set(named.map(([k]) => fxFamily(k)))];
    for (const fam of families) {
      if (shown.has(fam)) continue;
      if ((FX_FAMILY_SUBSTITUTES[fam] ?? []).some(key => units.some(u => u[key] !== undefined && u[key] !== null && u[key] !== false))) continue;
      // lingering smoke ("làn khói trắng kia") is weather on the set, not a new puff
      if (fam === 'smoke' && units.some(u => u.particles === 'smoke' || u.foreground)) continue;
      const choices = fx.filter(([k]) => fxFamily(k) === fam).map(([k]) => k);
      errors.push(`beat ${beat.id}: [A5] lời kể có chiêu thức "${named.filter(([k]) => fxFamily(k) === fam).map(([, p]) => p.assetName).join(' / ')}" nhưng beat này không có hiệu ứng nào của nó — thêm vào props của cut lúc chiêu xảy ra một trong: ${choices.join(', ')} (cho bay bằng motion nếu chiêu lao về phía mục tiêu)`);
    }
  }
  return errors;
}

/** [C15] Props and effects of the casting lock that a story line names: what the audience must see in that beat.
 *  Set objects by their names and keywords, techniques by the strict [A5] test. */
export function propsNamedIn(quote, castingLock, seriesBible = {}) {
  if (!castingLock?.props || !String(quote ?? '').trim()) return [];
  const fx = new Set(namedFxProps(quote, castingLock, seriesBible));
  return [...new Set([...matchSceneProps(quote, castingLock, seriesBible).map(([k]) => k).filter(k => !isFxProp(k)), ...fx])];
}
