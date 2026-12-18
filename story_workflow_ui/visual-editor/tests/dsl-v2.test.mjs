import test from 'node:test';
import assert from 'node:assert/strict';
import { expandStagedDirection, validateStageFlags } from '../pipeline/direction-dsl.mjs';
import { expandRecipes, renderRecipeMenu } from '../pipeline/shot-recipes.mjs';
import { composePlan, estimateTokens, guardScene, renderDirectorGuide } from '../pipeline/stage4-direct.mjs';
import { directorOutputSchema, validateAgainstSchema } from '../agent-runtime/output-schemas.mjs';
import { applyLayoutToCompiled } from '../layout/index.mjs';
import { EVAL_CATALOG, EVAL_PREPARE_SELECTIONS } from '../evals/golden-scenes.mjs';
import { compilePlan, resolvePlan, validatePlan } from '../scene-plan.mjs';
import { ruleChecks } from '../pipeline/rule-guards.mjs';

const castingLock = {
  version: 1,
  cast: {
    hero: { asset: 'eval/hero', assetName: 'Minh', posePalette: { 站立: 'đứng', 双手抱胸: 'khoanh tay' }, facePalette: { 认真: 'nghiêm' } },
    rival: { asset: 'eval/rival', assetName: 'Phong', posePalette: { 站立: 'đứng' }, facePalette: { 严肃: 'nghiêm nghị' } },
    ally: { asset: 'eval/ally', assetName: 'Đồng đội', posePalette: { 站立: 'đứng' }, facePalette: { 认真: 'nghiêm' } },
  },
  locations: { street: { asset: 'eval/street', assetName: 'Đường phố ban ngày' } },
  props: {
    table: { asset: 'eval/table', assetName: 'Bàn gỗ' },
    amulet: { asset: 'eval/amulet', assetName: 'Bùa hộ mệnh' },
  },
};

const storyBeats = {
  episode: 'ep14',
  scenes: [{
    id: 'S01',
    beats: [
      { id: 'b1', quote: 'Minh bước ra phố.' },
      { id: 'b2', quote: '"Đi đâu?" Minh hỏi.' },
    ],
  }],
};

const timingLock = { version: 1, fps: 30, padFrames: 10, beats: { b1: { frames: 120 }, b2: { frames: 120 } }, scenes: {} };
const registry = { characters: {}, locations: {}, props: {}, translations: {} };

test('DSL v2 lowers motion chain (with stop), path, attach.prop, 2-point attach, depth, and layout', () => {
  const dir = {
    version: 1,
    scene: 'S01',
    stage: {
      location: 'street',
      placement: 'depth',
      layout: 'solve',
      blocking: {
        hero: { at: 'left', depth: 'near' },
        rival: { at: 'center-right', depth: 'mid' },
        ally: { at: 'far-right', depth: 'far', stageDepth: 0.9 },
      },
      props: {
        table: { at: 'center', z: 520 },
        amulet: { prop: 'amulet', height: 110, attach: { prop: 'table', point: 'top' } },
      },
    },
    beats: [
      {
        ref: 'b1',
        cuts: [
          {
            _intent: 'Chuỗi motion và path chiều sâu',
            ratio: 0.5,
            shot: 'wide',
            act: {
              hero: { motion: [{ type: 'walk-in-left', frames: 24, toX: 700 }, { type: 'stop', frames: 8 }, { type: 'nod', at: 32 }] },
              ally: { path: [{ x: 1600, depth: 0.9, at: 0 }, { x: 1500, depth: 0.6, at: 20 }] },
            },
          },
          {
            _intent: 'Đẩy cận di chuyển chiều sâu và cầm 2 điểm',
            ratio: 0.5,
            shot: 'medium',
            move: { rival: { to: 'right', toDepth: 0.8, frames: 20 } },
            leaveProps: ['amulet'],
            props: [{ id: 'amulet2', prop: 'amulet', height: 110, attach: { who: 'hero', points: ['head', 'chest'], grips: [0.1, 0.9] } }],
          },
        ],
      },
      {
        ref: 'b2',
        cuts: [{ _intent: 'Khép nhịp toàn cảnh giữ bố cục', ratio: 1, shot: 'close', on: 'hero' }],
      },
    ],
  };

  const schema = directorOutputSchema({ sceneId: 'S01', storyBeats, castingLock });
  assert.deepEqual(validateAgainstSchema(dir, schema), []);

  const composed = composePlan({ direction: dir, storyBeats, castingLock, timingLock, paths: { timingLock: 't.json' }, config: {} });
  assert.deepEqual(composed.errors, []);
  assert.deepEqual(composed.plan.stage, { placement: 'depth', layout: 'solve' });
  assert.equal(composed.layoutMode, undefined);
  assert.doesNotThrow(() => validatePlan({
    ...composed.plan,
    timing: { mode: 'draft', fps: 30 },
    beats: composed.plan.beats.map(b => ({ ...b, frames: 120 })),
  }));

  const cut0 = composed.plan.beats[0].cuts[0];
  assert.equal(cut0.props.length, 2);
  assert.equal(cut0.props[1].attach.prop, 'table');
  const hero0 = cut0.actors.find(a => a.who === 'hero');
  assert.ok(Array.isArray(hero0.motion) && hero0.motion[1].type === 'stop');
  const ally0 = cut0.actors.find(a => a.who === 'ally');
  assert.equal(ally0.stageDepth, 0.9);
  assert.equal(ally0.path[1].depth, 0.6);

  const cut1 = composed.plan.beats[0].cuts[1];
  const rival1 = cut1.actors.find(a => a.who === 'rival');
  assert.equal(rival1.motion.toDepth, 0.8);
  assert.equal(cut1.props[0].attach.points[1], 'chest');
});

