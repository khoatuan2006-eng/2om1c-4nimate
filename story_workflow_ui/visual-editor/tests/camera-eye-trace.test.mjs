// Director check [C2], on what renders: on a locked stage the camera makes every shot size, so a cut that moves the point
// the viewer is looking at reads as "everyone changed place". The compiler keeps the eye trace (Murch): a cut-in lands
// its subject near where the wider shot showed it, a close keeps its person on their own side of the screen, and a
// same-size cut holds the frame. Measured here straight from the Stage IR cameras, independently of the compiler code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildScene } from '../scene-plan.mjs';
import { cameraJumpChecks } from '../pipeline/rule-guards.mjs';
import { expandRecipes } from '../pipeline/shot-recipes.mjs';
import { framedCamera, lockedFraming } from '../scene-compiler/camera.mjs';
import { rng } from '../evals/director-fuzz.mjs';

const NAMES = ['naruto', 'sakura', 'sasuke'];
const item = id => ({ id: createHash('sha256').update(id).digest('hex'), name: id, width: 100, height: 100, bbox: [0, 0, 100, 100] });
const catalog = [
  { id: 'film/forest', name: 'forest', type: 'backgrounds', collection: 'ev', canvas: [1920, 1080], groups: { layers: [item('bg')] } },
  ...NAMES.map(n => ({ id: 'film/' + n, name: n, type: 'characters', collection: 'ev', canvas: [400, 1100], groups: { poses: [{ ...item(n + 'p'), name: '站立' }], faces: [{ ...item(n + 'f'), name: '认真' }] } })),
];
const prepareSelections = async rq => Object.fromEntries(Object.entries(rq).map(([k, r]) => {
  const o = catalog.find(c => c.id === r.catalogId); const [w, h] = o.canvas;
  return [k, { name: o.name, type: o.type, width: w, height: h, parts: [{ src: `library-assets/${'a'.repeat(64)}.png`, left: 0, top: 0, width: w, height: h }] }];
}));
const strip = c => Object.fromEntries(Object.entries(c).filter(([k]) => !k.startsWith('_') && k !== 'sfx')); // sfx files are not in the cloud checkout
async function compile(direction) {
  const plan = { version: 1, id: 'eye', title: 'eye', location: { asset: 'film/forest' }, persistStage: true, lockedStage: true,
    cast: Object.fromEntries(direction.cast.map(n => [n, { asset: 'film/' + n }])),
    beats: direction.beats.map(b => ({ id: b.ref, quote: 'x', frames: 90, cuts: b.cuts.map(strip) })) };
  const { stageIR } = await buildScene(plan, { catalog, prepareSelections, includeStageIR: true });
  const flat = direction.beats.flatMap(b => b.cuts.map((cut, i) => ({ beat: { id: b.ref }, cut, label: `beat ${b.ref}[${i}]` })));
  return { ir: stageIR.cuts, flat, warnings: cameraJumpChecks({ lockedStage: true }, flat), irWarnings: cameraJumpChecks({ lockedStage: true }, flat, { stageIR }) };
}
const screen = (cam, x) => 960 + cam.scale * (x - 960) - cam.x;
const subjectOf = cut => cut.focus ?? cut.speech?.who ?? (cut.shot === 'close' ? cut.actors[0].who : null);
/** What the eye is on in a cut: a close's person, else the middle of everyone shown. */
const eyeX = (irCut, cut) => {
  const who = cut.shot === 'close' ? subjectOf(cut) : null, xs = irCut.actors.map(a => a.x);
  return who ? irCut.actors.find(a => a.who === who).x : (Math.max(...xs) + Math.min(...xs)) / 2;
};
/** Per unmotivated cut (same place, same subject or none): how far the eye point moves on screen, and the limit. */
function eyeJumps({ ir, flat }) {
  const out = [];
  for (let k = 1; k < ir.length; k++) {
    const a = flat[k - 1].cut, b = flat[k].cut, sa = subjectOf(a), sb = subjectOf(b);
    if (sa && sb && sa !== sb) continue; // shot / reverse shot may swap sides
    const ca = ir[k - 1].camera.b, cb = ir[k].camera.a, sameShot = (a.shot ?? 'medium') === (b.shot ?? 'medium');
    const x = cb.scale >= ca.scale ? eyeX(ir[k], b) : eyeX(ir[k - 1], a);
    out.push({ label: flat[k].label, limit: sameShot ? 120 : 250, jump: Math.round(sameShot ? Math.abs(cb.x - ca.x) : Math.abs(screen(cb, x) - screen(ca, x))) });
  }
  return out;
}
const pose = '站立', at = (who, x) => ({ who, at: x, pose }), keep = who => ({ who, at: 'keep', pose });

