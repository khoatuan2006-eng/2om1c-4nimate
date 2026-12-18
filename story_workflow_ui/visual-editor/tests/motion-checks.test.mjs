import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { declaredMotion, frameDelta, motionFindings } from '../pipeline/pixel-checks.mjs';

const frame = async shift => {
  const w = 96, h = 54, px = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) px.fill(Math.round((((i % w) + shift) % w) * 255 / (w - 1)), i * 3, i * 3 + 3);
  return sharp(px, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
};

test('motion: a cut that declares movement but shows none is reported; real movement and still cuts are not', async () => {
  const a = await frame(0), b = await frame(30);
  assert.equal(await frameDelta(a, a), 0);
  assert.ok((await frameDelta(a, b)) > 10);
  const f = await motionFindings([
    { cutId: 'b1.1', declared: ['camera push-in'], start: a, end: a },
    { cutId: 'b1.2', declared: ['camera push-in'], start: a, end: b },
    { cutId: 'b2.1', declared: [], start: a, end: a },
  ]);
  assert.deepEqual(f.map(x => [x.cutId, x.check, x.ruleId]), [['b1.1', 'static-motion', 'D1']]);
  assert.deepEqual(declaredMotion({ camera: 'off', actors: [{ who: 'a', motion: 'nod' }], props: [{ id: 'p', motion: { type: 'float' } }], cameraShake: { at: 1 } }), ['a nod', 'p float', 'shake']);
  assert.deepEqual(declaredMotion({ actors: [{ who: 'a' }] }, { camera: 'drift' }), ['camera drift']);
  assert.deepEqual(declaredMotion({ camera: 'off' }), []);
});
