import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCases, scoreCases } from './mutants.mjs';
import { checkTimeline, readJson, INPUTS } from './contract.mjs';

const cases = buildCases();

test('every category has right and wrong cases, plus the jump and close-crop controls', () => {
  const cats = new Set(cases.map(c => c.category));
  for (const cat of ['source', 'direction', 'face-cover', 'face-cut', 'fx-missing', 'early-mist']) {
    assert.ok(cases.some(c => c.category === cat && c.label === 'valid' && !c.holdout), `${cat} valid`);
    assert.ok(cases.some(c => c.category === cat && c.label === 'defect' && !c.holdout), `${cat} defect`);
    assert.ok(cats.has(cat));
  }
  assert.ok(cases.some(c => c.id === 'cut-jump' && c.label === 'valid'));
  assert.ok(cases.some(c => c.id === 'cut-close-crop' && c.label === 'valid'));
  const ids = cases.map(c => c.id); assert.equal(new Set(ids).size, ids.length);
});

test('a holdout share is kept aside', () => {
  const h = cases.filter(c => c.holdout).length;
  assert.ok(h / cases.length >= 0.2 && h / cases.length <= 0.4, `holdout ${h}/${cases.length}`);
});

test('every case still meets the contract; water ids put a case in the separate water set', () => {
  const template = readJson(INPUTS.template), assets = readJson(INPUTS.assets);
  for (const k of cases) {
    const r = checkTimeline(k.take, template, assets);
    assert.ok(r.ok, `${k.id}: ${r.errors.join('; ')}`);
    assert.equal(r.idSet, k.set, `${k.id} uses ${r.idsUsed}`);
  }
});

test('labels do not come from the audit', () => {
  const src = readFileSync(new URL('./mutants.mjs', import.meta.url), 'utf8');
  assert.ok(!/from '\.\/audit\.mjs'/.test(src) && !/from '\.\/geometry\.mjs'/.test(src));
});

test('scoring counts TP/FP/FN/TN/UNKNOWN against denominators', () => {
  const pick = ids => cases.filter(c => ids.includes(c.id));
  const sub = pick(['src-clean', 'src-chest', 'src-behind', 'src-jitter']);
  // a fake audit: fails src-chest, UNKNOWN on src-behind, fails src-jitter (false alarm)
  const fake = take => {
    const k = sub.find(c => c.take === take);
    const status = { 'src-chest': 'fail', 'src-behind': 'UNKNOWN', 'src-jitter': 'fail', 'src-clean': 'pass' }[k.id];
    return [{ cutId: 'b24.4', frame: 204, rule: 'S1', status, observed: 'x' }];
  };
  const { table } = scoreCases(sub, fake);
  assert.deepEqual({ ...table.source, recall: undefined, precision: undefined }, { TP: 1, FP: 1, FN: 0, TN: 1, UNKNOWN: 1, defects: 2, valids: 2, recall: undefined, precision: undefined });
  assert.equal(table.source.recall, 0.5);
  assert.equal(table.source.precision, 0.5);
});
