// Anti-drift tests for the director's stage DSL: one spec (pipeline/dsl-spec.mjs), and every place that teaches or
// checks the DSL — schema, brief sample, guide, repair rules, repair hint, auto-fix, compiler — must agree with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACT_FIELDS, ACTOR_FIELDS_WITHOUT_DSL, DSL_BEAT_KEYS, DSL_CUT_KEYS, DSL_FORBIDDEN_FIELDS, DSL_RECIPE_BEAT_KEYS, DSL_SCENE_FIELDS,
  FORBIDDEN_FIELD_MARK, RECIPE_KEYS, RECIPE_LEVEL_RULE, RECIPE_MISPLACED_MARK, actorFieldInDsl, dslCutExample, dslSampleDirection,
} from '../pipeline/dsl-spec.mjs';
import { ACTOR_KEYS } from '../scene-compiler/validate.mjs';
import { isDslStage } from '../pipeline/direction-dsl.mjs';
import { composePlan, renderBrief, renderDirectorGuide } from '../pipeline/stage4-direct.mjs';
import { renderRecipeMenu } from '../pipeline/shot-recipes.mjs';
import { compactSchema, directorOutputSchema, directorPatchSchema, schemaForm, validateAgainstSchema } from '../agent-runtime/output-schemas.mjs';
import { LEGACY_REPAIR_RULES, REPAIR_RULES, actorPositionTrack, buildDirectorRepairPrompt, directorSchemaFor, DIRECTOR_SYSTEM_PROMPT } from '../agent-runtime/providers.mjs';
import { dslFieldLists, dslStructureHint, isStructureError } from '../agent-runtime/dsl-repair-hint.mjs';
import { autoFixDirection } from '../agent-runtime/auto-fix.mjs';

const castingLock = {
  version: 1,
  cast: {
    hero: { asset: 'eval/hero', assetName: 'Minh', posePalette: { 站立: 'đứng', 双手抱胸: 'khoanh tay' }, facePalette: { 认真: 'nghiêm', 微笑: 'cười' } },
    rival: { asset: 'eval/rival', assetName: 'Phong', posePalette: { 站立: 'đứng' }, facePalette: { 严肃: 'nghiêm nghị' } },
    masked: { asset: 'eval/masked', assetName: 'Kẻ đeo mặt nạ', omitFace: true, posePalette: { 站立: 'đứng' } },
  },
  locations: { street: { asset: 'eval/street', assetName: 'Đường phố ban ngày' } },
  props: { table: { asset: 'eval/table', assetName: 'Bàn gỗ' } },
};
const storyBeats = {
  episode: 'ep14',
  scenes: [
    { id: 'S01', beats: [{ id: 'b1', quote: 'Minh gặp Phong ngoài phố.' }, { id: 'b2', quote: 'Phong nhìn Minh, im lặng.' }] },
    { id: 'S02', beats: [{ id: 'b1', quote: 'Kẻ đeo mặt nạ đứng chờ Minh.' }] },
  ],
};
const timingLock = { version: 1, fps: 30, padFrames: 10, beats: { b1: { frames: 120, durationSec: 4, audioFrames: 110 }, b2: { frames: 120, durationSec: 4, audioFrames: 110 } }, scenes: {} };
const registry = { characters: {}, locations: {}, props: {}, translations: {} };
const compose = direction => composePlan({ direction, storyBeats, castingLock, timingLock, paths: { timingLock: 't.json' }, config: {} });
const schemaFor = sceneId => directorOutputSchema({ sceneId, storyBeats, castingLock });
const keys = node => Object.keys(node?.properties ?? {}).sort();
const sorted = list => [...new Set(list)].sort();

