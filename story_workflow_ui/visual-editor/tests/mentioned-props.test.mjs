// Director check (C15): what the narration names must be on screen in that beat. "Ông chủ quán mang khăn khô tới"
// with no towel in the frame reads as a different story when the sound is off.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mentionedPropChecks } from '../pipeline/rule-guards.mjs';
import { compactStoryboard, renderStoryboardBriefSection, scaffoldStoryboard, storyboardShows, validateStoryboard } from '../pipeline/storyboard.mjs';
import { propsNamedIn } from '../pipeline/scene-props.mjs';

const castingLock = {
  cast: { naruto: { asset: 'custom_naruto' }, keeper: { asset: 'custom_keeper' }, tsunade: { asset: 'custom_tsunade' } },
  props: {
    towel: { asset: 'custom_towel', assetName: 'Khăn khô' },
    coat: { asset: 'custom_coat', assetName: 'Áo khoác đen' },
    scroll: { asset: 'custom_scroll', assetName: 'Cuộn trục' },
    waterBall: { asset: 'custom_water_ball', assetName: 'Cầu nước xoáy' },
    waterShark: { asset: 'custom_water_shark', assetName: 'Cá mập nước' },
  },
};
const flatOf = plan => plan.beats.flatMap(b => (b.cuts ?? [b]).map((cut, i) => ({ beat: b, cut, label: `beat ${b.id}[${i}]` })));
const towelLine = 'Ông chủ quán mang khăn khô tới, hai người lau khô nước mưa trên người.';
const coatLine = 'Naruto cởi áo tơi, lộ ra chiếc áo khoác đen khiến Tsunade biến sắc.';
const plan = (beats, extra = {}) => ({ version: 1, id: 'p', location: { asset: 'tavern' }, persistStage: true, ...extra, beats });
const C15 = (p, opts = {}) => mentionedPropChecks(p, flatOf(p), { castingLock, ...opts }).filter(w => /\[C15\]/.test(w));

test('narration names the towel: a beat without it is flagged; placed or held, it passes', () => {
  assert.deepEqual(propsNamedIn(towelLine, castingLock), ['towel']);
  const missing = C15(plan([{ id: 'b1', quote: towelLine, cuts: [{ shot: 'medium', actors: [{ who: 'keeper', pose: '站立' }] }] }]));
  assert.equal(missing.length, 1); assert.match(missing[0], /^beat b1: \[C15\] lời kể nhắc "Khăn khô" \(towel\)/);
  assert.deepEqual(C15(plan([{ id: 'b1', quote: towelLine, cuts: [{ shot: 'medium' }, { shot: 'close', props: [{ prop: 'custom_towel', at: 900 }] }] }])), [], 'any cut of the beat may show it');
  assert.deepEqual(C15(plan([{ id: 'b1', quote: towelLine, props: [{ prop: 'custom_towel', attach: { who: 'keeper', point: 'hand' } }] }])), [], 'held in a hand');
});

test('a prop already standing on the same set counts; on another set, or without persistStage, it does not', () => {
  const beats = [{ id: 'b1', quote: 'Naruto bước vào.', props: [{ prop: 'custom_coat', at: 1300 }] }, { id: 'b2', quote: coatLine }];
  assert.deepEqual(C15(plan(structuredClone(beats))), []);
  assert.equal(C15(plan(structuredClone(beats), { persistStage: false })).length, 1);
  const moved = structuredClone(beats); moved[1].location = { asset: 'street' };
  assert.equal(C15(plan(moved)).length, 1, 'the coat was left in the tavern');
});

test('an effect is seen when any effect of its family is in the beat (A5 checks techniques strictly)', () => {
  const line = 'Kisame tung Cầu nước xoáy về phía Naruto.';
  assert.deepEqual(propsNamedIn(line, castingLock), ['waterBall']);
  assert.deepEqual(C15(plan([{ id: 'b1', quote: line, props: [{ prop: 'custom_water_shark', at: 700, motion: 'throw-left' }] }])), []);
  assert.equal(C15(plan([{ id: 'b1', quote: line }])).length, 1);
});

test('storyboard shows: prefilled from the narration, validated against the lock, checked like the narration', () => {
  const storyBeats = { scenes: [{ id: 'S01', beats: [{ id: 'b1', quote: towelLine }, { id: 'b2', quote: coatLine }, { id: 'b3', quote: 'Tsunade im lặng nhìn ra cửa.' }] }] };
  const sb = scaffoldStoryboard({ storyBeats, sceneId: 'S01', castingLock });
  assert.deepEqual(sb.beats.map(b => b.shows ?? []), [['towel'], ['coat'], []]);
  assert.equal(scaffoldStoryboard({ storyBeats, sceneId: 'S01' }).beats[0].shows, undefined, 'no lock, no guess');

  // the director adds a scroll the narration does not name (a set-up for later): the guard holds it to that
  sb.beats[2].shows = ['scroll'];
  assert.deepEqual(storyboardShows(sb), { b1: ['towel'], b2: ['coat'], b3: ['scroll'] });
  const w = C15(plan([{ id: 'b3', quote: 'Tsunade im lặng nhìn ra cửa.' }]), { shows: storyboardShows(sb) });
  assert.match(w[0], /storyboard ghi phải thấy "Cuộn trục"/);
  assert.match(compactStoryboard(sb).b3, /PHẢI THẤY: scroll/);
  assert.ok(renderStoryboardBriefSection({ ...sb, visualConcept: 'x', hook: 'y' }).some(l => /\| towel \|/.test(l)));

  const filled = { ...sb, visualConcept: 'Quán rượu tối dưới mưa', hook: 'MÓC: áo khoác đen lộ ra', beats: sb.beats.map(b => ({ ...b, silentRead: 'Khán giả thấy rõ đồ vật được nhắc' })) };
  filled.beats[0].shows = ['umbrella'];
  const v = validateStoryboard(filled, storyBeats.scenes[0], { props: Object.keys(castingLock.props) });
  assert.ok(v.warnings.some(x => /\[C15\] shows "umbrella" không có trong props/.test(x)));
  filled.beats[0].shows = 'towel';
  assert.ok(validateStoryboard(filled, storyBeats.scenes[0]).errors.some(x => /\[C15\] shows phải là mảng/.test(x)));
});
