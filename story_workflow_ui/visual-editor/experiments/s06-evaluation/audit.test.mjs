// Run from story_workflow_ui/: node --test visual-editor/experiments/s06-evaluation/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { abs, INPUTS, readJson, checkTimeline, cutFrames, templateCuts } from './contract.mjs';
import { buildScene } from './adapter.mjs';
import { loadContext, auditTake, observeImage, disagreements } from './audit.mjs';

const haveInputs = [INPUTS.baseline, INPUTS.template, INPUTS.assets, INPUTS.e2, INPUTS.media].every(p => fs.existsSync(abs(p)));
const skip = haveInputs ? false : 'offline S06 inputs are not unpacked under scratch/ (S06-Cloud-Offline.zip)';
let ctx;
const context = async () => (ctx ??= await loadContext());
const base = () => structuredClone(readJson(INPUTS.baseline));
const cut = (t, id) => t.cuts.find(c => c.id === id);
const of = (r, cutId, rule) => r.findings.filter(f => f.cutId === cutId && (rule instanceof RegExp ? rule.test(f.rule) : f.rule === rule));

test('contract frames are from, floor(mid), to-1 and give 42 frames', { skip }, () => {
  const cuts = templateCuts(readJson(INPUTS.template));
  assert.equal(cuts.length, 14);
  assert.deepEqual(cutFrames({ from: 0, to: 58 }), [0, 29, 57]);
  assert.equal(cuts.flatMap(cutFrames).length, 42);
});

test('timeline contract: baseline is core set, E2 is water-extended, broken timing is reported', { skip }, () => {
  const template = readJson(INPUTS.template), assets = readJson(INPUTS.assets);
  const c3 = checkTimeline(base(), template, assets);
  assert.equal(c3.ok, true, c3.errors.join('; '));
  assert.equal(c3.idSet, 'core');
  const e2 = checkTimeline(readJson(INPUTS.e2), template, assets);
  assert.equal(e2.ok, true, e2.errors.join('; '));
  assert.equal(e2.idSet, 'water-extended');
  assert.deepEqual(e2.waterIdsUsed, [102, 103]);
  const bad = base(); bad.cuts[3].to = 280;
  assert.match(checkTimeline(bad, template, assets).errors.join(' '), /b24\.4 204-280/);
});

test('adapter equals buildScene() of the E2 harness copy on the baseline', { skip }, () => {
  const src = fs.readFileSync(abs('scratch/S06-director-E2/harness.mjs'), 'utf8');
  const body = src.slice(src.indexOf('function buildScene('), src.indexOf('async function capture('));
  const template = readJson(INPUTS.template), T = template.scenes[0];
  const CUTS = T.shots.map(s => ({ id: s.label, from: s.from, to: s.to }));
  // eslint-disable-next-line no-new-func
  const harnessBuild = new Function('read', 'OUT', 'CUTS', 'T', 'template', `${body}\nreturn buildScene;`)(f => readJson(f), 'scratch/S06-director-E2', CUTS, T, template);
  const want = harnessBuild(base(), 0), got = buildScene(base(), { template, assets: readJson(INPUTS.assets), tag: 'E0' });
  assert.deepEqual(got.scene, want.scene); // project id/title differ by design (tag), the scene is the rendered input
  assert.deepEqual(got.problems, want.problems);
});

test('projectile axes from pixels: jet front +x with tip at its left end, fireball head down-left, water strip ambiguous', { skip }, async () => {
  const { axes } = await context();
  const jet = axes.get(92), ball = axes.get(93), strip = axes.get(102);
  assert.ok(jet.front[0] > 0.95 && !jet.ambiguous);
  assert.ok(jet.tail[0] < 100);
  assert.ok(ball.front[0] < -0.5 && ball.front[1] > 0.5 && !ball.ambiguous);
  assert.equal(strip.ambiguous, true);
});

test('baseline C3: the measured defects the dry frame shows', { skip }, async () => {
  const r = auditTake(base(), await context());
  assert.equal(of(r, 'b24.4', 'F1')[0].status, 'fail'); // second clone's face behind the first jet
  assert.equal(of(r, 'b24.4', 'S1')[0].status, 'fail'); // second jet starts at the hands
  assert.equal(of(r, 'b25.1', /^D/)[0].rule, 'D2');     // fireball head points down while it flies right
  assert.equal(r.findings.find(f => f.rule === 'T1').status, 'UNKNOWN'); // water is only cyan FX
  for (const f of r.findings) assert.ok(['pass', 'fail', 'UNKNOWN'].includes(f.status) && f.cutId && f.rule && 'frame' in f && f.evidence?.kind);
});