test('DSL v2 rejects invalid motion chain, path, attach, depth, and layout with Vietnamese messages naming beat/actor/field', () => {
  const runBad = direction => expandStagedDirection(direction, { castingLock, storyBeats, sceneId: 'S01', registry }).errors.join('\n');

  assert.match(runBad({
    stage: { location: 'street', blocking: { hero: 'left' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'abcdefghi', act: { hero: { motion: [{ type: 'walk-in-left', frames: 20 }, { type: 'nod', at: 5 }] } } }] }],
  }), /beat b1\[0\]\.act\.hero\.motion\[1\].*chồng/);

  assert.match(runBad({
    stage: { location: 'street', blocking: { hero: 'left' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'abcdefghi', act: { hero: { motion: [{ type: 'walk-in-left', toDepth: 0.5 }] } } }] }],
  }), /beat b1\[0\]\.act\.hero\.motion\[0\]\.toDepth/);

  assert.match(runBad({
    stage: { location: 'street', blocking: { hero: 'left' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'abcdefghi', act: { hero: { path: [{ x: 560, y: 960, at: 0 }] } } }] }],
  }), /beat b1\[0\]\.act\.hero\.path.*2 điểm/);

  assert.match(runBad({
    stage: { location: 'street', blocking: { hero: 'left' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'abcdefghi', act: { hero: { motion: 'nod', path: [{ x: 560, y: 960, at: 0 }, { x: 600, y: 960, at: 10 }] } } }] }],
  }), /không dùng đồng thời motion và path/);

  assert.match(runBad({
    stage: { location: 'street', blocking: { hero: 'left' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'abcdefghi', props: [{ id: 'a1', prop: 'amulet', attach: { prop: 'missing', point: 'top' } }] }] }],
  }), /beat b1\[0\]\.props\[0\]\.attach\.prop.*missing/);

  assert.match(runBad({
    stage: { location: 'street', blocking: { hero: 'left' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'abcdefghi', props: [{ id: 'a1', prop: 'amulet', attach: { who: 'hero', points: ['hand', 'hand'] } }] }] }],
  }), /beat b1\[0\]\.props\[0\]\.attach\.points/);

  assert.match(runBad({
    stage: { location: 'street', blocking: { hero: { at: 'left', stageDepth: 0.2 } } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'abcdefghi' }] }],
  }), /stage\.blocking\.hero\.stageDepth.*placement="depth"/);

  assert.match(runBad({
    stage: { location: 'street', placement: 'wide-only', layout: 'auto', blocking: { hero: 'left' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'abcdefghi' }] }],
  }), /stage\.placement[\s\S]*stage\.layout/);

  const badFlags = validateStageFlags({ layout: 'bad' });
  assert.match(badFlags.errors[0], /stage\.layout/);
});

