// What the director model is told to fix, and what is fixed for it, when a direction does not become a valid plan.
// Every error is placed in the JSON the model wrote (scene / beat / a cut that exists, never a cut a recipe generated),
// a field written at the wrong level is not "corrected" to a look-alike spelling (stage → shake), a `stage` repeated in a
// beat or cut is dropped only when nothing is lost, and recipe vs cuts is one choice with the exact fields to drop.
// Fixtures are minimal and built here; no model, Studio, PSD or scratch files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { composePlan, guardDirection, guardScene } from '../pipeline/stage4-direct.mjs';
import { validatePlanAll, misplacedFieldLevel } from '../scene-compiler/validate.mjs';
import { structureGuardMessage } from '../pipeline/structured-errors.mjs';
import { dslStructureHint, isStructureError, structureErrorsForPrompt, SCENE_ONLY_FIELDS } from '../agent-runtime/dsl-repair-hint.mjs';
import { autoFixDirection } from '../agent-runtime/auto-fix.mjs';
import { applyDirectionPatches, buildDirectorRepairPrompt } from '../agent-runtime/providers.mjs';
import { withInventory } from '../evals/director-bench.mjs';
import { DIRECTOR_BENCH_CASTING, DIRECTOR_BENCH_CATALOG } from '../evals/director-bench-cases.mjs';

const castingLock = withInventory(DIRECTOR_BENCH_CASTING, DIRECTOR_BENCH_CATALOG);
const SHORT = { b1: 'Minh, Dân và Phong đứng chờ.', b2: 'Phong lên tiếng.' };
/** Guard + compose errors of a direction, exactly as a repair round receives them. */
function errorsOf(direction, quotes = SHORT) {
  const storyBeats = { episode: 'ep01', scenes: [{ id: 'S01', beats: Object.entries(quotes).map(([id, quote]) => ({ id, quote })) }] };
  const timingLock = { fps: 30, beats: Object.fromEntries(Object.keys(quotes).map(id => [id, { frames: 150, scene: 'S01' }])), scenes: { S01: {} } };
  const r = composePlan({ direction: structuredClone(direction), storyBeats, castingLock, timingLock, paths: { timingLock: 'timing-lock.json' }, config: {} });
  const plan = r.plan ? guardScene({ plan: r.plan, timingLock, castingLock }) : { planErrors: [], errors: [] };
  // the structural part of the guard, as the director bench and the agent loop stop on it before compiling
  const planErrors = plan.errors.filter(e => /^Kế hoạch cảnh/.test(e));
  return [...guardDirection(direction).errors, ...r.errors, ...planErrors];
}
const prompt = (direction, errors) => buildDirectorRepairPrompt({ currentDirection: direction, guardErrors: errors });
const promptErrors = (direction, errors) => JSON.parse(prompt(direction, errors).split('\n').find(l => l.startsWith('GUARD_ERRORS:')).slice('GUARD_ERRORS:'.length));
const blocking = { hero: 'left', villager: 'center', rival: 'right' };
const staged = (beats, stage = { location: 'street', blocking }) => ({ version: 1, scene: 'S01', stage, beats });
const cut = (intent, extra = {}) => ({ _intent: intent, shot: 'medium', on: 'hero', ...extra });
const stageErrors = errors => errors.filter(e => /trường lạ: stage\b/.test(e));