test('a close on the side person after a centred master lands near where the master showed them (was a 500px jump)', async () => {
  const opening = [at('naruto', 'left'), at('sakura', 'center'), at('sasuke', 'right')], held = NAMES.map(keep);
  const scene = await compile({ cast: NAMES, beats: [{ ref: 'b1', cuts: [{ shot: 'medium', actors: opening }, { shot: 'close', focus: 'naruto', actors: held }, { shot: 'medium', actors: held }] }] });
  for (const j of eyeJumps(scene)) assert.ok(j.jump <= j.limit, `${j.label}: ${j.jump}px`);
  // the raw framing centres the close on naruto: his face would leap across the screen
  const [master, close] = scene.ir, naruto = close.actors.find(a => a.who === 'naruto');
  const raw = framedCamera(lockedFraming({ shot: 'close', entities: close.actors, targets: [naruto] }));
  assert.ok(Math.abs(screen(raw, naruto.x) - screen(master.camera.b, naruto.x)) > 400, 'the raw framing jumps');
  // …while the compiled close keeps him on the left third with room to look across
  const onScreen = screen(close.camera.a, naruto.x);
  assert.ok(onScreen >= 560 && onScreen <= 1360, `naruto at ${onScreen}`);
  assert.deepEqual([...scene.warnings, ...scene.irWarnings], []);
});

test('shot / reverse shot keeps each person on their own side (cận cùng một phía), so the wide that follows does not jump', async () => {
  const opening = [at('naruto', 1324), at('sakura', 224)], held = ['naruto', 'sakura'].map(keep);
  const scene = await compile({ cast: ['naruto', 'sakura'], beats: [{ ref: 'b1', cuts: [
    { shot: 'wide', actors: opening }, { shot: 'close', focus: 'sakura', actors: held }, { shot: 'close', focus: 'naruto', actors: held }, { shot: 'wide', actors: held }] }] });
  const [, sakuraClose, narutoClose] = scene.ir;
  assert.ok(screen(sakuraClose.camera.a, 224) < 960 && screen(narutoClose.camera.a, 1324) > 960, 'sakura framed left, naruto right');
  for (const j of eyeJumps(scene)) assert.ok(j.jump <= j.limit, `${j.label}: ${j.jump}px`);
  assert.deepEqual(scene.irWarnings, []);
});

test('the staging block (pair at the frame edge: dialogue, entrance, blow + fall, exit) renders with no camera jump', async () => {
  const castingLock = { cast: Object.fromEntries(NAMES.map(n => [n, { asset: 'film/' + n, posePalette: { 站立: 'đứng' }, facePalette: { 认真: 'nghiêm' } }])) };
  const quotes = ['Naruto và Sakura đứng giữa rừng.', '"Cậu ấy sẽ về." Naruto nói. "Tớ mong thế." Sakura đáp.', 'Sasuke bước tới từ bìa rừng.', 'Sasuke đấm Naruto ngã nhào.', 'Sasuke quay lưng bỏ đi.'];
  const storyBeats = { scenes: [{ id: 'S01', beats: quotes.map((quote, i) => ({ id: 'b' + (i + 1), quote })) }] };
  const { direction, errors } = expandRecipes({ version: 1, scene: 'S01', location: 'forest', persistStage: true, cast: NAMES, beats: [
    { ref: 'b1', cuts: [{ shot: 'wide', actors: [at('naruto', 'left'), at('sakura', 'far-left')] }] },
    { ref: 'b2', recipe: 'dialogue_two_shot', with: { speaker: 'naruto', listener: 'sakura', emotion: 'sad' } },
    { ref: 'b3', recipe: 'enter', with: { who: 'sasuke', at: { sasuke: 'right' } } },
    { ref: 'b4', recipe: 'melee_knockback', with: { attacker: 'sasuke', target: 'naruto', result: 'fall', others: ['sakura'] } },
    { ref: 'b5', recipe: 'walk_out', with: { who: 'sasuke' } }] }, { castingLock, storyBeats });
  assert.deepEqual(errors, []);
  const scene = await compile(direction);
  for (const j of eyeJumps(scene)) if (!/b4\[0\]/.test(j.label)) assert.ok(j.jump <= j.limit, `${j.label}: ${j.jump}px`); // b4[0]: the attacker's dash moves the frame on purpose
  assert.deepEqual(scene.warnings.filter(w => /\[C2\] camera/.test(w)), [], 'the two old warnings were the guard misjudging the frame clamped at the set edge');
});

