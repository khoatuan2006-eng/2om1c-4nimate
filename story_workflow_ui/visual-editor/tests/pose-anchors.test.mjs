import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, utimesSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadPoseAnchors, resetPoseAnchors } from '../pose-anchors.mjs';

test('loadPoseAnchors re-reads pose-anchors.json when the file changes on disk (no Studio restart)', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pose-anchors-')), file = join(dir, 'pose-anchors.json');
  t.after(() => { resetPoseAnchors(); rmSync(dir, { recursive: true, force: true }); });
  writeFileSync(file, JSON.stringify({ A: { p: { hand: [0.1, 0.5] } } }));
  resetPoseAnchors();
  const first = loadPoseAnchors(file);
  assert.deepEqual(first.A.p.hand, [0.1, 0.5]);
  assert.equal(loadPoseAnchors(file), first, 'unchanged file is served from the cache');

  // Simulate `pose-anchor-cli.mjs --set` from another process: new content and a newer mtime.
  writeFileSync(file, JSON.stringify({ A: { p: { hand: [0.2, 0.6], eye: [0, 0.8] } } }));
  const later = new Date(Date.now() + 5000);
  utimesSync(file, later, later);
  const second = loadPoseAnchors(file);
  assert.deepEqual(second.A.p.hand, [0.2, 0.6], 'calibration is visible without resetPoseAnchors()');
  assert.deepEqual(second.A.p.eye, [0, 0.8]);
});

test('loadPoseAnchors keeps the last good data while the file is half-written, and resetPoseAnchors still clears', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pose-anchors-')), file = join(dir, 'pose-anchors.json');
  t.after(() => { resetPoseAnchors(); rmSync(dir, { recursive: true, force: true }); });
  writeFileSync(file, JSON.stringify({ B: { q: { head: [0, 0.9] } } }));
  resetPoseAnchors();
  assert.deepEqual(loadPoseAnchors(file).B.q.head, [0, 0.9]);
  writeFileSync(file, '{"B": {');
  const later = new Date(Date.now() + 5000);
  utimesSync(file, later, later);
  assert.deepEqual(loadPoseAnchors(file).B.q.head, [0, 0.9], 'a torn write does not wipe the anchors');
  resetPoseAnchors();
  assert.deepEqual(loadPoseAnchors(file), {}, 'after reset a broken file reads as empty, as before');
  assert.deepEqual(loadPoseAnchors(join(dir, 'missing.json')), {}, 'missing file reads as empty');
});