// ── 1. levels and no stage → shake ─────────────────────────────────────────────────────────────────────────────────
test('a field one level up or down is reported as misplaced, with no look-alike suggestion; real typos keep theirs', () => {
  assert.equal(misplacedFieldLevel('stage', 'beat'), 'plan');
  assert.equal(misplacedFieldLevel('persistStage', 'cut'), 'plan');
  assert.equal(misplacedFieldLevel('pauseBefore', 'cut'), 'beat');
  assert.equal(misplacedFieldLevel('ratio', 'beat'), 'cut');
  assert.equal(misplacedFieldLevel('shot', 'cut'), null, 'an allowed field is not misplaced');
  assert.equal(misplacedFieldLevel('shak', 'beat'), null, 'a typo is not a level problem');
  const plan = { version: 1, location: { asset: 'x' }, beats: [{ id: 'b1', stage: {}, cuts: [{ ratio: 1, persistStage: true }] }, { id: 'b2', shak: true }] };
  const { errors } = validatePlanAll(plan);
  const msg = JSON.stringify(errors);
  assert.doesNotMatch(msg, /"shake"\?/, 'stage is not a typo of shake');
  assert.ok(errors.some(e => e.field === 'stage' && e.level === 'scene' && /bỏ "stage"/.test(e.fix)), msg);
  assert.ok(errors.some(e => e.field === 'persistStage' && e.level === 'scene'), msg);
  assert.ok(errors.some(e => /shak \(ý bạn là "shake"\?\)/.test(e.message)), 'a real typo keeps its did-you-mean');
  const parsed = structureGuardMessage('Kế hoạch cảnh: [UNKNOWN_FIELD] beats[0]: beat có trường lạ: stage (trường cấp cảnh, không đặt trong beat) → bỏ "stage" khỏi beat này');
  assert.equal(parsed.field, 'stage'); assert.equal(parsed.level, 'scene'); assert.equal(parsed.code, 'UNKNOWN_FIELD');
});

test('an older message that still says "shake" loses the suggestion in the repair prompt', () => {
  const d = staged([{ ref: 'b1', stage: { blocking }, cuts: [cut('Toàn cảnh ba người')] }]);
  const old = 'Kế hoạch cảnh: [UNKNOWN_FIELD] beats[0]: beat có trường lạ: stage (ý bạn là "shake"?) → đổi "stage" thành "shake"';
  const [e] = structureErrorsForPrompt([old], d);
  assert.doesNotMatch(JSON.stringify(e), /shake/);
  assert.deepEqual(e.patch, { ref: 'b1', remove: ['stage'] });
});

// ── DB01: stage in two beats, each beat one cut ─────────────────────────────────────────────────────────────────────
const db01 = (b2Stage = { blocking: { hero: 'left' } }) => staged([
  { ref: 'b1', stage: { location: 'street', blocking }, cuts: [cut('Toàn cảnh phố ba người', { shot: 'wide' })] },
  { ref: 'b2', stage: b2Stage, cuts: [cut('Minh ném ánh nhìn sang Phong')] }]);

test('DB01: a stage written on two beats is placed on the beats, never on their only cut', () => {
  const d = db01(), errors = errorsOf(d);
  assert.equal(stageErrors(errors).length, 2, errors.join('\n'));
  assert.doesNotMatch(errors.join('\n'), /shake/);
  const pe = promptErrors(d, errors).filter(e => e.field === 'stage');
  assert.deepEqual(pe.map(e => [e.ref, e.level, 'cutIndex' in e]), [['b1', 'beat', false], ['b2', 'beat', false]]);
  assert.deepEqual(pe.map(e => e.patch), [{ ref: 'b1', remove: ['stage'] }, { ref: 'b2', remove: ['stage'] }]);
  assert.doesNotMatch(prompt(d, errors), /"cutIndex":0,"remove":\["stage"\]/);
  // both stages repeat the root: removed mechanically, and the result is clean
  const { direction, fixed } = autoFixDirection(d, errors);
  assert.deepEqual(fixed.map(f => [f.ref, f.cutIndex, f.who]), [['b1', null, '*stage'], ['b2', null, '*stage']]);
  assert.deepEqual(stageErrors(errorsOf(direction)), []);
});