test('Shot recipes opt-in with.staging="depth" sets near/mid/far for >=3 cast and keeps legacy recipes untouched', () => {
  const legacyDir = {
    version: 1, scene: 'S01', location: 'street', persistStage: true, cast: ['hero', 'rival', 'ally'],
    beats: [{ ref: 'b2', recipe: 'two_shot_talk', with: { speaker: 'hero', listener: 'rival', others: ['ally'], emotion: 'calm' } }],
  };
  const legacy = expandRecipes(legacyDir, { castingLock, storyBeats });
  assert.deepEqual(legacy.errors, []);
  assert.equal(legacy.direction.stage, undefined);
  assert.ok(legacy.direction.beats[0].cuts[0].actors.every(a => a.depth === undefined));

  const depthDir = {
    version: 1, scene: 'S01', location: 'street', persistStage: true, cast: ['hero', 'rival', 'ally'],
    beats: [{ ref: 'b2', recipe: 'two_shot_talk', with: { speaker: 'hero', listener: 'rival', others: ['ally'], emotion: 'calm', staging: 'depth' } }],
  };
  const depth = expandRecipes(depthDir, { castingLock, storyBeats });
  assert.deepEqual(depth.errors, []);
  assert.deepEqual(depth.direction.stage, { placement: 'depth' });
  const actors = depth.direction.beats[0].cuts[0].actors;
  assert.equal(actors.find(a => a.who === 'hero').depth, 'near');
  assert.equal(actors.find(a => a.who === 'rival').depth, 'mid');
  assert.equal(actors.find(a => a.who === 'ally').depth, 'far');

  const bad = expandRecipes({
    ...legacyDir,
    beats: [{ ref: 'b2', recipe: 'two_shot_talk', with: { speaker: 'hero', listener: 'rival', staging: 'grid' } }],
  }, { castingLock, storyBeats });
  assert.match(bad.errors[0], /with\.staging chỉ nhận "depth"/);
  assert.match(renderRecipeMenu(), /"staging"\?:"depth"/);
});

test('Agent output schema limits and brief token budget stays well under +30%', () => {
  const schema = directorOutputSchema({ sceneId: 'S01', storyBeats, castingLock });
  assert.ok(JSON.stringify(schema).length < 60000);
  const badSchemaRes = validateAgainstSchema({
    version: 1, scene: 'S01',
    stage: { location: 'street', layout: 'wrong', blocking: { hero: 'left' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'Đủ tám ký tự' }] }, { ref: 'b2', cuts: [{ _intent: 'Đủ tám ký tự' }] }],
  }, schema);
  assert.ok(badSchemaRes.length > 0);

  const guideWithRecipes = renderDirectorGuide({ includeRecipes: true }).join('\n');
  const guideOnly = renderDirectorGuide({ includeRecipes: false }).join('\n');
  const tokensWith = estimateTokens(guideWithRecipes);
  const tokensOnly = estimateTokens(guideOnly);
  assert.ok(!/S0\d/.test(guideWithRecipes));
  // Baselines measured before Luot 14: 2658 (includeRecipes: true) and 2130 (includeRecipes: false)
  assert.ok(tokensWith <= Math.floor(2658 * 1.3), `tokens with recipes ${tokensWith} <= 3455`);
  assert.ok(tokensOnly <= Math.floor(2130 * 1.3), `tokens without recipes ${tokensOnly} <= 2769`);
});

