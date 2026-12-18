// Item (d): storyboard action plan → action recipes → C13/C14 guards → reviewer frames.
// Every bug the director fuzzer found is pinned here as a regression test, and a fixed-seed fuzz run guards the rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { expandRecipes, throwProp, MIN_FLIGHT_PX, SKY_MARGIN_PX, lockedHeight } from '../pipeline/shot-recipes.mjs';
import { projectileChecks, actionPlanChecks, projectileFlight, PROJECTILE_BODY_HALF_RATIO } from '../pipeline/rule-guards.mjs';
import { validateAction, validateStoryboard, renderStoryboardBriefSection, compactStoryboard, recipeHint, storyboardActions } from '../pipeline/storyboard.mjs';
import { dialogueFrames, speechAt, SPEECH_SETTLE_FRAMES } from '../pipeline/stage5-qa.mjs';
import { pickReviewImages } from '../agent-runtime/orchestrator.mjs';
import { buildReviewerPrompt, buildDirectorRepairPrompt } from '../agent-runtime/providers.mjs';
import {
  fuzzCleanStage, fuzzRecipes, fuzzMutants, fuzzDialogue, flatten, sceneInvariants, MUTATIONS, REFUSAL_RE,
  FUZZ_CASTING_LOCK as castingLock, FUZZ_STORY_BEATS as storyBeats,
} from '../evals/director-fuzz.mjs';
import { DEFAULT_STAGE } from '../scene-compiler/constants.mjs';

const GROUND = DEFAULT_STAGE.groundY;
/** A two-beat scene: blocking, then one recipe. */
const scene = (actors, recipe, w, extra = {}) => ({
  version: 1, scene: 'S01', location: 'forest', persistStage: true, lockedStage: true, cast: actors.map(a => a[0]), ...extra,
  beats: [{ ref: 'b1', cuts: [{ shot: 'wide', actors: actors.map(([who, at]) => ({ who, at, pose: '站立' })) }] }, { ref: 'b2', recipe, with: w }],
});
const expand = d => expandRecipes(d, { castingLock, storyBeats });
const guard = (direction, action) => {
  const plan = { ...direction, location: { asset: 'forest' } }, flat = flatten(direction);
  return [...projectileChecks(plan, flat, undefined, { intentOf: id => (id === 'b2' ? action : null) }), ...actionPlanChecks(plan, flat, { b2: action })];
};
const flyingProp = direction => direction.beats[1].cuts.flatMap(c => c.props ?? []).find(p => projectileFlight(p));
const peakTop = p => { const fl = projectileFlight(p); return Math.min(...Array.from({ length: 41 }, (_, i) => fl.yAt(fl.startX + (fl.impactX - fl.startX) * i / 40))) - p.height; };

// ── fixed-seed fuzz: the permanent net ──────────────────────────────────────────────────────────────────────────

test('director fuzz (fixed seeds): clean stages never refused, random scenes keep every invariant, every mutant caught', () => {
  const clean = fuzzCleanStage();
  assert.deepEqual(clean.failures.map(f => f.findings), [], 'sân khấu sạch phải dựng được và qua mọi kiểm tra');
  const rec = fuzzRecipes({ seed: 1, n: 300 });
  assert.deepEqual(rec.failures.map(f => [f.kind, f.findings]), []);
  assert.ok(rec.ran >= 150, `quá nhiều cảnh bị từ chối: chỉ dựng ${rec.ran}/300`);
  const mut = fuzzMutants({ seed: 2, n: 300 });
  for (const [name] of MUTATIONS) assert.ok((mut.tried[name] ?? 0) > 0, `đột biến ${name} không được thử lần nào`);
  assert.deepEqual(mut.failures.map(f => [f.mutation, f.input.direction.beats]), []);
  assert.deepEqual(fuzzDialogue({ seed: 3, n: 300 }).failures, []);
});

// ── regressions: recipe geometry ────────────────────────────────────────────────────────────────────────────────