test('DB01: a beat stage with its own layout is kept, and the hint says where that layout goes', () => {
  const d = db01({ blocking: { hero: 'center' } }), errors = errorsOf(d);
  const { direction, fixed } = autoFixDirection(d, errors);
  assert.deepEqual(fixed.map(f => f.ref), ['b1'], 'only the redundant one');
  assert.deepEqual(direction.beats[1].stage, { blocking: { hero: 'center' } });
  const e = promptErrors(d, errors).find(x => x.ref === 'b2');
  assert.equal(e.patch, null);
  assert.equal(e.level, 'beat');
  assert.match(e.fix, /blocking\.hero = "center" khác stage gốc \("left"\)/);
  assert.match(e.fix, /move: \{alias/);
});

// ── DB05: stage inside two cuts ─────────────────────────────────────────────────────────────────────────────────────
const b05 = { villager: 'left', hero: 'center-left', rival: 'right' };
const db05 = second => staged([
  { ref: 'b1', cuts: [cut('Toàn cảnh quán ba người', { shot: 'wide', stage: { blocking: b05 } })] },
  { ref: 'b2', cuts: [cut('Minh lao tới phía Phong', { stage: second })] }], { location: 'street', blocking: b05 });

test('DB05: a stage inside cuts is placed on those cuts (cutIndex 0), with no shake', () => {
  const d = db05({ location: 'street' }), errors = errorsOf(d);
  assert.equal(stageErrors(errors).length, 2, errors.join('\n'));
  assert.doesNotMatch(errors.join('\n') + prompt(d, errors), /"shake"\?|thành "shake"|"shake"\)/);
  const pe = promptErrors(d, errors).filter(e => e.field === 'stage');
  assert.deepEqual(pe.map(e => [e.ref, e.level, e.cutIndex]), [['b1', 'cut', 0], ['b2', 'cut', 0]]);
  assert.deepEqual(pe[0].patch, { ref: 'b1', cutIndex: 0, remove: ['stage'] });
});

test('DB05: redundant cut stages are removed once, the input is untouched, a second run changes nothing', () => {
  const d = db05({ location: 'street' }), before = structuredClone(d), errors = errorsOf(d);
  const first = autoFixDirection(d, errors);
  assert.deepEqual(d, before, 'input not mutated');
  assert.deepEqual(first.fixed.map(f => [f.ref, f.cutIndex, f.who]), [['b1', 0, '*stage'], ['b2', 0, '*stage']]);
  assert.ok(first.direction.beats.every(b => b.cuts.every(c => !('stage' in c))));
  assert.deepEqual(first.direction.stage, d.stage, 'the root stage stays');
  assert.deepEqual(stageErrors(errorsOf(first.direction)), []);
  const second = autoFixDirection(first.direction, errors);
  assert.deepEqual(second.fixed, []);
  assert.deepEqual(second.direction, first.direction);
});

test('DB05: a cut stage that would lose a move or another location is kept and explained', () => {
  for (const [second, why] of [[{ blocking: { hero: 'center' } }, /blocking\.hero = "center" khác stage gốc/], [{ location: 'forest' }, /location "forest" khác bối cảnh/], [{ blocking: { ghost: 'left' } }, /blocking\.ghost chưa có ở stage gốc/], [{ mood: 'tense' }, /trường "mood"/]]) {
    const d = db05(second), errors = errorsOf(d);
    const { direction, fixed } = autoFixDirection(d, errors);
    assert.deepEqual(fixed.map(f => f.ref), ['b1'], JSON.stringify(second));
    assert.deepEqual(direction.beats[1].cuts[0].stage, second);
    const e = promptErrors(d, errors).find(x => x.ref === 'b2' && x.field === 'stage');
    assert.equal(e.cutIndex, 0);
    assert.equal(e.patch, null);
    assert.match(e.fix, why);
  }
});

// ── DB04: recipe beat, error in a cut the compiler generated ────────────────────────────────────────────────────────
const db04 = set => ({ version: 1, scene: 'S01', location: 'street', persistStage: true, lockedStage: true, cast: ['hero', 'villager', 'rival'], beats: [
  { ref: 'b1', _intent: 'Trung cảnh ba người dàn ngang', shot: 'medium', actors: [{ who: 'hero', pose: '站立', face: '认真', at: 220 }, { who: 'villager', pose: '站立', face: '惊讶', at: 960 }, { who: 'rival', pose: '站立', face: '严肃', at: 1740 }] },
  { ref: 'b2', _intent: 'Phong lên tiếng, Minh nghe', recipe: 'dialogue_two_shot', with: { speaker: 'rival', listener: 'hero' }, ...(set ? { set } : {}) }] });

