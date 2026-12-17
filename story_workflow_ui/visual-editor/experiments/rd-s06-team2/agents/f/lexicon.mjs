// Declared Vietnamese keyword tables (manual input, written once, ~20 min). They describe the LANGUAGE of action
// narration, not this scene: no character name, no cut id, no coordinate. Matching is diacritic-insensitive.
export const fold = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

/** Element words (projectile material). */
export const ELEMENT_WORDS = Object.freeze({
  fire: ['lua', 'hoa diem', 'hoa don', 'hoa cau', 'ngon lua'],
  water: ['nuoc', 'thuy don', 'thuy xung', 'dong nuoc', 'song nuoc'],
});
/** Emission verbs: the subject releases the element from the body (mouth). */
export const EMIT_VERBS = ['phun', 'nha ra', 'thoi ra', 'khac ra'];
/** "from the mouth of X" marks X as the emitter. */
export const MOUTH_OF = ['tu mieng', 'mieng'];
/** Flight / aim prepositions: the entity after them is the target. */
export const TARGET_PREPS = ['ve phia', 'nghenh don', 'lao toi', 'lao thang toi', 'bay toi', 'huong ve', 'nham vao', 'toi'];
/** Collision of two elements / impact. */
export const COLLISION_WORDS = ['tuong ngo', 'va cham', 'va vao', 'dung do', 'cham nhau'];
/** Vietnamese number words before a noun phrase. */
export const NUMBERS = Object.freeze({ mot: 1, hai: 2, ba: 3, bon: 4, nam: 5 });
/** Group nouns that give an unbounded count. */
export const GROUP_WORDS = ['nhom', 'dam', 'ca bon', 'nhung'];
/** Coreference: "<noun phrase> [còn lại] của <Name>" binds the noun phrase to Name. */
export const OF_WORD = 'cua';
/** Generic person nouns that refer back to the last subject ("hai người"). */
export const PERSON_NOUNS = ['nguoi', 'ke', 'han'];

/**
 * Studio fx kinds that show the AFTERMATH of a collision (shock, smoke, steam, mist). Used only to keep them from
 * appearing before the narration's collision clause.
 */
export const isAftermathFx = fx => (fx?.kind === 'slashWave' && fx.style === 'shockwave')
  || (fx?.kind === 'particles' && /smoke|steam|mist/.test(fx.preset ?? ''))
  || (fx?.kind === 'foreground' && /mist|fog|smoke|steam/.test(fx.preset ?? ''));
