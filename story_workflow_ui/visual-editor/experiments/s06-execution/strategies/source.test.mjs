import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, rankAssignments, crossings, STRATEGY } from './source.mjs';
import { tuple, emitterOf, mouthOf } from '../anchors.mjs';
import { deepFreeze, geometryProblems } from '../contract.mjs';

// Generic synthetic table: no scene data.
const anchors = deepFreeze({
  assets: {
    10: { character: 'P', pose: 'shout', mouthOpen: true, facing: [1, 0], mouth: [0.05, -0.3], face: [0.05, -0.35, 0.25, 0.25] },
    11: { character: 'Q', pose: 'stand', mouthOpen: false, facing: [1, 0], mouth: [0, -0.3], face: [0, -0.35, 0.25, 0.25] },
    12: { character: 'R', pose: 'shout' },                       // no mouth anchor
    20: { kind: 'emitter', source: [-1, 0], points: [1, 0] },    // 2000×1000 stream, starts at its left end
  },
  fx: { 'wave:line': { kind: 'emitter', source: [-500, 0], points: [1, 0], length: 1000, thickness: 40 } },
});
const assets = deepFreeze({ 0: { type: 'backgrounds', width: 1920, height: 1080 }, 10: { type: 'characters', width: 400, height: 1200 }, 11: { type: 'characters', width: 400, height: 1200 }, 12: { type: 'characters', width: 400, height: 1200 }, 20: { type: 'props', width: 2000, height: 1000 } });
const bg = [0, 960, 540, 1080, 0, 0, 0, 1];
const ctx = cut => deepFreeze({ cut: deepFreeze(structuredClone(cut)), anchors, assets, masks: {} });
const near = (a, b, eps = 0.15) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const onMouth = (cut, li, oi, at = 0) => { const e = emitterOf(cut.layers[li], anchors, at).source, m = mouthOf(tuple(cut.layers[oi]), anchors, at); near(e.x, m.x); near(e.y, m.y); };

test('strategy name and nothing to do without streams', () => {
  assert.equal(STRATEGY, 'source');
  assert.deepEqual(generate(ctx({ id: 'c', layers: [bg, [10, 500, 900, 1200, 0, 1, 0, 1]], fx: [] })), []);
});

test('two instances of one asset each get their own stream; neither mouth is used twice', () => {
  // same asset 10 twice; streams start between the two people, at about the same distance from both mouths
  const cut = { id: 'c', layers: [bg, [10, 500, 900, 1000, 0, 1, 0, 1], [10, 900, 900, 1000, 0, 2, 0, 1], [20, 1150, 560, 300, 0, 3, 0, 1], [20, 1150, 660, 300, 0, 3, 0, 1]], fx: [] };
  const input = structuredClone(cut);
  const out = generate(ctx(cut));
  assert.deepEqual(cut, input, 'input untouched');
  assert.ok(out.length >= 1);
  for (const c of out) {
    const owners = c.changes.filter(x => x.owner !== undefined && x.item.startsWith('layer')).map(x => x.owner);
    assert.equal(new Set(owners).size, owners.length, 'one mouth per stream');
    assert.deepEqual(geometryProblems(c.cut), []);
    assert.equal(c.cut.id, 'c');
  }
  const [first] = out;
  const o3 = first.changes.find(x => x.item === 'layer 3').owner, o4 = first.changes.find(x => x.item === 'layer 4').owner;
  onMouth(first.cut, 3, o3); onMouth(first.cut, 4, o4);
});

test('ranked assignments list both permutations and never share a mouth', () => {
  const ss = [{ key: 'L3', src0: { x: 700, y: 600 } }, { key: 'L4', src0: { x: 700, y: 620 } }];
  const ms = [{ i: 1, m0: { x: 600, y: 600 } }, { i: 2, m0: { x: 800, y: 600 } }];
  const r = rankAssignments(ss, ms);
  assert.equal(r.length, 2);
  for (const a of r) assert.notEqual(a.pairs[0][1], a.pairs[1][1]);
});

test('flip and scale: the stream start lands on a mirrored, scaled mouth', () => {
  const cut = { id: 'c', layers: [bg, [10, 1400, 900, 1500, 0, 1, 1, 1], [20, 900, 500, 300, 0, 2, 1, 1]], fx: [] };
  const [c] = generate(ctx(cut));
  onMouth(c.cut, 2, 1);
  const m = mouthOf(tuple(cut.layers[1]), anchors);
  near(m.x, 1400 - 0.05 * 1500); near(m.y, 900 - 0.3 * 1500);
});

