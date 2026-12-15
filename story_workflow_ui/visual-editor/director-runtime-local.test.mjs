// Director runtime, phase 2: an answer that is not clean JSON, a PATCH that does not fit the direction, a call that
// fails, and the engine's deterministic fix, measured on the same inputs with and without --auto-fix.
// Everything is offline: a scripted OpenAI-compatible provider over a fake fetch (no network, no key, no model), small
// fixtures built here (no user paths, no Studio, no scratch files). The model's JSON, the engine's fix and the direction
// that was kept are checked separately.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composePlan, guardDirection, guardScene } from './pipeline/stage4-direct.mjs';
import { autoFixDirection } from './agent-runtime/auto-fix.mjs';
import { applyDirectionPatches, createOpenAICompatibleProvider, extractJsonObject, parseDirectorAnswer } from './agent-runtime/providers.mjs';
import { acceptAutoFix, checkDirectionPatches, parseDirectorJson, scanJsonText } from './agent-runtime/director-response.mjs';
import { createRunLog, formatDirectorBench, main, readRunLog, runDirectorBench, withInventory } from './evals/director-bench.mjs';
import { DIRECTOR_BENCH_CASTING, DIRECTOR_BENCH_CATALOG } from './evals/director-bench-cases.mjs';

const castingLock = withInventory(DIRECTOR_BENCH_CASTING, DIRECTOR_BENCH_CATALOG);
const SHORT = { b1: 'Minh, Dân và Phong đứng chờ.', b2: 'Phong lên tiếng.' };
const LONG = { b1: 'Ông chủ quán mang khăn khô tới, hai người lau khô nước mưa; trong quán không như sòng bạc, cậu buộc phải cởi áo tơi ra. Thấy chiếc áo khoác đen, sắc mặt bà lập tức lộ vẻ giận dữ!', b2: 'Bà bước tới.' };
const blocking = { hero: 'left', villager: 'center', rival: 'right' };
const staged = (beats, stage = { location: 'street', blocking }) => ({ version: 1, scene: 'S01', stage, beats });
const cut = (intent, extra = {}) => ({ _intent: intent, shot: 'medium', on: 'hero', ...extra });
const H = (at, more = {}) => ({ who: 'hero', pose: '站立', face: '认真', at, ...more });
const R = (at, more = {}) => ({ who: 'rival', pose: '站立', face: '严肃', at, ...more });
const D = (at, more = {}) => ({ who: 'villager', pose: '站立', face: '惊讶', at, ...more });

/** Guard + compose errors of a direction, as a repair round receives them (the structural part of the guard). */
function errorsOf(direction, quotes = SHORT) {
  const storyBeats = { episode: 'ep01', scenes: [{ id: 'S01', beats: Object.entries(quotes).map(([id, quote]) => ({ id, quote })) }] };
  const timingLock = { fps: 30, beats: Object.fromEntries(Object.keys(quotes).map(id => [id, { frames: 150, scene: 'S01' }])), scenes: { S01: {} } };
  const r = composePlan({ direction: structuredClone(direction), storyBeats, castingLock, timingLock, paths: { timingLock: 'timing-lock.json' }, config: {} });
  const plan = r.plan ? guardScene({ plan: r.plan, timingLock, castingLock }) : { errors: [] };
  return [...guardDirection(direction).errors, ...r.errors, ...plan.errors.filter(e => /^Kế hoạch cảnh/.test(e))];
}

// ── fixtures (the shapes of phase 1) ───────────────────────────────────────────────────────────────────────────────
const db01 = () => staged([
  { ref: 'b1', stage: { location: 'street', blocking }, cuts: [cut('Toàn cảnh phố ba người', { shot: 'wide' })] },
  { ref: 'b2', cuts: [cut('Minh ném ánh nhìn sang Phong')] }]);
const b05 = { villager: 'left', hero: 'center-left', rival: 'right' };
const db05 = second => staged([
  { ref: 'b1', cuts: [cut('Toàn cảnh quán ba người', { shot: 'wide', stage: { blocking: b05 } })] },
  { ref: 'b2', cuts: [cut('Minh lao tới phía Phong', { stage: second })] }], { location: 'street', blocking: b05 });
