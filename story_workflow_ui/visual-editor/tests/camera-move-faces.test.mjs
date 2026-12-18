// Director check [C2]: a group medium fits every face, and a camera move laid on top (push-in, whip, pan) must not
// undo that. On real art the whip-right of a melee blow opened with the man at the right edge cut in half: the move
// zoomed past the framing and swung off it. Measured on the camera keys the compiler hands Studio.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraSpan, frameSpan, lockedFraming, MEDIUM_FACE_MARGIN } from '../scene-compiler/camera.mjs';

const person = (who, x, face = 0.14) => ({ who, x, y: 960, h: 652, face });
const keys = span => [span.a, ...(span.midKeys ?? []), span.b];
const faceEdges = (cam, e) => { const sx = 960 + cam.scale * (e.x - 960) - cam.x, w = e.h * e.face * cam.scale; return [sx - w, sx + w]; };
// camera keys are whole pixels: 1 px of rounding
const inFrame = (cam, e) => { const [l, r] = faceEdges(cam, e); return l >= MEDIUM_FACE_MARGIN - 1 && r <= 1920 - MEDIUM_FACE_MARGIN + 1; };

test('[C2] a camera move over a group medium keeps every face in frame on every key', () => {
  const cast = [person('ong', 320), person('lan', 560), person('minh', 1360)];
  const fr = lockedFraming({ shot: 'medium', entities: cast, targets: [] });
  for (const type of ['whip-right', 'whip-left', 'push-in', 'pan-right', 'pan-left']) {
    const span = frameSpan(cameraSpan({ type, intensity: 1 }, 0, 40), fr);
    for (const cam of keys(span)) for (const e of cast) assert.ok(inFrame(cam, e), `${type}: ${e.who} face ${faceEdges(cam, e).map(Math.round)} at scale ${cam.scale}`);
  }
});

test('[C2] the move keeps its direction and only gives up what the faces need; a tight group keeps the whole move', () => {
  const wide = [person('ong', 320), person('lan', 560), person('minh', 1360)];
  const whip = frameSpan(cameraSpan({ type: 'whip-right', intensity: 1 }, 0, 40), lockedFraming({ shot: 'medium', entities: wide, targets: [] }));
  // the medium pulls back a little rather than flatten the whip: it keeps most of its swing (cameraSpan: -140 → +85;
  // the set edge takes a little at the wider scale)
  assert.ok(whip.b.x - whip.a.x >= 150, `still swings right: ${whip.a.x} → ${whip.b.x}`);
  const tight = [person('lan', 820), person('minh', 1100)];
  const fr = lockedFraming({ shot: 'medium', entities: tight, targets: [] });
  const span = cameraSpan({ type: 'push-in', intensity: 1 }, 0, 40);
  assert.equal(frameSpan(span, fr).b.scale, +(span.b.scale * fr.scale).toFixed(4), 'nothing to give up');
  // a close is about one face: the others may leave the frame, so it is left alone
  const close = lockedFraming({ shot: 'close', entities: wide, targets: [wide[2]] });
  assert.equal(close.faces, undefined);
});