const brief = (sceneId, extra = {}) => renderBrief({ sceneId, episode: 'ep14', series: 'demo', storyBeats, castingLock, timingLock, registry, direction: null, seriesBible: null, ...extra });
const sampleOf = md => JSON.parse(/## 4\. Mẫu `scenes\/[\w-]+\.json`\n\n```json\n([\s\S]*?)\n```/.exec(md)[1]);

const staged = () => ({
  version: 1, scene: 'S01',
  stage: { location: 'street', blocking: { hero: 'left', rival: 'right' } },
  beats: [
    { ref: 'b1', cuts: [{ _intent: 'Toàn cảnh hai người gặp nhau', ratio: 1, shot: 'wide', on: ['hero', 'rival'], act: { hero: { pose: '站立', face: '认真', faceTo: 'rival' }, rival: { pose: '站立', faceTo: 'hero' } } }] },
    { ref: 'b2', cuts: [{ _intent: 'Cận Phong im lặng nhìn Minh', ratio: 1, shot: 'close', on: 'rival' }] },
  ],
});

test('the brief sample is the stage DSL: it passes the schema the model gets and compiles with no error', () => {
  for (const sceneId of ['S01', 'S02']) {
    const md = brief(sceneId);
    const sample = sampleOf(md);
    assert.ok(isDslStage(sample), `${sceneId}: sample is staged`);
    assert.deepEqual(validateAgainstSchema(sample, schemaFor(sceneId)), [], `${sceneId}: sample passes the DSL schema`);
    const { errors } = compose(sample);
    assert.deepEqual(errors, [], `${sceneId}: sample compiles`);
    // the model copies samples: nothing of the actors[] form in it
    assert.doesNotMatch(JSON.stringify(sample), /"actors"|"cast"|"persistStage"|"lockedStage"|"flatCamera"|"faceSteps"|"speaking"|"location":"street","persist/);
  }
});

test('the brief never teaches the actors[] form: guide, hard limits and the previous-scene example', () => {
  for (const includeRecipes of [false, true]) {
    // the one line that names the forbidden fields (to say what to write instead) is the only place they appear
    const md = brief('S01', { includeRecipes }).split('\n').filter(l => !l.startsWith('- KHÔNG viết `actors`')).join('\n');
    assert.doesNotMatch(md, /actors: \[\]|actors:\[|actor\.speaking|`leave`|focusProp` trên|`solo` cho|faceSteps`/);
    const guide = renderDirectorGuide({ includeRecipes }).join('\n');
    assert.ok(guide.includes('act: {alias:'), 'guide carries the act line of the spec');
    for (const f of DSL_FORBIDDEN_FIELDS) assert.ok(guide.includes(`\`${f}\``), `guide names ${f} as forbidden`);
  }
  // a guard-passing actors[] scene before this one is not shown as the "correct example"; a staged one is
  const legacyPrev = { scene: 'S00', stage: null, cast: ['hero'], beat: { ref: 'b9', cuts: [{ _intent: 'Cảnh cũ kiểu actors', actors: [{ who: 'hero', at: 'left' }] }] } };
  assert.doesNotMatch(brief('S01', { previousExample: legacyPrev }), /Ví dụ ĐÚNG CHUẨN/);
  const dslPrev = { scene: 'S00', stage: { location: 'street', blocking: { hero: 'left' } }, cast: ['hero'], beat: staged().beats[0] };
  const md = brief('S01', { previousExample: dslPrev });
  assert.match(md, /Ví dụ ĐÚNG CHUẨN/);
  assert.doesNotMatch(md, /"actors"/);
});

test('the DSL schema is generated from the spec: same fields per level, forbidden fields absent, one way per beat', () => {
  const schema = schemaFor('S01');
  assert.equal(schemaForm(schema), 'dsl');
  assert.deepEqual(keys(schema), sorted(DSL_SCENE_FIELDS));
  const [cutsBeat, recipeBeat] = schema.properties.beats.items.anyOf;
  assert.deepEqual(keys(cutsBeat), sorted(DSL_BEAT_KEYS));
  assert.deepEqual(keys(recipeBeat), sorted(DSL_RECIPE_BEAT_KEYS));
  assert.equal(keys(cutsBeat).some(k => RECIPE_KEYS.includes(k)), false, 'a beat with cuts has no recipe keys');
  assert.equal(keys(recipeBeat).includes('cuts'), false, 'a recipe beat has no cuts');
  const cut = cutsBeat.properties.cuts.items;
  assert.deepEqual(keys(cut), sorted(DSL_CUT_KEYS));
  for (const f of DSL_FORBIDDEN_FIELDS) {
    assert.equal(keys(cut).includes(f), false, `cut has no ${f}`);
    assert.equal(keys(cutsBeat).includes(f), false, `beat has no ${f}`);
  }
  const act = cut.properties.act.properties.hero.anyOf.find(b => b.type === 'object');
  assert.deepEqual(keys(act), sorted(ACT_FIELDS));
  // the repair hint lists the same fields the schema allows
  assert.deepEqual(sorted(dslFieldLists(true).cut), sorted(DSL_CUT_KEYS));
  assert.deepEqual(sorted(dslFieldLists(true).beat), sorted(DSL_BEAT_KEYS));
  assert.deepEqual(dslFieldLists(true).act, [...ACT_FIELDS]);

  assert.deepEqual(validateAgainstSchema(staged(), schema), []);
  const mixed = staged();
  mixed.beats[0].cuts[0].actors = [{ who: 'hero', at: 'left' }];
  assert.match(validateAgainstSchema(mixed, schema).map(e => `${e.path} ${e.message}`).join('\n'), /cuts\[0\]\.actors trường không có/);
  const both = staged();
  Object.assign(both.beats[1], { recipe: 'reaction_shock', with: { reactor: 'rival' } });
  assert.ok(validateAgainstSchema(both, schema).length, 'a beat with both cuts and a recipe is rejected');
  const recipeOnly = staged();
  recipeOnly.beats[1] = { ref: 'b2', recipe: 'reaction_shock', with: { speaker: 'hero', reactor: 'rival' } };
  assert.deepEqual(validateAgainstSchema(recipeOnly, schema), []);
  // the older form keeps its own schema, which has no DSL fields
  const legacy = directorOutputSchema({ sceneId: 'S01', storyBeats, castingLock, form: 'legacy' });
  assert.equal(schemaForm(legacy), 'legacy');
  assert.equal(keys(legacy.properties.beats.items.properties.cuts.items).includes('act'), false);
  assert.throws(() => directorOutputSchema({ sceneId: 'S01', storyBeats, castingLock, form: 'mixed' }));
});

test('the patch schema allows what the repair hint tells the model to send', () => {
  const patch = directorPatchSchema(schemaFor('S01'));
  assert.deepEqual(validateAgainstSchema({ patches: [{ ref: 'b1', cutIndex: 0, set: { act: { hero: { face: '微笑' } }, move: { hero: 'center' } } }] }, patch), []);
  // the hint: switching a recipe beat to written cuts sets "cuts"; missing beats come back as the whole sceneSet.beats
  assert.deepEqual(validateAgainstSchema({ patches: [{ ref: 'b2', set: { cuts: staged().beats[1].cuts }, remove: ['recipe', 'with'] }] }, patch), []);
  assert.deepEqual(validateAgainstSchema({ sceneSet: { beats: staged().beats }, patches: [] }, patch), []);
  assert.deepEqual(validateAgainstSchema({ sceneSet: { stage: { location: 'street', blocking: { hero: 'center' } } }, patches: [] }, patch), []);
  assert.ok(validateAgainstSchema({ patches: [{ ref: 'b1', cutIndex: 0, set: { actors: [{ who: 'hero' }] } }] }, patch).length, 'actors is not a DSL cut field');
  // the smallest provider copy keeps both ways of writing a beat
  const l3beat = compactSchema(schemaFor('S01'), 3).properties.beats.items;
  for (const k of ['cuts', 'recipe', 'with']) assert.ok(keys(l3beat).includes(k), `level 3 keeps ${k}`);
});

test('repair rules, position track and response schema follow the form of the file being repaired', () => {
  assert.doesNotMatch(REPAIR_RULES, /actors\[\]\.at|CẢ mảng actors/);
  assert.match(REPAIR_RULES, /stage\.blocking/);
  assert.match(LEGACY_REPAIR_RULES, /CẢ mảng actors/);
  assert.doesNotMatch(DIRECTOR_SYSTEM_PROMPT, /persistStage:true/);
  const dsl = staged();
  dsl.beats[1].cuts[0].move = { rival: 'center' };
  assert.deepEqual(actorPositionTrack(dsl), { hero: 'stage=left', rival: 'stage=right → b2[0]=move center' });
  const legacy = { version: 1, scene: 'S01', location: 'street', cast: ['hero'], beats: [{ ref: 'b1', cuts: [{ _intent: 'x', actors: [{ who: 'hero', at: 'left' }] }] }] };
  assert.match(buildDirectorRepairPrompt({ currentDirection: dsl, guardErrors: ['x'] }), /sceneSet\.stage\.blocking/);
  assert.match(buildDirectorRepairPrompt({ currentDirection: legacy, guardErrors: ['x'] }), /CẢ mảng actors/);
  const outputSchema = schemaFor('S01');
  assert.ok(directorSchemaFor({ outputSchema, currentDirection: dsl }, true).properties.patches, 'DSL file: DSL patch schema');
  assert.equal(directorSchemaFor({ outputSchema, currentDirection: legacy }, true), null, 'actors[] file: no DSL patch schema that forbids its own fields');
  assert.equal(directorSchemaFor({ outputSchema }, false), outputSchema);
});

test('the repair hint shows a cut that compiles, and its wording comes from the spec', () => {
  const cut = { ...dslCutExample({ a: 'hero', b: 'rival', poseA: '站立', faceA: '认真' }), ratio: 1 };
  const dir = staged();
  dir.beats[0].cuts = [cut];
  assert.deepEqual(validateAgainstSchema(dir, schemaFor('S01')), []);
  assert.deepEqual(compose(dir).errors, []);
  const misplaced = staged();
  misplaced.beats[1].cuts[0].recipe = 'reaction_shock';
  const errors = compose(misplaced).errors;
  const recipeError = errors.find(e => String(e).includes(RECIPE_MISPLACED_MARK));
  assert.ok(recipeError, errors.join('\n'));
  assert.ok(isStructureError(recipeError));
  const hint = dslStructureHint([recipeError], misplaced);
  assert.ok(hint.includes(RECIPE_LEVEL_RULE));
  assert.ok(hint.includes(JSON.stringify(dslCutExample({ a: 'hero', b: 'rival' }))));
  assert.doesNotMatch(hint, /set CẢ mảng actors/);
  assert.ok(renderRecipeMenu().includes(RECIPE_LEVEL_RULE));
});

test('every actor field of the older form has one place in the DSL (or none, said once)', () => {
  for (const f of ACT_FIELDS) assert.ok(ACTOR_KEYS.includes(f), `act field ${f} is a plan actor field`);
  for (const f of ACTOR_KEYS) assert.ok(['act', 'key', 'blocking', null].includes(actorFieldInDsl(f)), f);
  assert.ok(ACTOR_FIELDS_WITHOUT_DSL.includes('speaking') && ACTOR_FIELDS_WITHOUT_DSL.includes('faceSteps'));
  assert.equal(ACTOR_FIELDS_WITHOUT_DSL.some(f => ACT_FIELDS.includes(f)), false);
});

test('auto-fix rewrites actors[] in a staged cut into act without the fields act does not have', () => {
  const dir = staged();
  dir.beats[1].cuts[0].actors = [
    { who: 'rival', pose: '站立', face: '严肃', at: 'right', speaking: true, faceSteps: [{ atRatio: 0.5, face: '严肃' }], flip: true },
    { who: 'hero', at: 'left', faceTo: 'rival' },
  ];
  const before = compose(dir).errors;
  assert.ok(before.some(e => String(e).includes(FORBIDDEN_FIELD_MARK)), before.join('\n'));
  const { direction, fixed } = autoFixDirection(dir, before);
  assert.deepEqual(direction.beats[1].cuts[0].act, { rival: { pose: '站立', face: '严肃' }, hero: { faceTo: 'rival' } });
  assert.deepEqual(fixed, [{ ref: 'b2', cutIndex: 0, who: '*actors→act', dropped: ['speaking', 'faceSteps', 'flip'] }]);
  const after = compose(direction).errors;
  assert.deepEqual(after, [], 'no "trường lạ trong act" after the fix');
  assert.deepEqual(validateAgainstSchema(direction, schemaFor('S01')), []);
});

test('the deterministic sample builder works for one person and for two beats', () => {
  const one = dslSampleDirection({ sceneId: 'S02', location: 'street', beatIds: ['b1'], cast: [{ who: 'hero', pose: '站立', face: '认真', faces: ['认真', '微笑'] }] });
  assert.equal(one.beats.length, 1);
  assert.equal(one.beats[0].cuts.length, 2);
  assert.deepEqual(compose({ ...one, scene: 'S02' }).errors, []);
  // omitFace: no face for a masked character, in any cut of the sample
  const masked = dslSampleDirection({ sceneId: 'S02', location: 'street', beatIds: ['b1'], cast: [{ who: 'masked', pose: '站立', omitFace: true }, { who: 'hero', pose: '站立', face: '认真' }] });
  assert.doesNotMatch(JSON.stringify(masked.beats[0].cuts.map(c => c.act?.masked ?? {})), /face"/);
  assert.deepEqual(compose({ ...masked, scene: 'S02' }).errors, []);
});
