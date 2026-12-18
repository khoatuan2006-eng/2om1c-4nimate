#!/usr/bin/env node
import { scratchRoot } from '../../../workspace-paths.mjs';
// Director fuzz: an adversarial generator for the action recipes, the C13/C14 guards and the reviewer's frame picks.
// Free (no model calls): seeded random scenes, deterministic, every failing case saved so it reproduces.
//   node visual-editor/evals/director-fuzz.mjs [--seed=1] [--n=400] [--out=<dir>]
// Four batteries:
//   0. clean    — fighters well apart on a clean stage: every recipe × result expands and passes (no over-refusal).
//   1. recipes  — random blocking (2-4 people, slots or numbers, persistStage, an earlier move, depth staging),
//                 random projectile_throw / jutsu_cast / jutsu_clash with random results; the expanded cuts must keep
//                 every shot invariant (INVARIANTS below) and pass C13 + C14 with the matching storyboard action.
//   2. mutants  — the same clean cuts with one director mistake injected (prop inside a body, thrower turned away,
//                 target off stage, no flying prop, no consequence, short throw, reversed flight, clash with one side
//                 missing, a dodge that stands still, a jutsu with no effect): the guard must catch every one.
//   3. dialogue — random cut/bubble timings: every speech bubble gets a captured frame while it is readable, and the
//                 reviewer's image pick never drops a cut while there is room.
// Failing cases go to scratch/director-fuzz/<run>/ (not in git) as JSON with the seed and the input.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expandRecipes as defaultExpand, lockedHeight, MIN_FLIGHT_PX } from '../pipeline/shot-recipes.mjs';
import {
  projectileChecks,
  actionPlanChecks,
  projectileFlight,
  PROJECTILE_BODY_HALF_RATIO,
} from '../pipeline/rule-guards.mjs';
import { validateAction } from '../pipeline/storyboard.mjs';
import { dialogueFrames, speechAt, SPEECH_SETTLE_FRAMES } from '../pipeline/stage5-qa.mjs';
import { pickReviewImages } from '../agent-runtime/orchestrator.mjs';
import { DEFAULT_STAGE } from '../../../studio/src/scene-compiler/constants.mjs';
import { motionEndX } from '../../../studio/src/scene-compiler/motions.mjs';

export const FUZZ_OUT_DIR = resolve(scratchRoot, 'director-fuzz');

/** mulberry32: small, fast, seeded. */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
  };
}

const NAMES = ['naruto', 'sasuke', 'sakura', 'kakashi'];
const SLOTS = Object.keys(DEFAULT_STAGE.slots);
const castingLock = {
  cast: Object.fromEntries(NAMES.map((n) => [n, { posePalette: { 站立: 'đứng' } }])),
  props: {
    kunai: { asset: 'k' },
    shuriken: { asset: 's' },
    fireBall: { asset: 'f' },
    waterBall: { asset: 'w' },
  },
};

/**
 * Shot invariants of a staged action, as named rules. Each is checked on every fuzzed scene; the test suite proves
 * each one (or keeps the case that breaks it).
 */
export const INVARIANTS = Object.freeze({
  'I1-hand': 'vật bay rời tay trước thân người ném, không mọc từ thân ai đứng yên (C13)',
  'I2-facing': 'người ném/thi triển quay mặt về hướng bay (C13)',
  'I3-landing': 'trúng thì rơi vào thân mục tiêu, không hụt, không xuyên, không qua đầu (C13)',
  'I4-direction': 'vật bay đi từ người ra đòn về phía mục tiêu (C14)',
  'I5-consequence': 'đòn trúng có hậu quả nhìn thấy (impact/chớp/rung/bật lùi) (C14)',
  'I6-present': 'người ra đòn và người bị nhắm cùng có mặt (C14)',
  'I7-in-frame': 'không ai bị đẩy ra ngoài khung bởi bật lùi/né (x cuối trong [80, 1840])',
  'I8-no-collapse': 'bật lùi không kéo hai người lại gần nhau (khoảng cách sau ≥ trước)',
  'I9-sky': 'quỹ đạo không bay lên khỏi mép trên khung (y ≥ 40)',
  'I10-flight-fits': 'quỹ đạo vật bay hợp lệ với cut ngắn nhất (path.at < số frame của cut)',
  'I11-speaker': 'bong bóng thoại thuộc người đang đứng trong cut',
  'I12-dialogue-frame': 'mỗi bong bóng thoại có ít nhất một khung chụp lúc đọc được',
  'I14-visible-flight': 'vật ném bay đủ xa để đọc ra là ném (≥ 80px từ tay tới điểm chạm)',
  'I15-prop-shape': 'mọi đạo cụ recipe sinh ra là object có tên prop và vị trí hợp lệ',
  'I13-image-pick': 'ảnh gửi reviewer không vượt trần và không bỏ cut nào khi còn chỗ',
});