test('fuzz: the guard warns exactly where the render still jumps, and names the cause (subject at the edge, group too spread)', async () => {
  let checked = 0, held = 0;
  for (let seed = 1; seed <= 120; seed++) {
    const r = rng(seed), cast = NAMES.slice(0, r.int(1, 3)), xs = [];
    for (const _ of cast) { let x; for (let t = 0; t < 50; t++) { x = r.int(200, 1720); if (xs.every(o => Math.abs(o - x) >= 220)) break; } xs.push(x); }
    const cuts = [{ shot: r.pick(['wide', 'medium']), actors: cast.map((w, i) => at(w, xs[i])) }];
    for (let c = 0; c < 4; c++) { const f = r.chance(0.6) ? r.pick(cast) : null; cuts.push({ shot: r.pick(['wide', 'medium', 'close']), ...(f ? { focus: f } : {}), actors: cast.map(keep) }); }
    const scene = await compile({ cast, beats: [{ ref: 'b1', cuts }] });
    for (const j of eyeJumps(scene)) {
      checked++;
      for (const warnings of [scene.warnings, scene.irWarnings]) {
        const hit = warnings.find(w => w.startsWith(j.label + ':'));
        if (j.jump > j.limit + 40) { assert.ok(hit, `seed ${seed} ${j.label}: renders a ${j.jump}px jump with no warning`); assert.match(hit, /sát mép khung|giãn/, hit); }
        if (j.jump < j.limit - 40) assert.equal(hit, undefined, `seed ${seed} ${j.label}: warned but renders ${j.jump}px`);
      }
      if (j.jump <= j.limit) held++;
    }
  }
  assert.ok(checked > 300 && held / checked > 0.97, `${held}/${checked} cuts hold the eye trace`);
});

test('the reviewer label "layer không được neo" (frozen ep08/S01): the five flagged closes now hold the eye trace when rendered', async () => {
  const { readJson } = await import('../pipeline/common.mjs');
  const { standInStageIR } = await import('../evals/stand-in-render.mjs');
  const { regressLabeled, LABELED_DIR } = await import('../evals/labels.mjs');
  const snap = readJson(`${LABELED_DIR}/naruto-hac-hoa__ep08__S01.json`);
  const ir = (await standInStageIR(snap.plan, snap.timingLock)).cuts;
  const byId = new Map(ir.map((c, k) => [`${c.beatId}.${c.cutIndex + 1}`, k]));
  for (const { cutId } of snap.labels.defects) {
    const k = byId.get(cutId), close = ir[k], master = ir[k - 1];
    const cut = snap.plan.beats.find(b => b.id === close.beatId).cuts[close.cutIndex];
    const who = [cut.focus].flat();
    const xs = close.actors.filter(a => who.includes(a.who)).map(a => a.x), x = (Math.max(...xs) + Math.min(...xs)) / 2;
    const jump = Math.abs(screen(close.camera.a, x) - screen(master.camera.b, x));
    assert.ok(jump <= 250, `${cutId}: ${who.join('+')} moves ${Math.round(jump)}px on screen (was up to ~550px)`);
  }
  const report = await regressLabeled();
  assert.deepEqual(report.slips, []);
  assert.deepEqual(report.fixedInRender.map(f => f.cutId), snap.labels.defects.map(d => d.cutId));
});

test('a bystander kept in a close keeps a wide face (big-headed art) fully in frame, not half on the edge', async () => {
  // real passer-by PSDs (Drive, 2026-12): the face layer is ~0.37 of the figure height wide, not the 0.24 the camera assumed
  const wide = async rq => Object.fromEntries(Object.entries(rq).map(([k, r]) => {
    const o = catalog.find(c => c.id === r.catalogId); const [w, h] = o.canvas, src = `library-assets/${'a'.repeat(64)}.png`;
    return [k, { name: o.name, type: o.type, width: w, height: h, parts: o.type === 'characters'
      ? [{ src, left: 0, top: 0, width: w, height: h }, { src, left: 0, top: 80, width: 400, height: 400 }]
      : [{ src, left: 0, top: 0, width: w, height: h }] }];
  }));
  const row = [at('naruto', 'left'), at('sakura', 'center'), at('sasuke', 'right')], held = NAMES.map(keep);
  const plan = { version: 1, id: 'face', title: 'face', location: { asset: 'film/forest' }, persistStage: true, lockedStage: true,
    cast: Object.fromEntries(NAMES.map(n => [n, { asset: 'film/' + n }])),
    beats: [{ id: 'b1', quote: 'x', frames: 90, cuts: [{ shot: 'medium', actors: row }, { shot: 'close', focus: 'sasuke', actors: held.map(a => a.who === 'sasuke' ? { ...a, look: 'left' } : a) }] }] };
  const { stageIR } = await buildScene(plan, { catalog, prepareSelections: wide, includeStageIR: true });
  const close = stageIR.cuts[1], cam = close.camera.a, others = close.actors.filter(a => a.who !== 'sasuke');
  assert.ok(others.length, 'the person sasuke looks at stays in the close');
  for (const a of others) {
    const c = screen(cam, a.x), half = a.h * (200 / 1100) * cam.scale;
    for (const edge of [0, 1920]) assert.ok(!(c - half < edge && c + half > edge), `${a.who}'s face straddles x=${edge} (${Math.round(c - half)}..${Math.round(c + half)})`);
  }
});
