// node --test visual-editor/experiments/rd-s06-team1/agent-b/solve.test.mjs   (run from story_workflow_ui/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepare, solve } from './solve.mjs';
import { toScreen, mouthAt, fromTuple, dirToScreen } from './model.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const v3 = src => JSON.parse(fs.readFileSync(path.join(ROOT, `scratch/RD-v3/runs/${src}/selected-timeline.json`), 'utf8'));
const P = {};
const ctx = async src => (P[src] ??= await prepare(src, v3(src)));

test('narration events are ordered: jet < fireball < water < meeting < steam', async () => {
  const { EV } = await ctx('E2');
  assert.ok(EV.fireJet.t < EV.fireball.t && EV.fireball.t < EV.waterJet.t && EV.waterJet.t < EV.meet.t && EV.meet.t < EV.steam.t);
});

test('asset facts from masks: jet source at its thin end, ball head down-left, water strip ambiguous, costumes split', async () => {
  const { A } = await ctx('E2');
  const jet = [...A.values()].find(i => i.shape === 'stream' && i.element === 'fire');
  assert.ok(jet.stream.src[0] < jet.w * 0.1 && !jet.stream.ambiguous);
  const ball = [...A.values()].find(i => i.shape === 'ball' && i.element === 'fire');
  assert.ok(ball.ball.heading[0] < 0 && ball.ball.heading[1] > 0);
  const water = [...A.values()].find(i => i.shape === 'stream' && i.element === 'water');
  assert.ok(water.stream.ambiguous);
  const kis = [...A.values()].filter(i => i.role === 'kisame');
  assert.ok(new Set(kis.map(i => i.costume)).size >= 2);
});

for (const src of ['C3', 'E2']) {
  test(`${src}: valid take3 (14 cuts, same ids/times, allowed assets only), deterministic`, async () => {
    const c = await ctx(src), a = await solve(src, v3(src), { prepared: c }), b = await solve(src, v3(src), { prepared: c });
    assert.equal(JSON.stringify(a.take), JSON.stringify(b.take));
    const shots = c.I.shots;
    assert.equal(a.take.cuts.length, shots.length);
    a.take.cuts.forEach((cut, i) => { assert.equal(cut.id, shots[i].id); assert.equal(cut.from, shots[i].from); assert.equal(cut.to, shots[i].to); for (const l of cut.layers) assert.ok(c.allowed.has(l[0]), `${cut.id} asset ${l[0]}`); });
  });

  test(`${src}: ablate is valid too`, async () => {
    const c = await ctx(src), a = await solve(src, v3(src), { prepared: c, ablate: true });
    assert.equal(a.take.cuts.length, 14);
    assert.equal(a.report.mode, 'ablate-per-cut');
  });
}

test('E2 joint: the figure emitting water is a Kisame asset and the water starts at its mouth', async () => {
  const c = await ctx('E2'), { take } = await solve('E2', v3('E2'), { prepared: c });
  const water = take.cuts.filter(cut => cut.from < c.EV.meet.t && cut.to > c.EV.waterJet.t);
  assert.ok(water.length);
  for (const cut of water) {
    const L = cut.layers.map(fromTuple), S = L.find(l => c.A.get(l.aid).shape === 'stream'), K = L.find(l => c.A.get(l.aid).role === 'kisame');
    assert.ok(S && K, cut.id);
    const si = c.A.get(S.aid), m = mouthAt(c.A.get(K.aid), K);
    // the mouth must lie on the stream's source edge (a wide band may leave the mouth off its centre line)
    const ax = si.stream.axis, perp = [-ax[1], ax[0]], half = 0.5 * si.stream.thick;
    const edge = e => Array.from({ length: 21 }, (_, k) => { const o = (k / 10 - 1) * half; return [e[0] + perp[0] * o, e[1] + perp[1] * o]; });
    const d = Math.min(...[si.stream.src, si.stream.tip].flatMap(edge).map(p => { const q = toScreen(si, S, p); return Math.hypot(q[0] - m[0], q[1] - m[1]); }));
    assert.ok(d < 30, `${cut.id}: water source ${d.toFixed(1)} px from the mouth`);
  }
  // no Naruto asset left where the scene's target stands in the cuts that narrate Kisame
  for (const cut of take.cuts.filter(x => x.from >= c.EV.fireball.cue.from)) assert.ok(!cut.layers.some(l => l[0] === 11 && l[6] === 1), `${cut.id}`);
});

test('a reversed fireball (mirrored, flying left) is turned to fly toward the target with its head first', async () => {
  const c = await ctx('C3'), take = v3('C3');
  const cut = take.cuts.find(x => x.layers.some(l => l[0] === 93) && x.from > c.EV.fireball.t && x.to < c.EV.waterJet.t && x.layers.some(l => c.A.get(l[0])?.role === 'kisame'));
  const l = cut.layers.find(x => x[0] === 93);
  const end = l[8] ?? { x: l[1] };
  l[8] = { ...end, x: l[1], r: 45 }; l[1] = end.x; l[4] = 45;              // swap start/end and point the head left
  const { take: out } = await solve('C3', take, { prepared: c });
  const o = fromTuple(out.cuts.find(x => x.id === cut.id).layers.find(x => x[0] === 93), 0), bi = c.A.get(93);
  assert.ok((o.end?.x ?? o.x) > o.x, 'flies right (toward Kisame)');
  assert.ok(dirToScreen(bi, o, bi.ball.heading)[0] > 0.8, 'head leads');
});

test('steam / collision overlays never start before the narrated meeting', async () => {
  for (const src of ['C3', 'E2']) {
    const c = await ctx(src), { take } = await solve(src, v3(src), { prepared: c });
    for (const cut of take.cuts) for (const fx of cut.fx ?? []) {
      const steam = (fx.kind === 'particles' && /smoke/.test(fx.preset)) || (fx.kind === 'foreground' && /mist/.test(fx.preset)) || (fx.kind === 'slashWave' && fx.style === 'shockwave');
      if (steam) assert.ok(Math.max(cut.from, fx.from ?? cut.from) >= c.EV.meet.t, `${src} ${cut.id} ${fx.kind}`);
    }
  }
});