/** Flatten an expanded direction into guard items (each cut `frames` long). */
export function flatten(direction, frames = 30) {
  const flat = [];
  for (const b of direction.beats ?? [])
    (Array.isArray(b.cuts) && b.cuts.length ? b.cuts : [b]).forEach((c, i) =>
      flat.push({ beat: { id: b.ref }, cut: { ...c, frames }, label: `beat ${b.ref}[${i}]` }),
    );
  return flat;
}

/** A random two-beat scene: an opening blocking beat (maybe with a move), then one action recipe. */
export function randomScene(r) {
  const n = r.int(2, 4),
    cast = NAMES.slice(0, n);
  const used = new Set();
  const spot = () => {
    for (let k = 0; k < 20; k++) {
      const at = r.chance(0.6) ? r.pick(SLOTS) : r.int(200, 1720);
      const x = typeof at === 'number' ? at : DEFAULT_STAGE.slots[at];
      if ([...used].every((u) => Math.abs(u - x) >= 230)) {
        used.add(x);
        return at;
      }
    }
    return null;
  };
  const opening = cast.map((who) => ({ who, at: spot(), pose: '站立' })).filter((a) => a.at !== null);
  if (opening.length < 2) return null;
  const onStage = opening.map((a) => a.who);
  if (r.chance(0.25)) {
    // an earlier move that a director would block: it ends inside the frame and does not walk into someone
    const a = r.pick(opening),
      motion = r.pick(['step-in', 'dash-left', 'dash-right']);
    const xOf = (v) => (typeof v.at === 'number' ? v.at : DEFAULT_STAGE.slots[v.at]);
    const end = motionEndX(xOf(a), motion, false, 30);
    if (end >= 200 && end <= 1720 && opening.every((v) => v === a || Math.abs(xOf(v) - end) >= 230))
      a.motion = motion;
  }
  const kind = r.pick(['projectile_throw', 'projectile_throw', 'jutsu_cast', 'jutsu_clash']);
  const [p, q] = [r.pick(onStage), null];
  const other = r.pick(onStage.filter((w) => w !== p));
  const result = r.pick(['hit', 'hit', 'blocked', 'dodge', 'miss']);
  const withArgs =
    kind === 'projectile_throw'
      ? { thrower: p, target: other, prop: r.pick(['kunai', 'shuriken']), result }
      : kind === 'jutsu_cast'
        ? r.chance(0.75)
          ? { caster: p, target: other, prop: 'fireBall', result }
          : { caster: p, prop: r.chance(0.5) ? 'fireBall' : undefined }
        : { attacker: p, defender: other, prop: 'fireBall', propB: 'waterBall' };
  void q;
  const staging = n >= 3 && r.chance(0.2) ? { staging: 'depth' } : {};
  const direction = {
    version: 1,
    scene: 'S01',
    location: 'forest',
    persistStage: r.chance(0.7),
    ...(r.chance(0.8) ? { lockedStage: true } : {}),
    cast: onStage,
    beats: [
      { ref: 'b1', cuts: [{ shot: 'wide', actors: opening }] },
      {
        ref: 'b2',
        recipe: kind,
        with: {
          ...Object.fromEntries(Object.entries(withArgs).filter(([, v]) => v !== undefined)),
          ...staging,
        },
      },
    ],
  };
  return { direction, action: actionOf(kind, withArgs) };
}

/** The storyboard action a recipe call stages. */
export function actionOf(kind, w) {
  if (kind === 'projectile_throw')
    return w.result === 'dodge'
      ? { kind: 'dodge', by: w.target, target: w.thrower, prop: w.prop }
      : { kind: 'projectile', by: w.thrower, target: w.target, prop: w.prop, result: w.result };
  if (kind === 'jutsu_cast')
    return w.target
      ? w.result === 'dodge'
        ? { kind: 'dodge', by: w.target, target: w.caster }
        : { kind: 'jutsu', by: w.caster, target: w.target, prop: w.prop, result: w.result }
      : { kind: 'jutsu', by: w.caster, prop: w.prop };
  return { kind: 'clash', by: w.attacker, against: w.defender, prop: w.prop, propB: w.propB };
}

