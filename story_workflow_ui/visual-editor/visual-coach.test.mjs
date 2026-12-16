// Visual coach: the third-round coaching a person gave DeepSeek in run C (S06), measured from the layer JSON instead.
// The fixture is run C's real second take and the asset table of its numbered sheet; the coaching Khoa typed for the
// third take is kept beside it, so each test names the line of that coaching it reproduces.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COACH_RULES, coachTake, emitterTip, formatCoaching, layerGeom, mouthOf } from './pipeline/visual-coach.mjs';

const dir = new URL('./evals/fixtures/visual-coach/', import.meta.url);
const s06 = JSON.parse(readFileSync(new URL('s06-c.json', dir), 'utf8'));
const take2 = JSON.parse(readFileSync(new URL('s06-c-take2.json', dir), 'utf8'));
const { findings } = coachTake({ take: take2, assets: s06.assets, beats: s06.beats });
const of = problem => findings.filter(f => f.problem === problem);

test('geometry: mouth and flame-source points follow the coaching formulas, mirrored by flip', () => {
  const naruto = layerGeom([11, 510, 610, 650, 0, 2, 0, 1], s06.assets);
  assert.deepEqual(mouthOf(naruto).map(Math.round), [510, 441]);   // "mouth near x, y-0.26*h"
  const jet = layerGeom([92, 700, 450, 190, 0, 4, 0, 1], s06.assets);
  assert.deepEqual(emitterTip(jet).map(v => +v.toFixed(1)), [505.4, 440.5]);   // "tip of 92 is at (centerX - height*1.024, centerY - height*.05)"
  assert.deepEqual(emitterTip(layerGeom([92, 700, 450, 190, 0, 4, 1, 1], s06.assets)).map(v => +v.toFixed(1)), [894.6, 440.5]);
});

test('C3 "almost only wide shots … use cinematic CLOSE-UPS": found on take 2', () => {
  assert.equal(of('no_close_up').length, 1);
  assert.equal(of('no_close_up')[0].closeUps, 0);
  assert.match(s06.coachingC3, /CLOSE-UPS/);
});

test('C3 "off-axis jets … match each to its OWN mouth … TWO mouths at DIFFERENT vertical levels": found with the numbers', () => {
  const [miss] = of('effect_origin_mismatch');
  assert.equal(miss.cutId, 'b24.4');
  assert.equal(miss.layer, 4, 'the second jet; the first one already starts at the first clone\'s mouth');
  assert.deepEqual(miss.fix, { layer: 4, cx: 985, cy: 451 });
  // applying the fix puts its source on the second clone's mouth
  const fixed = layerGeom([92, miss.fix.cx, miss.fix.cy, 190, 0, 5, 0, 1], s06.assets);
  assert.ok(Math.hypot(...emitterTip(fixed).map((v, i) => v - mouthOf(layerGeom([11, 790, 610, 650, 0, 3, 0, 1], s06.assets))[i])) < 1);
  assert.deepEqual(of('jets_same_level').map(f => f.cutId), ['b24.4']);
});

test('C3 "fireball facing backwards … rotate 93 so bright head points right": every flight that goes tail first', () => {
  assert.deepEqual(of('projectile_backwards').map(f => f.cutId), ['b25.1', 'b25.2', 'b25.4']);
  assert.equal(of('projectile_backwards')[0].fix.rot, -135, 'head (lower-left) turned to point right');
});

test('C3 "missed actual water jet", "show collision … instead of fading early", "no empty landscape": story checks', () => {
  assert.deepEqual(of('story_element_missing').map(f => [f.beat, f.element]), [['b27', 'water_jet']], 'b24 has "thủy lao" and a FIRE jet: not a water jet');
  assert.deepEqual(of('effect_fades_before_hit').map(f => f.cutId), ['b27.1']);
  assert.deepEqual(of('empty_frame').map(f => f.cutId), ['b27.4']);
});

test('a clean take gets no measured finding; the person the intent names must be the one drawn', () => {
  const clean = { cuts: [
    { id: 'b26.1', intent: 'Kisame seals, chakra rising', layers: [[0, 960, 540, 1080, 0, 0, 0, 1], [56, 1300, 820, 1600, 0, 3, 1, 1]], fx: [] },
    { id: 'b26.2', intent: 'Kisame braces', layers: [[0, 960, 540, 1080, 0, 0, 0, 1], [11, 1300, 820, 1600, 0, 3, 1, 1]], fx: [] },
  ] };
  const res = coachTake({ take: clean, assets: s06.assets, beats: { b26: 'Kisame đứng cách đó không xa' } }).findings;
  assert.deepEqual(res.map(f => [f.cutId, f.problem]), [['b26.2', 'wrong_character']], 'E2 take 3 swapped Kisame for Naruto pose 11');
  assert.match(res[0].say, /56 \(Kisame, kết ấn, há miệng\)/);
});

test('the coaching message carries the rules and the fix numbers', () => {
  const text = formatCoaching({ findings });
  assert.ok(text.startsWith('CRAFT RULES:'));
  for (const r of COACH_RULES) assert.ok(text.includes(r));
  assert.match(text, /\[effect_origin_mismatch\].*fix: \{"layer":4,"cx":985,"cy":451\}/);
});
