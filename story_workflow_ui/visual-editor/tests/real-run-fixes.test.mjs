// Fixes found by the first real Gemini run (2026-12): schema "too many states", repair regressions, plan-id collisions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compactSchema, CORE_KEYS, directorOutputSchema, directorPatchSchema, SCHEMA_LEVELS } from '../agent-runtime/output-schemas.mjs';
import { actorPositionTrack, buildDirectorRepairPrompt, castPalettes, createGeminiProvider } from '../agent-runtime/providers.mjs';
import { autoFixDirection, isPlanRejection, planRejectionMessage } from '../agent-runtime/auto-fix.mjs';
import { keepBestAttempt } from '../agent-runtime/orchestrator.mjs';
import { namespacedPlanId } from '../pipeline/stage4-direct.mjs';

const storyBeats = { episode: 'EP01', scenes: [{ id: 'S01', beats: [{ id: 'b1', quote: 'a' }, { id: 'b2', quote: 'b' }] }] };
const castingLock = { cast: { minh: {}, lan: {} }, locations: { street: {} }, props: { cup: {} } };
const full = directorOutputSchema({ sceneId: 'S01', storyBeats, castingLock });
const keysOf = node => Object.keys(node?.properties ?? {});

test('compactSchema: level 3 keeps only core keys, open objects, no bounds; the full schema is untouched', () => {
  const before = JSON.stringify(full);
  const l3 = compactSchema(full, 3);
  assert.equal(JSON.stringify(full), before, 'pure');
  const beat = l3.properties.beats.items;
  assert.ok(keysOf(beat).every(k => CORE_KEYS.includes(k) || beat.required?.includes(k)));
  // the DSL schema (default): a beat is cuts OR a recipe, and level 3 keeps both ways; actors[] is not in it
  assert.ok(keysOf(beat).includes('cuts') && keysOf(beat).includes('recipe'));
  assert.equal(keysOf(beat).includes('actors'), false);
  assert.ok(keysOf(beat.properties.cuts.items).includes('act'));
  // the older actors[] form keeps its own core keys at level 3
  const legacyBeat = compactSchema(directorOutputSchema({ sceneId: 'S01', storyBeats, castingLock, form: 'legacy' }), 3).properties.beats.items;
  assert.ok(keysOf(legacyBeat).includes('actors') && keysOf(legacyBeat).includes('cuts'));
  assert.equal(keysOf(beat).includes('lightning'), false, 'rare effect fields dropped from the provider copy');
  const text = JSON.stringify(l3);
  assert.equal(/additionalProperties|minItems|maxItems|minLength|anyOf/.test(text), false);
  assert.ok(text.length < JSON.stringify(full).length / 3);
  assert.deepEqual(beat.properties.ref.enum, ['b1', 'b2'], 'small enums survive');
  assert.ok(JSON.stringify(compactSchema(directorPatchSchema(full), 3)).length < 4000);
});

const gemOk = text => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } }));
const tooMany = () => new Response(JSON.stringify({ error: { code: 400, message: 'The specified schema produces a constraint that has too many states for serving.' } }), { status: 400 });

test('schema ladder: a rejected schema steps down levels instead of turning off, and the working level is remembered', async () => {
  const sizes = [];
  const limit = JSON.stringify(compactSchema(full, 3)).length + 10;
  const gem = createGeminiProvider({ apiKeys: ['k'], fetchImpl: async (url, init) => {
    const schema = JSON.parse(init.body).generationConfig.responseJsonSchema;
    sizes.push(schema ? JSON.stringify(schema).length : 0);
    return schema && JSON.stringify(schema).length > limit ? tooMany() : gemOk('{"version":1,"scene":"S01","location":"street","cast":[],"beats":[]}');
  } });
  const first = await gem.directScene({ briefMarkdown: 'b', outputSchema: full });
  assert.deepEqual([first.structured, first.schemaLevel], ['schema', 3]);
  assert.equal(sizes.length, SCHEMA_LEVELS, 'levels 0..3 tried once each');
  const second = await gem.directScene({ briefMarkdown: 'b', outputSchema: full });
  assert.deepEqual([second.structured, second.schemaLevel, sizes.length], ['schema', 3, SCHEMA_LEVELS + 1], 'starts at the remembered level');

  const never = createGeminiProvider({ apiKeys: ['k'], fetchImpl: async (url, init) => JSON.parse(init.body).generationConfig.responseJsonSchema ? tooMany() : gemOk('{"version":1}') });
  assert.equal((await never.directScene({ briefMarkdown: 'b', outputSchema: full })).structured, 'fallback');
});