const db04 = () => ({ version: 1, scene: 'S01', location: 'street', persistStage: true, lockedStage: true, cast: ['hero', 'villager', 'rival'], beats: [
  { ref: 'b1', _intent: 'Trung cảnh ba người dàn ngang', shot: 'medium', actors: [H(220), D(960), R(1740)] },
  { ref: 'b2', _intent: 'Phong lên tiếng, Minh nghe', recipe: 'dialogue_two_shot', with: { speaker: 'rival', listener: 'hero' } }] });
// EP08-S01: the long passage on a recipe beat; the second beat moves Phong without a motion (a jump: compiles, has errors)
const ep08First = () => ({ version: 1, scene: 'S01', location: 'street', persistStage: true, lockedStage: true, cast: ['hero', 'rival'], beats: [
  { ref: 'b1', _intent: 'Đoạn dài: lau người, cởi áo, bà nổi giận', recipe: 'dialogue_two_shot', with: { speaker: 'rival', listener: 'hero' } },
  { ref: 'b2', _intent: 'Bà bước tới sát cậu', shot: 'medium', actors: [H(560), R(900)] }] });
const ep08CutsPatch = { patches: [{ ref: 'b1', set: { cuts: [
  { _intent: 'Toàn cảnh quán, hai người lau khô nước mưa', shot: 'wide', actors: [H(560), R(1360)] },
  { _intent: 'Cận mặt bà khi thấy áo khoác đen', shot: 'close', focus: 'rival', actors: [H('keep'), R('keep')] }] } }] };

const benchCase = (id, quotes, traps = []) => ({ id, title: id, seen: 'kiểm offline', quotes, traps });

// ── a scripted provider over a fake fetch (the real OpenAI-compatible adapter: real parse and patch check) ─────────
const FAKE_KEY = 'sk-fake-runtime-test-0123456789abcdef';
const reply = (content, { status = 200, usage = { prompt_tokens: 100, completion_tokens: 40 } } = {}) => () => new Response(JSON.stringify(status === 200 ? { choices: [{ message: { content } }], usage } : { error: { message: content } }), { status, headers: { 'content-type': 'application/json' } });
function scriptedProvider(steps, seen = []) {
  let n = 0;
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ url, prompt: body.messages[1].content[0].text, model: body.model });
    const step = steps[Math.min(n++, steps.length - 1)];
    return step(body);
  };
  const provider = createOpenAICompatibleProvider({ apiKey: FAKE_KEY, baseUrl: 'http://fake.invalid/v1', model: 'gpt-4.1-mini', repairModel: 'gpt-4.1-mini', fetchImpl, retry: { attempts: 1, sleep: async () => {} }, structuredOutput: false });
  const direct = provider.directScene.bind(provider), inputs = [];
  provider.directScene = input => { inputs.push(structuredClone(input)); return direct(input); };
  return { provider, seen, inputs, calls: () => n };
}
const asText = v => JSON.stringify(v);

// ── 1. JSON ────────────────────────────────────────────────────────────────────────────────────────────────────────
test('valid JSON is read by the existing parser, untouched', () => {
  const d = db01();
  assert.deepEqual(parseDirectorAnswer(asText(d)), { json: d, recovered: [] });
  assert.deepEqual(parseDirectorAnswer('```json\n' + asText(d) + '\n```').json, d);
});

test('a trailing comma outside a string is repaired; dialogue with commas and brackets is not touched', () => {
  const line = 'Đứng lại, ] }, "Không," ]!';
  const text = `{"version":1,"beats":[{"ref":"b1","speech":{"who":"hero","text":${JSON.stringify(line)}},},],}`;
  assert.throws(() => extractJsonObject(text), e => e.code === 'BAD_LLM_JSON', 'the existing parser refuses it');
  const { json, recovered } = parseDirectorAnswer(text);
  assert.equal(json.beats[0].speech.text, line, 'the line is byte for byte what the model wrote');
  assert.equal(recovered[0].kind, 'trailing-comma');
  assert.equal(recovered[0].at.length, 3);
  assert.deepEqual(Object.keys(json.beats[0]), ['ref', 'speech'], 'no beat or field added');
});

