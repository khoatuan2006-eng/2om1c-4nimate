// Audit criteria, fixed before any Team 1 result was seen (commit history shows this file before mutants/feedback).
// Expectations come from the S06 narration cues of the template (quoted), never from a variant's own `intent` text.
// Thresholds reused from the Studio are named in geometry.mjs; the others are set here once and not tuned on results.
export const CRITERIA_VERSION = 's06-eval-1';

export const NARRATION = Object.freeze({
  fireEmit: { cuts: ['b24.4'], quote: 'từ miệng hai người phun ra một luồng hỏa diễm nóng rực', emitter: 'naruto', element: 'fire' },
  fireFlight: { beat: 'b25', quote: 'Quả cầu lửa ... lao vút về phía Kisame', element: 'fire', toward: 'kisame' },
  fireVapor: { beat: 'b25', quote: 'hơi nước trong bán kính vài mét xung quanh quả cầu lửa lập tức bốc hơi sạch sẽ' },
  waterEmit: { cuts: ['b27.1'], quote: 'Dòng nước cuồn cuộn không dứt từ miệng Kisame phun ra', emitter: 'kisame', element: 'water', toward: 'naruto' },
  impact: { window: [779, 968], quote: 'nghênh đón quả cầu lửa trắng lóa; thủy hỏa tương ngộ' },
  steam: { cuts: ['b27.3', 'b27.4'], quote: 'Một lượng hơi nước khổng lồ ... bao phủ kín mít toàn bộ sườn núi' },
  secondaryFight: { cuts: ['b27.3', 'b27.4'], quote: 'Cuộc chiến giữa nhóm phân thân còn lại của Naruto và Uchiha Itachi ... bị cuốn vào màn sương mù', who: ['naruto', 'itachi'] },
});

export const THRESHOLDS = Object.freeze({
  visibleOpacity: 0.5,        // a layer counts as shown
  // stream source within 0.8 face-part heights of the emitter's mouth (the face part spans eyes to chin, so 0.8 is past
  // the chin). Lowered from 1.25 after the C3 dry frame showed a jet starting at the hands passing at 1.18; changed
  // before any mutant or Team 1 result existed (see README).
  sourceMaxFaceH: 0.8,
  moveMinPx: 30,              // displacement over the cut that counts as flight
  headVsFlightMaxDeg: 60,     // bright head / flame front vs flight direction
  closeCropMinH: 1300,        // character drawn ≥1300 px tall: a forehead crop is a deliberate close-up
  closeCropMaxTop: 0.35,      // up to 35% of the face height above the frame edge in such a close-up
  mistBeforeImpactStep: 3,    // frames sampled when scanning for early mist
  smokeMistOpacity: 0.5,      // particles:smoke at/over this opacity is mist
  steamCoverage: 0.05,        // a steam image covering ≥5% of the frame is mist
  denseMist: 0.8,             // density score needed where the narration says the slope is covered
  ghostMin: 0.1, ghostMax: 0.9, // secondary fight "partly visible" through mist
  imageFire: 0.005, imageWater: 0.005, // share of frame pixels of fire orange / water cyan
  imageHazeWhite: 0.25, imageHazeStdRatio: 0.7,
});

/** Rule ids and the category the mutation study scores them under. */
export const RULES = Object.freeze({
  S1: { category: 'source', name: 'nguồn phát' },
  D1: { category: 'direction', name: 'hướng bay' },
  D2: { category: 'direction', name: 'đầu lửa theo hướng bay' },
  F1: { category: 'face-cover', name: 'che mặt' },
  F2: { category: 'face-cut', name: 'cắt mặt' },
  P1: { category: 'fx-missing', name: 'có hình hành động' },
  T1: { category: 'fx-missing', name: 'thời điểm va chạm' },
  M1: { category: 'early-mist', name: 'sương đến sớm' },
  M2: { category: 'mist', name: 'sương dày sau va chạm' },
  M3: { category: 'mist', name: 'trận phụ thấy qua sương' },
});
