// Fast tests for Agent D (no capture): requirement parsing, identity slots, edit operations, image features on synthetic
// stills, no leak of measurement copies, determinism of the declared path, and the no-hardcode rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { deriveRequirements, clauses } from './lib/req.mjs';
import { reconcileIdentity, slots, instances } from './lib/identity.mjs';
import { cellFeatures, diffCells, hiddenCopy, sourceEnd, faceCover, GW, GH, CELL } from './lib/observe.mjs';
import { ops, solve, srcDist, AGENT } from './solve.mjs';
import { solverInput } from '../../shared/inputs.mjs';

const ASSETS = {
  0: { type: 'backgrounds', name: 'BG', width: 1920, height: 1080, parts: [{}] },
  1: { type: 'characters', name: 'Naruto · Áo · 结印 + 大喊', width: 400, height: 1200, parts: [{}, { left: 150, top: 180, width: 110, height: 120 }] },
  2: { type: 'characters', name: 'Naruto · Áo · 站立 + 认真', width: 400, height: 1200, parts: [{}, { left: 150, top: 180, width: 110, height: 120 }] },
  3: { type: 'characters', name: '干柿鬼鲛 · 站立 + 严肃', width: 380, height: 1200, parts: [{}, { left: 120, top: 230, width: 130, height: 110 }] },
  4: { type: 'characters', name: '干柿鬼鲛 · 结印 + 大喊', width: 320, height: 1200, parts: [{}, { left: 90, top: 225, width: 115, height: 135 }] },
};
const story = (text, cuts) => ({ fps: 30, duration: cuts.at(-1).to, cuts, narration: [{ from: cuts[0].from, to: cuts.at(-1).to, text }] });

test('narration: emitter, count, target and collision come from text only', () => {
  const cuts = [{ id: 'x1', from: 0, to: 100 }, { id: 'x2', from: 100, to: 200 }];
  const s = { fps: 30, duration: 400, cuts: [...cuts, { id: 'x3', from: 200, to: 300 }, { id: 'x4', from: 300, to: 400 }], narration: [
    { from: 0, to: 200, text: 'Hai phân thân kết ấn, từ miệng hai người phun ra một luồng hỏa diễm: quả cầu lửa lao về phía Kisame;' },
    { from: 200, to: 400, text: 'Dòng nước từ miệng Kisame phun ra, lao tới nghênh đón quả cầu lửa; thủy hỏa tương ngộ, hơi nước bùng lên. Phân thân của Naruto bị cuốn vào.' }] };
  const r = deriveRequirements(s, ASSETS, [0, 1, 2, 3, 4]);
  const fire = Object.values(r.cuts).flatMap(c => c.emit).find(e => e.element === 'fire');
  assert.equal(fire.who, 'naruto'); assert.equal(fire.count, 2);
  assert.deepEqual(r.target.fire, { who: 'kisame' });
  assert.deepEqual(r.target.water, { element: 'fire' });
  assert.equal(r.cuts.x3.emit[0].who, 'kisame');
  assert.equal(r.collisionEarliest, 200);
  assert.ok(clauses(s.narration[0]).every(c => c.frame >= 0 && c.frame <= 200));
});

test('identity: a slot that holds W elsewhere is switched to W with the closest pose; other needs are kept', () => {
  const cuts = [{ id: 'a', from: 0, to: 50 }, { id: 'b', from: 50, to: 100 }, { id: 'c', from: 100, to: 150 }];
  const take = { cuts: [
    { ...cuts[0], layers: [[0, 960, 540, 1080], [2, 400, 700, 700], [1, 1400, 700, 700, 0, 2, 1, 1]], fx: [] },
    { ...cuts[1], layers: [[0, 960, 540, 1080], [2, 400, 700, 700], [1, 1420, 700, 700, 0, 2, 1, 1]], fx: [] },
    { ...cuts[2], layers: [[0, 960, 540, 1080], [2, 400, 700, 700], [4, 1410, 700, 700, 0, 2, 1, 1]], fx: [] }] };
  const req = { cuts: { a: { present: ['naruto'], emit: [] }, b: { present: ['kisame'], emit: [] }, c: { present: ['kisame'], emit: [] } } };
  assert.equal(slots(instances(take, ASSETS)).filter(s => s.length === 3).length, 2);
  const r = reconcileIdentity(take, req, ASSETS, [0, 1, 2, 3, 4]);
  assert.equal(r.take.cuts[0].layers[2][0], 4); // pose 结印 + 大喊 kept
  assert.equal(r.take.cuts[1].layers[2][0], 4);
  assert.equal(r.take.cuts[0].layers[1][0], 2); // the needed Naruto stays
  assert.equal(take.cuts[0].layers[2][0], 1);   // input untouched
});

