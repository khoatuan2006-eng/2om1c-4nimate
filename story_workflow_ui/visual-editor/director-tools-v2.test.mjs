// Director Harness V2 — Director Tools: place_relative (stage.blocking {near}) and move_to (cut.move {to: {near}}).
// The model states a relation between two actors; the engine computes x, keeps it walkable and turns the pair in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { expandStagedDirection, relativeX, RELATIVE_GAPS } from './pipeline/direction-dsl.mjs';
import { composePlan } from './pipeline/stage4-direct.mjs';
import { directorOutputSchema, validateAgainstSchema } from './agent-runtime/output-schemas.mjs';
import { actionPlanChecks } from './pipeline/rule-guards.mjs';
import { flatten } from './evals/director-fuzz.mjs';
import { validatePlan } from './scene-plan.mjs';
import { DEFAULT_STAGE } from './scene-compiler/constants.mjs';

const castingLock = {
  version: 1,
  cast: {
    hero: { asset: 'eval/hero', assetName: 'Minh', posePalette: { 站立: 'đứng' }, facePalette: { 认真: 'nghiêm' } },
    rival: { asset: 'eval/rival', assetName: 'Phong', posePalette: { 站立: 'đứng' }, facePalette: { 严肃: 'nghiêm nghị' } },
    ally: { asset: 'eval/ally', assetName: 'Đồng đội', posePalette: { 站立: 'đứng' }, facePalette: { 认真: 'nghiêm' } },
  },
  locations: { street: { asset: 'eval/street', assetName: 'Đường phố ban ngày' } },
  props: {},
};
const storyBeats = { episode: 'ep14', scenes: [{ id: 'S01', beats: [{ id: 'b1', quote: 'Minh bước tới.' }, { id: 'b2', quote: 'Minh túm cổ áo Phong.' }] }] };
const timingLock = { version: 1, fps: 30, padFrames: 10, beats: { b1: { frames: 90 }, b2: { frames: 90 } }, scenes: {} };
const registry = { characters: {}, locations: {}, props: {}, translations: {} };
const slots = DEFAULT_STAGE.slots;

const expand = direction => expandStagedDirection({ version: 1, scene: 'S01', ...direction }, { castingLock, storyBeats, sceneId: 'S01', registry });
const oneCut = (blocking, cut = {}) => ({ stage: { location: 'street', blocking }, beats: [{ ref: 'b1', cuts: [{ _intent: 'đặt quan hệ hai người', ...cut }] }] });
const actorIn = (res, who, beat = 0, cut = 0) => res.direction.beats[beat].cuts[cut].actors.find(a => a.who === who);

test('place_relative: "near" puts the actor at the named gap from its anchor and the pair face each other', () => {
  const res = expand(oneCut({ hero: 'left', rival: { near: 'hero', gap: 'talk' } }));
  assert.deepEqual(res.errors, []);
  const hero = actorIn(res, 'hero'), rival = actorIn(res, 'rival');
  assert.equal(hero.at, slots.left);
  assert.equal(rival.at, slots.left + RELATIVE_GAPS.talk, 'auto side from a left anchor opens toward stage centre');
  assert.equal(rival.faceTo, 'hero');
  assert.equal(hero.faceTo, 'rival');
  assert.equal(rival.look, undefined);
});

test('place_relative: gaps scale touch < talk < far and an explicit side is kept', () => {
  for (const gap of Object.keys(RELATIVE_GAPS)) {
    const res = expand(oneCut({ hero: 'center-right', rival: { near: 'hero', side: 'left', gap } }));
    assert.deepEqual(res.errors, [], gap);
    assert.equal(actorIn(res, 'rival').at, slots['center-right'] - RELATIVE_GAPS[gap], gap);
  }
  assert.ok(RELATIVE_GAPS.touch < RELATIVE_GAPS.talk && RELATIVE_GAPS.talk < RELATIVE_GAPS.far);
});

test('place_relative: auto side avoids a spot already taken and the stage edge', () => {
  // ally stands where rival would go on the right of hero, so rival takes the left
  const taken = expand(oneCut({ hero: 'center', ally: 'center-right', rival: { near: 'hero', gap: 'touch' } }));
  assert.deepEqual(taken.errors, []);
  assert.equal(actorIn(taken, 'rival').at, slots.center - RELATIVE_GAPS.touch);
  // anchor near the right edge: far gap only fits on the left
  const edge = relativeX({ anchorX: 1600, gap: 'far', ranges: [[180, 1740]] });
  assert.deepEqual(edge, { x: 960, side: 'left' });
  // an explicit side past the edge is clamped into the walkable range
  assert.equal(relativeX({ anchorX: 1600, side: 'right', gap: 'far', ranges: [[180, 1740]] }).x, 1740);
});

