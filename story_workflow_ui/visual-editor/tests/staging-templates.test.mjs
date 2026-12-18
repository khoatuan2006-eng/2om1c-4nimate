// Director check: staging templates for the three blocks every episode repeats — a two-person dialogue, someone
// entering/leaving, and a melee blow with knockback or fall — expand to cuts that compile clean and read right
// with the sound off: the pair looks at each other (C12), an entrance starts outside the frame and nobody walks
// through anyone, a blow closes the distance, lands on the body and pushes the target away (C14).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildScene } from '../scene-plan.mjs';
import { writeJson } from '../pipeline/common.mjs';
import { composePlan, guardScene } from '../pipeline/stage4-direct.mjs';
import { expandRecipes, suggestRecipes } from '../pipeline/shot-recipes.mjs';
import { ACTION_RECIPE } from '../pipeline/storyboard.mjs';
import { actionPlanChecks, bodyPathChecks } from '../pipeline/rule-guards.mjs';
import { flatten, rng, sceneInvariants, REFUSAL_RE } from '../evals/director-fuzz.mjs';
import { DEFAULT_STAGE } from '../scene-compiler/constants.mjs';

const NAMES = ['naruto', 'sakura', 'sasuke'];
const castingLock = { cast: Object.fromEntries(NAMES.map(n => [n, { asset: 'film/' + n, posePalette: { 站立: 'đứng', 指责: 'chỉ' }, facePalette: { 认真: 'nghiêm' } }])), locations: { forest: { asset: 'film/forest' } }, props: {} };
const QUOTES = {
  b1: 'Naruto và Sakura đứng giữa rừng.',
  b2: '"Cậu ấy sẽ về." Naruto nói. "Tớ mong thế." Sakura đáp.',
  b3: 'Sasuke bước tới từ bìa rừng.',
  b4: 'Sasuke đấm Naruto ngã nhào.',
  b5: 'Sasuke quay lưng bỏ đi.',
};
const storyBeats = { episode: 'ep01', scenes: [{ id: 'S01', beats: Object.entries(QUOTES).map(([id, quote]) => ({ id, quote })) }] };
const scene = (opening, rest) => ({ version: 1, scene: 'S01', location: 'forest', persistStage: true, cast: NAMES, beats: [{ ref: 'b1', cuts: [{ shot: 'wide', actors: opening }] }, ...rest] });
const OPENING = [{ who: 'naruto', at: 'left', pose: '站立' }, { who: 'sakura', at: 'far-left', pose: '站立' }];
const STORY = [
  { ref: 'b2', recipe: 'dialogue_two_shot', with: { speaker: 'naruto', listener: 'sakura', emotion: 'sad' } },
  { ref: 'b3', recipe: 'enter', with: { who: 'sasuke', at: { sasuke: 'right' } } },
  { ref: 'b4', recipe: 'melee_knockback', with: { attacker: 'sasuke', target: 'naruto', result: 'fall', others: ['sakura'] } },
  { ref: 'b5', recipe: 'walk_out', with: { who: 'sasuke' } },
];

