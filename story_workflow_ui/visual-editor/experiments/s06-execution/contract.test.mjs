import test from 'node:test';
import assert from 'node:assert/strict';
import { diff, applyPatch, canonical, visualHash, geometryProblems, hash, deepFreeze } from './contract.mjs';

const roundtrip = (a, b) => { const ops = diff(a, b); assert.equal(canonical(applyPatch(a, ops)), canonical(b)); for (const o of ops) assert.ok(['add', 'remove', 'replace'].includes(o.op)); return ops; };

test('diff/applyPatch round trip: scalars, nested objects, arrays growing and shrinking', () => {
  const a = { cuts: [{ id: 'c1', layers: [[1, 2, 3], [4, 5, 6, 0, 0, 0, 1, { x: 1 }]], fx: [{ kind: 'mood' }] }, { id: 'c2', layers: [] }] };
  const b = structuredClone(a);
  b.cuts[0].layers[1][7].x = 9; b.cuts[0].layers[1][7].y = 2; b.cuts[0].layers.push([7, 7, 7]); b.cuts[0].fx = [];
  b.cuts[1].layers.push([1, 1, 1], [2, 2, 2]);
  const ops = roundtrip(a, b);
  assert.ok(ops.every(o => o.path.startsWith('/cuts/')));
  roundtrip(b, a); // shrinking: removals from the end
  const c = { arr: [1, 2, 3, 4, 5] }; roundtrip(c, { arr: [1] }); roundtrip({ arr: [1] }, c);
  assert.deepEqual(diff(a, structuredClone(a)), []);
});

test('keys with / and ~ are escaped; type changes become replace; removed keys become remove', () => {
  const a = { 'a/b': 1, 'c~d': { x: 1 }, gone: true, t: [1] }, b = { 'a/b': 2, 'c~d': { x: 1, y: 2 }, t: { 0: 1 } };
  const ops = roundtrip(a, b);
  assert.ok(ops.some(o => o.path === '/a~1b')); assert.ok(ops.some(o => o.path === '/c~0d/y'));
  assert.ok(ops.some(o => o.op === 'remove' && o.path === '/gone')); assert.ok(ops.some(o => o.op === 'replace' && o.path === '/t'));
});

test('applyPatch refuses other ops and bad paths, and never mutates its input', () => {
  const a = deepFreeze({ cuts: [{ layers: [[1]] }] });
  assert.throws(() => applyPatch(a, [{ op: 'move', from: '/cuts/0', path: '/x' }]), /not allowed/);
  assert.throws(() => applyPatch(a, [{ op: 'replace', path: '/cuts/3/layers', value: [] }]), /bad/);
  assert.throws(() => applyPatch(a, [{ op: 'remove', path: '/cuts/0/nope' }]), /missing/);
  const out = applyPatch(a, [{ op: 'replace', path: '/cuts/0/layers/0/0', value: 2 }]);
  assert.equal(out.cuts[0].layers[0][0], 2); assert.equal(a.cuts[0].layers[0][0], 1);
});

test('visualHash ignores intent and id, sees layer and fx changes, fills tuple defaults', () => {
  const c = { id: 'b1', intent: 'x', layers: [[0, 960, 540, 1080], [5, 1, 2, 3, 0, 1, 0, 1]], fx: [{ kind: 'mood', preset: 'tension' }] };
  assert.equal(visualHash(c), visualHash({ ...c, id: 'b9', intent: 'different words' }));
  assert.equal(visualHash(c), visualHash({ ...c, layers: [[0, 960, 540, 1080, 0, 0, 0, 1], c.layers[1]] }));
  assert.notEqual(visualHash(c), visualHash({ ...c, layers: [c.layers[0], [5, 1, 2, 3, 10, 1, 0, 1]] }));
  assert.notEqual(visualHash(c), visualHash({ ...c, fx: [] }));
  assert.equal(visualHash(c), visualHash({ ...c, layers: [c.layers[0], [5, 1.001, 2, 3, 0, 1, 0, 1]] })); // float noise below 0.01
  assert.match(hash('x'), /^[0-9a-f]{16}$/);
});

test('geometryProblems catches NaN, Infinity, non-positive size and opacity out of range', () => {
  assert.deepEqual(geometryProblems({ layers: [[1, 0, 0, 10, 0, 0, 0, 1, { h: 20, o: 0.5 }]], fx: [{ x: 1 }] }), []);
  const p = geometryProblems({ layers: [[1, NaN, 0, 0], [1, 0, 0, 10, 0, 0, 0, 1.5], [1, 0, 0, 10, 0, 0, 0, 1, { h: -1 }]], fx: [{ x: Infinity }] });
  assert.ok(p.some(x => /NaN/.test(x))); assert.ok(p.some(x => /Infinity/.test(x)));
  assert.ok(p.some(x => /h 0/.test(x))); assert.ok(p.some(x => /opacity 1.5/.test(x))); assert.ok(p.some(x => /end.h -1/.test(x)));
});