test('compilePlan natively runs Layout Solver when plan.stage.layout="solve" (without CLI)', async () => {
  const basePlan = {
    version: 2,
    id: 'test-layout-solve-native',
    location: { asset: 'eval/street' },
    captions: { style: 'classic' },
    persistStage: true,
    flatCamera: true,
    lockedStage: true,
    cast: {
      hero: { asset: 'eval/hero', faceStyle: 'detailed' },
      rival: { asset: 'eval/rival', faceStyle: 'detailed' },
    },
    beats: [
      {
        id: 'b1',
        quote: 'Minh nói: "Cảnh báo!"',
        frames: 90,
        cuts: [
          {
            ratio: 0.5,
            shot: 'wide',
            camera: 'drift',
            speech: { who: 'hero', text: 'Cảnh báo!' },
            popText: { text: 'CẢNH BÁO', color: 'gold', at: 'top-left' },
            actors: [
              { who: 'hero', pose: '站立', face: '认真', at: 'left' },
              { who: 'rival', pose: '站立', face: '严肃', at: 'right' },
            ],
          },
          {
            ratio: 0.5,
            shot: 'medium',
            camera: 'push-in',
            sfxText: { text: 'RẦM', style: 'impact', at: 'top-right', start: 2 },
            actors: [
              { who: 'hero', pose: '站立', face: '认真', at: 'keep' },
              { who: 'rival', pose: '站立', face: '严肃', at: 'keep' },
            ],
          },
        ],
      },
    ],
  };

  assert.doesNotThrow(() => validatePlan({ ...basePlan, stage: { layout: 'solve' } }));
  assert.throws(() => validatePlan({ ...basePlan, stage: {} }), /stage\.placement/);
  assert.throws(() => validatePlan({ ...basePlan, stage: { layout: 'auto' } }), /stage\.layout/);

  const resolved = resolvePlan(basePlan, EVAL_CATALOG);
  const selections = await EVAL_PREPARE_SELECTIONS(resolved.requests);

  const compiledOff = compilePlan(basePlan, resolved, selections, { timingMode: 'draft' });
  const compiledOffWithIR = compilePlan(basePlan, resolved, selections, { timingMode: 'draft', includeStageIR: true });
  const expected = applyLayoutToCompiled(compiledOffWithIR).compiled;

  const planOn = { ...basePlan, stage: { layout: 'solve' } };
  const compiledOn = compilePlan(planOn, resolved, selections, { timingMode: 'draft' });
  const compiledOnWithIR = compilePlan(planOn, resolved, selections, { timingMode: 'draft', includeStageIR: true });

  assert.equal(compiledOn.stageIR, undefined);
  assert.ok(compiledOnWithIR.stageIR);

  const offPop = compiledOff.source.effects.find(e => e.kind === 'popText');
  const offSfx = compiledOff.source.effects.find(e => e.kind === 'sfxText');
  assert.equal(offPop.x, undefined);
  assert.equal(offSfx.x, undefined);

  const onPop = compiledOn.source.effects.find(e => e.kind === 'popText');
  const onSfx = compiledOn.source.effects.find(e => e.kind === 'sfxText');
  const expPop = expected.source.effects.find(e => e.kind === 'popText');
  const expSfx = expected.source.effects.find(e => e.kind === 'sfxText');
  assert.ok(Number.isFinite(onPop.x) && Number.isFinite(onPop.y));
  assert.ok(Number.isFinite(onSfx.x) && Number.isFinite(onSfx.y));
  assert.deepEqual([onPop.x, onPop.y], [expPop.x, expPop.y]);
  assert.deepEqual([onSfx.x, onSfx.y], [expSfx.x, expSfx.y]);
  assert.deepEqual(compiledOn.source.panels, expected.source.panels);
  assert.deepEqual(compiledOnWithIR.stageIR.cuts[0].bubbles, expected.stageIR.cuts[0].bubbles);
});