const item = id => ({ id: createHash('sha256').update(id).digest('hex'), name: id, width: 100, height: 100, bbox: [0, 0, 100, 100] });
const catalog = [
  { id: 'film/forest', name: 'forest', type: 'backgrounds', collection: 'ev', canvas: [1920, 1080], groups: { layers: [item('bg')] } },
  ...NAMES.map(n => ({ id: 'film/' + n, name: n, type: 'characters', collection: 'ev', canvas: [400, 1100], groups: { poses: [{ ...item(n + 'p'), name: '站立' }, { ...item(n + 'q'), name: '指责' }], faces: [{ ...item(n + 'f'), name: '认真' }] } })),
];
const prepareSelections = async (rq, cat = catalog) => Object.fromEntries(Object.entries(rq).map(([k, r]) => {
  const o = cat.find(c => c.id === r.catalogId); const [w, h] = o.canvas;
  return [k, { name: o.name, type: o.type, width: w, height: h, parts: [{ src: `library-assets/${'a'.repeat(64)}.png`, left: 0, top: 0, width: w, height: h }] }];
}));
/** The expanded direction as a frame-timed plan, compiled to Stage IR (what the renderer draws). */
async function compile(direction, cat = catalog) {
  const strip = c => Object.fromEntries(Object.entries(c).filter(([k]) => !k.startsWith('_') && k !== 'sfx')); // sfx files are not in the cloud checkout
  const plan = {
    version: 1, id: 'staging', title: 'staging', location: { asset: 'film/forest' }, persistStage: true, ...(direction.lockedStage ? { lockedStage: true } : {}), ...(direction.stage ? { stage: direction.stage } : {}),
    cast: Object.fromEntries(direction.cast.map(n => [n, { asset: 'film/' + n }])),
    beats: direction.beats.map(b => ({ id: b.ref, quote: QUOTES[b.ref], frames: 120, cuts: b.cuts.map(strip) })),
  };
  const built = await buildScene(plan, { catalog: cat, prepareSelections: rq => prepareSelections(rq, cat), includeStageIR: true });
  return built.stageIR.cuts;
}
const guard = direction => {
  const dir = mkdtempSync(join(tmpdir(), 'staging-'));
  const timingLock = { fps: 30, beats: Object.fromEntries(storyBeats.scenes[0].beats.map(b => [b.id, { frames: 120, scene: 'S01' }])), scenes: { S01: {} } };
  writeJson(join(dir, 't.json'), timingLock);
  const { plan, errors } = composePlan({ direction, storyBeats, castingLock, timingLock, paths: { timingLock: join(dir, 't.json') }, config: {} });
  return { errors, ...(errors.length ? {} : guardScene({ plan, timingLock, castingLock })) };
};
const cutsOf = (direction, ref) => direction.beats.find(b => b.ref === ref).cuts;
const actor = (cut, who) => cut.actors.find(a => a.who === who);

test('the whole block (dialogue, entrance, blow + fall, exit) composes and passes every guard with no error', () => {
  const g = guard(scene(OPENING, STORY));
  assert.deepEqual(g.errors, []);
  assert.deepEqual(g.warnings.filter(w => /\[C1[1-6]\]|\[C1\]|\[W3\]/.test(w)), [], 'no spacing, facing, flight, action, prop, walk-through or jump warning');
});

test('dialogue two-shot: the pair looks at each other in every cut, and two sentences cut speaker → listener (shot / reverse shot)', async () => {
  const { direction, errors } = expandRecipes(scene(OPENING, [STORY[0]]), { castingLock, storyBeats });
  assert.deepEqual(errors, []);
  const cuts = cutsOf(direction, 'b2');
  for (const c of cuts) assert.deepEqual([actor(c, 'naruto').faceTo, actor(c, 'sakura').faceTo], ['sakura', 'naruto']);
  assert.deepEqual(cuts.map(c => c.speech?.who), ['naruto', 'sakura']);
  assert.equal(cuts[1].focus, 'sakura'); assert.equal(cuts[1].shot, 'close');
  const ir = await compile(direction);
  for (const c of ir.slice(1)) {
    const n = c.actors.find(a => a.who === 'naruto'), s = c.actors.find(a => a.who === 'sakura');
    if (!n || !s) continue;
    // sakura stands left of naruto: naruto faces left, sakura faces right, in what the renderer draws
    assert.notEqual(n.flipX, s.flipX, `${c.id ?? ''} the pair faces each other`);
  }
});

