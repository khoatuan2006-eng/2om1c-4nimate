// Agent Bench scoring: requirement matchers and speech checks on hand-made directions (no preproduction needed).
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchRequirement, speechChecks, scoreBench, compareBench } from '../evals/agent-bench.mjs';
import { BENCH_CASES } from '../evals/agent-bench-cases.mjs';

const direction = {
  stage: { props: { table: 'center' } },
  beats: [
    { ref: 'b1', speech: { who: 'hero', fromQuote: true }, cuts: [
      { actors: [{ who: 'hero', motion: [{ type: 'dash-right', frames: 12 }, { type: 'stop' }] }] },
      { props: [{ prop: 'fireball', motion: 'throw-right' }], impactFrame: 'bw' },
    ] },
    { ref: 'b2', cuts: [{ props: [{ prop: 'fireBreath' }], particles: 'smoke', actors: [{ who: 'rival', emote: 'shock' }] }] },
    { ref: 'b3', leave: ['hero'], speech: { who: 'hero', fromQuote: true } },
  ],
};

test('moving prop needs motion, path or a travelling enter', () => {
  assert.equal(matchRequirement(direction, { beat: 'b1', any: [{ prop: ['fireball'], moving: true }] }).ok, true);
  assert.equal(matchRequirement(direction, { beat: 'b2', any: [{ prop: ['fireBreath'], moving: true }] }).ok, false);
  assert.equal(matchRequirement(direction, { beat: 'b2', any: [{ prop: ['fireBreath'] }] }).ok, true);
});

test('motion globs read strings and motion chains; fx, particles, emote and exit match per beat', () => {
  assert.match(matchRequirement(direction, { beat: 'b1', any: [{ motion: ['dash-*'] }] }).by, /hero:dash-right/);
  assert.equal(matchRequirement(direction, { beat: 'b1', any: [{ fx: ['impactFrame'] }] }).ok, true);
  assert.equal(matchRequirement(direction, { beat: 'b2', any: [{ fx: ['impactFrame'] }] }).ok, false, 'fx of another beat does not count');
  assert.equal(matchRequirement(direction, { beat: 'b2', any: [{ particles: ['smoke'] }] }).ok, true);
  assert.equal(matchRequirement(direction, { beat: 'b2', any: [{ emote: ['shock'] }] }).ok, true);
  assert.equal(matchRequirement(direction, { beat: 'b3', any: [{ exit: true }] }).ok, true);
  assert.equal(matchRequirement(direction, { beat: 'b9', any: [{ exit: true }] }).ok, false, 'missing beat fails');
});

test('speech: quoted beats need a speech, narration beats must not read the quote as speech', () => {
  const story = { beats: [
    { id: 'b1', dialogue: [{ quoted: true }] },
    { id: 'b2', dialogue: [{ quoted: true }] },
    { id: 'b3', dialogue: [{ quoted: false }] },
  ] };
  const res = speechChecks(direction, story);
  assert.deepEqual(res.map(r => r.ok), [true, false, false]);
});

test('scoreBench passes only with a clean guard and full coverage', () => {
  const benchCase = { actions: [{ beat: 'b1', what: 'cầu lửa bay', any: [{ prop: ['fireball'], moving: true }] }] };
  const story = { beats: [{ id: 'b1', quote: 'x', dialogue: [{ quoted: true }] }] };
  const ok = scoreBench({ benchCase, direction, sceneStory: story, castingLock: { props: {} }, seriesBible: {}, guard: { errors: [] } });
  assert.equal(ok.passed, true);
  assert.equal(ok.actionCoverage, 1);
  const blocked = scoreBench({ benchCase, direction, sceneStory: story, castingLock: { props: {} }, seriesBible: {}, guard: { errors: ['x'] } });
  assert.equal(blocked.passed, false);
});

test('compareBench reports deltas per case', () => {
  const mk = (cov, passed) => ({ mode: 'agent-bench', summary: { avgActionCoverage: cov, avgSpeechCoverage: 1, avgPropUsage: null, passed: passed ? 1 : 0 }, results: [{ id: 'a', actionCoverage: cov, passed }] });
  const c = compareBench(mk(1, true), mk(0.5, false));
  assert.equal(c.actionCoverageDelta, 0.5);
  assert.equal(c.passedDelta, 1);
  assert.deepEqual(c.rows[0], { id: 'a', before: 0.5, after: 1, passedBefore: false, passedAfter: true });
});

test('bench cases are well formed', () => {
  const ids = new Set();
  for (const c of BENCH_CASES) {
    assert.ok(!ids.has(c.id), `duplicate ${c.id}`); ids.add(c.id);
    assert.match(c.episode, /^ep\d+$/); assert.match(c.scene, /^S\d+$/);
    for (const a of c.actions) {
      assert.match(a.beat, /^b\d+$/); assert.ok(a.what);
      assert.ok(a.any.length && a.any.every(m => ['prop', 'motion', 'fx', 'particles', 'emote', 'exit'].some(k => k in m)), `${c.id} ${a.beat}`);
    }
  }
  assert.ok(BENCH_CASES.some(c => c.kind.startsWith('combat')) && BENCH_CASES.some(c => c.kind.startsWith('dialogue')));
});

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkPaidRun, runBenchCase, verifyResult, runFingerprint, ruleFindings } from '../evals/agent-bench.mjs';
import { BudgetTracker } from '../agent-runtime/budget.mjs';
import { PREPRODUCTION_ROOT, readJson } from '../pipeline/common.mjs';

