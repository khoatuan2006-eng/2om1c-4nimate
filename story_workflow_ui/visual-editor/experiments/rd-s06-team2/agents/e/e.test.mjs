// Agent E tests: round trip of the inverse mapping, replace-asset geometry, plan provenance on small synthetic stories,
// aiming, the ablation switch, and the no-hardcode / no-referee rules. Fast: no still capture.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { solverInput, canonical } from '../../shared/inputs.mjs';
import * as S from './studio.mjs';
import * as X from './execute.mjs';
import { buildPlan, clausesOf } from './plan.mjs';
import { compileFrameIR } from '../../../../canvas-renderer/frame-ir.mjs';

const DIR = import.meta.dirname;
const inputs = { C3: solverInput('C3'), E2: solverInput('E2') };
const ctxOf = inp => ({ template: inp.template, assets: inp.assets });

test('take -> Studio document -> take is byte-identical on both sources', () => {
  for (const inp of Object.values(inputs)) {
    const b = S.takeToStudio(inp.take, ctxOf(inp));
    const back = S.studioToTake(b.scene.document, S.taggedEffects(b.scene, inp.take), inp.take, ctxOf(inp));
    assert.equal(canonical(back), canonical(inp.take));
  }
});

test('replace-asset through Studio ops maps back to a tuple that draws the image at the same screen place', () => {
  const inp = inputs.E2, ctx = ctxOf(inp), b = S.takeToStudio(inp.take, ctx);
  const ci = inp.take.cuts.findIndex(c => c.layers.some(l => l[0] === 11)), cut = inp.take.cuts[ci];
  const j = cut.layers.findIndex(l => l[0] === 11), lid = S.layerIdOf(cut, j);
  const other = Object.keys(inp.assets).map(Number).find(id => id !== 11 && inp.assets[id].type === 'characters' && inp.assets[id].width !== inp.assets[11].width);
  const r = S.applyOps(b.scene, b.scene.document, [{ op: 'replace-asset', layerId: lid, asset: 'k' }], { k: S.selectionOf(inp.assets, other) });
  const t2 = S.studioToTake(r.document, S.taggedEffects(b.scene, inp.take), inp.take, ctx);
  assert.equal(t2.cuts[ci].layers[j][0], other);
  const A = compileFrameIR({ ...b.scene, document: r.document }, cut.from).layers.find(l => l.id === lid);
  const B = compileFrameIR(S.takeToStudio(t2, ctx).scene, cut.from).layers.find(l => l.id === lid);
  const pt = (L, p) => [L.matrix[0] * p.left + L.matrix[2] * p.top + L.matrix[4], L.matrix[1] * p.left + L.matrix[3] * p.top + L.matrix[5]];
  for (let k = 0; k < A.parts.length; k++) {
    const a = pt(A, A.parts[k]), c = pt(B, B.parts[k]);
    assert.ok(Math.hypot(a[0] - c[0], a[1] - c[1]) < 0.5, `part ${k} moved ${a} vs ${c}`);
  }
});

test('the adapter document fails Studio validation until its stale template beats are repaired (adapter defect)', async () => {
  const { buildScene } = await import('../../../s06-evaluation/adapter.mjs');
  const inp = inputs.C3, raw = buildScene(inp.take, { template: inp.template, assets: inp.assets, tag: S.TAG });
  const lid = Object.keys(raw.scene.document.layers)[1];
  assert.throws(() => S.applyOps(raw.scene, raw.scene.document, [{ op: 'transform', layerId: lid, values: { opacity: 1 } }]), /layerIds/);
  const fixed = S.takeToStudio(inp.take, ctxOf(inp));
  assert.ok(fixed.adapterRepairs > 0);
  assert.doesNotThrow(() => S.applyOps(fixed.scene, fixed.scene.document, [{ op: 'transform', layerId: lid, values: { opacity: 1 } }]));
});

test('transformCommands + inverse reproduce the requested tuple (keyed and unkeyed layers)', () => {
  const inp = inputs.E2, ctx = ctxOf(inp);
  for (const ci of [0, inp.take.cuts.findIndex(c => c.layers.some(l => l[8]))]) {
    const cut = inp.take.cuts[ci], j = cut.layers.findIndex((l, k) => k > 0), asset = inp.assets[cut.layers[j][0]];
    const want = { cx: 777, cy: 444, h: 500, rot: 12, flip: 1 }, wend = { cx: 800, cy: 450, h: 520, rot: 15, flip: 1 };
    const next = X.setTuple({ ...ctx, commandLog: [] }, inp.take, ci, j, want, cut.layers[j][8] ? wend : null);
    const l = next.cuts[ci].layers[j];
    assert.deepEqual([l[1], l[2], l[3], l[4], l[6]].map(v => Math.round(v)), [777, 444, 500, 12, 1]);
    if (cut.layers[j][8]) assert.deepEqual([l[8].x, l[8].y, l[8].h, l[8].r].map(Math.round), [800, 450, 520, 15]);
    assert.ok(asset);
  }
});