test('throwProp: the lob over a bystander peaks inside the frame (peak of the parabola computed with the right sign)', () => {
  // was: tTop = (4·arc + dy)/(8·arc) — the peak landed late, a 240px fireball rose to ~20px from the top edge
  const h = lockedHeight('near'), between = [{ who: 'sakura', x: 760, h }];
  const big = throwProp({ prop: 'fireBall', from: { x: 415, h }, to: { x: 1036, h }, result: 'dodge', size: 240, between });
  assert.match(big.error, /cao quá khung/, 'cầu lửa 240px không thể vòng qua đầu sakura trong khung (trước đây vẫn dựng, đỉnh ~20px)');
  const { prop, error } = throwProp({ prop: 'kunai', from: { x: 415, h }, to: { x: 1036, h }, result: 'dodge', size: 110, between });
  assert.equal(error, undefined);
  assert.ok(peakTop(prop) >= SKY_MARGIN_PX, `đỉnh vật ${peakTop(prop)} vượt mép trên`);
  assert.ok(projectileFlight(prop).yAt(760) < GROUND - h, 'phải bay qua đầu sakura');
});

test('throwProp: motion (fits any cut length), never a path that outlasts a short cut', () => {
  const h = lockedHeight('near');
  const { prop } = throwProp({ prop: 'kunai', from: { x: 320, h }, to: { x: 1600, h }, between: [{ who: 'x', x: 960, h }] });
  assert.equal(prop.path, undefined);
  assert.match(prop.motion.type, /^throw-/);
});

test('throwProp: refuses when no clean flight exists (too short, or an arc over the frame / over the compiler limit)', () => {
  const h = lockedHeight('near');
  assert.match(throwProp({ prop: 'kunai', from: { x: 900, h }, to: { x: 1100, h } }).error, /quá gần/);
  const over = throwProp({ prop: 'fireBall', size: 240, from: { x: 320, h }, to: { x: 1000, h }, result: 'miss', between: [{ who: 'sakura', x: 500, h }] });
  assert.match(over.error, /cao quá khung/);
  assert.deepEqual(over.over, ['sakura']);
});

test('throwProp: a big blast that misses falls short in front of the target instead of an impossible lob over the head', () => {
  const h = lockedHeight('near');
  const { prop } = throwProp({ prop: 'fireBall', size: 240, from: { x: 560, h }, to: { x: 1360, h, who: 'sasuke' }, result: 'miss' });
  assert.ok(prop.motion.toX < 1360 - Math.round(PROJECTILE_BODY_HALF_RATIO * h), 'rơi trước người, không trúng thân');
  assert.equal(prop.motion.toY, GROUND - 30);
});

test('recipes refuse with an actionable reason: too close, someone at the release point, someone between a clash', () => {
  const tooClose = expand(scene([['naruto', 760], ['sasuke', 980]], 'projectile_throw', { thrower: 'naruto', target: 'sasuke', prop: 'kunai' }));
  assert.match(tooClose.errors[0], /đứng quá gần để ném.* — lùi một người ra/);
  const blocked = expand(scene([['naruto', 'left'], ['sakura', 'center-left'], ['sasuke', 'far-right']], 'projectile_throw', { thrower: 'naruto', target: 'sasuke', prop: 'kunai' }));
  assert.match(blocked.errors[0], /sakura đứng sát trước naruto/);
  const between = expand(scene([['naruto', 'far-left'], ['sakura', 'center'], ['sasuke', 'far-right']], 'jutsu_clash', { attacker: 'naruto', defender: 'sasuke', prop: 'fireBall', propB: 'waterBall' }));
  assert.match(between.errors[0], /sakura đứng giữa naruto và sasuke/);
  const clashClose = expand(scene([['naruto', 'center-left'], ['sasuke', 'center-right']], 'jutsu_clash', { attacker: 'naruto', defender: 'sasuke', prop: 'fireBall', propB: 'waterBall' }));
  assert.match(clashClose.errors[0], /quá gần để hai chiêu/);
  for (const e of [tooClose, blocked, between, clashClose].flatMap(r => r.errors)) assert.match(e, REFUSAL_RE);
});

test('dodge near the frame edge leaps the other way and stays in frame; a hit at the edge trembles instead of sliding out', () => {
  const dodge = expand(scene([['naruto', 'left'], ['sasuke', 1720]], 'projectile_throw', { thrower: 'naruto', target: 'sasuke', prop: 'kunai', result: 'dodge' }));
  assert.deepEqual(dodge.errors, []);
  const leap = dodge.direction.beats[1].cuts[1].actors.find(a => a.who === 'sasuke').motion;
  // no room behind him (80px to the edge): he leaps forward, past the throw, and stays in frame
  assert.equal(leap.type, 'dash-left');
  assert.ok(1720 - leap.distance >= 120, `né ra ngoài khung: ${1720 - leap.distance}`);
  const hit = expand(scene([['naruto', 'left'], ['sasuke', 1790]], 'projectile_throw', { thrower: 'naruto', target: 'sasuke', prop: 'kunai' }));
  assert.equal(hit.direction.beats[1].cuts[2].actors.find(a => a.who === 'sasuke').motion, 'tremble');
  assert.deepEqual([...sceneInvariants(dodge.direction), ...sceneInvariants(hit.direction)], []);
});