test('enter: starts outside the frame from the free edge, the others turn to look, and someone already on stage is refused', async () => {
  const { direction, errors } = expandRecipes(scene(OPENING, [STORY[1]]), { castingLock, storyBeats });
  assert.deepEqual(errors, []);
  const [walk, settle] = cutsOf(direction, 'b3');
  const s = actor(walk, 'sasuke');
  assert.equal(s.motion.type, 'walk-in-right', 'naruto and sakura stand on the left: sasuke comes in from the right');
  assert.ok(DEFAULT_STAGE.slots.right + s.motion.distance > 1920, 'the walk starts outside the frame');
  assert.deepEqual([actor(walk, 'naruto').faceTo, actor(walk, 'sakura').faceTo], ['sasuke', 'sasuke']);
  assert.equal(actor(settle, 'sasuke').faceTo, 'naruto', 'then turns to the nearest person');
  const ir = await compile(direction);
  const first = ir.find(c => c.actors.some(a => a.who === 'sasuke'));
  assert.ok(first.actors.find(a => a.who === 'sasuke').x <= 1920 + 1, 'and ends on the mark');

  const twice = expandRecipes(scene([...OPENING, { who: 'sasuke', at: 'right', pose: '站立' }], [STORY[1]]), { castingLock, storyBeats });
  assert.match(twice.errors[0], /enter — sasuke đã đứng trên sân khấu/);
  const prev = expandRecipes(scene(OPENING, [{ ...STORY[1], with: { who: 'sasuke' } }]), { castingLock, storyBeats, prevState: { location: 'forest', actors: { sasuke: { present: true, x: 1500 } } } });
  assert.match(prev.errors[0], /vẫn đứng ở đây từ cảnh trước/);
  assert.match(expandRecipes(scene(OPENING, [{ ...STORY[1], with: { who: 'sasuke', from: 'top' } }]), { castingLock, storyBeats }).errors[0], /from là left hoặc right/);
});

test('walk_out: leaves by the edge nobody stands in front of, even when the other edge is nearer', () => {
  // sasuke ends the blow at x≈800, nearer the left edge, where naruto and sakura stand
  const { direction, errors } = expandRecipes(scene(OPENING, STORY), { castingLock, storyBeats });
  assert.deepEqual(errors, []);
  const out = cutsOf(direction, 'b5')[0];
  assert.equal(actor(out, 'sasuke').motion.type, 'walk-in-right');
  assert.equal(actor(out, 'sasuke').motion.toX, 2280);
  assert.deepEqual([actor(out, 'naruto').faceTo, actor(out, 'sakura').faceTo], ['sasuke', 'sasuke'], 'the others watch them go');
  const told = expandRecipes(scene(OPENING, [...STORY.slice(0, 3), { ref: 'b5', recipe: 'walk_out', with: { who: 'sasuke', exit: 'left' } }]), { castingLock, storyBeats });
  assert.equal(actor(cutsOf(told.direction, 'b5')[0], 'sasuke').motion.type, 'walk-in-left', 'an explicit exit is kept');
});

test('melee_knockback: closes to arm\'s reach, lands on the body, pushes the target away; fall sinks in the same frame; someone in between is refused', () => {
  const { direction, errors } = expandRecipes(scene(OPENING, STORY.slice(0, 3)), { castingLock, storyBeats });
  assert.deepEqual(errors, []);
  const [blow, back, fall] = cutsOf(direction, 'b4');
  const lunge = actor(blow, 'sasuke').motion;
  assert.equal(lunge.type, 'dash-left');
  assert.ok(blow.impact && blow.impactFrame && blow.cameraShake, 'the hit reads with the sound off');
  assert.ok(blow.impact.x > DEFAULT_STAGE.slots.left && blow.impact.x < DEFAULT_STAGE.slots.right - lunge.distance, 'impact on naruto\'s body, on the side the blow comes from');
  // sakura stands behind naruto (x=320): the push stops a body's width short of her (naruto 560 → ≥ 320 + 2·half + 30)
  const push = actor(back, 'naruto').motion;
  assert.ok(push === 'tremble' || (push.type === 'dash-left' && 560 - push.distance >= 320 + 30), JSON.stringify(push));
  assert.equal(actor(fall, 'naruto').motion, 'slump');
  assert.notEqual(fall.shot, 'close', 'no cut across the stage to a close-up for the fall (C2)');
  const action = { kind: 'melee', by: 'sasuke', target: 'naruto', result: 'hit' };
  const plan = { ...direction, location: { asset: 'forest' } };
  assert.deepEqual(actionPlanChecks(plan, flatten(direction), { b4: action }), []);
  assert.deepEqual(sceneInvariants(direction), []);
  assert.equal(ACTION_RECIPE.melee, 'melee_knockback', 'a melee in the storyboard is a blow, not a substitution jutsu');

  const blocked = expandRecipes(scene([{ who: 'naruto', at: 'left', pose: '站立' }, { who: 'sakura', at: 'center', pose: '站立' }], [STORY[1], STORY[2]]), { castingLock, storyBeats });
  assert.match(blocked.errors[0], /sakura đứng giữa sasuke và naruto/);
  assert.match(blocked.errors[0], REFUSAL_RE);
  assert.match(expandRecipes(scene(OPENING, [STORY[1], { ...STORY[2], with: { attacker: 'sasuke', target: 'naruto', result: 'miss' } }]), { castingLock, storyBeats }).errors[0], /knockback hoặc fall/);
});

