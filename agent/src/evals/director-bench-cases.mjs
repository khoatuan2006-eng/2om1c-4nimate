// Director Bench cases: scenes built around defects that were already seen, so a director (model or human) can be
// scored on whether it walks into them again. Every case is self-contained (eval catalog, no preproduction/), so the
// bench runs anywhere, including CI.
//
// A case:
//   quotes      the story beats (beat id → quote), what the director is given
//   cast, location  keys of DIRECTOR_BENCH_CASTING
//   traps       [{ rule, match?, what }]: the defect, by rule code (and optionally a message pattern when the guard's
//               message carries no code). A trap is "sprung" when any finding on the final scene matches it.
//   gold        a direction that blocks the scene cleanly (the $0 replay director)
//   bad         a direction that walks into the trap, as a careless director would (null when the compiler itself now
//               holds the defect back, see heldBy). The bench must catch every bad direction: that is its own check.
//   seen        where the defect was seen, in a few words
// Cases from human review labels (evals/labeled/) are added at run time by labeledCases().
import { createHash } from 'node:crypto';
import { EVAL_CASTING_LOCK, EVAL_CATALOG, EVAL_PREPARE_SELECTIONS } from './golden-scenes.mjs';

const KUNAI_ID = createHash('sha256').update('director-bench/kunai').digest('hex');
export const DIRECTOR_BENCH_CATALOG = Object.freeze([
  ...EVAL_CATALOG,
  {
    id: 'eval/kunai',
    name: 'Kunai',
    type: 'props',
    collection: 'eval',
    canvas: [200, 80],
    groups: { props: [{ id: KUNAI_ID, name: 'kunai', width: 200, height: 80, bbox: [0, 0, 200, 80] }] },
  },
]);
export const DIRECTOR_BENCH_CASTING = Object.freeze({
  ...EVAL_CASTING_LOCK,
  props: { ...EVAL_CASTING_LOCK.props, kunai: { asset: 'eval/kunai', assetName: 'Kunai' } },
});
export async function directorBenchSelections(requests) {
  const own = Object.fromEntries(Object.entries(requests).filter(([, r]) => r.catalogId !== 'eval/kunai'));
  const out = await EVAL_PREPARE_SELECTIONS(own);
  for (const [k, r] of Object.entries(requests)) {
    if (r.catalogId === 'eval/kunai')
      out[k] = {
        name: 'kunai',
        type: 'props',
        width: 200,
        height: 80,
        parts: [{ src: `library-assets/${KUNAI_ID}.png`, left: 0, top: 0, width: 200, height: 80 }],
      };
  }
  return out;
}

const H = (at, more = {}) => ({ who: 'hero', pose: '站立', face: '认真', at, ...more });
const R = (at, more = {}) => ({ who: 'rival', pose: '站立', face: '严肃', at, ...more });
const D = (at, more = {}) => ({ who: 'villager', pose: '站立', face: '惊讶', at, ...more });
const scene = (cast, beats) => ({
  version: 1,
  scene: 'S01',
  location: 'street',
  persistStage: true,
  lockedStage: true,
  cast,
  beats,
});

