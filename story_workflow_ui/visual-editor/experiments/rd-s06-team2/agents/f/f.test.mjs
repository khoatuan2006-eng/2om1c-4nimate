// Agent F tests: node --test visual-editor/experiments/rd-s06-team2/agents/f/
// Small synthetic cases for the ledger and the recast rules (invented names, no S06 content), one geometry case on the
// real asset table, and the no-hardcode / no-referee rules on the source files.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseNarration, countAt, buildLedger, makeIdentity, loadTranslations } from './ledger.mjs';
import { recastTake, choosePose } from './recast.mjs';
import { gateAftermath } from './fxbind.mjs';

const DIR = import.meta.dirname;

// --- synthetic world: two parties, invented names --------------------------------------------------------------
const ASSETS = {
  0: { name: 'Sân', type: 'backgrounds', width: 1920, height: 1080, parts: [] },
  1: { name: 'Zedo · Áo xám · 站立 + 认真', type: 'characters', width: 400, height: 1200, parts: [{}, { left: 150, top: 200, width: 100, height: 100 }] },
  2: { name: 'Zedo · Áo xám · 结印 + 大喊', type: 'characters', width: 400, height: 1200, parts: [{}, { left: 150, top: 200, width: 100, height: 100 }] },
  3: { name: '青蛙王 · 站立 + 严肃', type: 'characters', width: 400, height: 1200, parts: [{}, { left: 150, top: 200, width: 100, height: 100 }] },
  4: { name: '青蛙王 · 结印 + 大喊', type: 'characters', width: 400, height: 1200, parts: [{}, { left: 150, top: 200, width: 100, height: 100 }] },
};
const CAST = [{ key: 'zedo', assetName: 'Zedo · Áo xám', names: ['Zedo'] }, { key: 'frog', assetName: '青蛙王', names: ['Gamaken'] }];
const STORY = {
  narration: [
    { from: 0, to: 100, text: 'Ba bóng mờ của Zedo cùng kết ấn; từ miệng ba người phun ra một luồng lửa lớn:' },
    { from: 100, to: 200, text: 'Cầu lửa lao vút về phía Gamaken;' },
    { from: 200, to: 300, text: 'Gamaken đứng nghiêm, dòng nước từ miệng Gamaken phun ra nghênh đón quả cầu lửa; thủy hỏa tương ngộ!' },
  ],
};
const ENTS = [{ entity: 'zedo', names: ['Zedo'] }, { entity: 'frog', names: ['Gamaken'] }];

test('narration parse: alias "… của X", counts, emitters, targets, collision', () => {
  const p = parseNarration(STORY.narration, ENTS);
  assert.deepEqual(p.aliases, [{ phrase: 'bong mo', entity: 'zedo' }]);
  assert.equal(countAt(p.mentions, 'zedo', 100), 3);
  const fire = p.emits.find(e => e.element === 'fire'), water = p.emits.find(e => e.element === 'water');
  assert.equal(fire.entity, 'zedo'); assert.equal(fire.count, 3);
  assert.equal(water.entity, 'frog');
  assert.deepEqual(p.flights.find(f => f.element === 'fire').target, { entity: 'frog' });
  assert.deepEqual(p.flights.find(f => f.element === 'water').target, { object: 'fire' });
  assert.ok(p.collisionFrame > 250 && p.collisionFrame < 300);
});

const cut = (id, from, to, layers, fx = []) => ({ id, from, to, layers, fx });
const TAKE = {
  review: 'x',
  cuts: [
    // three Zedo images, narration says three: no surplus; the frog's place is empty
    cut('k1', 0, 100, [[0, 960, 540, 1080, 0, 0, 0, 1], [2, 400, 700, 600, 0, 1, 0, 1], [2, 600, 700, 600, 0, 1, 0, 1], [2, 800, 700, 600, 0, 1, 0, 1]]),
    // four Zedo images: the one on the frog's side is surplus
    cut('k2', 100, 200, [[0, 960, 540, 1080, 0, 0, 0, 1], [1, 400, 700, 600, 0, 1, 0, 1], [1, 600, 700, 600, 0, 1, 0, 1], [1, 800, 700, 600, 0, 1, 0, 1], [2, 1500, 700, 600, 0, 1, 1, 1]]),
    // the frog is named (emits) but a Zedo image stands in its place
    cut('k3', 200, 300, [[0, 960, 540, 1080, 0, 0, 0, 1], [3, 1500, 700, 600, 0, 1, 1, 1]]),
  ],
};
// k3 holds the frog already (asset 3) so the ledger knows the frog's side; make k4 the wrong one
TAKE.cuts.push(cut('k4', 300, 400, [[0, 960, 540, 1080, 0, 0, 0, 1], [1, 1480, 700, 600, 0, 1, 1, 1]]));
STORY.narration.push({ from: 300, to: 400, text: 'Gamaken không lùi.' }, { from: 400, to: 500, text: 'Bụi bay mù mịt.' });
TAKE.cuts.push(cut('k5', 400, 500, [[0, 960, 540, 1080, 0, 0, 0, 1], [1, 300, 700, 600, 0, 1, 0, 1], [1, 500, 700, 600, 0, 1, 0, 1], [1, 700, 700, 600, 0, 1, 0, 1], [1, 1550, 700, 600, 0, 1, 1, 1]]));