test('JSON that cannot be read is BAD_LLM_JSON with where it broke, unscored; a cut-off answer is never closed', () => {
  const broken = '{"version":1,"beats":[{"ref":"b1" "shot":"wide"}]}';
  assert.throws(() => parseDirectorAnswer(broken), e => e.code === 'BAD_LLM_JSON' && e.details.status === 'unscored' && Number.isInteger(e.details.position) && e.details.line === 1 && !e.details.truncated);
  for (const cutOff of ['{"version":1,"beats":[{"ref":"b1","shot":"wi', '{"version":1,"beats":[{"ref":"b1",},']) {
    assert.throws(() => parseDirectorAnswer(cutOff), e => e.code === 'BAD_LLM_JSON' && e.details.truncated === true && /bị cắt/.test(e.message), cutOff);
  }
  assert.equal(scanJsonText('{"a":"x,]",}').trailingCommas.length, 1);
  assert.throws(() => parseDirectorJson('[1,2,]', extractJsonObject), e => e.code === 'BAD_LLM_JSON', 'an array is still not a direction');
});

test('the reviewer and every non-director call keep the existing parser (no repair)', async () => {
  const { provider } = scriptedProvider([reply('{"version":1,"verdict":"pass","checklist":[true,],"defects":[]}')]);
  await assert.rejects(provider.reviewScene({ packet: { sceneKey: 'S01', documentRevision: 1 }, boardImages: [] }), e => e.code === 'BAD_LLM_JSON');
});

// ── 2. PATCH ───────────────────────────────────────────────────────────────────────────────────────────────────────
test('DB01: removing a beat stage at cutIndex 0 changes nothing and is reported, never counted as a fix', () => {
  const d = db01();
  const check = checkDirectionPatches(d, { patches: [{ ref: 'b1', cutIndex: 0, remove: ['stage'] }] });
  assert.equal(check.changed, false);
  assert.equal(check.ok, false);
  assert.deepEqual(check.issues.map(i => i.code), ['PATCH_WRONG_LEVEL', 'PATCH_NOOP']);
  assert.deepEqual(check.issues[0].foundAt, ['beat b1', 'gốc direction']);
  assert.deepEqual(check.direction, d);
  // the patch the phase-1 hint gives (on the beat) does change it
  const right = checkDirectionPatches(d, { patches: [{ ref: 'b1', remove: ['stage'] }] });
  assert.equal(right.ok, true); assert.ok(!('stage' in right.direction.beats[0]));
});

test('DB04: a patch aimed at a cut of a recipe beat is not written on the beat', () => {
  const d = db04();
  const payload = { patches: [{ ref: 'b2', cutIndex: 0, set: { camera: { type: 'push-in' } } }] };
  const check = checkDirectionPatches(d, payload);
  assert.equal(check.issues[0].code, 'PATCH_UNKNOWN_CUT');
  assert.match(check.issues[0].message, /recipe "dialogue_two_shot"/);
  assert.ok(!('camera' in check.direction.beats[1]), 'nothing landed on the beat');
  assert.equal(check.changed, false);
  assert.deepEqual(applyDirectionPatches(d, payload), d, 'the public function skips it too');
  for (const [p, code] of [[{ ref: 'b1', cutIndex: 3, set: { shot: 'wide' } }, 'PATCH_UNKNOWN_CUT'], [{ ref: 'b9', set: { shot: 'wide' } }, 'PATCH_UNKNOWN_REF'], [{ ref: 'b1', cutIndex: '0', set: { shot: 'wide' } }, 'PATCH_BAD_CUT_INDEX']]) {
    assert.equal(checkDirectionPatches(d, { patches: [p] }).issues[0].code, code, JSON.stringify(p));
  }
});

test('compatibility: sceneSet deep merge and null delete, full JSON, field replace and remove, scene flag warned', () => {
  const dir = { stage: { blocking: { a: 'right' }, props: { kunai: 'x', ban: { at: 1 } } }, beats: [{ ref: 'b1', cuts: [{ _intent: 'Cũ', shot: 'wide', tmpKey: 1 }] }] };
  const out = applyDirectionPatches(dir, { sceneSet: { flatCamera: true, stage: { props: { kunai: 'center-right', ban: null } } }, patches: [{ ref: 'b1', cutIndex: 0, set: { shot: 'close' }, remove: ['tmpKey'] }] });
  assert.deepEqual(out.stage, { blocking: { a: 'right' }, props: { kunai: 'center-right' } });
  assert.equal(out.flatCamera, true);
  assert.deepEqual(out.beats[0].cuts[0], { _intent: 'Cũ', shot: 'close' });
  assert.equal(dir.beats[0].cuts[0].tmpKey, 1, 'input untouched');
  const full = { ...dir, location: 'forest' };
  assert.equal(applyDirectionPatches(dir, full), full);
  assert.equal(applyDirectionPatches(dir, null), dir);
  const flag = checkDirectionPatches(dir, { patches: [{ ref: 'b1', cutIndex: 0, set: { persistStage: true } }] });
  assert.equal(flag.issues[0].code, 'PATCH_WRONG_LEVEL');
  assert.equal(flag.direction.beats[0].cuts[0].persistStage, true, 'applied as before; the guard reports it');
});