test('place_relative: chains resolve in order; cycles, unknown anchors, self and bad fields are refused in Vietnamese', () => {
  const chain = expand(oneCut({ hero: 'far-left', rival: { near: 'hero', gap: 'talk' }, ally: { near: 'rival', side: 'right', gap: 'talk' } }));
  assert.deepEqual(chain.errors, []);
  assert.equal(actorIn(chain, 'ally').at, slots['far-left'] + 2 * RELATIVE_GAPS.talk);
  assert.equal(actorIn(chain, 'ally').faceTo, 'rival');

  const errorsOf = blocking => expand(oneCut(blocking)).errors.join('\n');
  assert.match(errorsOf({ hero: { near: 'rival' }, rival: { near: 'hero' } }), /vòng tham chiếu/);
  assert.match(errorsOf({ hero: 'left', rival: { near: 'ghost' } }), /"ghost" không có trong stage\.blocking/);
  assert.match(errorsOf({ hero: { near: 'hero' } }), /không đặt hero cạnh chính mình/);
  assert.match(errorsOf({ hero: 'left', rival: { near: 'hero', gap: 'hug' } }), /rival\.gap: chỉ nhận touch\/talk\/far/);
  assert.match(errorsOf({ hero: 'left', rival: { near: 'hero', side: 'up' } }), /rival\.side: chỉ nhận left\/right\/auto/);
  assert.match(errorsOf({ hero: 'left', rival: { near: 'hero', at: 'right' } }), /dùng at HOẶC near/);
});

test('move_to: the mover walks to the gap on its approach side, faces the target next cut', () => {
  const res = expand({
    stage: { location: 'street', blocking: { hero: 'far-left', rival: 'right' } },
    beats: [
      { ref: 'b1', cuts: [{ _intent: 'Minh lao tới sát Phong', move: { hero: { to: { near: 'rival', gap: 'touch' }, frames: 18 } } }] },
      { ref: 'b2', cuts: [{ _intent: 'Minh túm cổ áo Phong', act: { hero: 'đứng' } }] },
    ],
  });
  assert.deepEqual(res.errors, []);
  const walk = actorIn(res, 'hero').motion;
  assert.equal(walk.type, 'walk-in-right');
  assert.equal(walk.toX, slots.right - RELATIVE_GAPS.touch);
  assert.equal(walk.frames, 18);
  const after = actorIn(res, 'hero', 1);
  assert.equal(after.faceTo, 'rival');
  assert.equal(after.at, 'keep');
});

test('move_to: already in place means no walk, only the turn; a target off stage is refused', () => {
  const still = expand(oneCut({ hero: 'center', rival: { near: 'hero', side: 'right', gap: 'talk' } }, { move: { rival: { to: { near: 'hero', gap: 'talk' } } } }));
  assert.deepEqual(still.errors, []);
  assert.equal(actorIn(still, 'rival').motion, undefined);
  assert.equal(actorIn(still, 'rival').faceTo, 'hero');

  const gone = expand(oneCut({ hero: 'left' }, { move: { hero: { to: { near: 'rival' } } } }));
  assert.match(gone.errors.join('\n'), /to\.near: "rival" không có trên sân khấu/);
});

test('Director Tools v2 fields pass the structured-output schema and compose into a valid plan', () => {
  const direction = {
    version: 1, scene: 'S01',
    stage: { location: 'street', blocking: { hero: 'far-left', rival: { near: 'hero', gap: 'far' } } },
    beats: [
      { ref: 'b1', cuts: [{ _intent: 'Minh tiến lại gần Phong', shot: 'wide', move: { hero: { to: { near: 'rival', gap: 'touch' } } } }] },
      { ref: 'b2', cuts: [{ _intent: 'Minh túm cổ áo Phong', shot: 'medium', impact: true }] },
    ],
  };
  assert.deepEqual(validateAgainstSchema(direction, directorOutputSchema({ sceneId: 'S01', storyBeats, castingLock })), []);
  const composed = composePlan({ direction, storyBeats, castingLock, timingLock, paths: { timingLock: 't.json' }, config: {} });
  assert.deepEqual(composed.errors, []);
  assert.doesNotThrow(() => validatePlan({ ...composed.plan, timing: { mode: 'draft', fps: 30 }, beats: composed.plan.beats.map(b => ({ ...b, frames: 90 })) }));
});