test('recast: surplus copy and missing party are recast in place; place, size and keyframe kept', () => {
  const allowedIds = [0, 1, 2, 3, 4];
  const L = buildLedger({ story: STORY, assets: ASSETS, allowedIds, take: TAKE, cast: CAST });
  assert.deepEqual(L.side, { zedo: -1, frog: 1 });
  const tr = loadTranslations();
  const r = recastTake(TAKE, { L, assets: ASSETS, allowedIds, tr, facingMeta: {}, streamsOf: () => [], story: STORY });
  const byCut = Object.fromEntries(r.edits.map(e => [e.cutId, e]));
  assert.ok(!byCut.k1, 'three images for "ba" is not surplus');
  assert.ok(['a-missing', 'b-surplus'].includes(byCut.k2.rule)); assert.ok([3, 4].includes(byCut.k2.to));
  assert.equal(byCut.k5.rule, 'b-surplus', 'four images for "ba", nobody else named: the copy on the other side is surplus');
  assert.equal(byCut.k4.rule, 'a-missing');
  const l = r.take.cuts[3].layers[1];
  assert.deepEqual(l.slice(1, 6), [1480, 700, 600, 0, 1]);
  assert.equal(l[6], 1, 'faces the other party (left)');
  assert.deepEqual(TAKE.cuts[3].layers[1][0], 1, 'input not mutated');
});

test('pose choice: emitter gets an open mouth; narration words pick the pose', () => {
  const tr = loadTranslations();
  assert.equal(choosePose({ pool: [3, 4], assets: ASSETS, tr, clauseText: 'x', emits: true, prevPose: 3, replacedId: 1 }), 4);
  assert.equal(choosePose({ pool: [3, 4], assets: ASSETS, tr, clauseText: 'gamaken dung nghiem nghi', emits: false, prevPose: null, replacedId: 1 }), 3);
});

test('aftermath effects never start before the collision frame; non-aftermath effects untouched', () => {
  const take = { cuts: [cut('a', 0, 50, [], [{ kind: 'particles', preset: 'smoke' }, { kind: 'aura', preset: 'cyan' }]), cut('b', 50, 100, [], [{ kind: 'slashWave', style: 'shockwave' }])] };
  const g = gateAftermath(take, 70);
  assert.deepEqual(g.take.cuts[0].fx, [{ kind: 'aura', preset: 'cyan' }]);
  assert.ok(g.take.cuts[1].fx.every(f => (f.from ?? 50) >= 70));
  assert.equal(g.take.cuts[1].fx.length, 2);
});

test('geometry: a stream is anchored with its tail at the emitter mouth and its front toward the target', async () => {
  const { solverInput } = await import('../../shared/inputs.mjs');
  const inp = solverInput('E2');
  const { makeProbe } = await import('./probe.mjs');
  const { bindCut } = await import('./fxbind.mjs');
  const probe = await makeProbe({ template: inp.template, assets: inp.assets, mediaDir: inp.mediaDir, allowedIds: inp.allowedIds });
  const ident = makeIdentity(inp.assets);
  const kis = ident(56).entity;
  const L = { identity: ident, emitter: { water: { entity: kis } }, target: { water: { object: 'fire' } }, side: { [kis]: 1 } };
  const c = { id: inp.template.scenes[0].shots[3].label, from: inp.template.scenes[0].shots[3].from, to: inp.template.scenes[0].shots[3].to,
    layers: [[0, 960, 540, 1080, 0, 0, 0, 1], [56, 1400, 700, 740, 0, 3, 1, 1], [102, 700, 300, 300, 90, 4, 0, 1], [93, 700, 540, 300, -140, 5, 0, 1]], fx: [] };
  const { cut: out } = bindCut(c, { probe, L, collisionFrame: null, assets: inp.assets });
  const els = probe.cutElements(out, out.from), k = els.find(e => e.index === 1), w = els.find(e => e.index === 2);
  // anchor point: the narrow tail, or for an ambiguous (two-ended) shape the end of its axis nearest the mouth
  const d = Math.min(...[w.axis.tail, ...w.axis.ends].map(p => Math.hypot(p[0] - k.mouth[0], p[1] - k.mouth[1])));
  assert.ok(d <= 0.8 * k.faceH, `tail ${d.toFixed(1)} px from mouth`);
  assert.ok(w.axis.front[0] < 0, 'water flows toward the fireball (left)');
  assert.ok(probe.coverage(k, w) <= 0.25, 'own face at most a quarter covered (the stream leaves the mouth)');
});

test('no hardcode, no referee imports', () => {
  const files = fs.readdirSync(DIR).filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs'));
  for (const f of files) {
    const src = fs.readFileSync(path.join(DIR, f), 'utf8');
    assert.ok(!/\bb2\d\.\d\b/.test(src), `${f}: cut id`);
    assert.ok(!/naruto|kisame|itachi|鬼鲛|鸣人|S06-/i.test(src.replace(/\/\/.*$/gm, '').replace(/^import .*$/gm, '')), `${f}: character/scene name in code`);
    for (const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) assert.ok(!/(audit|selector|continuity|criteria|candidates|holdout|fixtures|feedback|mutants|grade)(-v\d)?\.mjs$/.test(m[1]), `${f}: imports ${m[1]}`);
  }
});

test('deterministic, ablation only removes the recast', async () => {
  const { solverInput } = await import('../../shared/inputs.mjs');
  const { solve } = await import('./solve.mjs');
  const inp = solverInput('E2');
  const a = await solve(structuredClone(inp), { seed: 1 }), b = await solve(structuredClone(inp), { seed: 1 }), c = await solve(structuredClone(inp), { seed: 1, ablate: true });
  assert.equal(JSON.stringify(a.timeline), JSON.stringify(b.timeline));
  assert.ok(a.extra.recast.length > 0 && c.extra.recast.length === 0);
  const ids = t => t.cuts.flatMap(x => x.layers.map(l => l[0]));
  assert.deepEqual(ids(c.timeline), ids(inp.take), 'ablation keeps every image');
});