test('fuzz: random blocking — every melee expands to a clean staged blow or an honest refusal; entrances and exits never walk through anyone', () => {
  const r = rng(6);
  const slots = Object.keys(DEFAULT_STAGE.slots);
  let ran = 0, refused = 0;
  for (let k = 0; k < 300; k++) {
    const used = new Set(), at = () => { for (let t = 0; t < 20; t++) { const s = r.chance(0.6) ? r.pick(slots) : r.int(200, 1720); const x = typeof s === 'number' ? s : DEFAULT_STAGE.slots[s]; if ([...used].every(u => Math.abs(u - x) >= 230)) { used.add(x); return s; } } return null; };
    const opening = NAMES.map(who => ({ who, at: at(), pose: '站立' })).filter(a => a.at !== null);
    if (opening.length < 2) continue;
    const [p, q] = [r.pick(opening).who, null];
    const target = r.pick(opening.filter(a => a.who !== p)).who; void q;
    const result = r.pick([undefined, 'knockback', 'fall']);
    const direction = { version: 1, scene: 'S01', location: 'forest', persistStage: true, ...(r.chance(0.7) ? { lockedStage: true } : {}), cast: opening.map(a => a.who),
      beats: [{ ref: 'b1', cuts: [{ shot: 'wide', actors: opening }] }, { ref: 'b4', recipe: 'melee_knockback', with: { attacker: p, target, ...(result ? { result } : {}) } }, { ref: 'b5', recipe: 'walk_out', with: { who: p } }] };
    let res = expandRecipes(direction, { castingLock, storyBeats });
    // boxed in after the blow: the exit is refused, and the refusal's own remedy (others step back a plane) must stage it
    const boxed = res.errors.length === 1 && /walk_out — \S+ bị chắn đường cả hai phía/.test(res.errors[0]);
    if (boxed) { direction.beats[2].with.staging = 'depth'; res = expandRecipes(direction, { castingLock, storyBeats }); assert.deepEqual(res.errors, [], 'staging depth clears a boxed-in exit'); }
    if (res.errors.length) { assert.ok(res.errors.every(e => REFUSAL_RE.test(e)), JSON.stringify({ opening, p, target, errors: res.errors })); refused++; continue; }
    ran++;
    const label = JSON.stringify({ opening, p, target, result });
    assert.deepEqual(actionPlanChecks({ ...res.direction, location: { asset: 'forest' } }, flatten(res.direction), { b4: { kind: 'melee', by: p, target, result: 'hit' } }), [], label);
    assert.deepEqual(sceneInvariants({ ...res.direction, beats: res.direction.beats.filter(b => b.ref !== 'b5') }), [], label + ' (the exit leaves the frame on purpose)');
    // the knockback never shoves the target into someone standing behind on the same plane
    const ir = flatten(res.direction);
    const pushCut = ir.find(({ cut, beat }) => beat.id === 'b4' && actor(cut, target)?.emote === 'shock')?.cut;
    if (pushCut) {
      const m = actor(pushCut, target).motion, x0 = (() => { const a = opening.find(o => o.who === target).at; return typeof a === 'number' ? a : DEFAULT_STAGE.slots[a]; })();
      const x1 = m?.type?.startsWith('dash') ? x0 + (m.type === 'dash-left' ? -1 : 1) * m.distance : m === 'recoil' ? x0 + (x0 < 960 ? -110 : 110) : x0;
      for (const o of opening) if (o.who !== target && o.who !== p && Math.sign(o.x0 = typeof o.at === 'number' ? o.at : DEFAULT_STAGE.slots[o.at]) && (o.x0 - x0) * (x1 - x0) > 0) assert.ok(Math.abs(o.x0 - x1) >= 160, `${label}: ${target} bị hất vào ${o.who} (${Math.round(x1)} vs ${o.x0})`);
    }
    // after the blow, the attacker never stands inside the target (C11 floor) and the exit path is clear on its plane
    const xs = new Map();
    for (const { cut } of flatten(res.direction)) for (const a of cut.actors) {
      const x0 = typeof a.at === 'number' ? a.at : a.at && a.at !== 'keep' ? DEFAULT_STAGE.slots[a.at] : xs.get(a.who);
      const m = a.motion?.type ?? a.motion;
      xs.set(a.who, m?.startsWith?.('dash') ? x0 + (m === 'dash-left' ? -1 : 1) * a.motion.distance : x0);
    }
    const out = actor(cutsOf(res.direction, 'b5')[0], p).motion.type === 'walk-in-left' ? 'left' : 'right';
    const blockers = opening.filter(a => a.who !== p && (out === 'left' ? xs.get(a.who) < xs.get(p) : xs.get(a.who) > xs.get(p)));
    if (boxed) assert.deepEqual(bodyPathChecks({ ...res.direction, location: { asset: 'forest' } }, flatten(res.direction)), [], `${label}: depth-staged exit is clear`);
    else assert.deepEqual(blockers.map(b => b.who), [], `${label}: walked out ${out} through ${blockers.map(b => b.who)}`);
  }
  assert.ok(ran > 150, `most random blockings stage a blow (${ran} ran, ${refused} refused)`);
});

