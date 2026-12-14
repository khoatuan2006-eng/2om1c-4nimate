// Director Bench: scenes built around defects already seen (and the human review labels). The bench must pass the
// gold directions, catch every known-bad one, show which traps the guard only warns about, and account cost and time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { allCases, historyRow, labeledCases, main, runDirectorBench, trapHits, formatDirectorBench } from './evals/director-bench.mjs';
import { DIRECTOR_BENCH_CASES } from './evals/director-bench-cases.mjs';

const byId = report => new Map(report.results.map(r => [r.id, r]));

test('gold directions: every built case is clean with no trap sprung, and the run is free', async () => {
  const report = await runDirectorBench({ director: 'gold', cases: DIRECTOR_BENCH_CASES });
  for (const r of report.results) {
    assert.equal(r.clean, true, `${r.id}: ${r.errors.join(' | ')}`);
    assert.deepEqual(r.traps.filter(t => t.sprung), [], r.id);
    assert.equal(r.score, 100, r.id);
  }
  assert.equal(report.summary.costUsd, 0);
  assert.ok(report.summary.estimate['gemini-2.5-flash'] > 0, 'a real run is estimated from the brief size');
  assert.ok(report.summary.ms.total >= report.summary.ms.compile);
});

test('known-bad directions: the bench catches every trap, and names the ones the guard only warns about', async () => {
  const report = await runDirectorBench({ director: 'bad', cases: DIRECTOR_BENCH_CASES });
  const res = byId(report);
  for (const c of DIRECTOR_BENCH_CASES.filter(c => c.bad)) {
    const r = res.get(c.id);
    assert.ok(r.traps.every(t => t.sprung), `${c.id}: every trap springs on the bad direction`);
    assert.ok(r.score < 100, c.id);
    assert.deepEqual(r.slipped, r.traps.filter(t => t.sprung && !t.blocking).map(t => t.rule), `${c.id}: slipped = sprung but not blocking`);
  }
  // today the guard blocks the speaker looking away and the jump on a camera change, and only warns about
  // a thrown object or a run going through someone (they would reach the render)
  assert.deepEqual(DIRECTOR_BENCH_CASES.filter(c => c.bad).map(c => [c.id, res.get(c.id).slipped]).filter(([, s]) => s.length).map(([id]) => id).sort(), ['DB01-kunai-qua-nguoi', 'DB02-chay-xuyen-nguoi']);
  assert.ok(report.summary.slipped >= 2);
});

test('bad first, gold on repair: blocking traps are repaired in the loop (two attempts), warnings are not', async () => {
  const res = byId(await runDirectorBench({ director: 'bad-then-gold', cases: DIRECTOR_BENCH_CASES }));
  for (const id of ['DB03-noi-quay-lung', 'DB04-doi-may-nhay-cho']) {
    const r = res.get(id);
    assert.equal(r.attempts, 2, id); assert.ok(r.firstErrors > 0, id); assert.equal(r.finalErrors, 0, id);
    assert.equal(r.score, 90, `${id}: clean and no trap, but not on the first try`);
  }
  assert.equal(res.get('DB01-kunai-qua-nguoi').attempts, 1, 'a warning never sends the director back');
});

test('review labels become cases: Khoa\'s camera-jump note on ep08 S01 replays the reviewed plan on stand-in art', async () => {
  const [label] = labeledCases().filter(c => c.id === 'label-ep08-S01');
  assert.ok(label, 'the revise label is loaded');
  assert.deepEqual(label.traps.map(t => t.rule), ['C2']);
  assert.ok(label.traps[0].cuts.includes('b8.2'));
  assert.ok(allCases().some(c => c.id === 'label-ep08-S01'));
  const report = await runDirectorBench({ director: 'replay', cases: [label] });
  const r = report.results[0];
  assert.equal(r.standIn, true);
  assert.notEqual(r.draftScore, null, 'the reviewed plan compiles on stand-in art and is measured');
  // the compiler now holds the eye trace across the camera change: the reviewer's jump is gone from the staged plan
  assert.equal(r.traps[0].sprung, false, r.traps[0].hits.join(' | '));
  // gold/bad directors have nothing to replay for a label case
  assert.match((await runDirectorBench({ director: 'gold', cases: [label] })).results[0].skipped, /replay/);
});

test('a model run is accounted: tokens and time per call, cost from the model rates, capped by budget', async () => {
  const gold = DIRECTOR_BENCH_CASES[0].gold;
  const provider = { directScene: async () => ({ direction: structuredClone(gold), usage: { inputTokens: 5000, outputTokens: 1500 }, durationMs: 1200, model: 'gemini-2.5-flash' }) };
  const report = await runDirectorBench({ director: 'fake-model', provider, cases: [DIRECTOR_BENCH_CASES[0]] });
  const r = report.results[0];
  assert.equal(r.costUsd, 0.00525);
  assert.deepEqual(r.calls.map(c => [c.model, c.inputTokens, c.outputTokens, c.ms]), [['gemini-2.5-flash', 5000, 1500, 1200]]);
  assert.equal(r.ms.model, 1200);
  assert.equal(historyRow(report).perCase[r.id].costUsd, 0.00525);
  await assert.rejects(() => runDirectorBench({ director: 'fake-model', provider, cases: DIRECTOR_BENCH_CASES, maxCostUsd: 0.006 }), /ngân sách|budget|vượt/i);
  assert.match(formatDirectorBench(report), /\$0\.0053/);
});

test('a paid director needs --real-api, one case and a model; offline directors need nothing', async () => {
  await assert.rejects(() => main({ flags: { director: 'anthropic', 'no-history': true } }, { log: () => {} }), /--real-api/);
  await assert.rejects(() => main({ flags: { director: 'anthropic', 'real-api': true, 'no-history': true } }, { log: () => {} }), /MỘT cảnh|--model/);
  const { report } = await main({ flags: { director: 'gold', cases: 'DB03', 'no-history': true } }, { log: () => {} });
  assert.deepEqual(report.results.map(r => r.id), ['DB03-noi-quay-lung']);
});

test('a trap matches its rule code, or its pattern, and only in its cuts when it names them', () => {
  const f = ['beat b8[1]: [C2] camera nhảy ngang ~300px', 'beat b3[0]: [C2] camera nhảy ngang ~280px', 'beat b2: rival nhảy vị trí đột ngột'];
  assert.equal(trapHits({ rule: 'C2' }, f).length, 2);
  assert.equal(trapHits({ rule: 'C2', cuts: ['b8.2'] }, f).length, 1);
  assert.equal(trapHits({ rule: 'C2', match: /nhảy vị trí|\[C2\]/ }, f).length, 3);
});
