import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraJumpChecks } from './pipeline/rule-guards.mjs';

const plan = { lockedStage: true, location: 'tavern' };
const A = [{ who: 'keeper', at: 'left' }, { who: 'naruto', at: 'center' }, { who: 'tsunade', at: 'right' }];
const cut = (id, shot, focus, angle) => ({ beat: { id }, cut: { shot, ...(focus ? { focus } : {}), ...(angle ? { angle } : {}), actors: A }, label: `beat ${id}[0]` });

test('[C2] camera jump: a close on one side after a centred master is flagged; steady masters and shot/reverse-shot are not', () => {
  const hits = cameraJumpChecks(plan, [cut('b1', 'medium'), cut('b2', 'close', 'keeper'), cut('b3', 'medium'), cut('b4', 'medium'), cut('b5', 'close', 'naruto')]);
  assert.deepEqual(hits.map(h => h.slice(0, 13)), ['beat b2[0]: [', 'beat b3[0]: [']);
  assert.match(hits[0], /\[C2\] camera nhảy ngang ~\d+px/);
  assert.deepEqual(cameraJumpChecks(plan, [cut('b1', 'close', 'tsunade', 'ots'), cut('b2', 'close', 'keeper', 'reverse')]), []);
  assert.deepEqual(cameraJumpChecks({ location: 'tavern' }, [cut('b1', 'medium'), cut('b2', 'close', 'keeper')]), [], 'only under lockedStage');
});