test('a repair through the provider returns the patch check with the direction', async () => {
  const d = db01();
  const { provider } = scriptedProvider([reply(asText({ patches: [{ ref: 'b1', cutIndex: 0, remove: ['stage'] }] }))]);
  const out = await provider.directScene({ briefMarkdown: '-', currentDirection: d, guardErrors: errorsOf(d), attempt: 2, round: 2 });
  assert.equal(out.mode, 'patch');
  assert.equal(out.patchCheck.changed, false);
  assert.deepEqual(out.patchCheck.issues.map(i => i.code), ['PATCH_WRONG_LEVEL', 'PATCH_NOOP']);
  assert.deepEqual(out.direction, d);
});

// ── 3. the bench loop: rounds, failures, rollback ─────────────────────────────────────────────────────────────────
test('DB01 in the loop: a no-op patch is recorded as such and the case is not clean', async () => {
  const d = db01();
  const s = scriptedProvider([reply(asText(d)), reply(asText({ patches: [{ ref: 'b1', cutIndex: 0, remove: ['stage'] }] }))]);
  const report = await runDirectorBench({ director: 'fake-model', provider: s.provider, cases: [benchCase('DB01-local', SHORT)], rounds: 2 });
  const r = report.results[0];
  assert.equal(s.calls(), 2);
  assert.equal(r.rounds[1].status, 'noop');
  assert.equal(r.calls[1].noop, true);
  assert.equal(r.clean, false);
  assert.equal(report.summary.noopPatches, 1);
  assert.match(formatDirectorBench(report), /bản vá không đổi gì/);
});

test('EP08-S01: a patch that puts cuts beside the recipe breaks a compiled scene; the first is kept, with the reason', async () => {
  const first = ep08First();
  const firstErrors = errorsOf(first, LONG);
  assert.ok(!errorsOf(first, LONG).some(e => /^Kế hoạch cảnh/.test(e)), firstErrors.join('\n'));
  const s = scriptedProvider([reply(asText(first)), reply(asText(ep08CutsPatch))]);
  const report = await runDirectorBench({ director: 'fake-model', provider: s.provider, cases: [benchCase('EP08-S01-local', LONG)], rounds: 2 });
  const r = report.results[0];
  assert.equal(r.rounds[0].compiled, true, JSON.stringify(r.rounds[0].errors));
  assert.ok(r.rounds[0].errors.length > 0, 'the first draft has errors, so a repair is asked');
  assert.ok(r.rounds[1].patch.issues.some(i => i.code === 'PATCH_RECIPE_AND_CUTS'), JSON.stringify(r.rounds[1].patch));
  assert.equal(r.rounds[1].compiled, false);
  assert.equal(r.rounds[1].regressed, true);
  assert.equal(r.keptAttempt, 1);
  assert.match(r.rounds[1].rollbackReason, /không biên dịch được, giữ lượt 1/);
  assert.match(r.regressions[0].reason, /giữ lượt 1/);
  assert.equal(r.compiled, true, 'the compiled scene is what the report keeps');
});