test('move_to satisfies the melee guard (C14) without the model computing a coordinate', () => {
  const res = expand({
    stage: { location: 'street', blocking: { hero: 'far-left', rival: 'right' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'Minh lao vào đấm Phong', move: { hero: { to: { near: 'rival', gap: 'touch' } } } }] }],
  });
  assert.deepEqual(res.errors, []);
  const plan = { ...res.direction, location: { asset: 'street' } };
  const melee = { b1: { kind: 'melee', by: 'hero', target: 'rival' } };
  // no impact on purpose: impact alone also passes C14, so only the distance closed by move_to can clear "không lao vào"
  const closes = actionPlanChecks(plan, flatten(res.direction), melee).join('\n');
  assert.doesNotMatch(closes, /không lao vào rival/);
  const still = expand({ stage: { location: 'street', blocking: { hero: 'far-left', rival: 'right' } }, beats: [{ ref: 'b1', cuts: [{ _intent: 'Minh đứng yên' }] }] });
  assert.match(actionPlanChecks({ ...still.direction, location: { asset: 'street' } }, flatten(still.direction), melee).join('\n'), /không lao vào rival/);
});

// emit_effect: catalog fx fired from an actor's anchor point (cut.fx[i].from {who, point}) and aimed with `toward`.
import { buildScene } from './scene-plan.mjs';
import { fakeSelections } from './compiler-snapshot.mjs';
import { validatePlan as validateScenePlan } from './scene-compiler/validate.mjs';

const fxAsset = (id, type, group, canvas, items) => ({ id, name: id, type, canvas, groups: { [group]: items.map(([name, bbox]) => ({ id: `${id}/${name}`, name, bbox, width: bbox[2] - bbox[0], height: bbox[3] - bbox[1] })) } });
const fxCatalog = [
  fxAsset('fx/set', 'backgrounds', 'layers', [1920, 1080], [['stage', [0, 0, 1920, 1080]]]),
  fxAsset('fx/actor', 'characters', 'poses', [400, 600], [['rest', [0, 0, 400, 600]]]),
  fxAsset('fx/prop', 'props', 'props', [80, 100], [['token', [0, 0, 80, 100]]]),
  fxAsset('fx/blast', 'effects', 'props', [200, 100], [['blast', [0, 0, 200, 100]]]),
];
const fxPlan = ({ rivalAt = 1300, fx, extraFx = [], token = true, anchors = { 'fx/actor': { rest: { hand: [0.3, 0.5] } } } } = {}) => buildScene({
  version: 2, id: 'emit', location: { asset: 'fx/set' }, cast: { hero: { asset: 'fx/actor' }, rival: { asset: 'fx/actor' } }, lockedStage: true,
  beats: [{ id: 'b1', quote: 'Minh tung chưởng', frames: 48, cuts: [{
    ratio: 1,
    actors: [{ who: 'hero', at: 600, pose: 'rest', height: 600 }, { who: 'rival', at: rivalAt, pose: 'rest', height: 600 }],
    // a prop held at the same point is the oracle for where the hand is
    props: token ? [{ id: 'token', prop: 'fx/prop', height: 40, attach: { who: 'hero', point: 'hand' } }] : [],
    fx: [fx ?? { effect: 'fx/blast', from: { who: 'hero', point: 'hand' }, toward: 'rival', frames: 20 }, ...extraFx],
  }] }],
}, { catalog: fxCatalog, registry: {}, prepareSelections: r => fakeSelections(r, fxCatalog), includeStageIR: true, poseAnchors: anchors });
const fxLayer = (out, i = 0) => Object.entries(out.document.layers).find(([id]) => id.endsWith(`-fx${i}`))[1];
const centre = layer => ({ x: layer.base.x + layer.asset.width / 2, y: layer.base.y + layer.asset.height / 2 });

test('emit_effect: the effect is centred on the emitter\'s hand, sized from its height and aimed at the target', async () => {
  const hand = (await fxPlan()).stageIR.cuts[0].attachments[0].segment;
  // oracle: a second effect placed by hand at the same world point goes through the same screen transform
  const out = await fxPlan({ extraFx: [{ effect: 'fx/blast', placement: { x: hand.x, y: hand.y } }] });
  const layer = fxLayer(out), manual = fxLayer(out, 1);
  assert.deepEqual(centre(layer), centre(manual));
  const s = layer.base.scale * layer.asset.height / 300, sized = await fxPlan({ fx: { effect: 'fx/blast', from: { who: 'hero' }, placement: { height: 120 } } });
  assert.equal(Math.round(fxLayer(sized).base.scale * fxLayer(sized).asset.height), Math.round(120 * s), 'default height = half the emitter, same stage scale');
  assert.equal(layer.base.flipX, false, 'target to the right: art points right');
  const left = fxLayer(await fxPlan({ rivalAt: 200 }));
  assert.equal(left.base.flipX, true, 'target to the left: art mirrored');
});