test('repair prompt: carries each actor position track and the patch rules for jump errors', () => {
  const direction = { beats: [
    { ref: 'b1', actors: [{ who: 'minh', at: 'left' }, { who: 'lan', at: 1360 }] },
    { ref: 'b2', cuts: [{ actors: [{ who: 'lan', at: 960 }] }, { actors: [{ who: 'lan' }] }] },
  ] };
  assert.deepEqual(actorPositionTrack(direction), { minh: 'b1=left', lan: 'b1=1360 → b2[0]=960 → b2[1]=(giữ)' });
  const prompt = buildDirectorRepairPrompt({ currentDirection: direction, guardErrors: ['beat b2[0]: lan nhảy vị trí đột ngột (x=1360 → x=960)'] });
  assert.match(prompt, /ACTOR_POSITIONS.*b1=1360 → b2\[0\]=960/);
  assert.match(prompt, /patches rỗng bị coi là thất bại/);
  assert.match(prompt, /"keep"/);
});

test('guard retries keep the best attempt: more errors roll back, ties and improvements move forward', () => {
  const a1 = { attempt: 1, errors: [1, 2, 3, 4], direction: 'd1' };
  let s = keepBestAttempt(null, a1);
  assert.equal(s.best, a1);
  s = keepBestAttempt(s.best, { attempt: 2, errors: [1], direction: 'd2' });
  assert.equal(s.best.attempt, 2);
  const back = keepBestAttempt(s.best, { attempt: 3, errors: [1, 2, 3], direction: 'd3' });
  assert.deepEqual([back.regressed, back.best.attempt, back.best.direction], [true, 2, 'd2']);
  assert.equal(keepBestAttempt(s.best, { attempt: 3, errors: [9], direction: 'd3' }).best.attempt, 3);
});

test('planNamespace keeps sandbox scene ids apart from the real project (Studio scene ids are global)', () => {
  assert.equal(namespacedPlanId('EP08-S02', {}), 'EP08-S02');
  assert.equal(namespacedPlanId('EP08-S02', { planNamespace: 'TRIAL' }), 'TRIAL-EP08-S02');
  assert.equal(namespacedPlanId('TRIAL-EP08-S02', { planNamespace: 'TRIAL' }), 'TRIAL-EP08-S02', 'idempotent');
  assert.throws(() => namespacedPlanId('EP08-S02', { planNamespace: 'bad ns!' }));
});

test('auto-fix pins a jumping actor with at:"keep" in the named cut, leaves other errors to the model', () => {
  const direction = { beats: [{ ref: 'b3', cuts: [{ actors: [{ who: 'tsunade', at: 960 }] }, { actors: [{ who: 'tsunade', at: 1360 }, { who: 'naruto', at: 'left' }] }] }] };
  const errors = [
    'beat b3[1]: tsunade nhảy vị trí đột ngột (x=960 → x=1360) trên cùng bối cảnh "酒馆大厅" — giữ nguyên "at"',
    'beat b3[0]: [B5] câu thoại có động từ đánh nhưng không có motion',
  ];
  const out = autoFixDirection(direction, errors);
  assert.deepEqual(out.fixed, [{ ref: 'b3', cutIndex: 1, who: 'tsunade' }]);
  assert.equal(out.direction.beats[0].cuts[1].actors[0].at, 'keep');
  assert.equal(out.direction.beats[0].cuts[1].actors[1].at, 'left');
  assert.equal(direction.beats[0].cuts[1].actors[0].at, 1360, 'input not mutated');
  assert.deepEqual(autoFixDirection(out.direction, errors).fixed, [], 'already keep: nothing to do');
});

test('a Studio 400 plan rejection is recognised as a director error and its message (with the real pose list) is kept', () => {
  const err = Object.assign(new Error('Studio POST /api/scene-plans/apply → 400: Kế hoạch cảnh: pose 双手捂下体 "双手捂下体" không có trong Naruto. Có: 1:出拳 2:打电话'), { details: { status: 400 } });
  assert.equal(isPlanRejection(err), true);
  assert.match(planRejectionMessage(err), /^Kế hoạch cảnh: pose 双手捂下体.*Có: 1:出拳/);
  assert.equal(isPlanRejection(Object.assign(new Error('x'), { details: { status: 409 } })), false);
  assert.equal(isPlanRejection(Object.assign(new Error('Studio … → 400: Thiếu projectId'), { details: { status: 400 } })), false);
});

test('repair prompt lists the cast pose/face palettes so the model never invents names', () => {
  const direction = { beats: [{ ref: 'b1', actors: [{ who: 'naruto' }, { who: 'obito' }] }] };
  const lock = { cast: { naruto: { posePalette: { 出拳: '出拳', 摸头: 'gãi đầu' }, facePalette: { 笑: '笑' } }, obito: { posePalette: { 站立: '站立' }, omitFace: true }, lan: { posePalette: { x: 'x' } } } };
  const palettes = castPalettes(direction, lock);
  assert.deepEqual(palettes, { naruto: { pose: ['出拳', '摸头=gãi đầu'], face: ['笑'] }, obito: { pose: ['站立'], face: 'KHÔNG gán face' } });
  const prompt = buildDirectorRepairPrompt({ currentDirection: direction, guardErrors: ['x'], palettes });
  assert.match(prompt, /POSE_FACE_PALETTE.*摸头=gãi đầu/);
  assert.match(prompt, /KHÔNG tự đặt tên pose.face mới/);
});