test('DSL v2 accepts ratio="auto", prevents cascading toX errors on invalid motion type, and allows valid C3 depth shifts', () => {
  const autoRes = expandStagedDirection({
    stage: { location: 'street', blocking: { hero: 'left' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'Thử nghiệm ratio auto trên DSL', ratio: 'auto' }] }],
  }, { castingLock, storyBeats, sceneId: 'S01', registry });
  assert.deepEqual(autoRes.errors, []);

  const badRatio = expandStagedDirection({
    stage: { location: 'street', blocking: { hero: 'left' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'Thử nghiệm ratio sai', ratio: 'fast' }] }],
  }, { castingLock, storyBeats, sceneId: 'S01', registry });
  assert.match(badRatio.errors.join('\n'), /beat b1\[0\]\.ratio/);

  // B1: Invalid motion type must NOT emit spurious cascading toX error
  const badScalar = expandStagedDirection({
    stage: { location: 'street', blocking: { hero: 'left' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'Thử nghiệm lỗi kéo theo toX', act: { hero: { motion: { type: 'teleport', toX: 800 } } } }] }],
  }, { castingLock, storyBeats, sceneId: 'S01', registry });
  assert.equal(badScalar.errors.length, 1);
  assert.match(badScalar.errors[0], /\.type/);
  assert.doesNotMatch(badScalar.errors[0], /\.toX/);

  const badChain = expandStagedDirection({
    stage: { location: 'street', blocking: { hero: 'left' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'Thử nghiệm lỗi kéo theo chain', act: { hero: { motion: [{ type: 'teleport', toX: 800 }] } } }] }],
  }, { castingLock, storyBeats, sceneId: 'S01', registry });
  assert.equal(badChain.errors.length, 1);
  assert.match(badChain.errors[0], /\.type/);

  // Valid non-walk type with toX STILL reports toX
  const badToX = expandStagedDirection({
    stage: { location: 'street', blocking: { hero: 'left' } },
    beats: [{ ref: 'b1', cuts: [{ _intent: 'Thử nghiệm nod kèm toX', act: { hero: { motion: { type: 'nod', toX: 800 } } } }] }],
  }, { castingLock, storyBeats, sceneId: 'S01', registry });
  assert.match(badToX.errors.join('\n'), /\.toX/);

  // B2: Rule C3 in depth mode allows depth shifts with move/toDepth or across different beats, blocks unmotivated same-beat jumps and all non-depth jumps
  const depthPlan = { location: { asset: 'eval/street' }, persistStage: true, lockedStage: true, stage: { placement: 'depth' }, beats: [] };
  const crossBeat = [
    { beat: { id: 'b1' }, cut: { shot: 'wide', camera: 'off', actors: [{ who: 'hero', at: 'left', depth: 'near' }] }, label: 'b1' },
    { beat: { id: 'b2' }, cut: { shot: 'medium', camera: 'off', actors: [{ who: 'hero', at: 'left', depth: 'far' }] }, label: 'b2' },
  ];
  assert.ok(!ruleChecks(depthPlan, crossBeat).warnings.some(w => w.includes('[C3]')));

  const moveSameBeat = [
    { beat: { id: 'b1' }, cut: { shot: 'wide', camera: 'off', actors: [{ who: 'hero', at: 'left', depth: 'near', motion: { type: 'walk-in-right', toX: 900, toDepth: 0.8 } }] }, label: 'b1.1' },
    { beat: { id: 'b1' }, cut: { shot: 'medium', camera: 'off', actors: [{ who: 'hero', at: 'keep', depth: 'far' }] }, label: 'b1.2' },
  ];
  assert.ok(!ruleChecks(depthPlan, moveSameBeat).warnings.some(w => w.includes('[C3]')));

  const jumpSameBeat = [
    { beat: { id: 'b1' }, cut: { shot: 'wide', camera: 'off', actors: [{ who: 'hero', at: 'left', depth: 'near' }] }, label: 'b1.1' },
    { beat: { id: 'b1' }, cut: { shot: 'medium', camera: 'off', actors: [{ who: 'hero', at: 'keep', depth: 'far' }] }, label: 'b1.2' },
  ];
  assert.ok(ruleChecks(depthPlan, jumpSameBeat).warnings.some(w => w.includes('[C3]')));

  const nonDepthPlan = { location: { asset: 'eval/street' }, persistStage: true, lockedStage: true, beats: [] };
  assert.ok(ruleChecks(nonDepthPlan, crossBeat).warnings.some(w => w.includes('[C3]')));
});