test('emit_effect: uncalibrated poses warn; bad fields are refused', async () => {
  const estimated = await fxPlan({ anchors: {}, token: false, fx: { effect: 'fx/blast', from: { who: 'hero', point: 'head' } } });
  // a hand has no generic fallback: the compiler names the pose to calibrate, like an attached prop
  await assert.rejects(fxPlan({ anchors: {}, token: false }), /pose "rest" của fx\/actor chưa hiệu chỉnh điểm "hand"/);
  assert.match(estimated.warnings.join('\n'), /điểm "head" của fx\/actor\/rest dùng vị trí ước lượng/);
  const plan = fx => ({ version: 2, id: 'emit', location: { asset: 'fx/set' }, cast: { hero: { asset: 'fx/actor' }, rival: { asset: 'fx/actor' } }, beats: [{ id: 'b1', quote: 'q', frames: 30, fx: [fx] }] });
  const refused = fx => { try { validateScenePlan(plan(fx)); return ''; } catch (error) { return error.message; } };
  assert.match(refused({ effect: 'e', from: { who: 'ghost' } }), /fx\.from\.who "ghost" không có trong cast/);
  assert.match(refused({ effect: 'e', from: { who: 'hero', point: 'foot' } }), /fx\.from\.point phải thuộc/);
  assert.match(refused({ effect: 'e', from: { who: 'hero' }, placement: { x: 10 } }), /bỏ placement\.x\/y/);
  assert.match(refused({ effect: 'e', toward: 'rival' }), /fx\.toward cần fx\.from/);
  assert.match(refused({ effect: 'e', from: { who: 'hero' }, toward: 'hero' }), /trùng người phát/);
});

// preview_patch: repair one cut with a JSON merge patch; keep it only when the guard gets no new error.
import { readFileSync } from 'node:fs';
import { join as joinPath } from 'node:path';
import { mergePatch, sceneBrief, sceneCutPatch, sceneGuardCheck } from './agent-runtime/scene-tools.mjs';
import { episodeFixture } from './test-episode-fixture.mjs';

test('mergePatch follows RFC 7386: merge objects, null deletes, arrays and scalars replace', () => {
  assert.deepEqual(mergePatch({ a: 1, b: { c: 2, d: 3 }, e: [1] }, { a: null, b: { c: 9 }, e: [2], f: 'x' }), { b: { c: 9, d: 3 }, e: [2], f: 'x' });
});

test('scene_cut_patch keeps a harmless patch, rolls back one that adds an error, and never touches other cuts', async () => {
  const f = await episodeFixture();
  try {
    const args = { series: 'demo-series', episode: 'ep01', sceneId: 'S01', root: f.root };
    const brief = await sceneBrief(args);
    const direction = structuredClone(brief.currentDirection);
    direction.location = 'street'; direction.cast = ['minh'];
    const shot = { ratio: 0.5, shot: 'wide', camera: 'drift', actors: [{ who: 'minh', pose: '站立', face: '认真', at: 'left' }] };
    // every beat gets two cuts; the second cut of the first beat starts broken (no _intent)
    direction.beats.forEach(b => { b.cuts = [{ _intent: 'Giới thiệu Minh đứng giữa phố', ...shot }, { _intent: 'Minh nhìn quanh con phố vắng', ...shot, shot: 'medium' }]; });
    delete direction.beats[0].cuts[1]._intent;
    const file = joinPath(f.paths.scenesDir, 'S01.json');
    const guarded = await sceneGuardCheck({ ...args, direction, applyAutoFix: false });
    assert.equal(guarded.passed, false);
    const b1 = direction.beats[0].ref ?? direction.beats[0].id;

    // a patch that breaks b1 is rolled back byte for byte
    const bytes = readFileSync(file, 'utf8');
    const worse = await sceneCutPatch({ ...args, cut: `${b1}.1`, patch: { _intent: null } });
    assert.equal(worse.kept, false);
    assert.ok(worse.newErrors.length >= 1);
    assert.equal(readFileSync(file, 'utf8'), bytes);

    // dry run reports the fix without writing
    const fix = { _intent: 'Minh bước vào rừng đêm, dừng lại nghe ngóng' };
    const dry = await sceneCutPatch({ ...args, cut: `${b1}.2`, patch: fix, dryRun: true });
    assert.equal(dry.kept, false);
    assert.ok(dry.fixedErrors.length >= 1 && dry.newErrors.length === 0);
    assert.equal(readFileSync(file, 'utf8'), bytes);

    // the real fix is kept, b1 is untouched and the passing scene hands back its plan
    const kept = await sceneCutPatch({ ...args, cut: `${b1}.2`, patch: fix });
    assert.equal(kept.kept, true);
    assert.equal(kept.errorsAfter, 0, JSON.stringify((await sceneGuardCheck({ ...args, applyAutoFix: false })).errors));
    assert.ok(kept.plan?.beats?.length >= 1);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(saved.beats[0].cuts[0], JSON.parse(bytes).beats[0].cuts[0]);
    assert.deepEqual(saved.beats.slice(1), JSON.parse(bytes).beats.slice(1));
    assert.equal(saved.beats[0].cuts[1]._intent, fix._intent);

    await assert.rejects(sceneCutPatch({ ...args, cut: 'b9.1', patch: {} }), /Không có beat "b9"/);
    await assert.rejects(sceneCutPatch({ ...args, cut: `${b1}.4`, patch: {} }), /chỉ có 2 cut/);
    await assert.rejects(sceneCutPatch({ ...args, cut: 'b1', patch: {} }), /<beat ref>\.<số thứ tự cut từ 1>/);
  } finally { f.close(); }
});