test('edit operations keep keyframes consistent', () => {
  const l = [93, 100, 200, 300, 10, 4, 0, 1, { x: 300, y: 200, h: 320, r: 10, o: 1 }];
  ops.translate(l, [5, 5], [10, -10]); assert.deepEqual([l[1], l[2], l[8].x, l[8].y], [105, 205, 310, 190]);
  ops.rotate(l, -20); assert.deepEqual([l[4], l[8].r], [-10, -10]);
  ops.reversePath(l); assert.deepEqual([l[1], l[2], l[8].x, l[8].y], [310, 190, 105, 205]);
  const s = [93, 500, 500, 300, 0, 4, 0, 1]; ops.approach(s, [1, 0], 100);
  assert.deepEqual([s[1], s[8].x], [400, 500]); // arrives at its declared place
  const t = { cuts: [{ id: 'a', fx: [{ kind: 'particles', preset: 'smoke' }] }, { id: 'b', fx: [] }] };
  assert.equal(ops.deferFx(t, 0, 0, 1), 'moved'); assert.equal(t.cuts[1].fx.length, 1);
});

test('image features: texture axis, trailing source end, brightness head, face cover on synthetic stills', () => {
  const w = 1280, h = 720, scale = w / 1920, mk = () => ({ width: w, height: h, scale, data: new Uint8ClampedArray(w * h * 4).fill(100) });
  const A = mk(), B = mk();
  // horizontal streaks in a block x 600..900, y 300..500 (1920 space); brighter toward the left end
  for (let y = Math.round(300 * scale); y < 500 * scale; y++) for (let x = Math.round(600 * scale); x < 900 * scale; x++) {
    const k = 4 * (y * w + x), on = Math.floor(y / 6) % 2 === 0, v = on ? 255 - (x - 400) / 4 : 40; A.data[k] = A.data[k + 1] = A.data[k + 2] = v;
  }
  const cells = diffCells(A, B), F = cellFeatures(cells, A);
  assert.ok(cells.length > 100);
  assert.ok(Math.abs(F.texAxis[0]) > 0.9, `texture axis ${F.texAxis}`);
  const src = sourceEnd(F, [-1, 0]); // flight to the left -> source at the right edge
  assert.ok(src[0] > 870 && src[1] > 330 && src[1] < 470, `source ${src}`);
  assert.ok(F.bright[0] < F.centroid[0]);
  const on = new Set(cells);
  assert.ok(faceCover([[620, 320], [700, 320], [700, 400], [620, 400]], on) > 0.9);
  assert.equal(faceCover([[100, 100], [150, 100], [150, 150], [100, 150]], on), 0);
  assert.equal(GW * CELL, 1920); assert.equal(GH * CELL, 1080);
});

test('source distance weights the offset behind the mouth', () => {
  assert.ok(srcDist([-10, 0], [0, 0], [1, 0]) >= srcDist([10, 0], [0, 0], [1, 0]));
});

test('measurement copies never touch the take they come from', () => {
  const t = { cuts: [{ id: 'a', layers: [[93, 1, 2, 3, 0, 4, 0, 1, { x: 1, o: 1 }]] }] };
  const m = hiddenCopy(t, [[0, 0]]);
  assert.equal(m.cuts[0].layers[0][7], 0); assert.equal(t.cuts[0].layers[0][7], 1); assert.equal(t.cuts[0].layers[0][8].o, 1);
});

test('declared path (ablation) on the dev input: deterministic, contract-safe, no hidden layer leaks', async () => {
  const input = solverInput('E2');
  const a = await solve(structuredClone(input), { ablate: true, seed: 1 }), b = await solve(structuredClone(input), { ablate: true, seed: 1 });
  assert.equal(JSON.stringify(a.timeline), JSON.stringify(b.timeline));
  assert.equal(a.timeline.cuts.length, input.take.cuts.length);
  for (const [i, c] of a.timeline.cuts.entries()) {
    const bc = input.take.cuts[i];
    assert.deepEqual([c.id, c.from, c.to], [bc.id, bc.from, bc.to]);
    assert.equal(c.layers.length, bc.layers.length);
    for (const [j, l] of c.layers.entries()) { assert.ok(input.allowedIds.includes(l[0])); assert.equal(l[7] ?? 1, bc.layers[j][7] ?? 1); assert.equal(l[3], bc.layers[j][3]); }
  }
  assert.equal(a.extra.stills.newImages, 0);
  assert.equal(AGENT.id, 'd');
});

test('no hardcoded cut ids, character names, source names or answer coordinates in the solver', () => {
  const dir = import.meta.dirname, files = ['solve.mjs', 'lib/req.mjs', 'lib/identity.mjs', 'lib/observe.mjs'];
  for (const f of files) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
    assert.ok(!/b2[4-7]\.\d/.test(src), `${f}: cut id`);
    assert.ok(!/naruto|kisame|itachi|鬼鲛|鸣人/i.test(src), `${f}: character name`);
    assert.ok(!/['"](C3|E2|S06)['"]/.test(src), `${f}: source name`);
    assert.ok(!/(audit|selector|continuity|criteria|candidates|holdout|fixtures|feedback|mutants|grade)[^'"]*\.mjs/.test(src), `${f}: evaluator import`);
  }
});
