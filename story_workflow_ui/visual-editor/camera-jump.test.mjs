import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraJumpChecks } from './pipeline/rule-guards.mjs';

const plan = { lockedStage: true, location: 'tavern' };
const cutOf = A => (id, shot, focus, angle) => ({ beat: { id }, cut: { shot, ...(focus ? { focus } : {}), ...(angle ? { angle } : {}), actors: A }, label: `beat ${id}[0]` });
const cut = cutOf([{ who: 'keeper', at: 'left' }, { who: 'naruto', at: 'center' }, { who: 'tsunade', at: 'right' }]);
const wideSet = cutOf([{ who: 'keeper', at: 'far-left' }, { who: 'naruto', at: 'center' }, { who: 'tsunade', at: 'far-right' }]);
const edge = cutOf([{ who: 'keeper', at: 200 }, { who: 'naruto', at: 'center' }, { who: 'tsunade', at: 1760 }]);

test('[C2] camera jump: the compiler keeps the eye trace, so a close on one side after a centred master no longer jumps', () => {
  // the close lands the keeper near where the master showed them (eye trace) instead of snapping them to the centre
  assert.deepEqual(cameraJumpChecks(plan, [cut('b1', 'medium'), cut('b2', 'close', 'keeper'), cut('b3', 'medium'), cut('b4', 'medium'), cut('b5', 'close', 'naruto')]), []);
  assert.deepEqual(cameraJumpChecks(plan, [cut('b1', 'close', 'tsunade', 'ots'), cut('b2', 'close', 'keeper', 'reverse')]), []);
});

test('[C2] camera jump: a subject at the edge of the master: the medium keeps every face, so the close holds it; a slide past the limit is warned with the cause', () => {
  // far-left/far-right slots are still inside the room the close can keep, so the compiler holds them
  assert.deepEqual(cameraJumpChecks(plan, [wideSet('b1', 'medium'), wideSet('b2', 'close', 'tsunade'), wideSet('b3', 'medium', 'tsunade')]), []);
  // right at the set edge the medium used to zoom past the outer faces (tsunade at ~2068/1920) and the close jumped
  // ~400 px; the medium now stops where every face still fits, so the close lands within the jump limit
  const sequence = [edge('b1', 'medium'), edge('b2', 'close', 'tsunade'), edge('b3', 'medium', 'tsunade')];
  assert.deepEqual(cameraJumpChecks(plan, sequence), []);
  // the residual slide is still measured, and named with its cause once it passes a (stricter) limit
  const hits = cameraJumpChecks(plan, sequence, { thresholdPx: 100 });
  assert.deepEqual(hits.map(h => h.slice(0, 13)), ['beat b2[0]: [', 'beat b3[0]: [']);
  assert.match(hits[0], /\[C2\] camera nhảy ngang ~\d+px .*tsunade đứng sát mép khung cut trước/);
  assert.match(hits[1], /tsunade đứng sát mép khung cut này/);
  assert.deepEqual(cameraJumpChecks({ location: 'tavern' }, [edge('b1', 'medium'), edge('b2', 'close', 'tsunade')], { thresholdPx: 100 }), [], 'only under lockedStage');
});