test('a stream leaving backwards from its owner is mirrored to the facing side', () => {
  // owner faces left (flipped); stream points right (not flipped) = backwards
  const cut = { id: 'c', layers: [bg, [10, 1400, 900, 1000, 0, 1, 1, 1], [20, 1500, 600, 300, 0, 2, 0, 1]], fx: [] };
  const [c] = generate(ctx(cut));
  const ch = c.changes.find(x => x.item === 'layer 2');
  assert.equal(ch.mirrored, true);
  const e = emitterOf(c.cut.layers[2], anchors);
  assert.ok(e.dir.x < -0.9, 'now points left');
  onMouth(c.cut, 2, 1);
});

test('motion: the stream follows a moving owner at the start and the end of the cut', () => {
  const cut = { id: 'c', layers: [bg, [10, 500, 900, 1000, 0, 1, 0, 1, { x: 600, y: 950, h: 1100, r: 8, o: 1 }], [20, 1100, 600, 300, 0, 2, 0, 1]], fx: [] };
  const [c] = generate(ctx(cut));
  onMouth(c.cut, 2, 1, 0); onMouth(c.cut, 2, 1, 1);
});

test('a missing mouth anchor is reported, and no stream is attached to that person', () => {
  const cut = { id: 'c', layers: [bg, [12, 500, 900, 1000, 0, 1, 0, 1], [20, 800, 600, 300, 0, 2, 0, 1]], fx: [] };
  assert.deepEqual(generate(ctx(cut)), []);
  const cut2 = { id: 'c', layers: [bg, [12, 500, 900, 1000, 0, 1, 0, 1], [10, 1300, 900, 1000, 0, 2, 0, 1], [20, 1500, 600, 300, 0, 3, 0, 1]], fx: [] };
  const [c] = generate(ctx(cut2));
  assert.ok(c.limitations.some(l => /không có neo miệng/.test(l)));
  assert.ok(c.changes.every(x => x.owner !== 1));
});

test('a closed-mouth owner pose is listed as a limitation', () => {
  const cut = { id: 'c', layers: [bg, [11, 500, 900, 1000, 0, 1, 0, 1], [20, 1100, 650, 300, 0, 2, 0, 1]], fx: [] };
  const [c] = generate(ctx(cut));
  assert.ok(c.limitations.some(l => /không há miệng/.test(l)));
});

test('a stream from behind crossing the face of the person in front gets a vertical split candidate', () => {
  // owner (z1) on the left, person in front (z2) on the right with the face on the stream's path
  const cut = { id: 'c', layers: [bg, [10, 500, 900, 1000, 0, 1, 0, 1], [10, 1000, 900, 1000, 0, 2, 0, 1], [20, 1000, 600, 300, 0, 3, 0, 1]], fx: [] };
  const out = generate(ctx(cut));
  const split = out.find(c => c.changes.some(x => x.item === 'stagger'));
  assert.ok(split, 'split candidate offered');
  const owners = new Map([['L3', 1]]);
  assert.equal(crossings(split.cut, owners, anchors, assets, {}).length, 0);
  // left/right order kept, owner still on its mouth, sizes unchanged
  assert.ok(tuple(split.cut.layers[1]).cx < tuple(split.cut.layers[2]).cx);
  onMouth(split.cut, 3, 1);
  assert.equal(tuple(split.cut.layers[3]).h, 300);
});

test('an fx stream is put on the mouth with the fx geometry from the table', () => {
  const cut = { id: 'c', layers: [bg, [10, 1400, 900, 1000, 0, 1, 1, 1]], fx: [{ kind: 'wave', style: 'line', x: 1200, y: 540, angle: 180 }] };
  const [c] = generate(ctx(cut));
  const e = emitterOf(c.cut.fx[0], anchors), m = mouthOf(tuple(cut.layers[1]), anchors);
  near(e.source.x, m.x); near(e.source.y, m.y);
});

test('deterministic: same input, same output', () => {
  const cut = { id: 'c', layers: [bg, [10, 500, 900, 1000, 0, 1, 0, 1], [10, 900, 900, 1000, 0, 2, 0, 1], [20, 1150, 560, 300, 0, 3, 0, 1], [20, 1150, 660, 300, 0, 3, 0, 1]], fx: [] };
  assert.deepEqual(generate(ctx(cut)), generate(ctx(cut)));
});
