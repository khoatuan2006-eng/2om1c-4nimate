// What the director model hears back after a bad direction: the repair hint agrees with the compiler, every structural
// error the guard can find is reported in one pass (no next layer hidden behind the first), resources are checked
// against each character's real faces/poses and the cast's props before compile, and the draft frame sees the speaker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dslFieldLists, dslStructureHint, isStructureError } from '../agent-runtime/dsl-repair-hint.mjs';
import { applyDirectionPatches, castPalettes } from '../agent-runtime/providers.mjs';
import { RECIPE_KEYS } from '../pipeline/shot-recipes.mjs';
import { DSL_CUT_FIELDS } from '../pipeline/direction-dsl.mjs';
import { checkDirectionResources } from '../pipeline/resource-check.mjs';
import { runDirectorBench, withInventory } from '../evals/director-bench.mjs';
import { DIRECTOR_BENCH_CASTING, DIRECTOR_BENCH_CATALOG } from '../evals/director-bench-cases.mjs';
import { DIRECTOR_BENCH_CASES } from '../evals/director-bench-cases.mjs';

const caseOf = id => DIRECTOR_BENCH_CASES.find(c => c.id.startsWith(id));
const gold = id => structuredClone(caseOf(id).gold);
async function run(id, direction) {
  const provider = { directScene: async () => ({ direction: structuredClone(direction), usage: { inputTokens: 1, outputTokens: 1 }, model: 'gemini-2.5-flash' }) };
  return (await runDirectorBench({ director: 'fake', model: 'gemini-2.5-flash', provider, cases: [caseOf(id)], rounds: 1 })).results[0];
}
const staged = (beats, stage = { location: 'street', blocking: { hero: 'left', villager: 'center', rival: 'right' } }) => ({ version: 1, scene: 'S01', stage, beats });

// ---- 1. the hint and the compiler say the same thing about recipe/with
test('the hint field lists come from the compiler: recipe/with are beat fields, never cut fields', () => {
  for (const staged of [true, false]) {
    const f = dslFieldLists(staged);
    for (const k of RECIPE_KEYS) { assert.ok(f.recipe.includes(k), k); assert.ok(!f.cut.includes(k), `${k} not a cut field`); }
  }
  for (const k of DSL_CUT_FIELDS) assert.ok(dslFieldLists(true).cut.includes(k), `stage-DSL cut field ${k}`);
  const hint = dslStructureHint(['beat b2[0]: recipe/with thuộc cấp beat, thay cho cuts — viết {"ref":"b2","recipe":"<tên>","with":{…}} và bỏ "cuts" của beat này'], gold('DB01'));
  assert.match(hint, /CẤP BEAT/);
  assert.match(hint, /"remove":\["cuts"\]/);
  assert.doesNotMatch(hint, /recipe[^\n]*(trong|in) (một )?cut[^\n]*được/i);
});

test('a beat-level recipe compiles; the same recipe inside a cut gets one clear error, not an unknown field', async () => {
  assert.equal((await run('DB01', gold('DB01'))).compiled, true);
  const d = gold('DB01');
  d.beats[1] = { ref: 'b2', cuts: [{ _intent: 'Minh ném kunai qua đầu Dân', recipe: 'projectile_throw', with: { thrower: 'hero', target: 'rival', prop: 'kunai' } }] };
  const r = await run('DB01', d);
  assert.equal(r.compiled, false);
  assert.ok(r.errors.some(e => /recipe\/with thuộc cấp beat, thay cho cuts/.test(e)), r.errors.join('\n'));
  assert.ok(!r.errors.some(e => /trường lạ: (recipe|with)/.test(e)), r.errors.join('\n'));
  assert.ok(r.errors.filter(e => /thuộc cấp beat/.test(e)).every(isStructureError));
});

