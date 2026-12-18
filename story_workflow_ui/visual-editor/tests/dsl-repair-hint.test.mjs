// The self-repair prompt for a direction that does not compile: the exact compiler errors, the beat ref each one is
// in, and the DSL it has to match (the repair prompt carries no brief).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDirectorPrompt, buildDirectorRepairPrompt } from '../agent-runtime/providers.mjs';
import { dslStructureHint, isStructureError, structureErrorsForPrompt } from '../agent-runtime/dsl-repair-hint.mjs';
import { MOTION_PRESETS } from '../scene-compiler/constants.mjs';
import { runDirectorBench } from '../evals/director-bench.mjs';
import { DIRECTOR_BENCH_CASES } from '../evals/director-bench-cases.mjs';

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

// Khoa's second DeepSeek run on DB03: both remaining errors were the act format (b1[0].act.hero, b2[0].act.rival),
// and the compiler said only 'dùng "pose / face" hoặc đối tượng …' whatever the cause.
const stagedDb03 = actB1 => ({ version: 1, scene: 'S01', stage: { location: 'street', blocking: { hero: 'left', rival: 'right' } }, beats: [
  { ref: 'b1', speech: { who: 'hero', fromQuote: true }, cuts: [{ _intent: 'Trung cảnh, Minh quát Phong', shot: 'medium', on: 'hero', act: actB1 }] },
  { ref: 'b2', speech: { who: 'rival', fromQuote: true }, cuts: [{ _intent: 'Phong đáp lại, giữ chỗ đứng', shot: 'medium', on: 'rival', act: { rival: { faceTo: 'hero' } } }] }] });
const benchAct = async act => (await runDirectorBench({ director: 'fake-model', rounds: 1, cases: [DIRECTOR_BENCH_CASES.find(c => c.id.startsWith('DB03'))],
  provider: { directScene: async () => ({ direction: stagedDb03(act), usage: { inputTokens: 1, outputTokens: 1 }, model: 'gemini-2.5-flash' }) } })).results[0];

test('the act shape the hint shows compiles, as an object or as "pose / face"', async () => {
  for (const act of [{ hero: { pose: '站立', face: '认真', faceTo: 'rival' }, rival: { faceTo: 'hero' } }, { hero: '站立 / 认真', rival: { faceTo: 'hero' } }]) {
    const r = await benchAct(act);
    assert.equal(r.compiled, true, r.errors.join(' | '));
    assert.equal(r.score, 100);
  }
});

test('a rejected act names its cause and carries a valid example with the actor\'s own pose and face', async () => {
  const cases = [
    [{ hero: { pose: '站立', action: 'quát' } }, /trường lạ trong act: action/],
    [{ hero: { look: 'rival' } }, /look "rival" chỉ nhận left\/right; nhìn một người thì dùng faceTo/],
    [{ hero: { look: 'left', faceTo: 'rival' } }, /look HOẶC faceTo, không cả hai/],
    [{ hero: '站立 / 认真 / quát' }, /phải là "pose" hoặc "pose \/ face"/],
    [{ hero: { faceTo: 'villager' } }, /faceTo "villager" phải là alias của một người khác đang trên sân khấu \(có: rival\)/],
  ];
  for (const [act, cause] of cases) {
    const r = await benchAct(act);
    assert.equal(r.compiled, false);
    const e = r.errors.find(x => x.startsWith('beat b1[0].act.hero:'));
    assert.match(e ?? '', cause, r.errors.join(' | '));
    assert.ok(e.includes('"act": {"hero":{"pose":"站立","face":"认真","faceTo":"rival"}}'), e);
  }
});

test('the stage-DSL reminder shows the act shape on a cut built from the file\'s own cast', () => {
  const hint = dslStructureHint(['beat b1[0].act.hero: x'], stagedDb03({}));
  assert.match(hint, /`act` = đối tượng \{alias: giá trị\}/);
  assert.match(hint, /"act":\{"hero":\{"pose":"<pose của hero>","face":"<face của hero>","faceTo":"rival"\},"rival":\{"faceTo":"hero"\}\}/);
  assert.match(hint, /không cả hai/);
});
