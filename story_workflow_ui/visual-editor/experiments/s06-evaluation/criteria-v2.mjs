// Evaluator V2 criteria (Team Cloud 2, round V3). V1 (criteria.mjs + audit.mjs) stays untouched as the control.
// Every change against V1 is listed in CHANGES with its cause. Thresholds here were set before the Agent D holdout was
// opened (its labels were locked by hash in commit 04a7593 before this file existed) and must not be tuned on S06 runs.
//
// Data sets and what they may be used for:
//   development  C3/E2 takes and the V1 dev mutants. C3 is development data for the source limit (0.8 was chosen after
//                looking at the C3 dry frame in V1), so no C3 result is evidence that the limit generalises.
//   regression   cases Team Local reported on real images (V1 misses) + the V1 holdout (printed during V1 development).
//   adversarial  leader-built cheating / tricky candidates (fixtures-v3.mjs). Built by the same team as the evaluator.
//   holdout      Agent D cases (holdout-d/), built by a separate agent that never read evaluator code; scored once,
//                after FREEZE below is committed.
export const CRITERIA_V2_VERSION = 's06-eval-2.0';

/**
 * Expected events per cut, written from the narration cues of the template (quoted) and the C3 instructions only.
 * Never from a candidate's own `intent`, `review`, patch assumptions or limitations.
 *  emit: a stream of `element` must come out of the mouth of `emitterCount` distinct `emitter` instances.
 *        perEmitterMax: how many real sources one emitter may have (null = not fixed by the story → not checked).
 *  present: a character must be visible in the cut.
 *  required: elements that must be VISIBLE in the cut (not only exist in the timeline).
 * A cut with no entry has no fixed expectation; streams found there get UNKNOWN for source relation.
 */
export const EXPECT = Object.freeze({
  'b24.4': {
    quote: 'từ miệng hai người phun ra một luồng hỏa diễm nóng rực',
    emit: { element: 'fire', shape: 'stream', emitter: 'naruto', emitterCount: 2, perEmitterMax: 1, toward: 'kisame',
      relationSource: 'narration "từ miệng hai người" + C3 instructions "TWO mouths ... match each to its OWN mouth"' },
    required: [{ element: 'fire', shape: 'stream', minVisibleInstances: 2 }],
    present: [{ who: 'naruto', count: 2 }],
  },
  'b26.1': { quote: 'Hoshigaki Kisame đứng cách đó không xa, sắc mặt nghiêm trọng, chakra trong cơ thể cuộn trào', present: [{ who: 'kisame', count: 1 }] },
  'b26.2': { quote: 'Hoshigaki Kisame ... "Thủy Độn: Đại Bạo Thủy Xung Ba!"', present: [{ who: 'kisame', count: 1 }] },
  'b27.1': {
    quote: 'Dòng nước cuồn cuộn không dứt từ miệng Kisame phun ra, gào thét lao thẳng tới nghênh đón quả cầu lửa',
    emit: { element: 'water', emitter: 'kisame', emitterCount: 1, perEmitterMax: null, toward: 'naruto', relationSource: 'narration "từ miệng Kisame"' },
    required: [{ element: 'water', minVisibleInstances: 1, cyanFxCountsAs: 'UNKNOWN' }, { element: 'fire', shape: 'ball', minVisibleInstances: 1 }],
    present: [{ who: 'kisame', count: 1 }],
  },
  'b27.2': {
    quote: 'Dòng nước cuồn cuộn không dứt từ miệng Kisame phun ra ... thủy hỏa tương ngộ',
    // the water keeps coming from Kisame while it is drawn; it is not required to be drawn in this cut
    emit: { element: 'water', emitter: 'kisame', emitterCount: 1, perEmitterMax: null, toward: 'naruto', onlyIfDrawn: true, relationSource: 'narration "không dứt từ miệng Kisame"' },
    presentIfEmitting: [{ who: 'kisame', count: 1 }],
  },
});
/** Beat-level requirement: the fireball must be visible somewhere in b25 (narration "lao vút về phía Kisame"). */
export const BEAT_EXPECT = Object.freeze({ b25: { quote: 'Quả cầu lửa ... lao vút về phía Kisame', element: 'fire', shape: 'ball', minCutsVisible: 1 } });
export const IMPACT_WINDOW = Object.freeze([779, 968]); // "thủy hỏa tương ngộ" cue, as in V1