test('clash: both fighters are knocked back away from the blast, never toward each other (both on one side of centre)', () => {
  const r = expand(scene([['naruto', 200], ['sasuke', 900]], 'jutsu_clash', { attacker: 'naruto', defender: 'sasuke', prop: 'fireBall', propB: 'waterBall' }));
  assert.deepEqual(r.errors, []);
  const after = r.direction.beats[1].cuts[2].actors;
  const m = who => after.find(a => a.who === who).motion;
  // "recoil" moves away from frame centre, so sasuke (left of centre) must not get it: he is pushed right
  assert.notEqual(m('sasuke'), 'recoil');
  assert.equal(m('sasuke').type, 'dash-right');
  assert.deepEqual(sceneInvariants(r.direction), []);
});

test('unlocked plan with only a clash is laid out for the wide-shot height the compiler draws', () => {
  // 600px apart: refused at the locked height (needs 588 + margin) would be wrong once the figures are 510px tall
  const d = scene([['naruto', 600], ['sasuke', 1150]], 'jutsu_clash', { attacker: 'naruto', defender: 'sasuke', prop: 'fireBall', propB: 'waterBall' });
  delete d.lockedStage;
  const r = expand(d);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(guard(r.direction, { kind: 'clash', by: 'naruto', against: 'sasuke' }), []);
});

// ── regressions: guards the fuzzer showed blind ────────────────────────────────────────────────────────────────

const throwCut = (props, actors, cutExtra = { impact: { at: 10, x: 960, y: 600 } }) => ({ version: 1, scene: 'S01', persistStage: true, lockedStage: true, cast: actors.map(a => a.who), beats: [{ ref: 'b1', cuts: [{ shot: 'wide', actors }] }, { ref: 'b2', cuts: [{ shot: 'wide', actors: actors.map(a => ({ who: a.who, at: 'keep', look: a.look })), props, ...cutExtra }] }] });
const kunai = (at, toX, extra = {}) => ({ id: 'k', prop: 'kunai', at, y: 556, height: 110, motion: { type: toX > at ? 'throw-right' : 'throw-left', toX, toY: 634, arcHeight: 40, frames: 12, ...extra } });

test('C13 with a planned hit: stopping in front of the body is a miss, even inside the generic 220px tolerance', () => {
  const actors = [{ who: 'kakashi', at: 1265, look: 'right' }, { who: 'sasuke', at: 1600, look: 'left' }];
  const hit = { kind: 'projectile', by: 'kakashi', target: 'sasuke', result: 'hit' };
  assert.ok(guard(throwCut([kunai(1429, 1459)], actors), hit).some(m => /\[C13\].*rơi hụt trước sasuke/.test(m)));
  assert.deepEqual(guard(throwCut([kunai(1429, 1548)], actors), hit), []);
});

test('C13 with a planned hit: a body in the way is hit by mistake unless the object arcs over the head', () => {
  const actors = [{ who: 'kakashi', at: 960, look: 'right' }, { who: 'naruto', at: 1360 }, { who: 'sakura', at: 1700, look: 'left' }];
  const hit = { kind: 'projectile', by: 'kakashi', target: 'sakura', result: 'hit' };
  assert.ok(guard(throwCut([kunai(1124, 1648)], actors), hit).some(m => /trúng nhầm naruto/.test(m)));
  assert.deepEqual(guard(throwCut([kunai(1124, 1648, { arcHeight: 420 })], actors), hit), []);
});

test('C13 with a planned miss: the object must still not cut through a body below its head', () => {
  const actors = [{ who: 'naruto', at: 560, look: 'right' }, { who: 'sasuke', at: 1360, look: 'left' }];
  const miss = { kind: 'projectile', by: 'naruto', target: 'sasuke', result: 'miss' };
  assert.ok(guard(throwCut([kunai(724, 2120)], actors), miss).some(m => /xuyên qua người sasuke/.test(m)));
  assert.deepEqual(guard(throwCut([kunai(724, 2120, { toY: 556, arcHeight: 420 })], actors), miss), []);
});

