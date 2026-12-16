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
