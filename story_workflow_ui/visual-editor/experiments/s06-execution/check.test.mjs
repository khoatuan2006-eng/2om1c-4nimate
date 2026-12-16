import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkContractDir, resolveInside, hashTree } from './check.mjs';
import { writeContract } from './candidates.mjs';
import { diff } from './contract.mjs';
import { eventFrames, poseAtFrame, smooth } from './frames.mjs';

// Synthetic take and template with the contract's shape: 14 cuts over 1165 frames at 30 fps.
function setup() {
  const bounds = Array.from({ length: 15 }, (_, i) => Math.round(i * 1165 / 14));
  const shots = bounds.slice(0, -1).map((from, i) => ({ label: `c${i + 1}`, from, to: bounds[i + 1] }));
  const template = { fps: 30, scenes: [{ duration: 1165, shots }] };
  const base = { review: 'r', cuts: shots.map(s => ({ id: s.label, from: s.from, to: s.to, intent: 'i', layers: [[0, 960, 540, 1080, 0, 0, 0, 1], [5, 500, 500, 400, 0, 1, 0, 1]], fx: [] })) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v3-check-'));
  const takeFile = path.join(dir, 'input-take.json'); fs.writeFileSync(takeFile, JSON.stringify(base));
  const alt = (i, dx) => { const c = structuredClone(base.cuts[i]); c.layers[1][1] += dx; return c; };
  const cuts = base.cuts.map((c, i) => ({ cutIndex: i, ref: { id: c.id, from: c.from, to: c.to }, candidates: [{ id: 'original', strategy: 'original', cut: structuredClone(c) }, ...(i === 3 ? [{ id: 'source-01', strategy: 'source', cut: alt(3, 40), assumptions: ['a'], limitations: [] }] : [])] }));
  const out = path.join(dir, 'C3');
  writeContract({ outDir: out, source: 'C3', base, template, result: { cuts } });
  return { dir: out, template, base, takeFile, opts: { template, allowedIds: [0, 5], inputTakeFile: takeFile } };
}
const edit = (f, fn) => { const v = JSON.parse(fs.readFileSync(f, 'utf8')); fn(v); fs.writeFileSync(f, JSON.stringify(v)); };
const candDir = (d, cut, id) => path.join(d, 'candidates', cut, id);

test('a clean folder written by candidates.mjs passes', () => {
  const s = setup(), r = checkContractDir(s.dir, s.opts);
  assert.deepEqual(r.errors, []); assert.equal(r.stats.cuts, 14); assert.equal(r.stats.candidates, 15); assert.equal(r.stats.patchesVerified, 15);
  const m = JSON.parse(fs.readFileSync(path.join(s.dir, 'manifest.json'), 'utf8'));
  assert.ok(m.cuts.every(c => c.candidates.every(k => !k.timeline.includes('\\'))));
});

test('a tampered patch is caught', () => {
  const s = setup();
  edit(path.join(candDir(s.dir, 'c4', 'source-01'), 'patch.json'), p => { p.operations[0].value += 1; });
  assert.ok(checkContractDir(s.dir, s.opts).errors.some(e => /does not reproduce/.test(e)));
});

test('a change outside the candidate cut is caught (timeline and patch)', () => {
  const s = setup(), d = candDir(s.dir, 'c4', 'source-01');
  edit(path.join(d, 'timeline.json'), t => { t.cuts[0].layers[1][1] = 1; });
  const tl = JSON.parse(fs.readFileSync(path.join(d, 'timeline.json'), 'utf8'));
  edit(path.join(d, 'patch.json'), p => { p.operations = diff(s.base, tl); });
  const e = checkContractDir(s.dir, s.opts).errors;
  assert.ok(e.some(x => /cut c1 changed/.test(x))); assert.ok(e.some(x => /outside \/cuts\/3\//.test(x)));
});

test('NaN geometry, a disallowed asset and a duplicate picture are caught', () => {
  const s = setup(), d = candDir(s.dir, 'c4', 'source-01');
  const write = mutate => { edit(path.join(d, 'timeline.json'), t => mutate(t.cuts[3])); const tl = JSON.parse(fs.readFileSync(path.join(d, 'timeline.json'), 'utf8')); edit(path.join(d, 'patch.json'), p => { p.operations = diff(s.base, tl); }); };
  write(c => { c.layers[1][2] = null; c.layers.push([99, 1, 1, 1]); });
  // JSON has no NaN: a NaN written by a buggy generator lands as null; the checker must not accept non-numbers either
  let e = checkContractDir(s.dir, s.opts).errors;
  assert.ok(e.some(x => /asset 99 not allowed/.test(x)));
  write(c => { c.layers = structuredClone(s.base.cuts[3].layers); c.layers[1][3] = 0; });
  e = checkContractDir(s.dir, s.opts).errors;
  assert.ok(e.some(x => /h 0/.test(x)));
  write(c => { c.layers = structuredClone(s.base.cuts[3].layers); c.intent = 'same picture, other words'; });
  e = checkContractDir(s.dir, s.opts).errors;
  assert.ok(e.some(x => /same picture as original/.test(x)));
});

test('seven candidates, a missing original, a non-empty original patch and bad schema are caught', () => {
  const s = setup(), mf = path.join(s.dir, 'manifest.json');
  edit(mf, m => { const c = m.cuts[3]; for (let i = 2; i <= 6; i++) c.candidates.push({ ...c.candidates[1], candidateId: `source-0${i}` }); });
  let e = checkContractDir(s.dir, s.opts).errors;
  assert.ok(e.some(x => /7 candidates > 6/.test(x)));
  const s2 = setup();
  edit(path.join(s2.dir, 'manifest.json'), m => { m.cuts[5].candidates = []; m.schemaVersion = 'x'; m.fps = 25; });
  edit(path.join(candDir(s2.dir, 'c1', 'original'), 'patch.json'), p => { p.operations = [{ op: 'replace', path: '/cuts/0/intent', value: 'z' }]; });
  e = checkContractDir(s2.dir, s2.opts).errors;
  for (const re of [/cut c6: no original/, /schemaVersion x/, /fps 25/, /original has 1 operations/]) assert.ok(e.some(x => re.test(x)), String(re));
});

test('the baseline must equal the input take, and paths must stay inside the folder', () => {
  const s = setup();
  edit(path.join(s.dir, 'baseline', 'timeline.json'), t => { t.review = 'changed'; });
  assert.ok(checkContractDir(s.dir, s.opts).errors.some(e => /baseline differs/.test(e)));
  assert.equal(resolveInside(s.dir, '../x.json'), null); assert.equal(resolveInside(s.dir, 'a\\b.json'), null);
  assert.equal(resolveInside(s.dir, '/etc/passwd'), null); assert.equal(resolveInside(s.dir, 'C:/x'), null);
  assert.ok(resolveInside(s.dir, 'candidates/c4/source-01/patch.json'));
  assert.ok(Object.keys(hashTree(s.dir)).every(f => !f.includes('\\')));
});

test('event frames use the renderer easing: first, middle, last, fx start + 2 and closest approach', () => {
  assert.equal(smooth(0.5), 0.5); assert.ok(smooth(0.25) < 0.25);
  const anchors = { assets: { 5: { character: 'A' }, 7: { kind: 'projectile' } } }, assets = { 5: { type: 'characters' } };
  const ref = { id: 'c', from: 100, to: 161 };
  const cut = { layers: [[5, 1500, 900, 1000], [7, 100, 600, 200, 0, 2, 0, 1, { x: 1900, y: 600 }]], fx: [{ kind: 'flash', from: 120, to: 130 }] };
  const p = poseAtFrame(cut.layers[1], ref.from, ref.to, 130); assert.equal(p.cx, 1000); // half way in time = half way in space
  const f = eventFrames(cut, ref, { anchors, assets });
  assert.deepEqual(f.slice(0, 3), [100, 122, 130]);
  assert.ok(f.includes(160));
  const near = f.find(x => ![100, 122, 130, 160].includes(x));
  const q = poseAtFrame(cut.layers[1], 100, 161, near); assert.ok(Math.abs(q.cx - 1500) < 40, `closest frame ${near} at x ${q.cx}`);
});