test('C13 clash: two blasts that touch at release, or meet on a bystander, are flagged', () => {
  const ball = (id, at, toX) => ({ id, prop: 'fireBall', at, y: 556, height: 260, motion: { type: toX > at ? 'throw-right' : 'throw-left', toX, toY: 600, arcHeight: 40, frames: 12 } });
  const clash = { kind: 'clash', by: 'naruto', against: 'sasuke' };
  const close = throwCut([ball('a', 860, 930), ball('d', 1000, 930)], [{ who: 'naruto', at: 700, look: 'right' }, { who: 'sasuke', at: 1160, look: 'left' }]);
  assert.ok(guard(close, clash).some(m => /rời tay đã chạm nhau/.test(m)));
  const onBystander = throwCut([ball('a', 484, 990), ball('d', 1436, 930)], [{ who: 'naruto', at: 320, look: 'right' }, { who: 'sakura', at: 960 }, { who: 'sasuke', at: 1600, look: 'left' }]);
  assert.ok(guard(onBystander, clash).some(m => /nổ ngay trên người sakura/.test(m)));
});

test('C14: a jutsu aimed at a target that flies the other way is a reversed flight', () => {
  const actors = [{ who: 'sakura', at: 320, look: 'right' }, { who: 'sasuke', at: 1100, look: 'left' }];
  const p = { id: 'f', prop: 'fireBall', at: 484, y: 556, height: 240, motion: { type: 'throw-left', toX: 200, toY: 634, arcHeight: 40, frames: 12 } };
  assert.ok(guard(throwCut([p], actors), { kind: 'jutsu', by: 'sakura', target: 'sasuke', result: 'hit' }).some(m => /\[C14\] vật bay đi ngược hướng/.test(m)));
});

test('C13 cross-depth throw is judged against the planned target on its own plane', () => {
  const d = throwCut([kunai(1430, 1323, { toY: 693 })], [{ who: 'kakashi', at: 1689, look: 'left', depth: 'near' }, { who: 'naruto', at: 960, look: 'right', depth: 'mid' }]);
  assert.ok(guard(d, { kind: 'projectile', by: 'kakashi', target: 'naruto', result: 'hit' }).some(m => /rơi hụt trước naruto/.test(m)));
});

// ── storyboard action plan ──────────────────────────────────────────────────────────────────────────────────────

test('validateAction: kinds, results, roles and cast membership', () => {
  assert.deepEqual(validateAction({ kind: 'projectile', by: 'naruto', target: 'sasuke', prop: 'kunai', result: 'hit' }, { cast: ['naruto', 'sasuke'] }), []);
  const bad = (a, re) => assert.ok(validateAction(a, { cast: ['naruto', 'sasuke'] }).some(e => re.test(e)), JSON.stringify(a));
  bad({ kind: 'laser', by: 'naruto' }, /kind "laser"/);
  bad({ kind: 'projectile', by: 'naruto' }, /cần "target"/);
  bad({ kind: 'dodge', by: 'sasuke', target: 'naruto', result: 'hit' }, /không thể là hit/);
  bad({ kind: 'clash', by: 'naruto' }, /cần "against"/);
  bad({ kind: 'melee', by: 'naruto', target: 'naruto' }, /trùng người ra đòn/);
  bad({ kind: 'melee', by: 'naruto', target: 'kakashi' }, /không có trong cast/);
  bad({ kind: 'jutsu', by: '<alias>' }, /placeholder/);
});

const board = {
  version: 1, scene: 'S01', visualConcept: 'Rừng tối, hai bên đối mặt', hook: 'Một kunai lao ra từ bóng tối',
  beats: [
    { ref: 'b1', visualPattern: 'reveal', silentRead: 'Naruto và Sasuke đứng hai đầu khoảng rừng trống' },
    { ref: 'b2', visualPattern: 'action', silentRead: 'Naruto ném kunai, Sasuke giơ kiếm đỡ được', action: { kind: 'projectile', by: 'naruto', target: 'sasuke', prop: 'kunai', result: 'blocked' } },
  ],
};