test('HTTP 503 and timeout on the first call: unscored, 0, traps not measured, never "avoided"', async () => {
  const traps = [{ rule: 'C12', what: 'người nói không nhìn người nghe' }];
  const http = scriptedProvider([reply('overloaded', { status: 503 })]);
  const timeout = scriptedProvider([() => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); }]);
  for (const [s, code] of [[http, 'PROVIDER_HTTP'], [timeout, 'PROVIDER_NETWORK']]) {
    const report = await runDirectorBench({ director: 'fake-model', provider: s.provider, cases: [benchCase('API-local', SHORT, traps)], rounds: 2 });
    const r = report.results[0];
    assert.equal(r.status, 'unscored');
    assert.equal(r.failure.code, code);
    assert.equal(r.score, 0);
    assert.equal(r.clean, false);
    assert.deepEqual(r.traps.map(t => [t.sprung, t.measured]), [[false, false]]);
    assert.equal(s.calls(), 1, 'no second round after a failed call');
    assert.equal(report.summary.unscored, 1);
    assert.equal(report.summary.failedCalls, 1);
    assert.match(formatDirectorBench(report), /chưa chấm/);
  }
  assert.equal(http.provider.name, 'openai');
});

test('JSON cut off on round 1 is unscored; on round 2 the best usable direction is kept', async () => {
  const d = ep08First();
  const cut1 = scriptedProvider([reply(asText(d).slice(0, 120))]);
  const r1 = (await runDirectorBench({ director: 'fake-model', provider: cut1.provider, cases: [benchCase('JSON1-local', LONG)], rounds: 2 })).results[0];
  assert.equal(r1.status, 'unscored');
  assert.equal(r1.failure.code, 'BAD_LLM_JSON');
  assert.equal(r1.failure.truncated, true);
  assert.equal(r1.failure.scoring, 'unscored');
  const cut2 = scriptedProvider([reply(asText(d)), reply(asText(ep08CutsPatch).slice(0, 60))]);
  const r2 = (await runDirectorBench({ director: 'fake-model', provider: cut2.provider, cases: [benchCase('JSON2-local', LONG)], rounds: 2 })).results[0];
  assert.equal(r2.status, 'scored');
  assert.equal(r2.failure.attempt, 2);
  assert.equal(r2.keptAttempt, 1);
  assert.equal(r2.compiled, true);
  assert.equal(r2.rounds[1].status, 'error');
  assert.equal(r2.rounds[1].raw, null, 'no unparsed answer kept');
});

// ── 4. --auto-fix ──────────────────────────────────────────────────────────────────────────────────────────────────
test('acceptAutoFix: kept only when better and nothing is lost', () => {
  assert.equal(acceptAutoFix({ compiled: false, errors: ['a', 'b'] }, { compiled: true, errors: ['c'] }).accepted, true);
  assert.equal(acceptAutoFix({ compiled: true, errors: ['a'] }, { compiled: false, errors: [] }).accepted, false);
  assert.equal(acceptAutoFix({ compiled: true, errors: ['a', 'b'] }, { compiled: true, errors: ['a'] }).accepted, true);
  assert.equal(acceptAutoFix({ compiled: true, errors: ['a', 'b'] }, { compiled: true, errors: ['a', 'x'] }).accepted, false);
  assert.equal(acceptAutoFix({ compiled: true, errors: ['a'] }, { compiled: true, errors: ['a'] }).accepted, false);
});

test('DB05: redundant cut stages, same input with and without --auto-fix', async () => {
  const d = db05({ location: 'street' });
  const off = scriptedProvider([reply(asText(d))]);
  const on = scriptedProvider([reply(asText(d))]);
  const [a, b] = [
    (await runDirectorBench({ director: 'fake-model', provider: off.provider, cases: [benchCase('DB05-local', SHORT)], rounds: 2 })),
    (await runDirectorBench({ director: 'fake-model', provider: on.provider, cases: [benchCase('DB05-local', SHORT)], rounds: 2, autoFix: true })),
  ];
  const [ra, rb] = [a.results[0], b.results[0]];
  // without the flag: nothing changes in the old loop (two model calls, no auto-fix record, no new report keys)
  assert.equal(off.calls(), 2);
  assert.ok(ra.rounds.every(x => !('autoFix' in x)));
  assert.ok(!('fixedByEngine' in ra) && !('fixedByEngine' in a.summary) && !a.autoFix);
  // with it: the engine's fix is clean, so round 2 is never called, and it is not the model's success
  assert.equal(on.calls(), 1, 'fixed by code: no second model call');
  assert.equal(rb.attempts, 1);
  assert.equal(rb.calls.length, 1, 'the fix is not a model call');
  const fix = rb.rounds[0].autoFix;
  assert.equal(fix.accepted, true, fix.reason);
  assert.deepEqual(fix.fixed.map(f => [f.ref, f.cutIndex, f.who]), [['b1', 0, '*stage'], ['b2', 0, '*stage']]);
  assert.ok(rb.rounds[0].errors.length > 0, 'the model JSON keeps its own errors');
  assert.deepEqual(rb.rounds[0].direction, d, 'the model JSON as returned');
  assert.deepEqual(fix.direction, autoFixDirection(d, rb.rounds[0].errors).direction, 'the engine fix is autoFixDirection itself');
  assert.deepEqual(rb.rounds[0].kept, { attempt: 1, source: 'auto-fix' });
  assert.equal(rb.clean, true, JSON.stringify(rb.errors));
  assert.equal(rb.nativeClean, false);
  assert.equal(rb.fixedByEngine, true);
  assert.equal(b.summary.fixedByEngine, 1);
  assert.equal(b.summary.nativeClean, 0);
  assert.equal(rb.firstErrors, ra.firstErrors, 'the first-draft score part stays the model\'s');
  assert.match(formatDirectorBench(b), /Sửa bằng code[\s\S]*giữ bản sửa/);
});