// ---- 2. one pass: the next layer is not hidden behind the first
test('stage-DSL: a missing stage prop, a bad face and a recipe in a cut all come back in the same round', async () => {
  const d = staged([
    { ref: 'b1', cuts: [{ _intent: 'Toàn cảnh phố', shot: 'wide', on: 'hero', act: { villager: { face: '狂笑' } } }] },
    { ref: 'b2', cuts: [{ _intent: 'Minh ném kunai', recipe: 'projectile_throw', with: { thrower: 'hero', target: 'rival', prop: 'kunai' } }] },
  ], { location: 'street', blocking: { hero: 'left', villager: 'center', rival: 'right' }, props: { bàn: { at: 900 } } });
  const r = await run('DB01', d);
  const all = r.errors.join('\n');
  assert.equal(r.compiled, false);
  assert.match(all, /stage\.props[^\n]*bàn[^\n]*\(có:/, 'the missing prop, with what exists');
  assert.match(all, /"props":\{"bàn":null\}/, 'how to remove it in a patch');
  assert.match(all, /狂笑[^\n]*không có ở villager \(có:/, 'the bad face, found in the same pass');
  assert.match(all, /thuộc cấp beat/, 'the recipe position, found in the same pass');
});

test('stage-DSL: a bad blocking entry is one error; its actor does not cascade into "not on stage" errors', async () => {
  const d = staged([
    { ref: 'b1', cuts: [{ _intent: 'Toàn cảnh', shot: 'wide', on: 'hero', act: { ghost: { face: '认真' } } }] },
    { ref: 'b2', cuts: [{ _intent: 'Minh đứng', shot: 'medium', on: 'ghost' }] },
  ], { location: 'street', blocking: { hero: 'left', ghost: 'right' } });
  const r = await run('DB03', d);
  const ghost = r.errors.filter(e => /ghost/.test(e));
  assert.equal(ghost.length, 1, ghost.join('\n'));
  assert.match(ghost[0], /\(có: /);
});

// ---- 3. resources checked before compile, each with the list of what exists and how to patch it
test('faces, poses, props and locations are restricted to what the cast and casting-lock have', () => {
  const lock = withInventory(DIRECTOR_BENCH_CASTING, DIRECTOR_BENCH_CATALOG);
  const d = gold('DB03');
  d.beats[0].actors[1].face = '惊讶';
  d.beats[0].actors[0].pose = '跑步';
  d.location = 'moon';
  const { errors } = checkDirectionResources(d, lock);
  assert.ok(errors.some(e => /face "惊讶" không có ở rival \(có: [^)]+\)/.test(e)), errors.join('\n'));
  assert.ok(errors.some(e => /pose "跑步" không có ở hero/.test(e) && /"set":\{"actors"/.test(e)), errors.join('\n'));
  assert.ok(errors.some(e => /moon/.test(e)), errors.join('\n'));
  assert.deepEqual(checkDirectionResources(gold('DB03'), lock).errors, []);
  for (const e of errors) assert.equal(isStructureError(e), true, e);
});

test('a bad resource is reported before compile and the scene does not count as compiled', async () => {
  const d = gold('DB03'); d.beats[0].actors[1].face = '惊讶';
  const r = await run('DB03', d);
  assert.equal(r.compiled, false);
  assert.equal(r.score, 0);
  assert.ok(r.errors.some(e => /không có ở rival \(có:/.test(e)));
  assert.ok(!r.errors.some(e => /biên dịch hỏng/.test(e)), 'caught before the compiler');
});

test('the repair prompt palettes cover the staged cast; sceneSet null removes a bad stage prop', () => {
  const lock = withInventory(DIRECTOR_BENCH_CASTING, DIRECTOR_BENCH_CATALOG);
  const d = staged([{ ref: 'b1', cuts: [{ _intent: 'x', shot: 'medium', on: 'hero', act: { rival: '站立 / 严肃' } }] }], { location: 'street', blocking: { hero: 'left', rival: 'right' }, props: { bàn: { at: 900 } } });
  const pal = JSON.stringify(castPalettes(d, lock));
  assert.match(pal, /hero/); assert.match(pal, /rival/);
  const fixed = applyDirectionPatches(d, { sceneSet: { stage: { props: { bàn: null } } } });
  assert.deepEqual(fixed.stage.props ?? {}, {});
  assert.deepEqual(fixed.stage.blocking, { hero: 'left', rival: 'right' });
});

// ---- 4. the draft frame sees who is speaking, and still allows a deliberate listener reaction
test('a line whose speaker is never seen fails the draft review (DB03 close on the listener)', async () => {
  const d = gold('DB03'); d.beats[0].shot = 'close'; d.beats[0].focus = 'rival';
  const r = await run('DB03', d);
  assert.ok(r.errors.some(e => /\[C1\][^\n]*"hero" nói ở beat b1 nhưng không cut nào thấy mặt/.test(e)), r.errors.join('\n'));
  assert.ok(r.score < 90, `score ${r.score}`);
});

test('a listener reaction is allowed when the speaker is seen in the same beat or in a reaction corner', async () => {
  const H = (at, m = {}) => ({ who: 'hero', pose: '站立', face: '认真', at, ...m }), R = (at, m = {}) => ({ who: 'rival', pose: '站立', face: '严肃', at, ...m });
  let d = gold('DB03');
  d.beats[0] = { ref: 'b1', speech: { who: 'hero', fromQuote: true }, cuts: [
    { _intent: 'Cận Phong nghe Minh quát, mặt sững lại', shot: 'close', focus: 'rival', actors: [H(560, { faceTo: 'rival' }), R(1360, { faceTo: 'hero' })] },
    { _intent: 'Trung cảnh Minh quát tiếp', shot: 'medium', actors: [H('keep', { faceTo: 'rival' }), R('keep', { faceTo: 'hero' })] }] };
  let r = await run('DB03', d);
  assert.ok(!r.errors.some(e => /\[C1\]/.test(e)), r.errors.join('\n'));
  d = gold('DB03'); d.beats[0].shot = 'close'; d.beats[0].focus = 'rival'; d.beats[0].reactionCorner = { who: 'hero' };
  r = await run('DB03', d);
  assert.deepEqual(r.errors, []);
});
