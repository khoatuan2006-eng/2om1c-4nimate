// Agent E — DECLARED MANUAL INPUT (counted in `manual`): a small lexicon that turns narration words and asset-name words
// into roles. It holds no cut id, no coordinate, no frame and no per-cut answer; it is generic Vietnamese action
// vocabulary plus one name alias for a character whose asset is named in Chinese. Pose/face words of the asset names are
// read from the Studio's own translation file (visual-editor/asset-name-translations.txt), not from here.
// Manual effort: about 20 minutes, written after reading the narration text and the asset table, before any run.

export const LEXICON_VERSION = 1;

/** Character name aliases: asset-name prefix -> names the narration may use (only where the scripts differ). */
export const NAME_ALIASES = Object.freeze({ '干柿鬼鲛': ['Kisame', 'Hoshigaki Kisame'], '鬼鲛': ['Kisame'] });

/** Element words (narration and asset names). Order matters: steam is tested before water. */
export const ELEMENTS = Object.freeze([
  ['steam', /hơi nước|mây hơi|sương mù|sương/i],
  ['fire', /lửa|hỏa|viêm|hoả/i],
  ['water', /nước|thủy|thuỷ|水/i],
]);
/** Projectile shapes from asset names. */
export const SHAPES = Object.freeze([
  ['shield', /khiên/i], ['sea', /biển/i], ['burst', /bùng|mây hơi|hơi nước/i], ['ball', /cầu/i], ['stream', /luồng|dòng|vòi|tia/i],
]);

/** Narration phase cues, tested in this order on the clauses a cut covers. */
export const PHASES = Object.freeze([
  ['steam', /bùng lên|bao phủ|sương mù dày|màn sương|khói/i],
  ['collide', /tương ngộ|va chạm|nghênh đón|đụng nhau|đâm vào/i],
  ['emit', /phun ra|phun|nhả ra|thổi ra/i],
  ['travel', /lao vút|bay vút|như mũi tên|lao thẳng|lao tới/i],
  ['prepare', /kết ấn|hít một hơi|phồng|ngả|chakra|độn:|nghiêm trọng|cuộn trào/i],
]);
/** The source point a verb implies. */
export const MOUTH_CUE = /miệng/i;
/** Count words before a group noun ("hai người", "hai phân thân"). */
export const COUNTS = Object.freeze({ 'một': 1, 'hai': 2, 'ba': 3, 'bốn': 4 });
export const GROUP_NOUN = /(một|hai|ba|bốn)\s+(người|phân thân|bản sao)/i;
/** "clone of X" (the owner of the clones). */
export const CLONE_OF = /phân thân[^.;!?]*?của\s+([A-ZÀ-Ỹ][\p{L}]+(?:\s+[A-ZÀ-Ỹ][\p{L}]+)*)/u;
export const CLONE_WORD = /phân thân|bản sao/i;
/** "toward X". */
export const TOWARD = /về phía\s+([A-ZÀ-Ỹ][\p{L}]+)/u;
/** Face/pose wishes per phase, in the English tags of the Studio translation file. */
export const PHASE_LOOK = Object.freeze({
  emit: { face: ['shout'], pose: ['hand seal', 'casting'] },
  prepare: { face: ['shout', 'serious'], pose: ['hand seal', 'casting'] },
  idle: { face: ['serious'], pose: ['standing'] },
});
/** Narration words that ask for a face, mapped to translation tags. */
export const FACE_WORDS = Object.freeze([[/nghiêm trọng|nghiêm nghị/i, 'serious'], [/hét|độn:/i, 'shout']]);