/** Visibility thresholds per FX class (fraction of the 1920x1080 frame, measured on a raster after crop, opacity and z). */
export const VIS = Object.freeze({
  raster: { w: 320, h: 180 },        // 6 px cells
  alphaOn: 128,                      // mask alpha counted as part of the shape
  occluderMin: 0.6,                  // alpha*opacity of a later layer that hides what is behind it
  shownMin: 0.35,                    // alpha*opacity of the FX itself to count a cell as seen
  // class -> minimum visible share of the frame AND of the layer's own full area
  classes: {
    stream: { frameMin: 0.004, ownMin: 0.25 },
    ball: { frameMin: 0.003, ownMin: 0.3 },
    burst: { frameMin: 0.03, ownMin: 0.2 },
    shield: { frameMin: 0.01, ownMin: 0.25 },
    sea: { frameMin: 0.01, ownMin: 0.2 },
  },
  slivers: 0.0015,                   // below this share of the frame a layer is "a few pixels", never counts as visible
  timeShareMin: 0.5,                 // a required FX must be visible in at least half of the sampled frames of the cut
  sampleStep: 4,                     // frames between samples inside a cut (plus the 3 contract frames)
  imageFireInRegion: 0.12,           // Tier 2: share of fire-orange pixels inside the predicted visible region
  imageWaterInRegion: 0.08,
});

/** Source relation thresholds (V1 limit kept; new geometry tests added). */
export const SRC = Object.freeze({
  maxFaceH: 0.8,           // V1 value, chosen on C3 (development data)
  behindMaxFaceH: 0.35,    // source > 0.35 face heights BEHIND the mouth along the flight AND hidden by the emitter's head (drawn in
                           // front) → fire appears from behind the head; > maxFaceH behind → behind whatever the order.
                           // The 'hidden by head' condition was added after E2 b24.4 (development data): a jet drawn over the
                           // face starting 0.59 face heights behind the mouth reads as leaving the mouth on the real frame.
  facingMinX: 0.5,         // only judge facing when the stream's flight has |x| ≥ 0.5 of its direction
  stabilityStep: 6,        // frames between stability samples
  continuationMinOverlap: 0.5, // a stream whose source end lies on another stream of the same element is a continuation, not a source
});

/** Temporal rules. */
export const TIME = Object.freeze({
  shockNearFirePx: 320,    // a shockwave this close to a visible fireball before the impact reads as a collision
  impactSideMarginPx: 80,  // impact x must lie between the two sides with this margin
  penetrationPx: 120,      // fire visible this far past the water's source after the impact = passes through
  emergeBeforeImpact: 3,   // water must be visible this many frames before the impact frame
});

/** Severity tiers used by the selector (lexicographic, lower tier = more important). */
export const TIER_OF_RULE = Object.freeze({
  A1: 1, S1count: 1, S1actor: 1, R1: 1,        // actor and required action
  FXV: 2, P1: 2, FXH: 3,                               // required FX really visible
  S1: 3, S1shared: 1, S1behind: 3, S1path: 3, S1facing: 3, S1unstable: 3, D1: 3, D2: 3, T1: 3, T3: 3, T4: 3, T5: 3, T6: 3, M1: 3, M2: 3, M3: 3,
  F1: 4, F2: 4,                                // faces
  C1: 5, C2: 5, C3: 5, C4: 5,                  // continuity across cut boundaries
});