test('gemini: a timeout / dropped connection on one model falls back to the next model', async () => {
  const models = [];
  const gem = createGeminiProvider({ apiKeys: ['k'], model: 'busy', fallbackModels: ['calm'], retry: { sleep: async () => {} }, fetchImpl: async url => {
    const m = /models\/([^:]+):/.exec(url)[1]; models.push(m);
    if (m === 'busy') throw new Error('The operation was aborted due to timeout');
    return gemOk('{"version":1}');
  } });
  const out = await gem.directScene({ briefMarkdown: 'b' });
  assert.deepEqual([out.model, out.fallbackFrom], ['calm', 'busy']);
  assert.deepEqual(models, ['busy', 'busy', 'calm'], 'network errors retried once on the same model, then fall back');
  const waits = [];
  const dead = createGeminiProvider({ apiKeys: ['k'], fallbackModels: [], retry: { sleep: async () => {} }, sleep: async ms => { waits.push(ms); }, fetchImpl: async () => { throw new Error('fetch failed'); } });
  await assert.rejects(dead.directScene({ briefMarkdown: 'b' }), e => e.code === 'PROVIDER_NETWORK' && /wait30s.*wait60s/.test(e.message));
  assert.deepEqual(waits, [30000, 60000], 'all models down: wait 30s then 60s before giving up');
});

test('overload backoff: every model 503 → wait, then the whole chain succeeds; quota (429) never waits', async () => {
  let calls = 0; const waits = [];
  const gem = createGeminiProvider({ apiKeys: ['k'], model: 'a', fallbackModels: ['b'], retry: { sleep: async () => {}, attempts: 1 }, sleep: async ms => { waits.push(ms); }, fetchImpl: async () => {
    calls++;
    if (calls <= 2) return new Response(JSON.stringify({ error: { message: 'high demand' } }), { status: 503 });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"version":1}' }] } }], usageMetadata: {} }), { status: 200 });
  } });
  const out = await gem.directScene({ briefMarkdown: 'b' });
  assert.equal(out.model, 'a'); assert.deepEqual(waits, [30000]);
  const quotaWaits = [];
  const q = createGeminiProvider({ apiKeys: ['k'], fallbackModels: [], retry: { sleep: async () => {} }, sleep: async ms => { quotaWaits.push(ms); }, fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'quota' } }), { status: 429 }) });
  await assert.rejects(q.directScene({ briefMarkdown: 'b' }), e => e.code === 'PROVIDER_QUOTA');
  assert.deepEqual(quotaWaits, []);
});

test('a valid plan beats an invalid one even with more errors (invalid plans hide the rule checks)', () => {
  const invalid = { attempt: 1, errors: [1, 2], direction: 'd1', planInvalid: true };
  const valid = keepBestAttempt(invalid, { attempt: 2, errors: [1, 2, 3], direction: 'd2', planInvalid: false });
  assert.deepEqual([valid.regressed, valid.best.attempt], [false, 2]);
  const back = keepBestAttempt(valid.best, { attempt: 3, errors: [1], direction: 'd3', planInvalid: true });
  assert.deepEqual([back.regressed, back.best.attempt], [true, 2]);
});

test('auto-fix pins a jumping actor through the following cuts that repeat the new spot, until it really moves', async () => {
  const { autoFixDirection } = await import('../agent-runtime/auto-fix.mjs');
  const a = (at, extra = {}) => ({ actors: [{ who: 'lan', at, ...extra }] });
  const dir = { beats: [{ ref: 'b1', cuts: [a('left')] }, { ref: 'b2', cuts: [a('center'), a('center'), a('center', { motion: 'dash-right' })] }, { ref: 'b3', ...a('center') }] };
  const { direction, fixed } = autoFixDirection(dir, ['beat b2[0]: lan nhảy vị trí đột ngột (x=560 → x=960)']);
  assert.deepEqual(direction.beats[1].cuts.map(c => c.actors[0].at), ['keep', 'keep', 'center']);
  assert.equal(direction.beats[2].actors[0].at, 'center', 'stops at the real move');
  assert.equal(fixed.length, 2);
  assert.ok(!JSON.stringify(direction).includes('__ref'));
  assert.equal(dir.beats[1].cuts[0].actors[0].at, 'center', 'input untouched');
});