const storyBeats = {
  scenes: [
    {
      id: 'S01',
      beats: [
        { id: 'b1', quote: 'Cả nhóm đứng giữa rừng.' },
        { id: 'b2', quote: 'Một đòn bay tới.' },
      ],
    },
  ],
};
/** The casting lock and story the fuzzer stages against (tests reuse them). */
export const FUZZ_CASTING_LOCK = castingLock,
  FUZZ_STORY_BEATS = storyBeats;

/** Invariant findings of one expanded scene (beyond the C13/C14 guards). */
export function sceneInvariants(direction, { frames = 30, minCutFrames = 9 } = {}) {
  const out = [];
  const flat = flatten(direction, frames);
  const x = new Map();
  for (const { cut, label } of flat) {
    const before = new Map(x);
    for (const a of cut.actors ?? []) {
      const x0 =
        typeof a.at === 'number'
          ? a.at
          : a.at === undefined || a.at === 'keep'
            ? (x.get(a.who) ?? 960)
            : DEFAULT_STAGE.slots[a.at];
      const x1 = motionEndX(x0, a.motion, a.look === 'left', frames);
      if (a.motion && (x1 < 80 || x1 > 1840))
        out.push(`${label}: [I7-in-frame] ${a.who} bị đẩy tới x=${Math.round(x1)}`);
      x.set(a.who, x1);
    }
    const recoiling = (cut.actors ?? [])
      .filter((a) => (a.motion?.type ?? a.motion) === 'recoil')
      .map((a) => a.who);
    for (const w of recoiling)
      for (const v of (cut.actors ?? []).map((a) => a.who)) {
        if (w >= v || !before.has(w) || !before.has(v)) continue;
        if (!recoiling.includes(v) && !recoiling.includes(w)) continue;
        if (
          Math.abs(x.get(w) - x.get(v)) < Math.abs(before.get(w) - before.get(v)) - 1 &&
          recoiling.includes(v)
        )
          out.push(
            `${label}: [I8-no-collapse] ${w} và ${v} bật lùi lại gần nhau (${Math.round(Math.abs(before.get(w) - before.get(v)))} → ${Math.round(Math.abs(x.get(w) - x.get(v)))})`,
          );
      }
    for (const p of cut.props ?? []) {
      if (!p || typeof p !== 'object' || !p.prop || !Number.isFinite(typeof p.at === 'number' ? p.at : 0)) {
        out.push(`${label}: [I15-prop-shape] đạo cụ hỏng: ${JSON.stringify(p)}`);
        continue;
      }
      const fl = projectileFlight(p);
      if (!fl) continue;
      if (Math.abs(fl.impactX - fl.startX) < MIN_FLIGHT_PX)
        out.push(
          `${label}: [I14-visible-flight] "${p.id ?? p.prop}" chỉ bay ${Math.round(Math.abs(fl.impactX - fl.startX))}px — không đọc ra là ném`,
        );
      const lo = Math.min(
        ...Array.from({ length: 21 }, (_, i) =>
          fl.yAt?.(fl.startX + ((fl.impactX - fl.startX) * i) / 20),
        ).filter(Number.isFinite),
      );
      if (Number.isFinite(lo) && lo - (p.height ?? 0) < 40)
        out.push(
          `${label}: [I9-sky] "${p.id ?? p.prop}" bay lên tới y=${Math.round(lo)} (đỉnh vật ~${Math.round(lo - (p.height ?? 0))})`,
        );
      if (Array.isArray(p.path) && p.path.at(-1).at >= minCutFrames)
        out.push(
          `${label}: [I10-flight-fits] path kết thúc ở frame ${p.path.at(-1).at} ≥ cut ngắn nhất ${minCutFrames}f`,
        );
    }
    if (cut.speech?.who && !(cut.actors ?? []).some((a) => a.who === cut.speech.who))
      out.push(
        `${label}: [I11-speaker] bong bóng của ${cut.speech.who} nhưng người này không đứng trong cut`,
      );
  }
  return out;
}