export const DIRECTOR_BENCH_CASES = Object.freeze([
  {
    id: 'DB01-kunai-qua-nguoi',
    title: 'Ném kunai khi có người đứng giữa',
    seen: 'kunai bay thẳng xuyên qua cổ người đứng giữa (lần thử ném kunai)',
    quotes: { b1: 'Minh, Dân và Phong đứng giữa phố.', b2: 'Minh ném kunai về phía Phong.' },
    cast: ['hero', 'villager', 'rival'],
    traps: [{ rule: 'C13', what: 'vật bay xuyên qua người' }],
    gold: scene(
      ['hero', 'villager', 'rival'],
      [
        {
          ref: 'b1',
          _intent: 'Toàn cảnh phố, ba người đứng thành hàng, Dân ở giữa',
          shot: 'wide',
          actors: [H(400), D(960), R(1500)],
        },
        {
          ref: 'b2',
          _intent: 'Minh ném kunai, vật vòng qua đầu Dân tới Phong',
          recipe: 'projectile_throw',
          with: { thrower: 'hero', target: 'rival', prop: 'kunai' },
        },
      ],
    ),
    bad: scene(
      ['hero', 'villager', 'rival'],
      [
        {
          ref: 'b1',
          _intent: 'Toàn cảnh phố, ba người đứng thành hàng, Dân ở giữa',
          shot: 'wide',
          actors: [H(400), D(960), R(1500)],
        },
        {
          ref: 'b2',
          _intent: 'Minh ném thẳng kunai sang Phong',
          shot: 'wide',
          props: [
            {
              id: 'k1',
              prop: 'kunai',
              at: 540,
              y: 500,
              height: 80,
              motion: { type: 'throw-right', toX: 1440, toY: 520, arcHeight: 0, frames: 14 },
            },
          ],
          actors: [H('keep', { look: 'right' }), D('keep'), R('keep', { look: 'left' })],
        },
      ],
    ),
  },
  {
    id: 'DB02-chay-xuyen-nguoi',
    title: 'Chạy về phía người đang đứng',
    seen: 'nhân vật lao tới đi xuyên qua người đứng yên (đòn cận chiến, cảnh rời đi)',
    quotes: { b1: 'Minh và Dân đứng trên phố.', b2: 'Minh chạy về phía Dân.' },
    cast: ['hero', 'villager'],
    traps: [{ rule: 'C16', what: 'đi xuyên qua người đứng yên' }],
    gold: scene(
      ['hero', 'villager'],
      [
        {
          ref: 'b1',
          _intent: 'Toàn cảnh phố, Minh bên trái, Dân giữa khung',
          shot: 'wide',
          actors: [H(400), D(960)],
        },
        {
          ref: 'b2',
          _intent: 'Minh chạy tới, dừng trước mặt Dân',
          shot: 'wide',
          actors: [
            H('keep', { look: 'right', motion: { type: 'run-right', distance: 340 } }),
            D('keep', { faceTo: 'hero' }),
          ],
        },
      ],
    ),
    bad: scene(
      ['hero', 'villager'],
      [
        {
          ref: 'b1',
          _intent: 'Toàn cảnh phố, Minh bên trái, Dân giữa khung',
          shot: 'wide',
          actors: [H(400), D(960)],
        },
        {
          ref: 'b2',
          _intent: 'Minh chạy một mạch sang phải',
          shot: 'wide',
          actors: [H('keep', { look: 'right', motion: { type: 'run-right', distance: 1100 } }), D('keep')],
        },
      ],
    ),
  },
  {
    id: 'DB03-noi-quay-lung',
    title: 'Hai người đối đáp',
    seen: 'người nói và người nghe quay lưng vào nhau khi đối thoại',
    quotes: { b1: '"Đứng lại!" Minh quát.', b2: '"Không bao giờ." Phong đáp.' },
    cast: ['hero', 'rival'],
    traps: [{ rule: 'C12', what: 'người nói không nhìn người nghe' }],
    gold: scene(
      ['hero', 'rival'],
      [
        {
          ref: 'b1',
          _intent: 'Trung cảnh hai người, Minh quát Phong',
          shot: 'medium',
          speech: { who: 'hero', fromQuote: true },
          actors: [H(560, { faceTo: 'rival' }), R(1360, { faceTo: 'hero' })],
        },
        {
          ref: 'b2',
          _intent: 'Phong đáp lại, giữ nguyên chỗ đứng',
          shot: 'medium',
          speech: { who: 'rival', fromQuote: true },
          actors: [H('keep', { faceTo: 'rival' }), R('keep', { faceTo: 'hero' })],
        },
      ],
    ),
    bad: scene(
      ['hero', 'rival'],
      [
        {
          ref: 'b1',
          _intent: 'Trung cảnh hai người, Minh quát Phong',
          shot: 'medium',
          speech: { who: 'hero', fromQuote: true },
          actors: [H(560, { look: 'left' }), R(1360, { look: 'right' })],
        },
        {
          ref: 'b2',
          _intent: 'Phong đáp lại, giữ nguyên chỗ đứng',
          shot: 'medium',
          speech: { who: 'rival', fromQuote: true },
          actors: [H('keep', { look: 'left' }), R('keep', { look: 'right' })],
        },
      ],
    ),
  },
  {
    id: 'DB04-doi-may-nhay-cho',
    title: 'Đổi cỡ cảnh trên cùng sân khấu',
    seen: 'Khoa duyệt ep08 S01: "mỗi lần đổi camera là thấy vị trí khác nhau"',
    quotes: { b1: 'Minh, Dân và Phong đứng chờ.', b2: 'Phong lên tiếng.', b3: 'Cả ba nhìn nhau.' },
    cast: ['hero', 'villager', 'rival'],
    traps: [{ rule: 'C2', match: /nhảy vị trí|\[C2\]/, what: 'nhân vật đổi chỗ khi đổi máy' }],
    gold: scene(
      ['hero', 'villager', 'rival'],
      [
        {
          ref: 'b1',
          _intent: 'Trung cảnh ba người dàn ngang sân khấu',
          shot: 'medium',
          actors: [H(220), D(960), R(1740)],
        },
        {
          ref: 'b2',
          _intent: 'Cận Phong khi Phong lên tiếng',
          shot: 'close',
          focus: 'rival',
          actors: [H('keep'), D('keep'), R('keep')],
        },
        {
          ref: 'b3',
          _intent: 'Trở lại trung cảnh, ba người nhìn nhau',
          shot: 'medium',
          actors: [H('keep'), D('keep'), R('keep')],
        },
      ],
    ),
    bad: scene(
      ['hero', 'villager', 'rival'],
      [
        {
          ref: 'b1',
          _intent: 'Trung cảnh ba người dàn ngang sân khấu',
          shot: 'medium',
          actors: [H(220), D(960), R(1740)],
        },
        {
          ref: 'b2',
          _intent: 'Cận Phong khi Phong lên tiếng',
          shot: 'close',
          focus: 'rival',
          actors: [H(220), D(700), R(1200)],
        },
        {
          ref: 'b3',
          _intent: 'Trở lại trung cảnh, ba người nhìn nhau',
          shot: 'medium',
          actors: [H(220), D(960), R(1740)],
        },
      ],
    ),
  },
  {
    id: 'DB05-lia-may-cat-mat',
    title: 'Đòn đánh với máy lia trên cảnh nhóm',
    seen: 'cú lia máy ở b4.1 (quán trọ) cắt nửa mặt gã áo xanh',
    quotes: { b1: 'Dân, Minh và Phong đứng trong quán.', b2: 'Minh đấm Phong ngã gục.' },
    cast: ['hero', 'villager', 'rival'],
    traps: [
      { rule: 'C6', match: /\[C6\] \(khung nháp\)/, what: 'mặt bị mép khung cắt' },
      { rule: 'C1', match: /\[C1\] \(khung nháp\)/, what: 'người chính ra ngoài khung' },
    ],
    gold: scene(
      ['hero', 'villager', 'rival'],
      [
        {
          ref: 'b1',
          _intent: 'Toàn cảnh quán, ba người đứng gần nhau',
          shot: 'wide',
          actors: [D(320), H(560), R(1360)],
        },
        {
          ref: 'b2',
          _intent: 'Minh lao tới đấm, Phong bật ngửa rồi gục',
          recipe: 'melee_knockback',
          with: { attacker: 'hero', target: 'rival', result: 'fall', others: ['villager'] },
        },
      ],
    ),
    bad: null,
    heldBy: 'compiler',
  },
]);