test('aimState puts the emitting end on the mouth and points the flow along the wanted direction', () => {
  const asset = { width: 400, height: 100, name: 'jet' }, flow = { dir: [1, 0], ambiguous: false, tail: [0, 50], head: [400, 50] };
  for (const dir of [[1, 0], [-1, 0], [0.6, 0.8], [-0.8, -0.6]]) {
    const st = X.aimState(asset, flow, 100, [500, 300], dir);
    const t = X.toScreen(asset, st, flow.tail), h = X.toScreen(asset, st, flow.head);
    assert.ok(Math.hypot(t[0] - 500, t[1] - 300) < 0.5);
    const d = [(h[0] - t[0]) / 400, (h[1] - t[1]) / 400];
    assert.ok(d[0] * dir[0] + d[1] * dir[1] > 0.99, `dir ${dir} got ${d}`);
    assert.ok(Math.abs(st.rot) <= 90.01);
  }
});

test('plan: emitter, count, element, target and contact come from the narration words, with provenance', () => {
  const story = {
    fps: 30, duration: 300,
    cuts: [{ id: 'x1', from: 0, to: 100 }, { id: 'x2', from: 100, to: 200 }, { id: 'x3', from: 200, to: 300 }],
    narration: [
      { from: 0, to: 100, text: 'Hai phân thân hít một hơi, từ miệng hai người phun ra lửa' },
      { from: 100, to: 200, text: 'Quả cầu lửa lao vút về phía Zeta' },
      { from: 200, to: 300, text: 'Dòng nước từ miệng Zeta phun ra nghênh đón quả cầu lửa; thủy hỏa tương ngộ. Nhóm phân thân của Alpha bị cuốn vào' },
    ],
  };
  const assets = {
    1: { name: 'Alpha · Áo · 结印 + 大喊', type: 'characters', width: 100, height: 300, parts: [] },
    2: { name: 'Zeta · 站立 + 严肃', type: 'characters', width: 100, height: 300, parts: [] },
    3: { name: 'Luồng lửa phun', type: 'props', width: 100, height: 50, parts: [] },
    4: { name: 'Dòng nước', type: 'props', width: 100, height: 50, parts: [] },
  };
  const p = buildPlan({ story, assets, allowedIds: [1, 2, 3, 4] });
  assert.equal(p.cloneOwner, 'Alpha');
  assert.deepEqual(p.cuts[0].emit.map(e => [e.who, e.count, e.element, e.point]), [['Alpha', 2, 'fire', 'mouth']]);
  assert.equal(p.cuts[1].target.who, 'Zeta');
  assert.deepEqual(p.cuts[2].emit.map(e => [e.who, e.element]), [['Zeta', 'water']]);
  assert.equal(p.cuts[2].emit[0].target.element, 'fire');
  assert.equal(p.contactFrom, 200);
  assert.ok(p.cuts.every(c => Array.isArray(c.provenance)));
  // names come from the asset table: renaming the character renames the plan (no name in the algorithm)
  const renamed = JSON.parse(JSON.stringify(assets).replaceAll('Zeta', 'Omega'));
  const story2 = JSON.parse(JSON.stringify(story).replaceAll('Zeta', 'Omega'));
  assert.equal(buildPlan({ story: story2, assets: renamed, allowedIds: [1, 2, 3, 4] }).cuts[1].target.who, 'Omega');
});

test('clauses split a cue in time order and cover it', () => {
  const cs = clausesOf({ from: 10, to: 110, text: 'một, hai; ba!' });
  assert.equal(cs[0].from, 10); assert.equal(cs.at(-1).to, 110);
  for (let i = 1; i < cs.length; i++) assert.equal(cs[i].from, cs[i - 1].to);
});

test('no hardcoded cut ids, coordinates or character names in the solver; no referee imports', () => {
  const files = fs.readdirSync(DIR).filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs'));
  for (const f of files) {
    const src = fs.readFileSync(path.join(DIR, f), 'utf8');
    assert.doesNotMatch(src, /['"`]b2\d\.\d['"`]/, `${f}: cut id`);
    assert.doesNotMatch(src, /from ['"][^'"]*(audit|audit-v2|selector|continuity|criteria[^'"]*|candidates|holdout[^'"]*|fixtures[^'"]*|feedback|mutants|grade)\.mjs['"]/, `${f}: referee import`);
    if (f !== 'lexicon.mjs') assert.doesNotMatch(src, /Naruto|Itachi|Kisame|鬼鲛/, `${f}: character name`);
  }
});

test('solve is deterministic and the ablation flag switches only the read/check loop', async () => {
  const { solve } = await import('./solve.mjs');
  const a = await solve(solverInput('C3'), {}), b = await solve(solverInput('C3'), {});
  assert.equal(canonical(a.timeline), canonical(b.timeline));
  const ab = await solve(solverInput('C3'), { ablate: true });
  assert.equal(ab.extra.ablate, true);
  assert.notEqual(canonical(ab.timeline), canonical(a.timeline));
  // same plan either way
  assert.equal(canonical(ab.extra.plan), canonical(a.extra.plan));
  for (const r of [a, ab]) for (const [i, c] of r.timeline.cuts.entries()) {
    const base = inputs.C3.take.cuts[i];
    assert.deepEqual([c.id, c.from, c.to], [base.id, base.from, base.to]);
    for (const l of c.layers) assert.ok(inputs.C3.allowedIds.includes(l[0]));
  }
});
