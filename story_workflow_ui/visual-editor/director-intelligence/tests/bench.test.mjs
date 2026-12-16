import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSemanticBench, acceptance } from '../semantic-bench.mjs';

const r = runSemanticBench();

test('every labeled intent fixture is valid', () => {
  assert.deepEqual(r.intentChecks.filter(c => !c.ok), []);
});

test('every gold and defect direction compiles (defects are semantic, not syntax)', () => {
  for (const row of r.rows.filter(x => x.kind !== 'unsupported')) assert.deepEqual(row.compileErrors, [], `${row.case}/${row.variant}`);
});

test('acceptance targets (each on its own, no composite)', () => {
  const ok = acceptance(r.metrics);
  assert.ok(ok.missingActionDetection, r.metrics.missingActionDetection.text);
  assert.ok(ok.falsePositiveRate, r.metrics.falsePositiveRate.text);
  assert.ok(ok.visualPassWithoutObservation);
  assert.ok(ok.unsupportedSuggestions);
});

test('repair guard rails hold', () => {
  assert.deepEqual(r.guard, { regressionCaught: true, outOfScopeRejected: true, noProgressStops: true, maxRoundsStops: true });
});