// D-run follow-up (EP09-S06): focus that takes bystanders out of frame, and a prop fired from one actor at another.
import { compilePlan, resolvePlan } from './scene-plan.mjs';
import { EVAL_CATALOG, EVAL_PREPARE_SELECTIONS } from './evals/golden-scenes.mjs';
import { projectileFlight } from './pipeline/rule-guards.mjs';
import { lockedHeight } from './pipeline/shot-recipes.mjs';

const lock3 = { ...castingLock, cast: { ...castingLock.cast, ally: { ...castingLock.cast.ally, asset: 'eval/villager', facePalette: { 惊讶: 'ngạc nhiên' } } }, props: { fireball: { asset: 'eval/amulet', assetName: 'Cầu lửa' } } };
// every story beat must be directed: a missing b2 gets a plain wide cut
const withB2 = d => d.beats.some(b => b.ref === 'b2') ? d : { ...d, beats: [...d.beats, { ref: 'b2', cuts: [{ _intent: 'Giữ toàn cảnh sau đó', shot: 'wide', camera: 'drift' }] }] };
const composeS = direction => composePlan({ direction: withB2({ version: 1, scene: 'S01', ...direction }), storyBeats, castingLock: lock3, timingLock, paths: { timingLock: 't.json' }, config: {} });
const compileS = async plan => {
  const p = { ...plan, timing: { mode: 'draft', fps: 30 }, beats: plan.beats.map(b => ({ ...b, frames: 90 })) };
  const resolved = resolvePlan(p, EVAL_CATALOG);
  return compilePlan(p, resolved, await EVAL_PREPARE_SELECTIONS(resolved.requests), { timingMode: 'draft', includeStageIR: true });
};

test('focus_on: others "out" keeps only the actors in on for that cut; the next cut brings everyone back in place', async () => {
  const composed = composeS({
    stage: { location: 'street', blocking: { hero: 'center-left', rival: 'center', ally: 'right' } },
    beats: [
      { ref: 'b1', cuts: [
        { _intent: 'Hai người kết ấn, Kisame không lọt khung', ratio: 0.5, shot: 'medium', on: ['hero', 'rival'], others: 'out' },
        { _intent: 'Toàn cảnh ba người đối đầu', ratio: 0.5, shot: 'wide' },
      ] },
      { ref: 'b2', cuts: [{ _intent: 'Giữ toàn cảnh', shot: 'wide', camera: 'drift' }] },
    ],
  });
  assert.deepEqual(composed.errors, []);
  const [solo, back] = composed.plan.beats[0].cuts;
  assert.deepEqual(solo.actors.map(a => a.who).sort(), ['hero', 'rival']);
  assert.equal(solo.solo, true);
  assert.deepEqual(back.actors.map(a => a.who).sort(), ['ally', 'hero', 'rival']);
  const out = await compileS(composed.plan);
  const [c0, c1] = out.stageIR.cuts;
  assert.deepEqual(c0.actors.map(a => a.who).sort(), ['hero', 'rival'], 'the bystander is not drawn');
  const allyBack = c1.actors.find(a => a.who === 'ally');
  assert.equal(allyBack.pieces[0].x !== undefined, true);

  const bad = composeS({ stage: { location: 'street', blocking: { hero: 'left' } }, beats: [{ ref: 'b1', cuts: [{ _intent: 'thiếu on cho others', others: 'out' }] }] });
  assert.match(bad.errors.join('\n'), /others: "out" cần on/);
});