test('DB04: a camera error in a recipe-generated cut is patched on the beat, never on a cut the JSON does not have', () => {
  const d = db04({ camera: { type: 'push-in', shot: 'close' } }), errors = errorsOf(d);
  assert.ok(errors.filter(e => /cuts\[\d\]/.test(e)).length >= 2, errors.join('\n'));
  const pe = promptErrors(d, errors);
  assert.equal(pe.length, 1, 'one fix for the fault repeated in every generated cut');
  const [e] = pe;
  assert.equal(e.ref, 'b2'); assert.equal(e.level, 'recipe-cut'); assert.ok(!('cutIndex' in e));
  assert.deepEqual(e.patch, { ref: 'b2', set: { set: { camera: { type: 'push-in' } } } });
  const text = prompt(d, errors);
  assert.doesNotMatch(text, /camera\.shot|"camera":\{"shot"|"cutIndex":[01],"set":\{"camera"/);
  const repaired = applyDirectionPatches(d, { patches: [e.patch] });
  assert.deepEqual(errorsOf(repaired).filter(isStructureError), []);
});

test('DB04: an invalid shot set on a recipe beat points at the beat too', () => {
  const d = db04({ shot: 'closeup' }), errors = errorsOf(d);
  const pe = promptErrors(d, errors);
  assert.equal(pe.length, 1);
  assert.equal(pe[0].level, 'recipe-cut');
  assert.deepEqual(pe[0].patch, { ref: 'b2', remove: ['set'] });
  assert.deepEqual(errorsOf(applyDirectionPatches(d, { patches: [pe[0].patch] })).filter(isStructureError), []);
});

// ── EP08-S01: a long passage split into cuts, recipe left on the beat, a scene flag in a cut ─────────────────────────
const LONG = { b1: 'Ông chủ quán mang khăn khô tới, hai người lau khô nước mưa; trong quán không như sòng bạc, cậu buộc phải cởi áo tơi ra. Thấy chiếc áo khoác đen, sắc mặt bà lập tức lộ vẻ giận dữ!', b2: 'Bà bước tới.' };
const ep08 = () => ({ version: 1, scene: 'S01', location: 'street', cast: ['hero', 'rival'], beats: [
  { ref: 'b1', _intent: 'Đoạn dài: lau người, cởi áo, bà nổi giận', recipe: 'dialogue_two_shot', with: { speaker: 'rival', listener: 'hero' }, cuts: [
    { _intent: 'Toàn cảnh quán, hai người lau khô nước mưa', shot: 'wide', persistStage: true, actors: [{ who: 'hero', pose: '站立', face: '认真', at: 560 }, { who: 'rival', pose: '站立', face: '严肃', at: 1360 }] },
    { _intent: 'Cận mặt bà khi thấy áo khoác đen', shot: 'close', focus: 'rival', actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'keep' }, { who: 'rival', pose: '站立', face: '严肃', at: 'keep' }] }] },
  { ref: 'b2', _intent: 'Bà bước tới sát cậu', shot: 'medium', actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'keep' }, { who: 'rival', pose: '站立', face: '严肃', at: 'keep' }] }] });