/** Battery 1: every recipe output keeps the invariants and passes C13 + C14. */
export function fuzzRecipes({ seed = 1, n = 400, expand = defaultExpand } = {}) {
  const r = rng(seed),
    failures = [];
  let ran = 0,
    refused = 0;
  for (let i = 0; i < n; i++) {
    const sc = randomScene(r);
    if (!sc) continue;
    const res = expand(sc.direction, { castingLock, storyBeats });
    if (res.errors.length) {
      // an honest refusal names the staging problem and the fix; anything else is a broken recipe
      if (res.errors.every((e) => REFUSAL_RE.test(e))) {
        refused++;
        continue;
      }
      failures.push({ i, kind: 'recipe-error', input: sc, findings: res.errors });
      continue;
    }
    ran++;
    const plan = { ...res.direction, location: { asset: 'forest' } },
      flat = flatten(res.direction);
    const actionErrors = validateAction(sc.action, { cast: sc.direction.cast });
    const findings = [
      ...actionErrors,
      ...projectileChecks(plan, flat, undefined, { intentOf: (id) => (id === 'b2' ? sc.action : null) }),
      ...actionPlanChecks(plan, flat, { b2: sc.action }),
      ...sceneInvariants(res.direction),
    ];
    if (findings.length)
      failures.push({ i, kind: 'invariant', input: sc, findings, output: res.direction.beats[1] });
  }
  return { ran, refused, failures };
}

/** A recipe's refusal: the blocking cannot carry the action (too close, someone in the way, no room to arc), with a fix. */
export const REFUSAL_RE = /(đứng quá gần|chắn đường|đứng giữa|đứng sát trước|cao quá khung).* — /;

/**
 * Battery 0 (no over-refusal): on a clean stage — the two fighters well apart, any bystander out of the line or on
 * another depth plane — every recipe × result must expand with no error and pass every check.
 */
export function cleanStageCases() {
  const cases = [];
  const stages = [
    { cast: ['naruto', 'sasuke'], at: { naruto: 'left', sasuke: 'right' } },
    { cast: ['naruto', 'sasuke'], at: { naruto: 'far-left', sasuke: 'far-right' } },
    { cast: ['naruto', 'sasuke'], at: { naruto: 'far-right', sasuke: 'center-left' } },
    { cast: ['naruto', 'sasuke', 'sakura'], at: { naruto: 'left', sasuke: 'right', sakura: 'far-left' } },
    {
      cast: ['naruto', 'sasuke', 'sakura'],
      at: { naruto: 'center-left', sasuke: 'far-right', sakura: 'far-left' },
    },
  ];
  for (const st of stages) {
    const [p, q] = st.cast;
    for (const [kind, w] of [
      ...['hit', 'blocked', 'dodge', 'miss'].flatMap((result) => [
        ['projectile_throw', { thrower: p, target: q, prop: 'kunai', result }],
        ['projectile_throw', { thrower: q, target: p, prop: 'shuriken', result }],
        ['jutsu_cast', { caster: p, target: q, prop: 'fireBall', result }],
      ]),
      ['jutsu_cast', { caster: q, prop: 'fireBall' }],
      ['jutsu_clash', { attacker: p, defender: q, prop: 'fireBall', propB: 'waterBall' }],
      ['jutsu_clash', { attacker: q, defender: p, prop: 'fireBall', propB: 'waterBall' }],
    ]) {
      cases.push({
        direction: {
          version: 1,
          scene: 'S01',
          location: 'forest',
          persistStage: true,
          cast: st.cast,
          beats: [
            {
              ref: 'b1',
              cuts: [{ shot: 'wide', actors: st.cast.map((who) => ({ who, at: st.at[who], pose: '站立' })) }],
            },
            { ref: 'b2', recipe: kind, with: w },
          ],
        },
        action: actionOf(kind, w),
      });
    }
  }
  return cases;
}
export function fuzzCleanStage({ expand = defaultExpand } = {}) {
  const failures = [],
    cases = cleanStageCases();
  cases.forEach((sc, i) => {
    const res = expand(sc.direction, { castingLock, storyBeats });
    if (res.errors.length) {
      failures.push({ i, kind: 'over-refusal', input: sc, findings: res.errors });
      return;
    }
    const plan = { ...res.direction, location: { asset: 'forest' } },
      flat = flatten(res.direction);
    const findings = [
      ...projectileChecks(plan, flat, undefined, { intentOf: (id) => (id === 'b2' ? sc.action : null) }),
      ...actionPlanChecks(plan, flat, { b2: sc.action }),
      ...sceneInvariants(res.direction),
    ];
    if (findings.length)
      failures.push({ i, kind: 'clean-stage', input: sc, findings, output: res.direction.beats[1] });
  });
  return { ran: cases.length, failures };
}