test('emit for props: a prop with from/toward flies from the thrower\'s chest toward the target, not along the ground', () => {
  const composed = composeS({
    stage: { location: 'street', blocking: { hero: 'left', rival: 'right' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'Minh phun cầu lửa về phía Phong', shot: 'wide', props: [{ prop: 'fireball', from: 'hero', toward: 'rival' }] }] }],
  });
  assert.deepEqual(composed.errors, []);
  const prop = composed.plan.beats[0].cuts[0].props.find(p => p.id === 'fireball-fly');
  assert.ok(prop, JSON.stringify(composed.plan.beats[0].cuts[0].props));
  const fl = projectileFlight(prop);
  assert.ok(fl, 'a real flight the C13/C14 guards can read');
  assert.equal(fl.dir, 1, 'toward the target on the right');
  assert.ok(prop.at > slots.left && prop.at < slots.right);
  assert.ok(prop.y <= DEFAULT_STAGE.groundY - 0.5 * lockedHeight('near'), `starts at chest height, not on the ground (y=${prop.y})`);
  assert.ok(prop.motion.toX <= slots.right, 'lands on the target');

  // mirrored: the target on the left
  const left = composeS({ stage: { location: 'street', blocking: { hero: 'right', rival: 'left' } }, beats: [{ ref: 'b1', cuts: [{ _intent: 'Phun lửa sang trái', props: [{ prop: 'fireball', from: 'hero', toward: 'rival' }] }] }] });
  assert.equal(projectileFlight(left.plan.beats[0].cuts[0].props.find(p => p.id === 'fireball-fly')).dir, -1);

  const errorsOf = p => composeS({ stage: { location: 'street', blocking: { hero: 'left', rival: 'right' } }, beats: [{ ref: 'b1', cuts: [{ _intent: 'vật bay sai', props: [p] }] }] }).errors.join('\n');
  assert.match(errorsOf({ prop: 'fireball', from: 'hero', toward: 'rival', at: 400 }), /bỏ at/);
  assert.match(errorsOf({ prop: 'fireball', from: 'hero' }), /toward: cần alias/);
  assert.match(errorsOf({ prop: 'fireball', from: 'hero', toward: 'hero' }), /trùng người phát/);
  assert.match(errorsOf({ prop: 'fireball', from: 'hero', toward: 'rival', result: 'boom' }), /result: chỉ nhận/);
  // too close to throw: the recipe's own refusal, in the same words
  assert.match(composeS({ stage: { location: 'street', blocking: { hero: 'center', rival: { near: 'hero', gap: 'touch' } } }, beats: [{ ref: 'b1', cuts: [{ _intent: 'đứng sát nhau', props: [{ prop: 'fireball', from: 'hero', toward: 'rival' }] }] }] }).errors.join('\n'), /quá gần để ném/);
});

// D2 regressions: messages the model could not act on.
test('D2: flight fields without from get one clear DSL error, not UNKNOWN_FIELD "size → z"; on refuses mixing an actor and a prop by name', () => {
  const run = cut => composeS({ stage: { location: 'street', blocking: { hero: 'left', rival: 'right' }, props: { fireball: 'center' } }, beats: [{ ref: 'b1', cuts: [{ _intent: 'D2', ...cut }] }] });
  const hand = run({ props: [{ prop: 'fireball', at: 900, y: 560, size: 240, result: 'hit' }] }).errors.join('\n');
  assert.match(hand, /props\[0\]: result\/size chỉ dùng cùng from/);
  assert.match(hand, /vật đặt tay dùng height/);
  assert.doesNotMatch(hand, /UNKNOWN_FIELD|trường lạ: size|thành "z"/);

  const mixed = run({ on: ['rival', 'fireball'] }).errors.join('\n');
  assert.match(mixed, /on: không trộn người và đạo cụ/);
  assert.match(mixed, /"on": "rival"/);
  const cutProp = run({ on: 'ember', props: [{ id: 'ember', prop: 'fireball', at: 900, y: 560 }] }).errors.join('\n');
  assert.match(cutProp, /"ember" là vật trong props của cut/);
  assert.deepEqual(run({ on: ['hero', 'rival'] }).errors, [], 'two actors stay valid');
  assert.deepEqual(run({ on: 'fireball' }).errors, [], 'one stage prop stays valid');

  // blocked / too-close flights: the error carries a copyable fix; others:"out" clears bystanders off the flight path
  const three = { location: 'street', blocking: { hero: 'left', ally: 'center', rival: 'right' } };
  const fly = cut => composeS({ stage: three, beats: [{ ref: 'b1', cuts: [{ _intent: 'ném qua đầu đồng đội', props: [{ prop: 'fireball', from: 'hero', toward: 'rival', size: 400 }], ...cut }] }] });
  const blocked = fly({}).errors.join('\n');
  assert.match(blocked, /ally chắn đường/);
  assert.match(blocked, /đừng gõ tọa độ tay; sửa bằng thêm vào cut này \{"on":\["hero","rival"\],"others":"out"\}/);
  assert.deepEqual(fly({ on: ['hero', 'rival'], others: 'out' }).errors, [], 'the suggested fix compiles');
  const close = composeS({ stage: { location: 'street', blocking: { hero: 'center', rival: { near: 'hero', gap: 'touch' } } }, beats: [{ ref: 'b1', cuts: [{ _intent: 'sát nhau', props: [{ prop: 'fireball', from: 'hero', toward: 'rival' }] }] }] }).errors.join('\n');
  assert.match(close, /\{"move":\{"hero":\{"to":\{"near":"rival","gap":"far"\}\}\}\}/);
});

