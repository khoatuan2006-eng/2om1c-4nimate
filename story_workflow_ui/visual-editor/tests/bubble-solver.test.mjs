import test from 'node:test';
import assert from 'node:assert/strict';
import { bubbleBox, faceBox, solveBubble, FRAME } from '../scene-compiler/bubble-solver.mjs';

const ov = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

test('bubble solver: moves a bubble off faces and off a concurrent bubble, stays in frame, never moves when clear', () => {
  const faces = [faceBox({ x: 700, y: 1000, h: 800 }), faceBox({ x: 1250, y: 1000, h: 800 })];
  const bubble = { left: 600, top: 220, width: 420, text: 'Bà ơi, bà nói xem nếu cháu thực sự trở thành nhẫn giả phản bội thì sao?' };
  assert.ok(faces.some(f => ov(bubbleBox(bubble), f) > 0), 'fixture really covers a face');
  const r = solveBubble(bubble, faces);
  assert.equal(r.moved, true);
  const box = bubbleBox({ ...bubble, ...r });
  for (const f of faces) assert.equal(ov(box, f), 0, 'no face covered');
  assert.ok(box.x0 >= FRAME.minLeft && box.x1 <= FRAME.maxRight && box.y0 >= FRAME.minTop);
  const clear = solveBubble({ left: 64, top: 26, width: 300, text: 'Hả?' }, faces);
  assert.equal(clear.moved, false);
  const other = bubbleBox({ left: 64, top: 26, width: 420, text: 'Chào' });
  const r2 = solveBubble({ left: 80, top: 40, width: 420, text: 'Chào lại' }, [], [other]);
  assert.equal(ov(bubbleBox({ left: r2.left, top: r2.top, width: 420, text: 'Chào lại' }), other), 0, 'two bubbles do not overlap');
});