test('DB05: a cut stage with its own layout is kept; round 2 gets exactly the fixed JSON and its errors', async () => {
  const d = db05({ blocking: { hero: 'center' } });
  const s = scriptedProvider([reply(asText(d)), reply(asText({ patches: [{ ref: 'b2', cutIndex: 0, remove: ['stage'] }] }))]);
  const report = await runDirectorBench({ director: 'fake-model', provider: s.provider, cases: [benchCase('DB05b-local', SHORT)], rounds: 2, autoFix: true });
  const r = report.results[0], fix = r.rounds[0].autoFix;
  assert.equal(fix.accepted, true, fix.reason);
  assert.deepEqual(fix.fixed.map(f => f.ref), ['b1']);
  assert.deepEqual(fix.direction.beats[1].cuts[0].stage, { blocking: { hero: 'center' } }, 'the layout with its own data stays');
  assert.equal(s.inputs.length, 2);
  assert.deepEqual(s.inputs[1].currentDirection, fix.direction, 'round 2 repairs the kept (fixed) JSON');
  assert.deepEqual(s.inputs[1].guardErrors, fix.errorsAfter, 'with the errors of that JSON');
  assert.match(s.seen[1].prompt, /CURRENT_JSON:/);
  assert.ok(!s.seen[1].prompt.includes('"stage":{"blocking":{"villager":"left","hero":"center-left","rival":"right"}},"_intent":"Toàn cảnh'), 'the redundant stage is gone from what the model sees');
  assert.equal(r.calls.length, 2, 'two model calls; the fix is not one');
});

test('auto-fix never loops: one try per model round, rounds stay bounded, gold and offline scores do not change', async () => {
  const d = db05({ mood: 'tense' });
  const s = scriptedProvider([reply(asText(d))]);
  const report = await runDirectorBench({ director: 'fake-model', provider: s.provider, cases: [benchCase('LOOP-local', SHORT)], rounds: 3, autoFix: true });
  const r = report.results[0];
  assert.equal(s.calls(), 3);
  assert.equal(r.rounds.filter(x => x.autoFix).length, 3, 'at most one engine fix per model round');
  // gold: no errors, so the flag changes nothing
  const gold = await runDirectorBench({ director: 'gold' });
  const goldFix = await runDirectorBench({ director: 'gold', autoFix: true });
  assert.equal(gold.summary.score, 100);
  assert.equal(goldFix.summary.score, gold.summary.score);
  assert.equal(goldFix.summary.fixedByEngine, 0);
  const bad = await runDirectorBench({ director: 'bad' });
  assert.equal(bad.summary.score, 44, 'the default bench is scored as before');
});