test('intent text is not evidence: rewriting every intent changes no finding', { skip }, async () => {
  const a = base(), b = base();
  for (const c of b.cuts) c.intent = 'Perfect water jet from Kisame mouth hits the fireball; faces clear.';
  assert.deepEqual(auditTake(b, await context()).findings, auditTake(a, await context()).findings);
});

test('moving the jet onto the mouth passes S1; moving it to the chest fails', { skip }, async () => {
  const c = await context(), t = base(), l = cut(t, 'b24.4').layers[3];
  // jet 92 tip is at its left end: centre = mouth + (h * width/height / 2, 0) for an unrotated jet
  const r0 = auditTake(t, c);
  const mouth = of(r0, 'b24.4', 'S1')[0].evidence;
  assert.ok(mouth);
  l[1] = 626 + 500 * 1920 / 938 / 2 - 32 * 500 / 938; l[2] = 500 + (469 - 420) * 500 / 938;
  cut(t, 'b24.4').layers.splice(4, 1); // keep one jet
  assert.equal(of(auditTake(t, c), 'b24.4', 'S1')[0].status, 'pass');
  l[2] += 300;
  assert.equal(of(auditTake(t, c), 'b24.4', 'S1')[0].status, 'fail');
});

test('early mist in b25 fails M1, the same mist in b27.3 does not', { skip }, async () => {
  const c = await context(), t = base();
  cut(t, 'b26.2').fx = cut(t, 'b26.2').fx.filter(f => f.preset !== 'smoke');
  assert.equal(auditTake(t, c).findings.find(f => f.rule === 'M1').status, 'pass');
  cut(t, 'b25.2').fx.push({ kind: 'foreground', preset: 'mist-low' });
  assert.equal(of(auditTake(t, c), 'b25.2', 'M1')[0].status, 'fail');
});

test('a deliberate forehead crop in a close-up passes F2; a face past the side edge fails', { skip }, async () => {
  const c = await context(), t = base(), k = cut(t, 'b25.3').layers[1];
  k[3] = 2200; k[2] = 640; // Kisame 2200 px tall, ~11% of the face part above the frame
  const f2 = of(auditTake(t, c), 'b25.3', 'F2')[0];
  assert.equal(f2.status, 'pass', f2.observed);
  assert.match(f2.observed, /có chủ ý/);
  k[3] = 1500; k[2] = 920; k[1] = 1900;
  assert.equal(of(auditTake(t, c), 'b25.3', 'F2')[0].status, 'fail');
});

test('image observation separates fire orange and water cyan; disagreement pairs only measured statuses', async () => {
  const { createRequire } = await import('node:module');
  const sharp = createRequire(abs('package.json'))('sharp');
  const img = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 245, g: 130, b: 20 } } }).jpeg().toBuffer();
  const o = await observeImage(img);
  assert.ok(o.fire > 0.9 && o.cyan === 0);
  const d = disagreements([{ cutId: 'b24.4', rule: 'P1', status: 'pass', observed: 'g' }], [{ cutId: 'b24.4', rule: 'P1', status: 'fail', observed: 'i' }, { cutId: 'b27.1', rule: 'P1', status: 'UNKNOWN' }]);
  assert.equal(d.length, 1);
});

test('face cover follows draw order (z), not the order layers are listed', async () => {
  const ctx = await loadContext({});
  const t = readJson(INPUTS.baseline);
  const c = t.cuts.find(x => x.id === 'b25.3');
  // Kisame listed first; fireball listed after but with lower z sits behind him
  c.layers = [c.layers[0], [49, 1450, 920, 1500, 0, 3, 1, 1], [93, 1450, 560, 300, -45, 1, 1, 1]];
  const behind = auditTake(t, ctx).findings.find(f => f.cutId === 'b25.3' && f.rule === 'F1');
  c.layers[2][5] = 6;
  const front = auditTake(t, ctx).findings.find(f => f.cutId === 'b25.3' && f.rule === 'F1');
  assert.equal(behind.status, 'pass');
  assert.equal(front.status, 'fail');
});
