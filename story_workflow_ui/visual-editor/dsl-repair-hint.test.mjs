// The self-repair prompt for a direction that does not compile: the exact compiler errors, the beat ref each one is
// in, and the DSL it has to match (the repair prompt carries no brief).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDirectorPrompt, buildDirectorRepairPrompt } from './agent-runtime/providers.mjs';
import { dslStructureHint, isStructureError, structureErrorsForPrompt } from './agent-runtime/dsl-repair-hint.mjs';
import { MOTION_PRESETS } from './scene-compiler/constants.mjs';

const direction = { version: 1, scene: 'S01', location: 'street', cast: ['hero'], beats: [{ ref: 'b1', actors: [{ who: 'hero', at: 560 }] }, { ref: 'b2', actors: [{ who: 'hero', at: 'keep' }] }] };
const MOTION = 'Kế hoạch cảnh: [INVALID_VALUE] beats[0].motion: beat b1: motion phải thuộc none/dash-left → chọn một trong: none, dash-left';
const ACT = 'Kế hoạch cảnh: [UNKNOWN_FIELD] beats[1]: beat có trường lạ: act (ý bạn là "action"?) → đổi "act" thành "action"';

test('structure errors are told apart from rule findings', () => {
  for (const e of [MOTION, ACT, 'file đạo diễn có trường lạ: characters (chỉ nhận version, scene)', 'beat b2 ("Không…) chưa được đạo diễn', 'biên dịch hỏng: x', 'beat b1[0].act: "ai" không có trên sân khấu']) assert.equal(isStructureError(e), true, e);
  for (const e of ['beat b1: [C12] Minh nói nhưng quay lưng', 'b2.1: [C2] máy nhảy 300px', 'beat b1[0]: thiếu "_intent" (ý đồ góc máy & cảm xúc của cut)']) assert.equal(isStructureError(e), false, e);
});

test('the repair prompt carries the exact compiler errors, the beat ref, and the DSL reminder', () => {
  const prompt = buildDirectorRepairPrompt({ currentDirection: direction, guardErrors: [MOTION, ACT] });
  const errors = JSON.parse(prompt.split('\n').find(l => l.startsWith('GUARD_ERRORS:')).slice('GUARD_ERRORS:'.length));
  assert.deepEqual(errors.map(e => [e.code, e.ref]), [['INVALID_VALUE', 'b1'], ['UNKNOWN_FIELD', 'b2']]);
  assert.match(errors[0].message, /motion phải thuộc/);
  // the compiler's did-you-mean says "action" for a stage-DSL field; the prompt gives the real fix
  assert.doesNotMatch(JSON.stringify(errors[1]), /action/);
  assert.match(errors[1].fix, /actors\[\]/);
  assert.match(prompt, /DSL_STRUCTURE \(2 lỗi cấu trúc: cảnh CHƯA biên dịch/);
  assert.match(prompt, /KIỂU actors\[\]/);
  assert.ok(prompt.includes(MOTION_PRESETS.join('/')), 'every motion the compiler accepts');
  assert.match(prompt, /faceTo/);
  assert.match(prompt, /sceneSet\.beats/);
});

test('no DSL reminder when every error is a rule finding; the first-draft prompt gets it too', () => {
  assert.equal(dslStructureHint(['beat b1: [C12] Minh nói nhưng quay lưng'], direction), null);
  assert.doesNotMatch(buildDirectorRepairPrompt({ currentDirection: direction, guardErrors: ['beat b1: [C12] x'] }), /DSL_STRUCTURE/);
  assert.match(buildDirectorPrompt({ briefMarkdown: 'B', currentDirection: direction, guardErrors: [ACT] }), /DSL_STRUCTURE/);
});

test('a stage-DSL file gets the stage syntax reminder, and its act/move fields are not "fixed" away', () => {
  const staged = { version: 1, scene: 'S01', stage: { location: 'street', blocking: { hero: 'left' } }, beats: [{ ref: 'b1', cuts: [{ shot: 'medium', on: 'hero' }] }] };
  const hint = dslStructureHint(['beat b1[0].act: "rival" không có trên sân khấu'], staged);
  assert.match(hint, /KIỂU SÂN KHẤU/);
  assert.match(hint, /two-shot/);
  const [e] = structureErrorsForPrompt([ACT], staged);
  assert.equal(e.fix, 'đổi "act" thành "action"', 'only an actors[] file has the act → actors[] rewrite');
});