test('planner: "đấm/ngã nhào" suggests melee_knockback, "bỏ đi" walk_out, "bước tới" enter, a quoted line dialogue_two_shot', () => {
  const s = suggestRecipes({ beats: [{ id: 'b1', quote: 'Rừng đêm.' }, { id: 'b2', quote: '"Đi thôi." Naruto nói.' }, { id: 'b3', quote: 'Sasuke bước tới.' }, { id: 'b4', quote: 'Sasuke đấm Naruto ngã nhào.' }, { id: 'b5', quote: 'Sasuke quay lưng bỏ đi.' }] });
  assert.deepEqual(s.map(x => x.recipe), ['establishing', 'dialogue_two_shot', 'enter', 'melee_knockback', 'walk_out']);
});

test('[C16] guard: a hand-written entrance, exit or knockback through a still body is flagged; the same move on another plane is not', () => {
  const opening = [{ who: 'naruto', at: 'left', pose: '站立' }, { who: 'sakura', at: 'center', pose: '站立' }];
  const plan = beats => ({ location: { asset: 'forest' }, persistStage: true, beats });
  const run = cuts => bodyPathChecks(plan([]), [{ beat: { id: 'b1' }, cut: { shot: 'wide', actors: opening, frames: 60 }, label: 'beat b1[0]' }, ...cuts.map((cut, i) => ({ beat: { id: 'b2' }, cut: { frames: 60, ...cut }, label: `beat b2[${i}]` }))]);
  // sasuke walks in from the left edge to the right slot: through naruto and sakura
  const through = run([{ shot: 'wide', actors: [{ who: 'sasuke', at: 'right', pose: '站立', motion: { type: 'walk-in-left', distance: 1620 } }] }]);
  assert.equal(through.length, 2); assert.match(through[0], /\[C16\] sasuke đi vào .* xuyên qua naruto/);
  // naruto leaves to the right, past sakura
  assert.match(run([{ shot: 'wide', actors: [{ who: 'naruto', at: 'keep', pose: '站立', motion: { type: 'walk-in-right', toX: 2280 } }] }])[0], /naruto di chuyển .* xuyên qua sakura/);
  // a dash that stops short is fine; the same exit on another depth plane is fine
  assert.deepEqual(run([{ shot: 'wide', actors: [{ who: 'naruto', at: 'keep', pose: '站立', motion: { type: 'dash-right', distance: 150 } }] }]), []);
  assert.deepEqual(run([{ shot: 'wide', actors: [{ who: 'naruto', at: 'keep', depth: 'far', pose: '站立', motion: { type: 'walk-in-right', toX: 2280 } }] }]), []);
  // the recipes themselves never trip it
  const { direction } = expandRecipes(scene(OPENING, STORY), { castingLock, storyBeats });
  assert.deepEqual(bodyPathChecks({ ...direction, location: { asset: 'forest' } }, flatten(direction)), []);
});