test('EP08-S01: recipe and cuts are offered as alternatives, with the exact fields to drop, and no scene flag in a cut', () => {
  const d = ep08(), errors = errorsOf(d, LONG);
  const pe = promptErrors(d, errors);
  const both = pe.find(e => /dùng recipe thì không tự viết cuts/.test(e.message));
  assert.ok(both, JSON.stringify(pe));
  assert.equal(both.level, 'beat'); assert.ok(!('cutIndex' in both));
  assert.deepEqual(both.options.map(o => [o.keep, o.patch]), [['recipe', { ref: 'b1', remove: ['cuts'] }], ['cuts', { ref: 'b1', remove: ['recipe', 'with'] }]]);
  const text = prompt(d, errors);
  assert.match(text, /recipe và cuts thay thế nhau/);
  // nothing tells the model to put a scene flag into a cut
  for (const flag of SCENE_ONLY_FIELDS) assert.doesNotMatch(text, new RegExp(`"cutIndex":\\d+,"set":\\{"${flag}"`), flag);
  const flagErr = pe.find(e => e.field === 'persistStage');
  assert.ok(flagErr, 'the scene flag written in a cut is reported in the same round');
  assert.equal(flagErr.level, 'cut');
  assert.deepEqual(flagErr.patch, { ref: 'b1', cutIndex: 0, remove: ['persistStage'] });
  assert.match(flagErr.fix, /sceneSet/);
  // keeping the hand-written cuts (the long passage split in two) and dropping the scene flag from the cut compiles
  const fixed = applyDirectionPatches(d, { patches: [both.options[1].patch, { ref: 'b1', cutIndex: 0, remove: ['persistStage'] }] });
  assert.deepEqual(errorsOf(fixed, LONG).filter(isStructureError), []);
  assert.equal(fixed.beats[0].cuts.length, 2);
});

test('a rule finding that suggests a scene flag says it goes at the root, not in a cut', () => {
  const d = ep08();
  const [e] = structureErrorsForPrompt(['beat b1: hero không có mặt trong cut nào của beat — đưa vào actors (hoặc giữ trên sân khấu bằng persistStage) để khán giả thấy ai đánh ai'], d);
  assert.match(e.fix, /"persistStage" là cờ cấp cảnh: \{"sceneSet":\{"persistStage":…\}\}, không đặt trong beat hay cut/);
});

// ── control: valid directions, guard not loosened, no case names in production code ──────────────────────────────────
test('valid directions stay clean: no errors, no auto-fix, no hint', () => {
  const valid = [
    staged([{ ref: 'b1', cuts: [cut('Toàn cảnh phố ba người', { shot: 'wide' })] }, { ref: 'b2', cuts: [cut('Minh nhìn sang Phong', { act: { hero: { faceTo: 'rival' } } })] }]),
    db04(null),
  ];
  for (const d of valid) {
    const errors = errorsOf(d);
    assert.deepEqual(errors.filter(isStructureError), [], errors.join('\n'));
    const { direction, fixed } = autoFixDirection(d, errors);
    assert.deepEqual(fixed, []);
    assert.deepEqual(direction, d);
    assert.equal(dslStructureHint(errors, d), null);
  }
  // the root stage of a staged file is never touched, even when an error names stage
  const { direction, fixed } = autoFixDirection(valid[0], ['Kế hoạch cảnh: [UNKNOWN_FIELD] beats[0]: beat có trường lạ: stage (trường cấp cảnh, không đặt trong beat)']);
  assert.deepEqual(fixed, []);
  assert.deepEqual(direction.stage, valid[0].stage);
});

test('the guard is not loosened: a nested stage still fails validation until it is removed', () => {
  const d = db05({ blocking: { hero: 'center' } });
  assert.ok(stageErrors(errorsOf(d)).length > 0);
  assert.ok(errorsOf(d).filter(isStructureError).length > 0);
  const { errors } = validatePlanAll({ version: 1, location: { asset: 'x' }, beats: [{ id: 'b1', stage: { placement: 'depth' } }] });
  assert.ok(errors.some(e => e.code === 'UNKNOWN_FIELD' && e.field === 'stage'));
});

test('no scene or character name is hard-coded in the production files of this change', () => {
  for (const f of ['scene-compiler/validate.mjs', 'pipeline/structured-errors.mjs', 'agent-runtime/dsl-repair-hint.mjs', 'agent-runtime/auto-fix.mjs']) {
    const src = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\b(?:DB0\d|EP0\d|tsunade|naruto|villager|rival)\b|'hero'/i, f);
  }
});