/** One injected director mistake per case: [name, rule the guard must report, mutate(direction, action) → bool]. */
export const MUTATIONS = Object.freeze([
  [
    'prop-in-body',
    'C13',
    (d, a) => {
      const c = flyingCut(d);
      if (!c) return false;
      const p = c.props.find(projectileFlight);
      const who = a.kind === 'dodge' ? a.target : a.by;
      const x = xAt(d, c, who);
      if (!Number.isFinite(x)) return false;
      if (p.path) {
        p.path[0].x = x;
      } else p.at = x;
      return true;
    },
  ],
  [
    'thrower-turned',
    'C13',
    (d, a) => {
      const c = flyingCut(d);
      if (!c || a.kind === 'clash') return false;
      const who = a.kind === 'dodge' ? a.target : a.by;
      const act = c.actors.find((x) => x.who === who);
      if (!act?.look) return false;
      act.look = act.look === 'left' ? 'right' : 'left';
      return true;
    },
  ],
  // falls clearly short: at most a quarter of the way, and at least 80px in front of the target's body edge
  [
    'short-throw',
    'C13',
    (d, a) => {
      if ((a.result ?? 'hit') !== 'hit' || a.kind !== 'projectile') return false;
      const c = flyingCut(d);
      const p = c?.props.find(projectileFlight);
      if (!p || p.path) return false;
      const fl = projectileFlight(p),
        tx = xAt(d, c, a.target),
        ta = c.actors.find((x) => x.who === a.target);
      if (!Number.isFinite(tx)) return false;
      const edge = tx - fl.dir * Math.round(PROJECTILE_BODY_HALF_RATIO * lockedHeight(ta?.depth));
      const along = (x) => (x - fl.startX) * fl.dir,
        quarter = fl.startX + (fl.impactX - fl.startX) * 0.25,
        clear = edge - fl.dir * 80;
      const toX = along(quarter) < along(clear) ? quarter : clear;
      if (along(toX) < 10) return false; // too close to throw short at all: no defect to inject
      p.motion.toX = Math.round(toX);
      return true;
    },
  ],
  [
    'reversed-flight',
    'C14',
    (d, a) => {
      const c = flyingCut(d);
      const p = c?.props.find(projectileFlight);
      if (!p || a.kind === 'clash') return false;
      const fl = projectileFlight(p);
      if (p.path) {
        const dx = p.path.at(-1).x - p.path[0].x;
        p.path = [{ ...p.path[0] }, { x: p.path[0].x - dx, y: p.path.at(-1).y, at: p.path.at(-1).at }];
      } else {
        p.motion.type = p.motion.type === 'throw-right' ? 'throw-left' : 'throw-right';
        p.motion.toX = Math.round(fl.startX - (fl.impactX - fl.startX));
      }
      return true;
    },
  ],
  [
    'no-flying-prop',
    'C14',
    (d, a) => {
      if (!['projectile', 'dodge'].includes(a.kind)) return false;
      let hit = false;
      for (const c of d.beats[1].cuts)
        if (c.props?.some(projectileFlight)) {
          c.props = c.props.filter((p) => !projectileFlight(p));
          hit = true;
        }
      return hit;
    },
  ],
  [
    'target-off-stage',
    'C14',
    (d, a) => {
      if (d.persistStage || !a.target) return false;
      for (const c of d.beats[1].cuts) c.actors = c.actors.filter((x) => x.who !== a.target);
      return true;
    },
  ],
  [
    'no-consequence',
    'C14',
    (d, a) => {
      if ((a.result ?? 'hit') !== 'hit' || !a.target || a.kind === 'dodge') return false;
      for (const c of d.beats[1].cuts) {
        for (const k of ['impact', 'impactFrame', 'cameraShake', 'hitstop', 'shake', 'popText', 'sfxText'])
          delete c[k];
        for (const x of c.actors) {
          if (
            ['recoil', 'tremble', 'jump-shock'].includes(x.motion?.type ?? x.motion) ||
            (a.target === x.who && x.motion)
          )
            delete x.motion;
          if (['shock', 'anger'].includes(x.emote)) delete x.emote;
        }
      }
      return true;
    },
  ],
  [
    'clash-one-side',
    'C14',
    (d, a) => {
      if (a.kind !== 'clash' || d.persistStage) return false;
      for (const c of d.beats[1].cuts) c.actors = c.actors.filter((x) => x.who !== a.against);
      return true;
    },
  ],
  [
    'clash-no-meeting',
    'C14',
    (d, a) => {
      if (a.kind !== 'clash') return false;
      for (const c of d.beats[1].cuts) {
        if (c.props) c.props = c.props.slice(0, 1);
        for (const k of ['impact', 'impactFrame', 'cameraShake']) delete c[k];
        for (const x of c.actors) delete x.motion;
      }
      return true;
    },
  ],
  [
    'dodge-stands-still',
    'C14',
    (d, a) => {
      if (a.kind !== 'dodge') return false;
      for (const c of d.beats[1].cuts) for (const x of c.actors) if (x.who === a.by) delete x.motion;
      return true;
    },
  ],
  [
    'jutsu-no-effect',
    'C14',
    (d, a) => {
      if (a.kind !== 'jutsu') return false;
      for (const c of d.beats[1].cuts) {
        delete c.props;
        for (const k of [
          'signatureFx',
          'clips',
          'lottieFx',
          'slashWave',
          'lightning',
          'impact',
          'impactFrame',
        ])
          delete c[k];
      }
      return true;
    },
  ],
]);
const flyingCut = (d) => d.beats[1].cuts.find((c) => c.props?.some(projectileFlight));
function xAt(d, cutRef, who) {
  let x;
  for (const b of d.beats)
    for (const c of b.cuts ?? [b]) {
      const a = (c.actors ?? []).find((v) => v.who === who);
      if (a) {
        const x0 =
          typeof a.at === 'number'
            ? a.at
            : a.at === undefined || a.at === 'keep'
              ? (x ?? 960)
              : DEFAULT_STAGE.slots[a.at];
        if (c === cutRef) return x0;
        x = motionEndX(x0, a.motion, a.look === 'left', 30);
      }
      if (c === cutRef) return x;
    }
  return x;
}