test('walk_out: boxed in on both sides on one plane is refused (either edge walks through someone); staging depth or an explicit exit stages it', () => {
  // real-data case: after a blow the attacker stands between the other two, both on the near plane
  const boxed = [{ who: 'naruto', at: 'far-left', pose: '站立' }, { who: 'sasuke', at: 'center', pose: '站立' }, { who: 'sakura', at: 'far-right', pose: '站立' }];
  const refused = expandRecipes(scene(boxed, [{ ref: 'b5', recipe: 'walk_out', with: { who: 'sasuke' } }]), { castingLock, storyBeats });
  assert.match(refused.errors[0] ?? '', /sasuke bị chắn đường cả hai phía \(naruto bên trái, sakura bên phải\)/);
  assert.match(refused.errors[0], REFUSAL_RE);
  const deep = expandRecipes(scene(boxed, [{ ref: 'b5', recipe: 'walk_out', with: { who: 'sasuke', staging: 'depth' } }]), { castingLock, storyBeats });
  assert.deepEqual(deep.errors, []);
  assert.deepEqual(bodyPathChecks({ ...deep.direction, location: { asset: 'forest' } }, flatten(deep.direction)), [], 'the others step back to a deeper plane: the exit is clear');
  const told = expandRecipes(scene(boxed, [{ ref: 'b5', recipe: 'walk_out', with: { who: 'sasuke', exit: 'right' } }]), { castingLock, storyBeats });
  assert.equal(actor(cutsOf(told.direction, 'b5')[0], 'sasuke').motion.type, 'walk-in-right', 'an explicit exit is the director\'s call');
});

test('[C15] props put on a recipe beat land in every cut the recipe makes, so the narration\'s prop is on screen', () => {
  const lock = { ...castingLock, props: { bag: { asset: 'film/bag', assetName: 'Túi tiền' } } };
  const beat = { ...STORY[0], props: [{ prop: 'bag', at: 760, height: 120 }] };
  const { direction, errors } = expandRecipes(scene(OPENING, [beat]), { castingLock: lock, storyBeats });
  assert.deepEqual(errors, []);
  const b2 = direction.beats.find(b => b.ref === 'b2');
  assert.equal(b2.props, undefined, 'moved onto the cuts, not left on the beat where the compiler ignores it');
  assert.ok(b2.cuts.length > 1);
  for (const c of b2.cuts) assert.deepEqual(c.props?.map(p => p.prop), ['bag']);
  b2.cuts[0].props[0].at = 0;
  assert.equal(b2.cuts[1].props[0].at, 760, 'each cut has its own copy');
});

test('[C2] depth staging on the exit does not shove anyone who stands still: every mark holds from cut to cut until someone moves', async () => {
  // staging "depth" turns on depth placement for the whole scene; its frame-fitting used to slide a still figure (80 px
  // on real art) between two cuts of the same beat
  const exit = { ref: 'b5', recipe: 'walk_out', with: { who: 'naruto', staging: 'depth' } };
  const { direction, errors } = expandRecipes(scene(OPENING, [...STORY.slice(0, 3), exit]), { castingLock, storyBeats });
  assert.equal(direction.stage?.placement, 'depth');
  assert.deepEqual(errors, []);
  // real 路人 art is drawn wide (900 px sheets on a 1122 px figure): the frame-fit reaches for the head sooner
  const wide = catalog.map(c => c.type === 'characters' ? { ...c, canvas: [900, 1122] } : c);
  const ir = await compile(direction, wide);
  const moves = new Map(flatten(direction).map(({ cut, beat }, i) => [i, new Set(cut.actors.filter(a => a.motion || a.path).map(a => a.who))]));
  let checked = 0;
  for (let i = 1; i < ir.length; i++) for (const a of ir[i].actors) {
    const before = ir[i - 1].actors.find(p => p.who === a.who);
    if (!before || moves.get(i).has(a.who) || moves.get(i - 1).has(a.who)) continue;
    assert.equal(a.x, before.x, `${a.who} stays on the mark from ${ir[i - 1].beatId}.${ir[i - 1].cutIndex + 1} to ${ir[i].beatId}.${ir[i].cutIndex + 1}`);
    checked++;
  }
  assert.ok(checked >= 6, `${checked} holds checked`);
});
