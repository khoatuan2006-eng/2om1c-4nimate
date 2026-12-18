import test from 'node:test';
import assert from 'node:assert/strict';
import { propsOverFeet } from '../scene-plan.mjs';
import { guardScene, cutHasScreenMotion, stillSceneWarning } from '../pipeline/stage4-direct.mjs';

// Casino layout from ep07: table at x 1110 (bottom y 960, h 320); dealer stands behind it (yOffset -60), players in front.
const table = z => ({ id: 'table', x: 1110, y: 960, h: 320, z });
const dealer = { who: 'dealer', x: 1110, y: 900, h: 560, z: 110 };
const player = { who: 'player', x: 1000, y: 960, h: 650, z: 120 };

test('propsOverFeet flags a free-standing prop painted over the feet of an actor level with or in front of it', () => {
  assert.deepEqual(propsOverFeet([table(520)], [player]), [{ prop: 'table', who: 'player', propZ: 520, actorZ: 120 }]);
  assert.deepEqual(propsOverFeet([table(115)], [player]), [], 'prop below the actor layer is fine');
  assert.deepEqual(propsOverFeet([table(520)], [{ ...player, x: 400 }]), [], 'no horizontal overlap');
  assert.deepEqual(propsOverFeet([{ ...table(520), held: true }], [player]), [], 'hand-held props are excluded');
  assert.deepEqual(propsOverFeet([table(520)], [{ ...player, y: 600 }]), [], 'feet far above the prop base: standing well behind it');
});

test('propsOverFeet does not flag an actor deliberately hidden behind a counter (approved ep07 dealer layout)', () => {
  assert.deepEqual(propsOverFeet([table(115)], [dealer]), [], 'table z115 over the dealer behind it is the approved fix');
  assert.deepEqual(propsOverFeet([table(520)], [dealer]), [], 'feet clearly above the table base = behind the counter');
});

const timingLock = { beats: { b1: { frames: 450 }, b2: { frames: 450 } } };
const castingLock = { cast: {}, props: { diceTable: { asset: 'diceTable', assetName: 'Bàn cược' } }, locations: {} };
const planWith = (cutFor, extra = {}) => ({
  version: 1, id: 'g', title: 'G', location: { asset: 'Phòng vệ sinh' }, persistStage: true, lockedStage: true, flatCamera: true,
  timing: { mode: 'timing-lock', lockFile: 't.json', fps: 30 },
  cast: { hero: { asset: 'Nhật Thành' }, dealer: { asset: 'Nhật Thành' } },
  beats: ['b1', 'b2'].map((id, bi) => ({ id, quote: id, cuts: Array.from({ length: 5 }, (_, i) => ({ ratio: 0.2, shot: i % 2 ? 'medium' : 'wide', ...cutFor(bi * 5 + i) })) })),
  ...extra,
});
const castCut = (tableZ, n) => ({
  camera: 'off',
  actors: [{ who: 'hero', pose: 'đứng', at: 1000 + n, look: 'right' }, ...(n === 0 ? [{ who: 'dealer', pose: 'đứng', at: 1110, look: 'left', depth: 'mid', yOffset: -60 }] : [])],
  props: n === 0 ? [{ id: 'table', prop: 'diceTable', at: 1110, y: 960, height: 320, z: tableZ }] : [],
});

test('guardScene warns (never errors) when a table z 520 covers a player\'s feet, once per prop/actor pair', () => {
  const bad = guardScene({ plan: planWith(n => castCut(520, n)), timingLock, castingLock });
  assert.deepEqual(bad.errors, []);
  const hits = bad.warnings.filter(w => /đè lên vùng chân/.test(w));
  assert.equal(hits.length, 1, hits.join('\n'));
  assert.match(hits[0], /"table" \(z 520\).*"hero"/);
  const ok = guardScene({ plan: planWith(n => castCut(115, n)), timingLock, castingLock });
  assert.deepEqual(ok.warnings.filter(w => /đè lên vùng chân/.test(w)), [], 'approved z115 layout: dealer behind, hero in front');
});

test('cutHasScreenMotion counts camera, cameraShake, prop.motion, sfxText and lines only', () => {
  assert.equal(cutHasScreenMotion({ camera: 'off' }), false);
  assert.equal(cutHasScreenMotion({}), false);
  assert.equal(cutHasScreenMotion({ camera: { type: 'push-in' } }), true);
  assert.equal(cutHasScreenMotion({}, { camera: 'drift' }), true, 'camera inherited from beat');
  assert.equal(cutHasScreenMotion({ camera: 'off' }, {}, { camera: 'drift' }), false, 'cut-level off wins');
  assert.equal(cutHasScreenMotion({ cameraShake: { intensity: 1 } }), true);
  assert.equal(cutHasScreenMotion({ sfxText: { text: 'RẮC' } }), true);
  assert.equal(cutHasScreenMotion({ lines: 'speed' }), true);
  assert.equal(cutHasScreenMotion({ props: [{ motion: 'none' }, { motion: 'bob' }] }), true);
  assert.equal(cutHasScreenMotion({ props: [{ motion: 'none' }], actors: [{ motion: 'step-in' }] }), false, 'actor motion is not screen motion here');
});

test('stillSceneWarning flags scenes where < 30% of cuts move, and guardScene reports it as a warning', () => {
  const flat = n => Array.from({ length: 10 }, (_, i) => ({ beat: {}, cut: i < n ? { camera: 'push-in' } : { camera: 'off' } }));
  assert.match(stillSceneWarning(flat(2)), /\[still\] chỉ 2\/10 cut \(20%\)/);
  assert.equal(stillSceneWarning(flat(3)), null, 'exactly 30% passes');
  assert.equal(stillSceneWarning(flat(0).slice(0, 3)), null, 'very short scenes are not judged');
  const still = guardScene({ plan: planWith(n => castCut(115, n)), timingLock, castingLock });
  assert.deepEqual(still.errors, []);
  assert.ok(still.warnings.some(w => w.startsWith('[still] chỉ 0/10 cut')), still.warnings.join('\n'));
  const lively = guardScene({ plan: planWith(n => ({ ...castCut(115, n), ...(n % 3 === 0 ? { camera: 'push-in' } : {}) })), timingLock, castingLock });
  assert.equal(lively.warnings.some(w => w.startsWith('[still]')), false, '4/10 moving cuts is enough');
});
