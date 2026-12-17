// node --test visual-editor/experiments/rd-s06-team1/agent-a/solve.test.mjs   (run from story_workflow_ui/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { solve } from './solve.mjs';
import { readJson, SOURCES, INPUTS } from '../shared/common.mjs';
import { toScreen } from './lib/model.mjs';

const template = readJson(INPUTS.template), assets = readJson(INPUTS.assets);
const shots = template.scenes[0].shots;
const KISAME = new Set(Object.entries(assets).filter(([, a]) => /干柿鬼鲛/.test(a.name)).map(([k]) => Number(k)));
const isChar = id => assets[id]?.type === 'characters';
const mouth = (id, l) => { const a = assets[id], f = a.parts[a.parts.length - 1]; return toScreen(a, { cx: l[1], cy: l[2], h: l[3], rot: l[4], flip: l[6] }, f.left + f.width / 2, f.top + 0.74 * f.height); };
const faceHOf = (id, h) => { const a = assets[id]; return a.parts[a.parts.length - 1].height * h / a.height; };
const v3 = src => readJson(SOURCES[src].v3);

for (const src of ['C3', 'E2']) {
  test(`${src}: 14 cuts, template ids/times, allowed assets, deterministic`, async () => {
    const a = await solve(v3(src), src), b = await solve(v3(src), src);
    assert.equal(a.take.cuts.length, shots.length);
    a.take.cuts.forEach((c, i) => { assert.equal(c.id, shots[i].label); assert.equal(c.from, shots[i].from); assert.equal(c.to, shots[i].to); });
    const allowed = new Set(SOURCES[src].allowed);
    for (const c of a.take.cuts) for (const l of c.layers) assert.ok(allowed.has(l[0]), `${c.id}: asset ${l[0]}`);
    assert.deepEqual(a.take, b.take);
  });
  test(`${src}: every fire jet leaves the mouth of its own emitter, one jet per emitter`, async () => {
    const { take } = await solve(v3(src), src);
    for (const c of take.cuts) {
      const jets = c.layers.filter(l => l[0] === 92), chars = c.layers.filter(l => isChar(l[0]));
      if (!jets.length) continue;
      const used = new Set();
      for (const j of jets) {
        const tip = toScreen(assets[92], { cx: j[1], cy: j[2], h: j[3], rot: j[4], flip: j[6] }, 50, 421);
        const best = chars.map((ch, i) => ({ i, d: Math.hypot(...mouth(ch[0], ch).map((v, k) => v - tip[k])) / faceHOf(ch[0], ch[3]) })).sort((x, y) => x.d - y.d)[0];
        assert.ok(best.d < 0.5, `${c.id}: jet tip ${best.d} face heights from the nearest mouth`);
        assert.ok(!used.has(best.i), `${c.id}: two jets on one mouth`); used.add(best.i);
      }
    }
  });
  test(`${src}: no steam layer or smoke before the narrated collision`, async () => {
    const { take, report } = await solve(v3(src), src);
    for (const c of take.cuts) {
      if (c.to <= report.story.tc) {
        assert.ok(!c.layers.some(l => l[0] === 103), `${c.id}: steam layer`);
        assert.ok(!c.fx.some(f => (f.kind === 'particles' && /smoke/.test(f.preset)) || /shockwave/.test(f.style ?? '')), `${c.id}: smoke/shockwave before impact`);
      }
    }
  });
  test(`${src}: the fireball never moves back toward the emitters inside a framing`, async () => {
    const { take } = await solve(v3(src), src);
    let last = null, lastBg = null;
    for (const c of take.cuts) {
      const f = c.layers.find(l => l[0] === 93), bg = JSON.stringify(c.layers.find(l => l[0] === 0)?.slice(1, 4));
      if (!f) continue;
      const x0 = f[1], x1 = f[8]?.x ?? f[1];
      assert.ok(x1 >= x0 - 0.5, `${c.id}: moves backwards inside the cut`);
      if (last != null && bg === lastBg) assert.ok(x0 >= last - 1, `${c.id}: jumps back across the cut`);
      last = x1; lastBg = bg;
    }
  });
}

test('E2: the right-hand opponent is Kisame in every cut; with --ablate asset 11 stays Naruto', async () => {
  const full = await solve(v3('E2'), 'E2'), abl = await solve(v3('E2'), 'E2', { ablate: true });
  const rightmost = c => c.layers.filter(l => isChar(l[0])).sort((a, b) => b[1] - a[1])[0];
  for (const c of full.take.cuts) { const r = rightmost(c); if (r && r[6]) assert.ok(KISAME.has(r[0]), `${c.id}: right opponent asset ${r[0]}`); }
  assert.ok(abl.take.cuts.some(c => { const r = rightmost(c); return r && r[0] === 11; }), 'ablation should keep the miscast asset');
});

test('C3 mutation: Kisame swapped for a Naruto asset in one cut is recast; two jets on one mouth become one per mouth', async () => {
  const t = v3('C3');
  const c = t.cuts.find(x => x.layers.some(l => KISAME.has(l[0])) && x.layers.some(l => l[0] === 93));
  const k = c.layers.find(l => KISAME.has(l[0])); k[0] = 11;
  const jc = t.cuts.find(x => x.layers.filter(l => l[0] === 92).length === 2);
  const j = jc.layers.filter(l => l[0] === 92); j[1][1] = j[0][1] + 6; j[1][2] = j[0][2] + 18;
  const { take } = await solve(t, 'C3');
  const oc = take.cuts.find(x => x.id === c.id);
  assert.ok(oc.layers.some(l => KISAME.has(l[0])), 'swapped opponent recast to Kisame');
  const oj = take.cuts.find(x => x.id === jc.id).layers.filter(l => l[0] === 92);
  assert.equal(oj.length, 2);
  assert.ok(Math.hypot(oj[0][1] - oj[1][1], oj[0][2] - oj[1][2]) > 100, 'jets on two different mouths');
});
