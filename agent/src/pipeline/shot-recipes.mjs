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

import { walkExitX, motionEndX } from '../../../studio/src/scene-compiler/motions.mjs';
import { Z, DEFAULT_STAGE } from '../../../studio/src/scene-compiler/constants.mjs';
import { RECIPE_KEYS, RECIPE_LEVEL_RULE } from './dsl-spec.mjs';

const QUOTE_RE = /["“”「」『』]/;
/** Quoted sentences of a story quote, in order. */
export const quotedLines = (quote) =>
  [...String(quote ?? '').matchAll(/["“「『]([^"”」』]+)["”」』]/g)].map((m) => m[1].trim()).filter(Boolean);
export { RECIPE_KEYS };
export const THROW_RESULTS = Object.freeze(['hit', 'miss', 'dodge', 'blocked']);

// ── action geometry (C13/C14 by construction) ───────────────────────────────────────────────────────────────────
const GROUND = DEFAULT_STAGE.groundY;
/** Figure height the compiler gives a recipe actor: focus recipes lock the stage (750/1.15), times depth. */
export const lockedHeight = (depth) =>
  Math.round(Math.round(DEFAULT_STAGE.shots.medium / 1.15) * (DEFAULT_STAGE.depth[depth ?? 'near'] ?? 1));
const half = (h) => Math.round(0.16 * h);
const off = (dir) => (dir > 0 ? 2120 : -200);
/** Shortest flight that still reads as a throw (hand to impact). */
export const MIN_FLIGHT_PX = 80;
/** Lowest a flying object may rise: its top stays this far inside the top edge of the frame. */
export const SKY_MARGIN_PX = 40;
/** Space a thrower needs to the next body in the throw direction (release point clear of both bodies). */
export const throwGap = (hFrom, hTo) => half(hFrom) + 60 + half(hTo) + 20;
/**
 * One flying object from `from` (thrower/caster) at `to` (target), as a cut prop with a thrown motion (the compiler's
 * parabola, which fits any cut length): it leaves the hand in front of the body and ends per result — hit: on the
 * chest; blocked: on the guard in front of the chest; dodge: in the ground where the target stood (the target leaps
 * back in the same cut); miss: over the head and out of frame (a big blast, which cannot clear a head inside the
 * frame, falls short and bursts on the ground in front instead). Anyone of the same depth standing in between is lobbed
 * over: the arc is raised just enough to clear their heads. Returns { prop } or { error } when no clean throw exists.
 */
export function throwProp({ prop, id, from, to, result = 'hit', size = 110, between = [] }) {
  const dir = to.x >= from.x ? 1 : -1;
  const startX = Math.round(from.x + dir * (half(from.h) + 60));
  const y0 = Math.round(GROUND - 0.62 * from.h);
  // a big blast cannot sail over a head inside the frame: its miss falls short and bursts on the ground in front
  const shortMiss = result === 'miss' && size > 150;
  const end = shortMiss
    ? { x: Math.round(to.x - dir * (half(to.h) + 90)), y: GROUND - 30 }
    : result === 'miss'
      ? { x: off(dir), y: y0 }
      : result === 'dodge'
        ? { x: Math.round(to.x), y: GROUND - 30 }
        : {
            x: Math.round(to.x - dir * (result === 'blocked' ? half(to.h) + 20 : Math.round(half(to.h) / 2))),
            y: Math.round(GROUND - 0.5 * to.h),
          };
  const dx = end.x - startX,
    dy = end.y - y0;
  if (dx * dir < MIN_FLIGHT_PX)
    return {
      error: `đứng quá gần để ném: vật chỉ bay được ${Math.max(0, Math.round(dx * dir))}px (cần ≥ ${MIN_FLIGHT_PX}px)`,
    };
  const over = [...between, ...(result === 'miss' && !shortMiss ? [to] : [])].filter(
    (q) => (q.x - startX) * dir > 0 && (end.x - q.x) * dir > 0,
  );
  let arc = result === 'dodge' ? 60 : 40;
  for (const q of over) {
    const t = (q.x - startX) / dx;
    arc = Math.max(arc, Math.ceil((y0 + dy * t - (GROUND - q.h - 30)) / (4 * t * (1 - t))));
  }
  // highest point of the parabola y0 + dy·t − 4·arc·t(1−t)
  const tTop = Math.min(1, Math.max(0, (4 * arc - dy) / (8 * arc)));
  const top = y0 + dy * tTop - 4 * arc * tTop * (1 - tTop) - size;
  if (top < SKY_MARGIN_PX || arc > 500)
    return {
      error: 'đường bay phải vòng qua đầu cao quá khung',
      over: over.map((q) => q.who).filter(Boolean),
    };
  return {
    prop: {
      id: id ?? `${prop}-fly`,
      prop,
      at: startX,
      y: y0,
      height: size,
      enter: 'pop-in',
      motion: {
        type: dir > 0 ? 'throw-right' : 'throw-left',
        toX: end.x,
        toY: end.y,
        arcHeight: arc,
        frames: 12,
      },
    },
  };
}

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

const pick = (obj, keys) =>
  Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));
const clean = (cut) => Object.fromEntries(Object.entries(cut).filter(([, v]) => v !== undefined));

/** Recipe catalogue: roles it needs, a one-line purpose for the brief, and the cut builder. */
export const SHOT_RECIPES = Object.freeze({
  establishing: {
    roles: [],
    purpose: 'mở bối cảnh: toàn cảnh mọi người đang có mặt, máy lướt chậm',
    build: ({ all, emo }) => [{ shot: 'wide', camera: 'pan-right', actors: all(), mood: emo.mood }],
  },
  dialogue_two_shot: {
    roles: ['speaker', 'listener'],
    purpose:
      'đối thoại giữ trục: trung cảnh hai người nhìn nhau, cận phản ứng người nghe; nhiều câu thì cận xen kẽ',
    build: ({ all, r, emo, speech }) => {
      const eye = { [r.speaker]: { faceTo: r.listener }, [r.listener]: { faceTo: r.speaker } };
      return [
        { shot: 'medium', camera: 'drift', actors: all(eye), speech: speech(r.speaker), mood: emo.mood },
        {
          shot: 'close',
          camera: emo.camera === 'off' ? 'off' : 'push-in',
          focus: r.listener,
          actors: all({
            ...eye,
            [r.listener]: { faceTo: r.speaker, ...(emo.emote ? { emote: emo.emote } : {}) },
          }),
          sfx: emo.sfx,
        },
      ];
    },
    ratios: [0.6, 0.4],
  },
  two_shot_talk: {
    roles: ['speaker', 'listener'],
    purpose: 'hai người nói chuyện: trung cảnh cả hai, rồi cận người nói',
    build: ({ all, r, emo, speech }) => [
      { shot: 'medium', camera: 'drift', actors: all(), speech: speech(r.speaker) },
      {
        shot: 'close',
        camera: emo.camera === 'off' ? 'off' : 'push-in',
        focus: r.speaker,
        actors: all(),
        mood: emo.mood,
      },
    ],
  },
  table_dialogue: {
    roles: ['speaker', 'listener'],
    purpose: 'đối thoại qua bàn/quầy: toàn có bàn lớp trước, qua vai người nói, cận phản ứng người nghe',
    build: ({ all, r, emo, speech, table }) => [
      { shot: 'wide', camera: 'drift', actors: all(), props: table() },
      {
        shot: 'medium',
        angle: 'ots',
        camera: emo.camera,
        focus: r.speaker,
        actors: all(),
        props: table(),
        speech: speech(r.speaker),
      },
      {
        shot: 'close',
        camera: 'off',
        focus: r.listener,
        actors: all({ [r.listener]: { emote: emo.emote } }),
        props: table(),
        sfx: emo.sfx,
      },
    ],
    ratios: [0.3, 0.45, 0.25],
  },
  whisper_tension: {
    roles: ['speaker', 'listener'],
    purpose: 'thì thầm căng thẳng: cận hai người nghiêng vào nhau, khung letterbox, nhịp tim',
    build: ({ all, r, speech }) => [
      {
        shot: 'close',
        camera: 'push-in',
        letterbox: true,
        mood: 'tension',
        focus: [r.speaker, r.listener],
        actors: all({ [r.speaker]: { motion: 'lean-in' } }),
        speech: speech(r.speaker, 'whisper'),
        sfx: 'heartbeat',
      },
    ],
  },
  reaction_shock: {
    roles: ['speaker', 'reactor'],
    purpose: 'lời nói gây sốc: trung cảnh người nói, giật cận người phản ứng',
    build: ({ all, r, speech }) => [
      { shot: 'medium', camera: 'drift', actors: all(), speech: speech(r.speaker) },
      {
        shot: 'close',
        camera: 'zoom-punch',
        lines: 'focus',
        focus: r.reactor,
        actors: all({ [r.reactor]: { emote: 'shock', motion: 'jump-shock' } }),
        sfx: 'tension-hit',
      },
    ],
    ratios: [0.55, 0.45],
  },
  crowd_reaction: {
    roles: ['speaker'],
    purpose: 'cả nhóm phản ứng: toàn cảnh kéo ra, người nghe đồng loạt biểu cảm',
    build: ({ all, r, emo, speech, cast }) => [
      {
        shot: 'wide',
        camera: 'pull-out',
        actors: all(
          Object.fromEntries(
            cast.filter((w) => w !== r.speaker).map((w) => [w, { emote: emo.emote ?? 'question' }]),
          ),
        ),
        speech: speech(r.speaker),
      },
    ],
  },
  sharingan_reveal: {
    roles: ['who'],
    purpose: 'lộ Sharingan: trung cảnh căng, giật cận mắt với đèn đỏ',
    build: ({ all, r }) => [
      { shot: 'medium', camera: 'drift', mood: 'tension', actors: all() },
      {
        shot: 'close',
        camera: 'push-snap',
        mood: 'danger',
        focus: r.who,
        actors: all(),
        eyeCut: { who: r.who, side: 'top', style: 'slash', atRatio: 0.35 },
        signatureFx: { type: 'sharingan', who: r.who },
        lighting: { type: 'point', x: 960, y: 420, color: '#ef4444', intensity: 0.7 },
        sfx: 'sharingan',
      },
    ],
    ratios: [0.4, 0.6],
  },
  genjutsu_trap: {
    roles: ['caster', 'victim'],
    purpose: 'ảo thuật: kẻ thi triển cận mắt, nạn nhân run rẩy trong không gian đỏ',
    build: ({ all, r }) => [
      {
        shot: 'close',
        camera: 'push-in',
        mood: 'danger',
        focus: r.caster,
        actors: all(),
        signatureFx: { type: 'genjutsu-vortex', who: r.caster },
        sfx: 'tension-hit',
      },
      {
        shot: 'medium',
        camera: 'handheld',
        mood: 'danger',
        focus: r.victim,
        actors: all({ [r.victim]: { motion: 'tremble', emote: 'sweat' } }),
        impactFrame: { at: 4, frames: 2, style: 'crimson' },
        sfx: 'heartbeat',
      },
    ],
    ratios: [0.45, 0.55],
  },
  action_substitute: {
    roles: ['attacker', 'target'],
    purpose: 'thế thân: đòn trúng, khói bùng, mục tiêu đã thoát',
    build: ({ all, r }) => [
      {
        shot: 'medium',
        camera: 'whip-right',
        lines: 'speed',
        actors: all({ [r.attacker]: { motion: 'dash-right' } }),
        impact: { at: 8, x: 1200, y: 520, color: 'white' },
        impactFrame: { at: 8, frames: 2, style: 'invert' },
        cameraShake: { at: 8, frames: 12, intensity: 8 },
        sfx: 'melee-hit',
      },
      {
        shot: 'wide',
        camera: 'pull-out',
        actors: all(),
        particles: 'smoke',
        sfxText: { text: 'BỤP', style: 'impact', at: 'top-right', start: 2 },
        sfx: 'smoke-poof',
      },
    ],
    ratios: [0.5, 0.5],
  },
  flashback_cut: {
    roles: [],
    purpose: 'hồi ức: chuyển tan, tông hồi ức, máy trôi chậm',
    build: ({ all }) => [
      {
        shot: 'medium',
        camera: 'drift',
        mood: 'flashback',
        cutTransition: { type: 'dissolve' },
        filmBurn: 'warm',
        actors: all(),
        sfx: 'flashback',
      },
    ],
  },
  hero_entrance: {
    roles: ['who'],
    purpose: 'xuất hiện: góc thấp anh hùng, nhân vật bước vào, máy đẩy tới',
    build: ({ all, r }) => [
      {
        shot: 'wide',
        angle: 'hero-low',
        camera: 'push-in',
        focus: r.who,
        actors: all({ [r.who]: { motion: 'walk-in-left' } }),
        foreground: 'sunbeams',
        sfx: 'whoosh',
      },
    ],
  },
  walk_out: {
    roles: ['who'],
    purpose: 'bước ra qua mép không ai chắn, người còn lại nhìn theo',
    build: ({ all, r, x, cast, depth }) => {
      // by default leave by the edge nobody stands in front of (never walk through someone), the nearer one on a tie
      const xw = x(r.who),
        plane = depth?.(r.who) ?? 'near';
      const inWay = (side) =>
        cast.filter(
          (w) => w !== r.who && (depth?.(w) ?? 'near') === plane && (side === 'left' ? x(w) < xw : x(w) > xw),
        ).length;
      const nearer = xw < 960 ? 'left' : 'right',
        farther = nearer === 'left' ? 'right' : 'left';
      if (!r.exit && inWay('left') && inWay('right')) {
        // boxed in on both sides (after a blow the attacker often ends between the others): either edge walks through someone
        const by = (side) =>
          cast
            .filter(
              (w) =>
                w !== r.who && (depth?.(w) ?? 'near') === plane && (side === 'left' ? x(w) < xw : x(w) > xw),
            )
            .join(', ');
        throw new RecipeRefusal(
          `${r.who} bị chắn đường cả hai phía (${by('left')} bên trái, ${by('right')} bên phải), lối nào cũng đi xuyên qua người — thêm with.staging "depth" để người còn lại lùi ra lớp sâu, hoặc ghi with.exit nếu cố ý đi ngang qua`,
        );
      }
      const side = r.exit ?? (inWay(nearer) > inWay(farther) ? farther : nearer);
      const watch = Object.fromEntries(cast.filter((w) => w !== r.who).map((w) => [w, { faceTo: r.who }]));
      return [
        {
          shot: 'wide',
          camera: 'off',
          actors: all({
            ...watch,
            [r.who]: { look: side, motion: { type: `walk-in-${side}`, toX: walkExitX(side) } },
          }),
          sfx: 'footsteps',
        },
      ];
    },
  },
  enter: {
    roles: ['who'],
    purpose: 'bước vào từ ngoài khung qua mép trống, người có mặt quay nhìn',
    build: ({ all, r, x, cast, depth }) => {
      // by default come in from the edge nobody stands in front of (never walk through someone), the nearer one on a tie
      const xi = x(r.who),
        plane = depth?.(r.who) ?? 'near';
      const inWay = (side) =>
        cast.filter(
          (w) => w !== r.who && (depth?.(w) ?? 'near') === plane && (side === 'left' ? x(w) < xi : x(w) > xi),
        ).length;
      const nearer = xi < 960 ? 'left' : 'right',
        farther = nearer === 'left' ? 'right' : 'left';
      const from = r.from ?? (inWay(nearer) > inWay(farther) ? farther : nearer),
        heading = from === 'left' ? 'right' : 'left';
      // walk-in-<side> slides in from that side over `distance`: start just outside the frame, end on the mark
      const distance = Math.round(from === 'left' ? xi + 260 : 1920 - xi + 260);
      const others = cast.filter((w) => w !== r.who);
      const watch = Object.fromEntries(others.map((w) => [w, { faceTo: r.who }]));
      const near = others.slice().sort((a, b) => Math.abs(x(a) - xi) - Math.abs(x(b) - xi))[0];
      const cuts = [
        {
          shot: 'wide',
          camera: 'drift',
          actors: all({
            ...watch,
            [r.who]: { look: heading, motion: { type: `walk-in-${from}`, distance, frames: 26 } },
          }),
          sfx: 'footsteps',
        },
      ];
      if (near)
        cuts.push({
          shot: 'medium',
          camera: 'push-in',
          focus: r.who,
          actors: all({ ...watch, [r.who]: { faceTo: near } }),
        });
      return cuts;
    },
    ratios: [0.6, 0.4],
  },
  comic_beat: {
    roles: ['who'],
    purpose: 'nhịp hài: máy đứng yên, biểu cảm toát mồ hôi, không hiệu ứng nổ',
    build: ({ all, r, speech }) => [
      {
        shot: 'medium',
        camera: 'off',
        focus: r.who,
        actors: all({ [r.who]: { emote: 'sweat', motion: 'sigh' } }),
        speech: speech(r.who),
      },
    ],
  },
  melee_knockback: {
    roles: ['attacker', 'target'],
    purpose: 'đòn cận chiến: lao tới tầm tay, va chạm, mục tiêu bật lùi (fall: gục)',
    build: ({ all, r, x, h, cast, depth }) => {
      const xa = x(r.attacker),
        xt = x(r.target),
        dir = xt >= xa ? 1 : -1,
        side = dir > 0 ? 'right' : 'left',
        back = dir > 0 ? 'left' : 'right';
      const ha = h(r.attacker),
        ht = h(r.target),
        plane = depth?.(r.attacker) ?? 'near';
      const inWay = cast.filter(
        (w) =>
          w !== r.attacker &&
          w !== r.target &&
          (depth?.(w) ?? 'near') === plane &&
          (x(w) - xa) * dir > 0 &&
          (xt - x(w)) * dir > 0,
      );
      if (inWay.length)
        throw new RecipeRefusal(
          `${inWay.join(', ')} đứng giữa ${r.attacker} và ${r.target}, cú lao sẽ xuyên qua người đó — dời ${inWay.join(', ')} ra hoặc ra lớp sâu khác (staging depth)`,
        );
      // the strike lands body to body: the attacker stops at arm's reach (both silhouettes plus a fist), never inside the target
      const reach = half(ha) + half(ht) + 40,
        lungeBy = Math.round(Math.abs(xt - xa) - reach);
      const lunge =
        lungeBy >= 40
          ? { type: dir > 0 ? 'dash-right' : 'dash-left', distance: lungeBy, frames: 8 }
          : undefined;
      // knocked back away from the blow, but never into someone standing behind (C11: keep a body's width apart)
      const bystanders = cast
        .filter((w) => w !== r.target && w !== r.attacker && (depth?.(w) ?? 'near') === plane)
        .map((w) => ({ x: x(w), h: h(w) }));
      const pushBack = (x0, away) => knockback(x0, away, roomBehind(x0, ht, away, bystanders));
      const hitX = Math.round(xt - dir * half(ht)),
        hitY = Math.round(GROUND - 0.6 * ht);
      const facing = { [r.attacker]: { look: side }, [r.target]: { look: back } };
      const cuts = [
        {
          shot: 'medium',
          camera: side === 'right' ? 'whip-right' : 'whip-left',
          lines: 'speed',
          actors: all({ ...facing, [r.attacker]: { look: side, ...(lunge ? { motion: lunge } : {}) } }),
          impact: { at: 8, x: hitX, y: hitY, color: 'white' },
          impactFrame: { at: 8, frames: 2, style: 'invert' },
          cameraShake: { at: 8, frames: 12, intensity: 8 },
          sfx: 'melee-hit',
        },
        {
          shot: 'wide',
          camera: 'pull-out',
          actors: all({ ...facing, [r.target]: { look: back, motion: pushBack(xt, dir), emote: 'shock' } }),
          sfx: 'body-thud',
        },
      ];
      // the fall stays in the same frame as the blow (no cut across the stage to a close-up: C2), the body sinks and the ground shakes
      if (r.result === 'fall')
        cuts.push({
          shot: 'medium',
          camera: 'off',
          actors: all({ ...facing, [r.target]: { look: back, motion: 'slump' } }),
          cameraShake: { at: 4, frames: 8, intensity: 4 },
          sfx: 'body-thud',
        });
      return cuts;
    },
    ratios: [0.45, 0.55],
  },
  projectile_throw: {
    roles: ['thrower', 'target'],
    purpose:
      'ném vật (kunai/phi tiêu/cầu lửa): người ném lấy đà quay về đối thủ, vật rời tay bay tới, cận hậu quả (trúng/đỡ/né/trượt)',
    build: (ctx) => throwCuts(ctx, { from: ctx.r.thrower, sfx: ['kunai-draw', 'kunai-throw', 'kunai-hit'] }),
    ratios: [0.3, 0.3, 0.4],
  },
  jutsu_cast: {
    roles: ['caster'],
    purpose: 'thi triển chiêu: cận kết ấn, chiêu bùng ra (bay tới mục tiêu nếu có), cận hậu quả',
    build: (ctx) =>
      throwCuts(ctx, { from: ctx.r.caster, sfx: ['jutsu-seal', 'jutsu-cast', 'jutsu-impact'], jutsu: true }),
    ratios: [0.35, 0.3, 0.35],
  },
  jutsu_clash: {
    roles: ['attacker', 'defender'],
    purpose: 'hai chiêu đối đầu: hai người tung chiêu, hai luồng gặp nhau giữa khung, nổ, cả hai bật lùi',
    build: ({ all, r, x, h, speech, cast, depth }) => {
      const xa = x(r.attacker),
        xd = x(r.defender),
        dir = xd >= xa ? 1 : -1,
        sa = dir > 0 ? 'right' : 'left',
        sd = dir > 0 ? 'left' : 'right';
      const mid = Math.round((xa + xd) / 2),
        hit = Math.round(GROUND - 0.55 * Math.min(h(r.attacker), h(r.defender)));
      const clashGap = half(h(r.attacker)) + half(h(r.defender)) + 120 + (r.size ?? 260);
      if (Math.abs(xd - xa) < clashGap)
        throw new RecipeRefusal(
          `${r.attacker} và ${r.defender} đứng quá gần để hai chiêu bay vào nhau (cách ${Math.round(Math.abs(xd - xa))}px, cần ≥ ${clashGap}px) — đặt hai người xa nhau hơn hoặc dùng đòn cận chiến`,
        );
      const plane = depth?.(r.attacker) ?? 'near';
      const lo = Math.min(xa, xd) + half(h(dir > 0 ? r.attacker : r.defender)) + 40,
        hi = Math.max(xa, xd) - half(h(dir > 0 ? r.defender : r.attacker)) - 40;
      const inWay = cast.filter(
        (w) =>
          w !== r.attacker &&
          w !== r.defender &&
          (depth?.(w) ?? 'near') === plane &&
          x(w) + half(h(w)) > lo &&
          x(w) - half(h(w)) < hi,
      );
      if (inWay.length)
        throw new RecipeRefusal(
          `${inWay.join(', ')} đứng giữa ${r.attacker} và ${r.defender}, hai chiêu sẽ nổ trúng người đó — dời ${inWay.join(', ')} ra ngoài hoặc ra lớp sâu khác (staging depth)`,
        );
      const ta = throwProp({
        prop: r.prop,
        id: `${r.prop}-a`,
        from: { x: xa, h: h(r.attacker) },
        to: { x: mid + dir * 30, h: h(r.attacker) },
        size: r.size ?? 260,
      });
      const td = throwProp({
        prop: r.propB,
        id: `${r.propB}-d`,
        from: { x: xd, h: h(r.defender) },
        to: { x: mid - dir * 30, h: h(r.defender) },
        size: r.size ?? 260,
      });
      if (ta.error || td.error)
        throw new RecipeRefusal(
          `${r.attacker} và ${r.defender} đứng quá gần để hai chiêu bay vào nhau (${ta.error ?? td.error}) — đặt hai người xa nhau hơn hoặc dùng đòn cận chiến`,
        );
      const a = ta.prop,
        d = td.prop;
      const bodies = (who) =>
        cast
          .filter(
            (w) =>
              w !== r.attacker && w !== r.defender && (depth?.(w) ?? 'near') === (depth?.(who) ?? 'near'),
          )
          .map((w) => ({ x: x(w), h: h(w) }));
      return [
        {
          shot: 'medium',
          camera: 'push-in',
          mood: 'danger',
          actors: all({ [r.attacker]: { look: sa }, [r.defender]: { look: sd } }),
          speech: speech(r.attacker),
          sfx: 'jutsu-seal',
        },
        {
          shot: 'wide',
          camera: 'handheld',
          lines: 'speed',
          actors: all({ [r.attacker]: { look: sa }, [r.defender]: { look: sd } }),
          props: [a, d],
          impact: { at: 12, x: mid, y: hit, color: 'white' },
          impactFrame: { at: 12, frames: 2, style: 'invert' },
          cameraShake: { at: 12, frames: 14, intensity: 10 },
          sfx: 'weapon-clash',
        },
        {
          shot: 'wide',
          camera: 'pull-out',
          actors: all({
            [r.attacker]: {
              look: sa,
              motion: knockback(xa, -dir, roomBehind(xa, h(r.attacker), -dir, bodies(r.attacker))),
            },
            [r.defender]: {
              look: sd,
              motion: knockback(xd, dir, roomBehind(xd, h(r.defender), dir, bodies(r.defender))),
            },
          }),
          particles: 'smoke',
          sfx: 'jutsu-impact',
        },
      ];
    },
    ratios: [0.3, 0.4, 0.3],
  },
});
export const RECIPE_NAMES = Object.freeze(Object.keys(SHOT_RECIPES));

/** A recipe that cannot be staged cleanly says why (it becomes an expansion error the director can act on). */
class RecipeRefusal extends Error {}
/** Knocked back AWAY from the blow (the compiler's "recoil" always moves away from frame centre): a short slide,
 *  or a tremble when the edge of the frame is too close. */
const knockback = (x, away, behind = Infinity) => {
  const room = Math.min(away > 0 ? 1800 - x : x - 120, behind);
  if (room < 60) return 'tremble';
  if (room >= 110 && Math.sign(motionEndX(x, 'recoil', false, 30) - x) === away) return 'recoil';
  return {
    type: away > 0 ? 'dash-right' : 'dash-left',
    distance: Math.min(110, Math.round(room)),
    frames: 8,
  };
};
/** Room to slide back from x toward `away` before touching someone on the same plane (a body's width apart, C11). */
const roomBehind = (x, h, away, bodies) =>
  Math.min(
    Infinity,
    ...bodies.filter((b) => (b.x - x) * away > 0).map((b) => Math.abs(b.x - x) - (half(h) + half(b.h) + 30)),
  );

/** Wind-up, flight, consequence: shared by projectile_throw and jutsu_cast (a cast with no target bursts in place). */
function throwCuts(
  { all, r, x, h, speech, cast, depth },
  { from, sfx: [sfxUp, sfxFly, sfxHit], jutsu = false },
) {
  const target = r.target,
    result = r.result ?? 'hit';
  const xf0 = x(from),
    hf = h(from);
  if (!target) {
    const side = xf0 <= 960 ? 'right' : 'left',
      dir = side === 'right' ? 1 : -1;
    const burst = r.prop
      ? [
          {
            id: `${r.prop}-burst`,
            prop: r.prop,
            at: Math.round(xf0 + dir * (half(hf) + 60 + (r.size ?? 260) / 2)),
            y: GROUND - 40,
            height: r.size ?? 260,
            enter: 'pop-in',
          },
        ]
      : undefined;
    return [
      {
        shot: 'close',
        camera: 'push-snap',
        mood: 'danger',
        focus: from,
        actors: all({ [from]: { look: side } }),
        speech: speech(from),
        sfx: sfxUp,
      },
      {
        shot: 'medium',
        camera: 'zoom-punch',
        focus: from,
        actors: all({ [from]: { look: side } }),
        props: burst,
        impactFrame: { at: 3, frames: 2, style: 'crimson' },
        cameraShake: { at: 3, frames: 12, intensity: 8 },
        sfx: sfxFly,
      },
    ];
  }
  const xt0 = x(target),
    dir = xt0 >= xf0 ? 1 : -1,
    side = dir > 0 ? 'right' : 'left',
    back = dir > 0 ? 'left' : 'right';
  // wind-up: a step toward the target only when that is toward the middle of the frame (step-in walks to centre)
  const step = Math.sign(960 - xf0) === dir && Math.abs(xt0 - xf0) > 520;
  const xf = step ? motionEndX(xf0, 'step-in', side === 'left', 30) : xf0;
  const plane = depth?.(from) ?? 'near';
  const others = cast
    .filter((w) => w !== from && w !== target && (depth?.(w) ?? 'near') === plane)
    .map((w) => ({ who: w, x: x(w), h: h(w) }));
  const ht = h(target);
  if (Math.abs(xt0 - xf) < throwGap(hf, ht))
    throw new RecipeRefusal(
      `${from} và ${target} đứng quá gần để ném (cách ${Math.round(Math.abs(xt0 - xf))}px, cần ≥ ${throwGap(hf, ht)}px) — lùi một người ra, hoặc dùng đòn cận chiến (action_substitute)`,
    );
  const startX = xf + dir * (half(hf) + 60);
  const blocker = others.find((o) => Math.abs(o.x - startX) < half(o.h) + 20);
  if (blocker)
    throw new RecipeRefusal(
      `${blocker.who} đứng sát trước ${from} (x=${Math.round(blocker.x)}), che chỗ vật rời tay — dời ${blocker.who} ra hoặc cho ${from} ném từ chỗ khác`,
    );
  const thrown = throwProp({
    prop: r.prop,
    from: { x: xf, h: hf },
    to: { x: xt0, h: ht, who: target },
    result,
    size: r.size ?? (jutsu ? 240 : 110),
    between: others,
  });
  if (thrown.error && !thrown.over)
    throw new RecipeRefusal(
      `${from} và ${target} ${thrown.error} — lùi một người ra, hoặc dùng đòn cận chiến (action_substitute)`,
    );
  if (thrown.error)
    throw new RecipeRefusal(
      `${r.prop}: ${thrown.error} (${thrown.over.join(', ') || target} chắn đường) — đổi chỗ đứng, dùng staging depth, hoặc result "dodge"`,
    );
  const flying = thrown.prop;
  const lookAt = { [from]: { look: side }, [target]: { look: back } };
  // a dodge leaps back away from the throw, as far as the frame allows (else forward, past the throw)
  const room = dir > 0 ? 1800 - xt0 : xt0 - 120;
  const dodgeDir = room >= 120 ? dir : -dir,
    dodgeDist = room >= 120 ? Math.min(240, Math.round(room)) : 240;
  const dodgeMove =
    result === 'dodge'
      ? { motion: { type: dodgeDir > 0 ? 'dash-right' : 'dash-left', distance: dodgeDist, at: 4 } }
      : {};
  const xt = result === 'dodge' ? xt0 + dodgeDir * dodgeDist : xt0;
  const after = {
    hit: {
      actors: all({
        ...lookAt,
        [target]: {
          look: back,
          motion: knockback(xt0, dir, roomBehind(xt0, ht, dir, others)),
          emote: 'shock',
        },
      }),
      impact: { at: 2, x: Math.round(xt), y: Math.round(GROUND - 0.5 * ht), color: 'white' },
      impactFrame: { at: 2, frames: 2, style: 'invert' },
      cameraShake: { at: 2, frames: 12, intensity: 8 },
      sfx: sfxHit,
    },
    blocked: {
      actors: all(lookAt),
      impact: {
        at: 2,
        x: Math.round(xt - dir * half(ht)),
        y: Math.round(GROUND - 0.55 * ht),
        color: 'white',
      },
      sfx: 'weapon-clash',
    },
    dodge: {
      actors: all({ ...lookAt, [target]: { look: back, emote: 'sweat' } }),
      props: [
        {
          id: `${r.prop}-stuck`,
          prop: r.prop,
          at: Math.round(xt0),
          y: GROUND - 10,
          height: r.size ?? (jutsu ? 240 : 110),
        },
      ],
      sfx: 'body-thud',
    },
    miss:
      flying.motion.toY >= GROUND - 30
        ? {
            actors: all({ ...lookAt, [target]: { look: back, emote: 'shock' } }),
            impact: { at: 2, x: flying.motion.toX, y: GROUND - 30, color: 'white' },
            particles: 'smoke',
            sfx: 'jutsu-impact',
          }
        : { actors: all({ ...lookAt, [target]: { look: back, emote: 'sweat' } }), sfx: 'whoosh' },
  }[result];
  return [
    {
      shot: jutsu ? 'close' : 'medium',
      camera: 'push-in',
      mood: jutsu ? 'danger' : 'tension',
      focus: from,
      actors: all({ ...lookAt, ...(step ? { [from]: { look: side, motion: 'step-in' } } : {}) }),
      speech: speech(from),
      sfx: sfxUp,
    },
    {
      shot: 'wide',
      camera: side === 'right' ? 'whip-right' : 'whip-left',
      lines: 'speed',
      actors: all({ ...lookAt, [target]: { look: back, ...dodgeMove } }),
      props: [flying],
      sfx: sfxFly,
    },
    { shot: 'close', camera: result === 'hit' ? 'zoom-punch' : 'off', focus: target, ...after },
  ];
}

const SLOTS = ['left', 'right', 'center', 'far-left', 'far-right', 'center-left', 'center-right'];

/** Expand every `recipe` beat of a direction into plain cuts. Returns { direction, expanded, errors }. */
export function expandRecipes(direction, options = {}) {
  // throw geometry is laid out for the figure height the compiler will draw: the locked-stage height when the plan is
  // (or the expansion makes it) lockedStage, else the wide-shot height of the flight cut. A plan that only becomes
  // locked during expansion (a recipe used focus) is laid out again with the locked height.
  const assumed = direction?.lockedStage === true;
  const first = expandOnce(direction, options, assumed);
  return !assumed && first.direction?.lockedStage === true ? expandOnce(direction, options, true) : first;
}

function expandOnce(
  direction,
  { castingLock = null, storyBeats = null, prevState = null, staged = false } = {},
  locked = false,
) {
  if (!(direction?.beats ?? []).some((b) => b?.recipe)) return { direction, expanded: [], errors: [] };
  const doc = structuredClone(direction),
    errors = [],
    expanded = [];
  const story = (storyBeats?.scenes ?? []).find((s) => s.id === doc.scene);
  const quoteOf = (ref) => story?.beats?.find((b) => b.id === ref)?.quote;
  const placed = new Set(),
    takenSlots = new Set();
  const firstName = (p) => (p ? Object.keys(p)[0] : undefined);
  const defaultLook = (who) => {
    const c = castingLock?.cast?.[who];
    return { pose: firstName(c?.posePalette), ...(c?.omitFace ? {} : { face: firstName(c?.facePalette) }) };
  };
  const slotX = DEFAULT_STAGE.slots,
    xNow = new Map();
  if (staged)
    for (const [who, mark] of Object.entries(doc.stage?.blocking ?? {})) {
      const at = typeof mark === 'object' ? mark?.at : mark;
      const x = typeof at === 'number' ? at : slotX[at];
      if (Number.isFinite(x)) xNow.set(who, x);
    }
  const remember = (actors) =>
    (actors ?? []).forEach((a) => {
      if (!a?.who) return;
      placed.add(a.who);
      if (typeof a.at === 'string' && a.at !== 'keep') takenSlots.add(a.at);
      const x0 =
        typeof a.at === 'number'
          ? a.at
          : a.at === undefined || a.at === 'keep'
            ? (xNow.get(a.who) ?? slotX.center)
            : slotX[a.at];
      if (!Number.isFinite(x0)) return;
      const path =
        Array.isArray(a.path) && a.path.length >= 2 && Number.isFinite(a.path.at(-1)?.x)
          ? a.path.at(-1).x
          : null;
      xNow.set(a.who, path ?? motionEndX(x0, a.motion, a.flip ?? a.look === 'left', 60));
    });

  for (const beat of doc.beats ?? []) {
    if (!beat?.recipe) {
      (Array.isArray(beat?.cuts) && beat.cuts.length ? beat.cuts : [beat]).forEach((c) =>
        remember(c?.actors),
      );
      continue;
    }
    const where = `beat ${beat.ref}`,
      name = beat.recipe;
    const recipe = Object.hasOwn(SHOT_RECIPES, name) ? SHOT_RECIPES[name] : null;
    if (!recipe) {
      errors.push(`${where}: recipe "${beat.recipe}" không có (có: ${RECIPE_NAMES.join(', ')})`);
      continue;
    }
    if (beat.cuts) {
      errors.push(`${where}: dùng recipe thì không tự viết cuts`);
      continue;
    }
    const r = { ...(beat.with ?? {}) };
    const missing = recipe.roles.filter((role) => !r[role]);
    if (missing.length) {
      errors.push(`${where}: recipe ${beat.recipe} thiếu vai ${missing.join(', ')} trong "with"`);
      continue;
    }
    if (beat.recipe === 'table_dialogue' && !r.table) {
      errors.push(
        `${where}: table_dialogue cần with.table (prop bàn/quầy trong casting); bối cảnh không có bàn thì dùng two_shot_talk, hoặc mở yêu cầu A2 cho đạo cụ bàn`,
      );
      continue;
    }
    if (name === 'walk_out' && r.exit !== undefined && !['left', 'right'].includes(r.exit)) {
      errors.push(`${where}: walk_out cần with.exit là left hoặc right`);
      continue;
    }
    if (r.staging !== undefined && r.staging !== 'depth') {
      errors.push(`${where}: with.staging chỉ nhận "depth"`);
      continue;
    }
    if (staged && r.table && !Object.hasOwn(doc.stage.props ?? {}, r.table)) {
      errors.push(`${where}: with.table "${r.table}" chưa có trong stage.props`);
      continue;
    }
    if ((name === 'projectile_throw' || (name === 'jutsu_cast' && r.target)) && !r.prop) {
      errors.push(`${where}: ${name} cần with.prop (alias vật bay/hiệu ứng trong casting)`);
      continue;
    }
    if (name === 'jutsu_clash' && (!r.prop || !r.propB)) {
      errors.push(`${where}: jutsu_clash cần with.prop và with.propB (hai chiêu đối đầu)`);
      continue;
    }
    if (name === 'melee_knockback' && r.result !== undefined && !['knockback', 'fall'].includes(r.result)) {
      errors.push(`${where}: melee_knockback cần with.result là knockback hoặc fall`);
      continue;
    }
    if (name !== 'melee_knockback' && r.result !== undefined && !THROW_RESULTS.includes(r.result)) {
      errors.push(`${where}: with.result phải là ${THROW_RESULTS.join('|')}`);
      continue;
    }
    if (name === 'enter' && r.from !== undefined && !['left', 'right'].includes(r.from)) {
      errors.push(`${where}: enter cần with.from là left hoặc right`);
      continue;
    }
    if (name === 'enter' && placed.has(r.who)) {
      errors.push(
        `${where}: enter — ${r.who} đã đứng trên sân khấu từ beat trước; bỏ enter, hoặc cho ${r.who} walk_out trước`,
      );
      continue;
    }
    if (castingLock?.props && [r.prop, r.propB].some((p) => p && !Object.hasOwn(castingLock.props, p))) {
      errors.push(
        `${where}: with.prop "${[r.prop, r.propB].find((p) => p && !Object.hasOwn(castingLock.props, p))}" chưa có trong casting-lock props (có: ${Object.keys(castingLock.props).join(', ') || 'không có'})`,
      );
      continue;
    }
    const actorRoles = [
      ...new Set([
        ...recipe.roles,
        ...(['jutsu_clash', 'dialogue_two_shot'].includes(name) ? [] : ['target']),
      ]),
    ].filter((k) => r[k]);
    if (
      new Set(actorRoles.map((k) => r[k])).size < actorRoles.length &&
      ['projectile_throw', 'jutsu_cast', 'jutsu_clash', 'melee_knockback', 'dialogue_two_shot'].includes(name)
    ) {
      errors.push(
        `${where}: ${name} cần hai người khác nhau (${actorRoles.map((k) => `${k}=${r[k]}`).join(', ')})`,
      );
      continue;
    }
    const emo = EMOTION[r.emotion ?? 'calm'];
    if (!emo) {
      errors.push(`${where}: emotion "${r.emotion}" không có (có: ${EMOTIONS.join(', ')})`);
      continue;
    }
    const cast = [
      ...new Set([
        ...recipe.roles.map((role) => r[role]),
        ...(r.others ?? []),
        ...(doc.cast ?? []).filter((w) => staged || placed.has(w)),
      ]),
    ];
    const unknown = cast.filter((w) => !(doc.cast ?? []).includes(w));
    if (unknown.length) {
      errors.push(`${where}: ${unknown.join(', ')} chưa có trong cast của cảnh`);
      continue;
    }
    let depthOf = null;
    if (r.staging === 'depth') {
      doc.stage = { ...(doc.stage ?? {}), placement: 'depth' };
      const primary = r.speaker ?? r.who ?? r.attacker ?? r.caster ?? r.thrower ?? cast[0];
      const secondary =
        r.listener ?? r.reactor ?? r.defender ?? r.target ?? r.victim ?? cast.find((w) => w !== primary);
      depthOf = (who) => {
        if (who === primary) return 'near';
        if (who === secondary && cast.length >= 2) return 'mid';
        return cast.length >= 3 ? 'far' : 'mid';
      };
    }
    const look = (who) => ({ ...(staged ? {} : defaultLook(who)), ...(beat.poses?.[who] ?? {}) });
    const slotFor = (who) => {
      if (placed.has(who)) return 'keep';
      // World State: someone still standing in the same place since the previous scene keeps that x (no W3 jump)
      const prev = prevState?.actors?.[who];
      if (
        !r.at?.[who] &&
        prev?.present &&
        Number.isFinite(prev.x) &&
        prevState.location &&
        prevState.location === (doc.location?.asset ?? doc.location)
      )
        return prev.x;
      const slot = r.at?.[who] ?? SLOTS.find((s) => !takenSlots.has(s)) ?? 'center';
      takenSlots.add(slot);
      return slot;
    };
    const atOf = staged ? {} : Object.fromEntries(cast.map((w) => [w, slotFor(w)]));
    if (
      name === 'enter' &&
      typeof atOf[r.who] === 'number' &&
      !r.at?.[r.who] &&
      prevState?.actors?.[r.who]?.present
    ) {
      errors.push(
        `${where}: enter — ${r.who} vẫn đứng ở đây từ cảnh trước (World State); bỏ enter hoặc cho ${r.who} walk_out ở cảnh trước`,
      );
      continue;
    }
    const all = (extra = {}) =>
      cast.map((who) => {
        const lk = look(who);
        const mergedExtra = extra[who] ?? {};
        const autoDepth =
          depthOf && lk.depth === undefined && lk.stageDepth === undefined && mergedExtra.depth === undefined
            ? depthOf(who)
            : undefined;
        return clean({
          who,
          ...lk,
          ...(autoDepth ? { depth: autoDepth } : {}),
          at: atOf[who],
          ...mergedExtra,
        });
      });
    const quoted = QUOTE_RE.test(String(quoteOf(beat.ref) ?? ''));
    const speech = (who, variant) =>
      quoted && r.speech !== false ? clean({ who, fromQuote: true, variant }) : undefined;
    const table = () =>
      r.table && !staged ? [{ prop: r.table, id: r.table, at: 'center', z: Z.FRONT_PROP_MIN }] : undefined;
    // where each actor stands before this beat (slot/number, "keep" = where the last move left them)
    const xOf = (who) => {
      const at = atOf[who];
      return typeof at === 'number'
        ? at
        : at === undefined || at === 'keep'
          ? (xNow.get(who) ?? slotX.center)
          : (slotX[at] ?? xNow.get(who) ?? slotX.center);
    };
    const hOf = (who) =>
      locked
        ? lockedHeight(depthOf?.(who))
        : Math.round(DEFAULT_STAGE.shots.wide * (DEFAULT_STAGE.depth[depthOf?.(who) ?? 'near'] ?? 1));
    let built;
    try {
      built = recipe.build({ all, r, emo, speech, table, cast, x: xOf, h: hOf, depth: depthOf });
    } catch (err) {
      if (err instanceof RecipeRefusal) {
        errors.push(`${where}: ${name} — ${err.message}`);
        continue;
      }
      throw err;
    }
    const cuts = built.map((c) => clean({ ...c, props: c.props?.length ? c.props : undefined }));
    // beats with >= 2 quoted sentences: one bubble per sentence, in order, spread over the recipe's cuts
    const lines = quotedLines(quoteOf(beat.ref));
    if (lines.length >= 2 && r.speech !== false && name !== 'walk_out') {
      const who = (i) =>
        r.lines?.[i] ?? (i % 2 ? (r.listener ?? r.reactor ?? r.speaker) : (r.speaker ?? r.who)) ?? cast[0];
      const unknownLine = (r.lines ?? []).filter((w) => !cast.includes(w));
      if (unknownLine.length) {
        errors.push(`${where}: with.lines có ${unknownLine.join(', ')} không đứng trong cut`);
        continue;
      }
      while (cuts.length < lines.length) {
        const last = cuts[cuts.length - 1];
        cuts.push(
          clean({
            ...last,
            shot: last.shot === 'close' ? 'medium' : 'close',
            angle: undefined,
            camera: 'off',
            focus: who(cuts.length),
            sfx: undefined,
            speech: undefined,
          }),
        );
      }
      cuts.forEach((c, i) => {
        delete c.speech;
        if (lines[i]) c.speech = { who: who(i), text: lines[i] };
      });
    }
    const ratios =
      beat.ratios ??
      (recipe.ratios?.length === cuts.length ? recipe.ratios : cuts.map(() => +(1 / cuts.length).toFixed(3)));
    const intent = beat._intent ?? '';
    // props the director puts on a recipe beat (a money bag the narration names: C15) join every cut the recipe makes;
    // the compiler reads a beat's own props only when it has no cuts, so they used to vanish
    const beatProps = Array.isArray(beat.props) ? beat.props : [];
    beat.cuts = cuts.map((c, i) =>
      clean({
        _intent: `${intent ? intent + ' · ' : ''}${name} ${i + 1}/${cuts.length}: ${recipe.purpose}`,
        ratio: ratios[i],
        ...c,
        ...(beatProps.length ? { props: [...(c.props ?? []), ...structuredClone(beatProps)] } : {}),
        ...(beat.set ?? {}),
      }),
    );
    for (const k of RECIPE_KEYS) delete beat[k];
    delete beat.props;
    delete beat._intent;
    for (const c of beat.cuts) remember(c.actors);
    if (name === 'walk_out') placed.delete(r.who);
    // focus is camera-only under lockedStage (never ghosting)
    if (beat.cuts.some((c) => c.focus !== undefined)) doc.lockedStage = true;
    expanded.push({ ref: beat.ref, recipe: name, cuts: beat.cuts.length });
  }
  return { direction: doc, expanded, errors };
}

/** Short recipe menu for the director brief/guide. */
export function renderRecipeMenu() {
  return [
    `SHOT RECIPES (khuyên dùng: chỉ chọn recipe + vai + cảm xúc, code tự bung cut/camera/FX/SFX; viết "cuts" tay khi cần thủ pháp riêng; ${RECIPE_LEVEL_RULE}):`,
    ...RECIPE_NAMES.map(
      (n) => `- ${n}(${SHOT_RECIPES[n].roles.join(', ') || '—'}): ${SHOT_RECIPES[n].purpose}`,
    ),
    `  cách viết: {"ref":"b3","recipe":"table_dialogue","with":{"speaker":"<alias>","listener":"<alias>","emotion":"${EMOTIONS.join('|')}","others"?:[...],"table"?:"<prop alias>","staging"?:"depth"},"poses"?:{"<alias>":{"pose":"…","face":"…"}},"ratios"?:[…],"_intent":"…"}`,
    `  dàn dựng: enter {"who","from"?} · walk_out {"who","exit"?} · melee_knockback {"attacker","target","result"?:"knockback|fall"}`,
    `  đòn đánh: projectile_throw {"thrower","target","prop":"<alias vật bay>","result":"${THROW_RESULTS.join('|')}"} · jutsu_cast {"caster","target"?,"prop"?} · jutsu_clash {"attacker","defender","prop","propB"} — code tự đặt điểm rời tay trước thân, điểm chạm đúng đối thủ, ném vòng qua đầu người đứng giữa (C13/C14).`,
  ].join('\n');
}

// Cheap planner: suggest a recipe per story beat from its wording (the director is free to ignore it).
const SUGGEST = [
  [
    /va\s+(?:chạm|vào\s+nhau)|đụng\s+nhau|triệt\s+tiêu|đối\s+chọi|hai\s+(?:chiêu|luồng)/i,
    'jutsu_clash',
    'attacker',
  ],
  [
    /(?<!\p{L})(?:ném|phóng|phi|quăng|liệng)(?!\p{L})|kunai|shuriken|phi\s+tiêu/iu,
    'projectile_throw',
    'thrower',
  ],
  [
    /(?<!\p{L})(?:độn|kết\s+ấn|rasengan|chidori|hỏa\s+cầu|cầu\s+lửa|thủy\s+long)(?!\p{L})/iu,
    'jutsu_cast',
    'caster',
  ],
  [/sharingan|mangekyou|mắt đỏ|写轮眼/i, 'sharingan_reveal', 'who'],
  [/ảo thuật|genjutsu|幻术/i, 'genjutsu_trap', 'caster'],
  [/thế thân|khúc gỗ|替身/i, 'action_substitute', 'attacker'],
  [
    /(?<!\p{L})(?:đấm|đá|chém|đâm|tung\s+cước|húc|quật|hất\s+văng|văng\s+ra|ngã\s+(?:nhào|vật|xuống)|gục\s+xuống)(?!\p{L})/iu,
    'melee_knockback',
    'attacker',
  ],
  [/bỏ đi|rời đi|quay lưng (?:đi|bước)|đi khuất|bước ra/i, 'walk_out', 'who'],
  [/hồi ức|nhớ lại|năm xưa|ngày ấy|hồi đó/i, 'flashback_cut', null],
  [/thì thầm|thì thào|ghé tai|nói nhỏ/i, 'whisper_tension', 'speaker'],
  [/sững|sốc|giật mình|kinh ngạc|chết lặng|tái mặt|trợn/i, 'reaction_shock', 'reactor'],
  [/mọi người|cả bọn|đám đông|ai nấy|cả quán|tất cả/i, 'crowd_reaction', 'speaker'],
  [/bước vào|xuất hiện|đáp xuống|hiện ra/i, 'hero_entrance', 'who'],
  [/bàn|quầy|ngồi đối diện|chén|bát mì/i, 'table_dialogue', 'speaker'],
  [/bước tới|đi tới|chạy tới|tiến lại/i, 'enter', 'who'],
];
export function suggestRecipes(storyScene) {
  return (storyScene?.beats ?? []).map((b, i) => {
    const q = String(b.quote ?? '');
    const hit = SUGGEST.find(([re]) => re.test(q));
    const recipe = hit
      ? hit[1]
      : i === 0
        ? 'establishing'
        : quotedLines(q).length
          ? 'dialogue_two_shot'
          : 'comic_beat';
    return {
      ref: b.id,
      recipe,
      roles: SHOT_RECIPES[recipe].roles,
      why: hit
        ? `lời kể khớp "${q.match(hit[0])[0]}"`
        : i === 0
          ? 'beat mở cảnh'
          : quotedLines(q).length
            ? 'có lời thoại'
            : 'lời dẫn ngắn',
    };
  });
}
