// Director Bench: scenes built around defects already seen (and the human review labels). The bench must pass the
// gold directions, catch every known-bad one, show which traps the guard only warns about, and account cost and time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allCases, historyRow, labeledCases, main, redactSecrets, runDirectorBench, runFileName, trapHits, formatDirectorBench } from '../evals/director-bench.mjs';
import { DIRECTOR_BENCH_CASES } from '../evals/director-bench-cases.mjs';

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

// Khoa's real run (DeepSeek on DB03): the self-repair made the DSL worse (2 → 4 errors) and the scene never compiled,
// yet the bench gave 40 points because no C12 finding was seen. Nothing compiled means nothing was measured.
const db03 = () => DIRECTOR_BENCH_CASES.find(c => c.id.startsWith('DB03'));
const broken = (level) => {
  const d = structuredClone(db03().gold);
  d.beats[0].actors[0].motion = 'turn-around';             // not a motion preset
  if (level >= 2) { d.beats[1].act = { hero: { pose: 'giận' } }; d.beats[0].shot = 'mid'; d.characters = ['hero']; }
  return d;
};
const scripted = (steps, seen = []) => ({
  directScene: async input => { seen.push(structuredClone(input)); return { direction: structuredClone(steps[input.attempt - 1](input)), usage: { inputTokens: 3000, outputTokens: 700 }, durationMs: 10, model: 'gemini-2.5-flash' }; },
});

test('a scene that does not compile scores 0 and its traps are "not measured", never "avoided"', async () => {
  const report = await runDirectorBench({ director: 'fake-model', provider: scripted([() => broken(1), () => broken(2)]), cases: [db03()] });
  const r = report.results[0];
  assert.equal(r.compiled, false);
  assert.equal(r.score, 0, 'was 40 before: the missing C12 finding counted as a pass');
  assert.deepEqual(r.traps.map(t => [t.rule, t.sprung, t.measured]), [['C12', false, false]]);
  assert.equal(report.summary.notCompiled, 1);
  assert.equal(report.summary.trapsUnmeasured, 1);
  assert.equal(report.summary.score, 0);
  // the worse repair is caught: attempt 2 had more errors, so attempt 1 is what the report (and the next repair) keeps
  assert.equal(r.regressions.length, 1);
  assert.equal(r.regressions[0].keptAttempt, 1);
  assert.ok(r.regressions[0].errors > r.firstErrors);
  assert.equal(r.finalErrors, r.firstErrors);
  assert.equal(r.calls[1].regressed, true);
  const text = formatDirectorBench(report);
  assert.match(text, /không biên dịch/);
  assert.match(text, /chưa đo C12/);
  assert.match(text, /giữ lượt 1/);
});

test('a repair round that breaks a compiled scene is rolled back; the next repair starts from the best attempt', async () => {
  const seen = [];
  const c = db03();
  const report = await runDirectorBench({ director: 'fake-model', rounds: 3, provider: scripted([() => c.bad, () => broken(2), () => c.gold], seen), cases: [c] });
  const r = report.results[0];
  assert.equal(r.clean, true);
  assert.equal(r.score, 90, 'clean and C12 avoided on the kept scene; the first draft had errors');
  assert.deepEqual(r.regressions.map(x => [x.attempt, x.compiled, x.keptAttempt]), [[2, false, 1]]);
  assert.equal(r.keptAttempt, 3);
  // attempt 3 is repaired from attempt 1 (the bad but compiled scene), with attempt 1's C12 errors, not the broken one
  assert.deepEqual(seen[2].currentDirection, c.bad);
  assert.ok(seen[2].guardErrors.some(e => e.includes('[C12]')), seen[2].guardErrors.join(' | '));
  assert.ok(!seen[2].guardErrors.some(e => e.startsWith('Kế hoạch cảnh')));
  // the repair gets what production gives it: story quotes and the cast's pose/face palettes
  assert.equal(seen[1].storyQuotes.b1, c.quotes.b1);
  assert.ok(seen[1].palettes.hero?.pose?.length, JSON.stringify(seen[1].palettes));
});

test('every round keeps the JSON the model wrote, what it was asked to fix, and what came out; keys never reach the file', async () => {
  const c = db03(), key = 'sk-bench-test-0123456789abcdefXYZ';
  const patch = { patches: [{ ref: 'b1', cutIndex: 0, set: { look: 'rival' } }], _note: `leaked ${key}` };
  const provider = {
    directScene: async input => input.attempt === 1
      ? { direction: structuredClone(c.bad), raw: structuredClone(c.bad), mode: 'full', usage: { inputTokens: 10, outputTokens: 10 }, model: 'gemini-2.5-flash' }
      : { direction: structuredClone(c.gold), raw: patch, mode: 'patch', usage: { inputTokens: 10, outputTokens: 10 }, model: 'gemini-2.5-flash' },
  };
  const dir = mkdtempSync(join(tmpdir(), 'db-rounds-')), out = join(dir, 'run.json'), lines = [];
  const prev = process.env.BENCH_TEST_API_KEY;
  process.env.BENCH_TEST_API_KEY = key;
  try {
    const { report } = await main({ flags: { director: 'fake-model', cases: 'DB03', out, 'no-history': true, 'no-save': true } }, { log: l => lines.push(l), provider });
    const [r1, r2] = report.results[0].rounds;
    assert.deepEqual([r1.attempt, r1.from, r1.mode, r1.sentErrors.length, r1.compiled], [1, null, 'full', 0, true]);
    assert.ok(r1.errors.some(e => e.includes('[C12]')));
    assert.deepEqual(r1.raw, c.bad);
    assert.deepEqual([r2.attempt, r2.from, r2.mode], [2, 1, 'patch']);
    assert.deepEqual(r2.sentErrors, r1.errors, 'the repair was given exactly round 1\'s errors');
    assert.deepEqual(r2.raw.patches, patch.patches, 'the patch as the model wrote it, before it was applied');
    assert.deepEqual(r2.direction, c.gold, 'and the direction it produced');
    const saved = readFileSync(out, 'utf8');
    assert.ok(!saved.includes(key), 'the key is redacted');
    assert.match(saved, /leaked \[đã ẩn\]/);
    assert.match(lines.join('\n'), /DB03-noi-quay-lung lượt 2 \(sửa từ lượt 1, \d+ lỗi gửi kèm\): bản vá → 0 lỗi, biên dịch được/);
  } finally {
    if (prev === undefined) delete process.env.BENCH_TEST_API_KEY; else process.env.BENCH_TEST_API_KEY = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('secrets are redacted by value and by shape; the run file is named by time, model and cases', () => {
  const env = { OPENAI_API_KEY: 'abcdefghijklmnop1234', HOME: '/home/x' };
  const out = redactSecrets({ a: ['x abcdefghijklmnop1234 y', 'AIza' + 'Q'.repeat(35)], b: 'Bearer abcdefghijklmnopqrstu', home: '/home/x' }, { env });
  assert.deepEqual(out, { a: ['x [đã ẩn] y', '[đã ẩn]'], b: '[đã ẩn]', home: '/home/x' });
  assert.equal(runFileName({ at: '2026-12-14T13:55:51.212Z', model: 'deepseek-v4-pro', results: [{ id: 'DB03-noi-quay-lung' }] }), '2026-12-14T13-55-51-212Z-deepseek-v4-pro-DB03.json');
});
