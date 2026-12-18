import assert from 'node:assert/strict';
import test from 'node:test';
import { buildScene, compilePlan, validatePlanAll } from '../scene-plan.mjs';
import { CUT_PASSES, validatePassOrder } from '../scene-compiler/passes.mjs';
import { createCutCache } from '../scene-compiler/incremental.mjs';
import { migrateScenePlan } from '../scene-compiler/migrations.mjs';
import { validateStageIR } from '../scene-compiler/stage-ir.mjs';

const original = {
  version: 1, id: 'pass-fixture', location: { asset: 'set' }, cast: { hero: { asset: 'actor' } },
  lockedStage: true, persistStage: true, stageContinuity: true,
  beats: [
    { id: 'b1', quote: 'A', frames: 32, actors: [{ who: 'hero', pose: 'stand', at: 560, motion: { type: 'dash-right', distance: 120 } }] },
    { id: 'b2', quote: 'B', frames: 32, actors: [], camera: 'push-in' },
    { id: 'b3', quote: 'C', frames: 32, actors: [] },
  ],
};

function asset(type, width, height) {
  return { name: type, type, width, height, parts: [{ src: `library-assets/${'a'.repeat(64)}.png`, left: 0, top: 0, width, height }] };
}
const selections = { bg: asset('backgrounds', 1920, 1080), pose: asset('characters', 400, 750) };
const resolved = { location: 'set', uses: [{ beat: 0, who: 'hero', asset: 'actor', pose: 'stand', key: 'pose' }] };
const compile = (plan, options = {}) => compilePlan(plan, resolved, selections, { registry: {}, includeStageIR: true, ...options });

test('Pass dependencies reject Camera ahead of Staging at registration', () => {
  assert.doesNotThrow(() => validatePassOrder(CUT_PASSES));
  const [prepare, staging, camera, ...rest] = CUT_PASSES;
  assert.throws(() => validatePassOrder([prepare, camera, staging, ...rest]), /camera reads .* before it is written/);
});

test('Camera diagnostics match the final Stage IR for every cut', () => {
  const { stageIR } = compile(original);
  const inspection = compile(original, { passOptions: { dumpAfter: 'camera', timePasses: true } });
  assert.deepEqual(Object.keys(inspection), ['passReport']);
  assert.deepEqual(inspection.passReport.cuts.map(cut => cut.cut), ['b1.1', 'b2.1', 'b3.1']);
  for (const [index, cut] of inspection.passReport.cuts.entries()) {
    const { a, b, midKeys } = cut.context.camSpan;
    assert.deepEqual({ a, b, midKeys }, stageIR.cuts[index].camera);
    assert.deepEqual(Object.keys(cut.passes), CUT_PASSES.map(pass => pass.name));
    assert.ok(Object.values(cut.passes).every(ms => Number.isFinite(ms) && ms >= 0));
  }
  assert.throws(() => compile(original, { passOptions: { dumpAfter: 'unknown' } }), /tùy chọn kiểm tra pass/);
  assert.throws(() => compile(original, { passOptions: { onlyCut: 'b2.2' } }), /không tìm thấy cut/);
});

test('Inspecting one cut preserves stage continuity and skips the later cut passes', () => {
  const cutCache = createCutCache();
  const full = compile(original, { cutCache });
  const plan = structuredClone(original);
  plan.beats[2].focusProp = 'missing';
  assert.throws(() => compile(plan), /không có trong cut/);
  const { passReport } = compile(plan, { cutCache, passOptions: { onlyCut: 'b2.1' } });
  assert.equal(passReport.cuts.length, 1);
  const [cut] = passReport.cuts;
  assert.equal(cut.cut, 'b2.1');
  assert.equal(cut.context.stageIR.actors[0].x, 680);
  assert.deepEqual(cut.context.stageIR.camera, full.stageIR.cuts[1].camera);
});

test('Single-cut inspection resolves timing and assets only up to that cut', async () => {
  const narration = [];
  const { passReport } = await buildScene({
    version: 2, id: 'inspection-prefix', location: { asset: 'set' }, cast: { later: { asset: 'unknown-character' } },
    timing: { mode: 'auto-tts' },
    beats: [
      { id: 'b1', quote: 'first', cuts: [{ ratio: 1 }, { ratio: 1, props: [{ prop: 'unknown-prop' }] }] },
      { id: 'b2', quote: 'later', actors: [{ who: 'later', pose: 'stand' }] },
    ],
  }, {
    catalog: [{ id: 'set', name: 'Set', type: 'backgrounds', groups: { layers: [{ id: 'background' }] } }],
    prepareSelections: async requests => {
      assert.deepEqual(Object.keys(requests), ['bg']);
      return selections;
    },
    prepareAudio: async text => {
      narration.push(text);
      return { durationSec: 2, publicPath: 'audio/fixture.wav' };
    },
    passOptions: { onlyCut: 'b1.1', dumpAfter: 'camera' },
  });
  assert.deepEqual(narration, ['first']);
  assert.equal(passReport.cuts[0].cut, 'b1.1');
  assert.equal(passReport.cuts[0].to, 36);
});

test('Migrating v1 captions preserves authored identity and produces the same scene as a v2 plan', () => {
  const input = { ...original, captionStyle: 'comic', hideSubtitles: true };
  const inputBefore = structuredClone(input);
  const { plan, warnings } = migrateScenePlan(input);
  assert.deepEqual(input, inputBefore);
  assert.equal(plan.version, 2);
  assert.deepEqual(plan.captions, { style: 'comic', hidden: true });
  assert.ok(!Object.hasOwn(plan, 'captionStyle') && !Object.hasOwn(plan, 'hideSubtitles'));
  assert.match(warnings[0], /plan v1, đã nâng lên v2/);
  assert.deepEqual(validatePlanAll(input).warnings, warnings);
  assert.deepEqual(migrateScenePlan(plan), { plan, warnings: [] });
  const cues = [{ from: 0, to: 32, text: 'Có phụ đề' }];
  const before = compile(input, { cues }), after = compile(plan, { cues });
  const { scenePlan: authored, ...source } = before.source;
  const { scenePlan: authoredV2, ...sourceV2 } = after.source;
  assert.equal(authored.version, 1);
  assert.equal(authoredV2.version, 2);
  assert.deepEqual(authored.plan, inputBefore);
  assert.deepEqual(source, sourceV2);
  assert.equal(source.captionStyle, 'comic');
  assert.deepEqual(source.subtitleCues, []);
  assert.deepEqual(before.document, after.document);
  assert.deepEqual(before.stageIR, after.stageIR);
  assert.ok(!validatePlanAll({ ...plan, version: 999 }).ok);
  assert.ok(!validatePlanAll({ ...plan, captionStyle: 'comic' }).ok);
  const legacyFieldsInV2 = validatePlanAll({ ...input, version: 2 });
  assert.equal(legacyFieldsInV2.ok, true);
  assert.match(legacyFieldsInV2.warnings[0], /đã cũ/);
  assert.throws(() => validateStageIR({ ...before.stageIR, version: 999 }), /Stage IR cần version/);
});
