import test from 'node:test';
import assert from 'node:assert/strict';
import { assertNeverHides, directionCuts, fixLayout, groupCFindings, layoutFixHelps, FRONT_PROP_Z } from '../pipeline/layout-fixer.mjs';

const actor = (who, extra = {}) => ({ who, pose: '站立', face: '认真', at: 'left', ...extra });
const scene = beats => ({ version: 1, scene: 'S01', location: 'street', persistStage: true, cast: ['a', 'b'], beats });

test('C1: solo that hides on-stage cast becomes a camera focus; nobody disappears', () => {
  const d = scene([
    { ref: 'b1', cuts: [{ _intent: 'x', actors: [actor('a', { at: 400 }), actor('b', { at: 1400 })] }] },
    { ref: 'b2', cuts: [{ _intent: 'y', solo: true, actors: [actor('a', { at: 400 })] }] },
  ]);
  const { direction, fixed } = fixLayout(d);
  const cut = direction.beats[1].cuts[0];
  assert.equal(cut.solo, undefined);
  assert.equal(cut.focus, 'a');
  assert.equal(direction.lockedStage, true);
  assert.ok(fixed.some(f => f.rule === 'C1'));
  assert.equal(d.beats[1].cuts[0].solo, true, 'input is not mutated');
});

test('C3/C5/C7/C9 mechanical fixes', () => {
  const d = scene([
    { ref: 'b1', cuts: [
      { actors: [actor('a', { at: 600, height: 700 })], props: [{ id: 'table', prop: 'bàn gỗ', at: 700, z: 0, height: 300 }, { id: 'rock', prop: 'tảng đá', at: 1500, height: 800, motion: 'float' }] },
      { shot: 'close', actors: [actor('a', { at: 600, height: 900 }), actor('b', { at: 1200 })], reactionCorner: { who: 'b', label: 'Hả?' }, props: [{ id: 'table', prop: 'bàn gỗ', at: 700, z: FRONT_PROP_Z, height: 420 }] },
    ] },
  ]);
  const { direction, fixed } = fixLayout(d);
  const [c1, c2] = direction.beats[0].cuts;
  assert.equal(c1.props[0].z, FRONT_PROP_Z, 'C7 table to the front');
  assert.equal(c1.props[1].motion, undefined, 'C5 large prop still');
  assert.equal(c2.actors[0].height, 700, 'C3 actor size restored');
  assert.equal(c2.props[0].height, 300, 'C3 prop size restored');
  assert.equal(c2.reactionCorner, undefined, 'C9 redundant corner removed');
  assert.deepEqual(c2.actors.map(a => a.who), ['a', 'b'], 'C9 keeps b in frame');
  assert.equal(direction.lockedStage, true, 'C3 shot change → lockedStage');
  assert.deepEqual([...new Set(fixed.map(f => f.rule))].sort(), ['C3', 'C5', 'C7', 'C9']);
});

test('clean scenes are untouched and the never-hide invariant rejects hiding edits', () => {
  const d = scene([{ ref: 'b1', cuts: [{ actors: [actor('a', { at: 400 })] }] }]);
  assert.deepEqual(fixLayout(d).fixed, []);
  const hidden = structuredClone(d); hidden.beats[0].cuts[0].actors = [];
  assert.throws(() => assertNeverHides(d, hidden), /mất a/);
  const solo = structuredClone(d); solo.beats[0].cuts[0].solo = true;
  assert.throws(() => assertNeverHides(d, solo), /solo/);
  const ghost = structuredClone(d); ghost.beats[0].cuts[0].actors[0].opacity = 0.4;
  assert.throws(() => assertNeverHides(d, ghost), /opacity/);
  assert.equal(directionCuts(d)[0].loc, 'street');
});

test('layoutFixHelps keeps a fix only when C findings drop and errors do not grow', () => {
  const before = { errors: ['x'], warnings: ['beat b1: [C3] a', 'beat b2: [C7] b'] };
  assert.equal(layoutFixHelps(before, { errors: ['x'], warnings: ['beat b2: [C7] b'] }), true);
  assert.equal(layoutFixHelps(before, { errors: ['x', 'y'], warnings: [] }), false);
  assert.equal(layoutFixHelps(before, before), false);
  assert.equal(groupCFindings(['[C10x]', '[C1] a', '[D2] b']).length, 1);
});