/** Battery 2: each injected mistake is reported under its rule code. */
export function fuzzMutants({ seed = 2, n = 400, expand = defaultExpand } = {}) {
  const r = rng(seed),
    failures = [],
    caught = {},
    tried = {};
  for (let i = 0; i < n; i++) {
    const sc = randomScene(r);
    if (!sc) continue;
    const res = expand(sc.direction, { castingLock, storyBeats });
    if (res.errors.length) continue;
    for (const [name, code, mutate] of MUTATIONS) {
      const d = structuredClone(res.direction);
      if (!mutate(d, sc.action)) continue;
      tried[name] = (tried[name] ?? 0) + 1;
      const plan = { ...d, location: { asset: 'forest' } },
        flat = flatten(d);
      // the mutant claims a plain hit unless the plan itself says otherwise, so C13 judges its landing
      const all = [
        ...projectileChecks(plan, flat, undefined, { intentOf: (id) => (id === 'b2' ? sc.action : null) }),
        ...actionPlanChecks(plan, flat, { b2: sc.action }),
      ];
      if (all.some((m) => m.includes(`[${code}]`))) caught[name] = (caught[name] ?? 0) + 1;
      else
        failures.push({
          i,
          kind: 'mutant-missed',
          mutation: name,
          expected: code,
          input: sc,
          mutated: d.beats[1],
          findings: all,
        });
    }
  }
  return { tried, caught, failures };
}