/** Change log V1 → V2. */
export const CHANGES = Object.freeze([
  { id: 'S1-assign', change: 'Nguồn phát được ghép toàn cục (matching) giữa từng instance luồng và từng instance nhân vật, kể cả cùng asset ID; kiểm số người phát kỳ vọng, số nguồn thật, sức chứa mỗi người, hướng mặt, phía sau đầu, ổn định qua frame.',
    cause: 'V1 tìm miệng gần nhất riêng cho từng luồng: hai luồng cùng một miệng vẫn pass (E2 b24.4 sau vá cut).' },
  { id: 'S1-behind', change: 'Đầu phát nằm sau miệng theo hướng bay quá 0.35 lần cao mặt và bị chính đầu nhân vật (vẽ phía trước) che, hoặc sau miệng quá 0.8 lần cao mặt, là phát từ sau đầu. Điều kiện "bị đầu che" thêm sau khi xem E2 b24.4 (dữ liệu development).', cause: 'C3 b24.4 bản BC: lửa phát phía sau đầu vẫn trong 0.8 lần cao mặt.' },
  { id: 'S1-path', change: 'Luồng chui sau đầu một nhân vật khác (nhân vật vẽ phía trước, điểm nằm trong vùng đầu) rồi lộ ra phía trước → S1path fail. Một luồng chỉ là đoạn nối của luồng khác khi luồng kia là thứ nhìn thấy tại điểm đó và không có miệng người phát gần.', cause: 'Ảnh thật C3 b24.4 bản vá cut: luồng của bản sao A đi sau đầu bản sao B; V2 bản đầu lại coi luồng của B là đoạn nối (sai lý do).' },
  { id: 'S1-unknown', change: 'Luồng ở cut không có quan hệ kỳ vọng → UNKNOWN, không suy ra từ nguyên tố.', cause: 'Yêu cầu: không biết quan hệ thì không tự suy diễn PASS.' },
  { id: 'FXV-visible', change: 'FX bắt buộc phải nhìn thấy: raster sau crop khung, z-order, opacity, scale; ngưỡng riêng theo loại FX; loại bỏ mảnh vài pixel; phải thấy trong ≥50% frame mẫu.',
    cause: 'V1 P1 đếm layer có trong timeline: luồng lửa ngoài khung và cầu lửa sau thân người vẫn pass (2 FN đã biết).' },
  { id: 'FXH-hidden', change: 'Layer FX hành động có trong cut nhưng không frame mẫu nào nhìn thấy (ngoài khung, sau thân, mờ, vài pixel) → fail mức 3, không được tính là có hành động. Chỉ áp dụng trước khung va chạm (779): sau đó lửa bị nước và hơi nước nuốt là đúng lời dẫn (thấy ở E2 b27.2, dữ liệu development).', cause: 'Team Local: FX ngoài khung và FX bị thân che hoàn toàn vẫn được tính là có.' },
  { id: 'FXV-image', change: 'Tầng 2: tỷ lệ màu lửa/nước trong đúng vùng dự đoán nhìn thấy, không phải toàn khung.', cause: 'V1 đếm màu cả khung: lửa chỗ khác cũng làm pass.' },
  { id: 'A1-actor', change: 'Kiểm actor theo bảng asset đã kiểm chứng: hành động/hiện diện bắt buộc phải do đúng nhân vật.', cause: 'E2 b27.1, b27.2: Naruto (asset 11) đứng chỗ Kisame phun nước.' },
  { id: 'T3-T6', change: 'Thời gian: hiệu ứng va chạm trước khi gặp nhau (T3), điểm va chạm giữa hai phía (T4), lửa xuyên qua nước (T5), nước phải xuất hiện trước va chạm (T6). T1 chỉ tính chồng lấp nhìn thấy.',
    cause: 'Yêu cầu D; V1 chỉ có T1 theo chồng lấp hình học kể cả phần bị che.' },
  { id: 'T4-sides', change: 'T4 lấy hai phía tại lúc gặp nhau: chỗ lửa nhìn thấy đầu tiên trong cut va chạm và miệng Kisame ở frame va chạm (không có Kisame thì chỗ nước nhìn thấy đầu tiên).', cause: 'Ca đối kháng hợp lệ adv-meet-clean của leader bị T4 bắt sai vì V2.0 dùng trung vị vị trí Naruto của cả take. Ca này vì vậy thành dữ liệu development cho T4.' },
  { id: 'kept', change: 'D1, D2, F1, F2, M1, M2, M3 giữ nguyên V1 (import, không sửa file V1).', cause: 'Chưa có bằng chứng sai; giữ để so sánh.' },
]);