import { auditToolUsage } from './evals/tool-usage.mjs';
import { directorToolExamples } from './pipeline/dsl-spec.mjs';

test('tool-usage audit counts relation tools and hand-typed coordinates; brief §2h examples compile as written', () => {
  const d = {
    stage: { location: 'street', blocking: { hero: 'left', rival: { near: 'hero', gap: 'far' } } },
    beats: [{ ref: 'b1', cuts: [
      { on: ['hero'], others: 'out', move: { hero: { to: { near: 'rival', gap: 'touch' } } } },
      { on: 'rival', props: [{ prop: 'fireball', from: 'hero', toward: 'rival' }, { prop: 'fireball', id: 'f2', at: 800, motion: 'throw-right' }] },
    ] }],
  };
  const r = auditToolUsage(d);
  assert.deepEqual(r.counts.used, { place_relative: 1, move_to: 1, prop_flight: 1, emit_effect: 0, focus_on: 1, focus_out: 1 });
  assert.deepEqual(r.unused, ['emit_effect']);
  assert.deepEqual(r.raw.propThrowByHand, ['b1.2.f2']);
  // every JSON example in the brief section is a valid fragment for this scene's aliases
  const lines = directorToolExamples({ a: 'hero', b: 'rival', prop: 'fireball' });
  assert.match(lines.join('\n'), /## 2h\./);
  const json = lines.flatMap(l => [...l.matchAll(/`(\{.*?\})`/g)].map(m => JSON.parse(m[1])));
  const blocking = json.find(x => x.blocking).blocking, move = json.find(x => x.move).move, props = json.find(x => x.props).props;
  const composed = composeS({ stage: { location: 'street', blocking: { hero: 'far-left', ...blocking } }, beats: [{ ref: 'b1', cuts: [
    { _intent: 'ví dụ trong brief: đặt cạnh và ném', props },
    { _intent: 'ví dụ trong brief: lao tới, chỉ giữ người chính', move, ...json.find(x => x.others) },
  ] }] });
  assert.deepEqual(composed.errors, []);
});

// D3 regressions: the last blocker was a draft-frame C6, measured on the compiled draft.
import { draftReview, reapplySeparation, separateOverlaps } from './pipeline/draft-review.mjs';

test('D3: two actors standing on top of each other are separated by the engine; the recompiled draft has no C6 block', async () => {
  const composed = composeS({ stage: { location: 'street', blocking: { hero: 'center', rival: { at: 'center', depth: 'far' } } }, beats: [{ ref: 'b1', cuts: [{ _intent: 'đứng đè', shot: 'wide', on: ['hero', 'rival'] }] }] });
  assert.deepEqual(composed.errors, []);
  // the DSL keeps marks 175px apart; D3's overlap came from a near body in front of a far one, so put them closer by hand
  composed.plan.beats[0].cuts[0].actors.find(a => a.who === 'rival').at = 1010;
  const first = await compileS(composed.plan);
  const review = draftReview({ stageIR: first.stageIR, document: first.document, plan: composed.plan });
  const block = review.findings.find(f => f.code === 'FACE_OCCLUDED' && f.severity === 'error');
  assert.ok(block, 'the overlap is a C6 block on the draft');
  assert.ok(block.occluder && block.who, 'the finding names both actors');

  const { plan, moves } = separateOverlaps({ stageIR: first.stageIR, document: first.document, plan: composed.plan, review });
  assert.equal(moves.length, 1);
  assert.match(moves[0].message, /engine tự dời ".+" từ x=\d+ sang x=\d+/);
  assert.notDeepEqual(plan, composed.plan, 'a new plan, the input is untouched');
  const second = await compileS(plan);
  const after = draftReview({ stageIR: second.stageIR, document: second.document, plan });
  assert.equal(after.findings.filter(f => f.code === 'FACE_OCCLUDED' && f.severity === 'error').length, 0);
  assert.deepEqual(after.findings.filter(f => f.code === 'ACTOR_OUT_OF_FRAME'), [], 'nobody pushed off the frame');
  // apply recomposes from the direction: the recorded move is re-applied to the same plan, dropped if the actor moved
  assert.deepEqual(reapplySeparation(composed.plan, moves).plan, plan);
  const changed = structuredClone(composed.plan);
  changed.beats[0].cuts[0].actors.find(a => a.who === moves[0].who).at = 400;
  assert.equal(reapplySeparation(changed, moves).applied.length, 0);
});

test('D3: a projectile crossing the target\'s face is the hit, not a C6 occlusion', async () => {
  const composed = composeS({ stage: { location: 'street', blocking: { hero: 'left', rival: 'right' } }, beats: [{ ref: 'b1', cuts: [{ _intent: 'phun lửa', shot: 'wide', props: [{ prop: 'fireball', from: 'hero', toward: 'rival', size: 500, z: 150 }] }] }] });
  assert.deepEqual(composed.errors, []);
  const out = await compileS(composed.plan);
  const review = draftReview({ stageIR: out.stageIR, document: out.document, plan: composed.plan });
  assert.deepEqual(review.findings.filter(f => f.code === 'FACE_OCCLUDED'), []);
  // a hit does not hang at the impact point for the rest of the cut (D4 board b25.2/b25.3): it vanishes and flashes
  const cut = composed.plan.beats[0].cuts[0], fly = cut.props.find(p => p.id === 'fireball-fly');
  assert.equal(fly.motion.vanish, true);
  assert.deepEqual(cut.impact, { at: fly.motion.frames, x: fly.motion.toX, y: fly.motion.toY, color: 'white' });
  const faded = Object.values(out.document.layers).filter(l => l.asset?.type === 'props' && (l.keys?.opacity ?? []).at(-1)?.value === 0);
  assert.equal(faded.length, 1, 'the fireball layer ends transparent');
  assert.ok(faded[0].keys.opacity.at(-1).frame <= (faded[0].keys.x ?? []).at(-1).frame + 3, 'gone within 3 frames of the impact');
  // spent after its flight: the next cut does not carry the fireball back to the thrower's chest and throw it again
  assert.deepEqual(out.stageIR.cuts.find(c => c.beatId === 'b2').props.map(p => p.id), []);
});

test('a prop set down with arc (a bill on the table, a slug crawling) stays on stage in the next cut; only throw-* is spent', async () => {
  const composed = composeS({ stage: { location: 'street', blocking: { hero: 'left', rival: 'right' } }, beats: [{ ref: 'b1', cuts: [{ _intent: 'đặt tờ tiền lên bàn', shot: 'wide', props: [{ id: 'bill', prop: 'fireball', at: 720, y: 700, height: 120, motion: { type: 'arc', toX: 960, toY: 800 } }] }] }] });
  assert.deepEqual(composed.errors, []);
  const out = await compileS(composed.plan);
  assert.deepEqual(out.stageIR.cuts.find(c => c.beatId === 'b2').props.map(p => p.id), ['bill']);
});

import { routeDefects } from './agent-runtime/defect-routing.mjs';

test('D5: a defect that asks for a resource the human declined at the gate goes to the asset queue, not to another repair', () => {
  const declined = [{ need: 'nước / thủy độn', beats: ['b26', 'b27'], decision: 'decline' }];
  const water = { cutId: 'b27.1', ruleId: 'A5', severity: 'major', observed: 'Kisame không phun dòng nước từ miệng; khung chỉ cho thấy cử chỉ dang tay', fixHint: 'thêm dòng nước' };
  const staging = { cutId: 'b24.3', ruleId: 'A5', severity: 'major', observed: 'Khung chỉ thấy một Naruto; không thể hiện hai phân thân', fixHint: 'đưa cả hai vào khung' };
  const otherBeat = { cutId: 'b25.3', ruleId: 'A5', severity: 'major', observed: 'không thể hiện hơi nước bốc hơi', fixHint: 'thêm hơi nước' };
  const routed = routeDefects([water, staging, otherBeat], { declined });
  assert.deepEqual(routed.asset.map(d => [d.cutId, d.declinedNeed]), [['b27.1', 'nước / thủy độn']]);
  assert.deepEqual(routed.director.map(d => d.cutId), ['b24.3', 'b25.3'], 'staging, and a beat the decline does not cover, stay with the director');
  assert.deepEqual(routeDefects([water], {}).director.map(d => d.cutId), ['b27.1'], 'nothing declined: unchanged');
});
