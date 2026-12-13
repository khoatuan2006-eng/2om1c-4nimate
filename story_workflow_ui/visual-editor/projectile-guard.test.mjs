// [C13] thrown objects start in front of the thrower and land on the opponent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { projectileChecks, projectileFlight, ruleChecks } from './pipeline/rule-guards.mjs';

const flatOf = plan => plan.beats.flatMap(beat => (beat.cuts ?? []).map((cut, i) => ({ beat, cut, label: `${beat.id}[${i + 1}]` })));
const run = (cuts, extra = {}) => {
  const plan = { location: 'forest', ...extra, beats: [{ id: 'b1', quote: 'Naruto ném phi tiêu.', cuts }] };
  return projectileChecks(plan, flatOf(plan));
};
const naruto = { who: 'naruto', at: 560 }, sasuke = { who: 'sasuke', at: 1360 };
const shuriken = (at, motion, more = {}) => ({ id: 'fx1', prop: 'shuriken', at, height: 120, motion, ...more });

test('flight follows the compiler: default distance 720, toX wins, arc takes its side from toX, path uses its ends', () => {
  assert.deepEqual(projectileFlight(shuriken(700, 'throw-right')), { startX: 700, impactX: 1420, dir: 1, y: undefined });
  assert.equal(projectileFlight(shuriken(700, 'throw-left')).impactX, -20);
  assert.equal(projectileFlight(shuriken(700, { type: 'throw-right', toX: 1300 })).impactX, 1300);
  assert.equal(projectileFlight(shuriken('left', { type: 'throw-right', distance: 500 })).impactX, 1060);
  assert.equal(projectileFlight(shuriken(1200, { type: 'arc', toX: 400 })).dir, -1);
  const path = { id: 'p', prop: 'fireball', path: [{ x: 700, y: 600, at: 0 }, { x: 1350, y: 620, at: 12 }] };
  assert.deepEqual(projectileFlight(path), { startX: 700, impactX: 1350, dir: 1, y: 600 });
  assert.equal(projectileFlight({ prop: 'leaf', at: 700, motion: 'float' }), null, 'float/spin do not fly');
  assert.equal(projectileFlight({ prop: 'fireball', attach: { who: 'naruto', point: 'hand' } }), null, 'attached props never fly');
  assert.equal(projectileFlight({ prop: 'p', path: [{ x: 700, y: 600, at: 0 }, { x: 760, y: 500, at: 8 }] }), null, 'a short hop is not a throw');
});

test('a throw from in front of the thrower that lands on the opponent passes', () => {
  assert.deepEqual(run([{ actors: [naruto, sasuke], props: [shuriken(720, { type: 'throw-right', distance: 640 })] }]), []);
  assert.deepEqual(run([{ actors: [naruto, sasuke], props: [shuriken(720, { type: 'throw-right', toX: 1320 })] }]), []);
  // mirrored: Sasuke throws left at Naruto
  assert.deepEqual(run([{ actors: [naruto, sasuke], props: [shuriken(1200, { type: 'throw-left', distance: 640 })] }]), []);
});

test('a projectile that starts on a body is flagged with a fix in front of the thrower', () => {
  const w = run([{ actors: [naruto, sasuke], props: [shuriken(600, { type: 'throw-right', distance: 760 })] }]);
  assert.equal(w.length, 1);
  assert.match(w[0], /^b1\[1\]: \[C13\] vật bay "fx1" xuất phát ở x=600 đè lên người naruto/);
  assert.match(w[0], /≈ 720/);
  // a taller figure is wider: 1000px tall → half width 160, so x=700 is still on the body
  assert.equal(run([{ actors: [{ ...naruto, height: 1000 }, sasuke], props: [shuriken(700, { type: 'throw-right', toX: 1360 })] }]).length, 1);
  // starting above the heads (falling from the sky) is not on the body
  assert.deepEqual(run([{ actors: [naruto, sasuke], props: [shuriken(580, { type: 'throw-right', toX: 1360 }, { y: 100 })] }]), []);
});

test('falling short of or flying through the opponent is flagged with the distance that hits', () => {
  const short = run([{ actors: [naruto, sasuke], props: [shuriken(720, { type: 'throw-right', distance: 300 })] }]);
  assert.equal(short.length, 1);
  assert.match(short[0], /rơi hụt trước sasuke ~340px/);
  assert.match(short[0], /"distance": 640 hoặc "toX": 1360/);
  const through = run([{ actors: [naruto, sasuke], props: [shuriken(720, { type: 'throw-right', distance: 1100 })] }]);
  assert.equal(through.length, 1);
  assert.match(through[0], /bay xuyên qua sasuke thêm ~460px/);
  // the nearest person ahead is the target, not someone further back
  const crowd = run([{ actors: [naruto, { who: 'sakura', at: 1100 }, sasuke], props: [shuriken(720, { type: 'throw-right', toX: 1360 })] }]);
  assert.equal(crowd.length, 1);
  assert.match(crowd[0], /xuyên qua sakura/);
});

test('throwing away from everyone is flagged; a lone thrower (target off-screen) is not', () => {
  const away = run([{ actors: [naruto, sasuke], props: [shuriken(440, { type: 'throw-left', distance: 600 })] }]);
  assert.equal(away.length, 1);
  assert.match(away[0], /của naruto bay về phía trái nhưng không ai đứng ở hướng đó \(sasuke x=1360\)/);
  assert.deepEqual(run([{ actors: [naruto], props: [shuriken(720, { type: 'throw-right', distance: 900 })] }]), []);
});

test('the target is where the opponent ends up; persistStage cast and "keep" positions count', () => {
  // Sasuke dashes left 220px during the cut (1360 → 1140): aiming past where he started flies through where he ends
  const dashing = run([{ actors: [naruto, { ...sasuke, motion: 'dash-left' }], props: [shuriken(720, { type: 'throw-right', toX: 1460 })] }]);
  assert.equal(dashing.length, 1);
  assert.match(dashing[0], /sasuke ở x=1140/);
  // Sasuke was placed in an earlier cut and is still standing there (persistStage), not listed in the throw cut
  const cuts = [{ actors: [naruto, sasuke] }, { actors: [{ who: 'naruto', at: 'keep' }], props: [shuriken(720, { type: 'throw-right', distance: 200 })] }];
  const persisted = run(cuts, { persistStage: true });
  assert.equal(persisted.length, 1);
  assert.match(persisted[0], /^b1\[2\]: .*rơi hụt trước sasuke/);
  assert.deepEqual(run(cuts), [], 'without persistStage the unlisted opponent is not on screen');
  // someone who left the set is no longer a target
  const left = [{ actors: [naruto, sasuke], leave: ['sasuke'] }, { actors: [{ who: 'naruto', at: 'keep' }], props: [shuriken(720, { type: 'throw-right', distance: 200 })] }];
  assert.deepEqual(run(left, { persistStage: true }), []);
});

test('ruleChecks reports [C13] with the registry severity (warning)', () => {
  const plan = { location: 'forest', beats: [{ id: 'b1', quote: 'Naruto ném phi tiêu.', cuts: [{ actors: [naruto, sasuke], props: [shuriken(600, { type: 'throw-right', distance: 300 })] }] }] };
  const r = ruleChecks(plan, flatOf(plan));
  assert.equal(r.errors.filter(e => e.includes('[C13]')).length, 0);
  assert.equal(r.warnings.filter(e => e.includes('[C13]')).length, 2, 'start on the body and falling short are two findings');
});