// ── 5. the round log: incremental, redacted, readable when cut short ──────────────────────────────────────────────
test('every round is logged as it ends, failures included; keys never reach the log or the report', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'director-runtime-'));
  const envKey = 'AIzaFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE12345';
  const prev = process.env.DIRECTOR_RUNTIME_TEST_API_KEY;
  process.env.DIRECTOR_RUNTIME_TEST_API_KEY = envKey;
  try {
    const d = ep08First();
    const s = scriptedProvider([reply(asText(d)), reply(`invalid key ${FAKE_KEY} / ${envKey} / Bearer abcdefghijklmnop0123456789`, { status: 401 })]);
    const logFile = join(dir, 'rounds.jsonl');
    const runLog = createRunLog(logFile);
    const report = await runDirectorBench({ director: 'fake-model', model: 'gpt-4.1-mini', provider: s.provider, cases: [benchCase('LOG-local', LONG)], rounds: 2, runLog, commit: 'abc1234' });
    const text = readFileSync(logFile, 'utf8');
    for (const k of [FAKE_KEY, envKey, 'abcdefghijklmnop0123456789']) assert.ok(!text.includes(k), `key in log: ${k.slice(0, 6)}`);
    assert.match(text, /\[đã ẩn\]/);
    assert.doesNotMatch(text, /authorization|x-api-key|"headers"|"env"/i);
    const log = readRunLog(logFile);
    assert.equal(log.complete, true);
    assert.deepEqual(log.rounds.map(x => [x.case, x.commit, x.attempt, x.role, x.status]), [['LOG-local', 'abc1234', 1, 'write', 'ok'], ['LOG-local', 'abc1234', 2, 'repair', 'error']]);
    assert.equal(log.rounds[0].model, 'gpt-4.1-mini');
    assert.equal(log.rounds[0].connectAttempts, 1);
    assert.deepEqual(log.rounds[0].tokens, { input: 100, output: 40 });
    assert.equal(typeof log.rounds[0].costUsd, 'number');
    assert.equal(log.rounds[1].error.code, 'PROVIDER_HTTP');
    assert.equal(log.rounds[1].error.status, 401);
    assert.equal(log.rounds[1].tokens, 'chưa biết');
    assert.equal(log.rounds[1].costUsd, 'chưa biết');
    assert.equal(log.rounds[1].connectAttempts, 1);
    assert.equal(log.cases[0].status, 'scored');
    assert.equal(report.results[0].keptAttempt, 1);
  } finally {
    if (prev === undefined) delete process.env.DIRECTOR_RUNTIME_TEST_API_KEY; else process.env.DIRECTOR_RUNTIME_TEST_API_KEY = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a run stopped midway leaves a log that reads back: finished rounds, why it stopped, a broken last line skipped', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'director-runtime-'));
  try {
    const d = ep08First();
    // the first call costs more than the cap: the budget stops the run before round 2
    const s = scriptedProvider([reply(asText(d), { usage: { prompt_tokens: 5_000_000, completion_tokens: 1_000_000 } })]);
    const logFile = join(dir, 'rounds.jsonl');
    await assert.rejects(runDirectorBench({ director: 'fake-model', model: 'gpt-4.1', provider: s.provider, cases: [benchCase('STOP-local', LONG)], rounds: 2, maxCostUsd: 0.01, runLog: createRunLog(logFile), commit: 'abc1234' }), e => e.code === 'BUDGET_EXCEEDED');
    appendFileSync(logFile, '{"kind":"round","case":"STOP-loc');
    const log = readRunLog(logFile);
    assert.equal(log.complete, false);
    assert.equal(log.rounds.length, 1);
    assert.equal(log.stopped.error.code, 'BUDGET_EXCEEDED');
    assert.equal(log.badLines.length, 1);
    assert.equal(s.calls(), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('default behaviour without the new flags: no log, no auto-fix, the report keeps its fields', async () => {
  const lines = [];
  const { report } = await main({ flags: { director: 'bad', cases: 'DB04', 'no-history': true } }, { log: l => lines.push(l) });
  assert.equal(report.logTo, undefined);
  assert.equal(report.autoFix, undefined);
  assert.ok(report.results[0].rounds.every(x => !('autoFix' in x)));
  for (const k of ['score', 'clean', 'notCompiled', 'trapsSprung', 'regressions', 'attempts', 'costUsd']) assert.ok(k in report.summary, k);
  const fixed = await main({ flags: { director: 'bad-then-gold', cases: 'DB04', 'auto-fix': true, 'no-history': true } }, { log: l => lines.push(l) });
  assert.equal(fixed.report.autoFix, true);
  assert.ok(fixed.report.results[0].calls.length <= 2);
  assert.match(lines.at(-1), /--auto-fix/);
});