test('storyboard: actions are validated with the scene cast, shown in the brief with the recipe call, and kept for repair', () => {
  const pattern = board.beats[1].visualPattern;
  const story = { id: 'S01', beats: [{ id: 'b1' }, { id: 'b2' }] };
  const v = validateStoryboard(board, story, { cast: ['naruto', 'sasuke'] });
  assert.deepEqual(v.errors.filter(e => /C14/.test(e)), []);
  assert.ok(validateStoryboard(board, story, { cast: ['naruto'] }).errors.some(e => /\[C14\].*sasuke/.test(e)));
  assert.deepEqual(Object.keys(storyboardActions(board)), ['b2']);
  const brief = renderStoryboardBriefSection(board).join('\n');
  assert.match(brief, /Hành động \(C14\)/);
  assert.match(brief, /naruto/);
  assert.equal(recipeHint(board.beats[1].action), 'with {"thrower":"naruto","target":"sasuke","prop":"kunai","result":"blocked"}');
  assert.match(compactStoryboard(board).b2, new RegExp(`^${pattern} · .*HÀNH ĐỘNG: `));
  const repair = buildDirectorRepairPrompt({ currentDirection: { version: 1, beats: [] }, storyboard: board });
  assert.match(repair, /STORYBOARD \(Chặng 3\.5/);
  assert.match(repair, /HÀNH ĐỘNG/);
});

test('recipe + storyboard action: the staged plan passes C13/C14 for every result on a clean stage', () => {
  for (const result of ['hit', 'blocked', 'dodge', 'miss']) {
    const r = expand(scene([['naruto', 'left'], ['sasuke', 'right']], 'projectile_throw', { thrower: 'naruto', target: 'sasuke', prop: 'kunai', result }));
    assert.deepEqual(r.errors, [], result);
    const action = result === 'dodge' ? { kind: 'dodge', by: 'sasuke', target: 'naruto' } : { kind: 'projectile', by: 'naruto', target: 'sasuke', result };
    assert.deepEqual(guard(r.direction, action), [], result);
    assert.ok(Math.abs(projectileFlight(flyingProp(r.direction)).impactX - projectileFlight(flyingProp(r.direction)).startX) >= MIN_FLIGHT_PX);
  }
});

// ── reviewer: frames at the right line ──────────────────────────────────────────────────────────────────────────

test('dialogueFrames: a bubble with no captured frame in its readable window gets one; speechAt reads it', () => {
  const sc = { shots: [{ from: 0, to: 120, label: 'b1.1' }], panels: [{ style: 'speech', from: 70, to: 118, title: 'Naruto', text: 'Đỡ này!' }], duration: 120 };
  const extra = dialogueFrames(sc, [59]);
  assert.equal(extra.length, 1);
  assert.ok(extra[0].frame >= 70 + SPEECH_SETTLE_FRAMES && extra[0].frame <= 116);
  assert.equal(extra[0].fxOf, 'b1.1');
  assert.deepEqual(speechAt(sc, extra[0].frame), [{ who: 'Naruto', text: 'Đỡ này!' }]);
  assert.deepEqual(dialogueFrames(sc, [90]), [], 'đã có khung trong lúc câu hiện thì không chụp thêm');
});

test('pickReviewImages: under the cap keeps every cut and prefers the line frame when the mid frame has no bubble', () => {
  const imgs = [
    { cutId: 'b1.1', frame: 10, file: 'a' }, { cutId: 'b1.1·thoại', frame: 40, file: 'b', speech: [{ who: 'A', text: 'x' }] },
    { cutId: 'b1.2', frame: 70, file: 'c', speech: [{ who: 'B', text: 'y' }] }, { cutId: 'b1.2·slashWave', frame: 80, file: 'd' },
    { cutId: 'b1.3', frame: 110, file: 'e' },
  ];
  const two = pickReviewImages(imgs, 3).map(i => i.cutId);
  assert.deepEqual(two, ['b1.1·thoại', 'b1.2', 'b1.3']);
  const thin = pickReviewImages(imgs, 2).map(i => i.cutId);
  assert.deepEqual(thin, ['b1.1·thoại', 'b1.3'], 'thiếu chỗ: giữ hai đầu cảnh');
});

test('reviewer prompt labels each image with the line on screen and asks to check bubble text, tail and faces', () => {
  const p = buildReviewerPrompt({ packet: { cuts: [{ id: 'b1.1', silentRead: 'Naruto ném', action: 'naruto ném kunai → sasuke (bị đỡ)' }] }, boardImages: [{ cutId: 'b1.1·thoại', speech: [{ who: 'Naruto', text: 'Đỡ này!' }] }] });
  assert.match(p, /#1=b1\.1·thoại thoại Naruto: "Đỡ này!"/);
  assert.match(p, /THOẠI:.*đuôi bong bóng/);
  assert.match(p, /STORYBOARD:.*B8 hoặc C14/);
});