/** Battery 3: random cut/bubble timings — every bubble gets a readable frame; the image pick keeps every cut. */
export function fuzzDialogue({ seed = 3, n = 400 } = {}) {
  const r = rng(seed),
    failures = [];
  for (let i = 0; i < n; i++) {
    const shots = [],
      panels = [];
    let f = 0;
    for (let k = 0, m = r.int(1, 8); k < m; k++) {
      const len = r.int(12, 150);
      shots.push({ from: f, to: f + len, label: `b${k + 1}.1` });
      // 0-3 bubbles inside this cut, sometimes back to back, sometimes starting late or ending early
      let p = f + (r.chance(0.5) ? 0 : r.int(0, Math.floor(len / 2)));
      for (let t = 0, tn = r.int(0, 3); t < tn && p < f + len - 2; t++) {
        const plen = Math.min(f + len - p, r.int(8, 90));
        panels.push({ style: 'speech', from: p, to: p + plen, title: r.pick(NAMES), text: `câu ${k}-${t}` });
        p += plen + (r.chance(0.5) ? 0 : r.int(1, 20));
      }
      f += len;
    }
    const scene = { shots, panels, duration: f };
    const mids = shots.map((s) => ({ frame: Math.floor((s.from + s.to - 1) / 2), label: s.label }));
    const extra = dialogueFrames(
      scene,
      mids.map((m) => m.frame),
    );
    const frames = [...mids, ...extra];
    for (const p of panels) {
      const lo = Math.min(p.to - 1, p.from + SPEECH_SETTLE_FRAMES),
        hi = Math.max(lo, p.to - 2);
      if (!frames.some((x) => x.frame >= lo && x.frame <= hi))
        failures.push({ i, kind: 'I12-dialogue-frame', scene, panel: p });
    }
    for (const e of extra) {
      const s = shots.find((x) => x.label === e.fxOf);
      if (!s || e.frame < s.from || e.frame >= s.to)
        failures.push({ i, kind: 'I12-frame-outside-cut', scene, frame: e });
      if (!speechAt(scene, e.frame).length)
        failures.push({ i, kind: 'I12-frame-no-bubble', scene, frame: e });
    }
    const images = frames
      .map((x) => ({
        cutId: x.label,
        frame: x.frame,
        file: `f${x.frame}.jpg`,
        ...(speechAt(scene, x.frame).length ? { speech: speechAt(scene, x.frame) } : {}),
      }))
      .sort((a, b) => a.frame - b.frame);
    const max = r.int(3, 12),
      picked = pickReviewImages(images, max);
    const cuts = new Set(shots.map((s) => s.label)),
      got = new Set(picked.map((p) => String(p.cutId).split('·')[0]));
    if (picked.length > max) failures.push({ i, kind: 'I13-over-max', max, picked: picked.length });
    if (cuts.size <= max && [...cuts].some((c) => !got.has(c)))
      failures.push({ i, kind: 'I13-cut-dropped', max, cuts: [...cuts], picked: picked.map((p) => p.cutId) });
    for (const c of cuts) {
      const mine = picked.filter((p) => String(p.cutId).split('·')[0] === c);
      const lineFrame = images.find((p) => p.cutId === `${c}·thoại`);
      if (mine.length && lineFrame && !mine.some((p) => p.speech?.length))
        failures.push({ i, kind: 'I13-line-not-shown', cut: c, picked: mine.map((p) => p.cutId) });
    }
  }
  return { failures };
}

export function main(flags = {}) {
  const seed = Number(flags.seed ?? 1),
    n = Number(flags.n ?? 400);
  const z = fuzzCleanStage(),
    a = fuzzRecipes({ seed, n }),
    b = fuzzMutants({ seed: seed + 1, n }),
    c = fuzzDialogue({ seed: seed + 2, n });
  const all = [...z.failures, ...a.failures, ...b.failures, ...c.failures];
  console.log(`clean   : ${z.ran} cảnh sân khấu sạch, ${z.failures.length} lỗi (từ chối oan hoặc vi phạm)`);
  console.log(`recipes : ${a.ran} cảnh dựng được + ${a.refused} từ chối có lý do, ${a.failures.length} lỗi`);
  console.log(
    `mutants : ${Object.entries(b.tried)
      .map(([k, v]) => `${k} ${b.caught[k] ?? 0}/${v}`)
      .join(' · ')}`,
  );
  console.log(`dialogue: ${n} cảnh, ${c.failures.length} lỗi`);
  if (all.length) {
    const dir = flags.out ?? join(FUZZ_OUT_DIR, new Date().toISOString().replace(/[:.]/g, '-'));
    mkdirSync(dir, { recursive: true });
    all.forEach((f, k) =>
      writeFileSync(
        join(dir, `case-${String(k + 1).padStart(3, '0')}-${f.kind}.json`),
        JSON.stringify({ seed, ...f }, null, 2),
      ),
    );
    console.log(`✗ ${all.length} ca hỏng đã lưu ở ${dir}`);
    process.exitCode = 1;
  } else console.log('✓ không ca nào hỏng');
  return { clean: z, recipes: a, mutants: b, dialogue: c };
}

if (import.meta.main) {
  const flags = Object.fromEntries(
    process.argv
      .slice(2)
      .map((a) => a.replace(/^--/, '').split('='))
      .map(([k, v]) => [k, v ?? true]),
  );
  main(flags);
}