test('paid runs: one scene, explicit model, explicit https gateway, key present, cap ≤ 1 USD', () => {
  const one = [BENCH_CASES[0]], two = BENCH_CASES.slice(0, 2);
  const env = { ANTHROPIC_BASE_URL: 'https://gw.example/v1', OPENAI_API_KEY: 'k' };
  const ok = checkPaidRun({ providerName: 'anthropic', flags: { model: 'm' }, cases: one, env });
  assert.equal(ok.ok, true); assert.equal(ok.host, 'gw.example'); assert.equal(ok.keyVar, 'OPENAI_API_KEY'); assert.equal(ok.maxCost, 0.2);
  assert.ok(!JSON.stringify(ok).includes('"k"'), 'never returns the key');
  assert.equal(checkPaidRun({ providerName: 'anthropic', flags: { model: 'm' }, cases: two, env }).ok, false);
  assert.equal(checkPaidRun({ providerName: 'anthropic', flags: {}, cases: one, env }).ok, false);
  assert.equal(checkPaidRun({ providerName: 'anthropic', flags: { model: 'm' }, cases: one, env: { OPENAI_API_KEY: 'k' } }).ok, false, 'no silent api.anthropic.com fallback');
  assert.equal(checkPaidRun({ providerName: 'anthropic', flags: { model: 'm' }, cases: one, env: { ...env, ANTHROPIC_BASE_URL: 'http://gw.example' } }).ok, false);
  assert.equal(checkPaidRun({ providerName: 'anthropic', flags: { model: 'm', 'max-cost': '5' }, cases: one, env }).ok, false);
  assert.equal(checkPaidRun({ providerName: 'anthropic', flags: { model: 'm' }, cases: one, env: { ANTHROPIC_BASE_URL: env.ANTHROPIC_BASE_URL } }).ok, false, 'missing key');
});

test('--show picks the guard findings of the named rule codes, errors first', () => {
  const guard = { errors: ['b1[1]: [C12] quay mặt', 'b2[1]: [E8] thiếu chữ'], warnings: ['b3[1]: [C13] vật bay "fx1" rơi hụt', 'b4[1]: [C11] đứng sát', 'b5[1]: [C130] khác mã'] };
  assert.deepEqual(ruleFindings(guard, ['C13']), ['⚠ b3[1]: [C13] vật bay "fx1" rơi hụt']);
  assert.deepEqual(ruleFindings(guard, ['[C12]', ' C11 ']), ['✗ b1[1]: [C12] quay mặt', '⚠ b4[1]: [C11] đứng sát']);
  assert.deepEqual(ruleFindings(guard, []), []);
  assert.deepEqual(ruleFindings({ errors: undefined, warnings: undefined }, ['C13']), [], 'a failed case has no guard');
});

test('fingerprint carries the code hash and gateway host only', () => {
  const f = runFingerprint({ maxAttempts: 3, maxCostUsd: 0.2, baseUrl: 'https://gw.example/v1?x' });
  assert.match(f.codeHash, /^[0-9a-f]{64}$/); assert.equal(f.gatewayHost, 'gw.example');
});

const s03 = BENCH_CASES.find(c => c.id === 'ep09-S03');
const goldFile = join(PREPRODUCTION_ROOT, 'naruto-hac-hoa', 'ep09', 'scenes', 'S03.json');
test('repair loop + trace + verify on a real scene (fake model, no API)', { skip: !existsSync(goldFile) && 'preproduction không có trên máy này' }, async () => {
  const gold = readJson(goldFile);
  const broken = structuredClone(gold); broken.beats[0].cuts = [{ ...broken.beats[0].cuts?.[0], shot: 'not-a-shot' }, ...(broken.beats[0].cuts ?? []).slice(1)];
  const seen = [];
  const fake = { name: 'fake', model: 'mock-agent', async directScene({ attempt, guardErrors }) { seen.push(guardErrors.length); return { direction: structuredClone(attempt === 1 ? broken : gold), usage: { inputTokens: 1000, outputTokens: 200 }, model: 'mock-agent' }; } };
  const r = await runBenchCase(s03, { provider: fake, budget: new BudgetTracker({ maxCostUsd: 1, maxTotalCalls: 5 }), maxAttempts: 3 });
  assert.equal(r.attempts, 2); assert.ok(r.firstGuardErrors > 0); assert.equal(r.finalGuardErrors, 0);
  assert.deepEqual(seen.map(n => n > 0), [false, true], 'the repair call receives the guard errors');
  assert.equal(r.trace.length, 2); assert.ok(r.trace[0].guardErrorsBeforeFix.length > 0); assert.equal(r.actionCoverage, 1);

  const dir = mkdtempSync(join(tmpdir(), 'bench-verify-'));
  try {
    const report = { mode: 'agent-bench', run: runFingerprint({}), results: [r] };
    const file = join(dir, 'r.json'); writeFileSync(file, JSON.stringify(report));
    assert.equal((await verifyResult(file, { log: () => {} })).ok, true);
    writeFileSync(file, JSON.stringify({ ...report, results: [{ ...r, actionCoverage: 0.5 }] }));
    const bad = await verifyResult(file, { log: () => {} });
    assert.equal(bad.ok, false); assert.ok(bad.issues.some(i => /actionCoverage/.test(i)));
    process.exitCode = 0;
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
