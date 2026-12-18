import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sceneEvidenceFingerprint } from '../preview-evidence.mjs';
import { productionInputsDigest } from '../production-inputs.mjs';
import { coversScene, currentSceneReview, markSceneReviewed } from '../production/scene-review.mjs';
import { inspectProjectProduction } from '../production/production-workflow.mjs';

const mediaDirectory = mkdtempSync(join(tmpdir(), 'review-media-'));
function fixture() {
  const db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT)');
  const beat = id => ({ id, quote: 'q', from: 0, to: 90, layerIds: ['L'], review: { status: 'pending' } });
  const scene = { id: 'S1', duration: 90, from: 0, to: 90, document: { version: 1, revision: 4, layers: {}, beats: { version: 1, items: [beat('b1')] } } };
  const project = { id: 'p1', revision: 1, scenes: [scene] };
  const store = { db, mediaDirectory, get: () => project };
  const watch = (from, to, s = scene) => db.prepare('INSERT INTO meta VALUES(?,?)').run('preview-playback:' + from + '-' + to, JSON.stringify({ projectId: 'p1', sceneId: 'S1', fingerprint: sceneEvidenceFingerprint(s), inputsDigest: productionInputsDigest({ scenes: [s] }, mediaDirectory), ranges: [{ sceneId: 'S1', from, to }] }));
  return { store, scene, project, watch };
}

test('scene review needs the whole current version watched in Studio', () => {
  const { store, watch } = fixture();
  assert.throws(() => markSceneReviewed(store, 'p1', { sceneId: 'S1', documentRevision: 4, verdict: 'ok' }), /Chưa xem hết cảnh/);
  watch(0, 50);
  assert.throws(() => markSceneReviewed(store, 'p1', { sceneId: 'S1', documentRevision: 4, verdict: 'ok' }), /đã xem 56%/);
  watch(48, 90); // two sessions that overlap count together
  assert.equal(markSceneReviewed(store, 'p1', { sceneId: 'S1', documentRevision: 4, verdict: 'ok' }).verdict, 'ok');
  assert.throws(() => markSceneReviewed(store, 'p1', { sceneId: 'S1', documentRevision: 3, verdict: 'ok' }), /đổi phiên bản/);
  assert.throws(() => markSceneReviewed(store, 'p1', { sceneId: 'S1', documentRevision: 4, verdict: 'issue' }), /Ghi chú lỗi/);
  assert.equal(coversScene([[2, 88]], 90), true);
  assert.equal(coversScene([[0, 40], [60, 90]], 90), false);
});

test('gate: a current scene review clears pending beats; a re-applied scene needs a new review', async () => {
  const { store, scene, project, watch } = fixture();
  const sceneReview = (p, s) => currentSceneReview(store, p, s);
  assert.match((await inspectProjectProduction(project, { sceneReview })).errors.join(), /chưa review/);
  watch(0, 90); markSceneReviewed(store, 'p1', { sceneId: 'S1', documentRevision: 4, verdict: 'ok' });
  const ok = await inspectProjectProduction(project, { sceneReview });
  assert.deepEqual(ok.errors, []); assert.equal(ok.canExpand, true);
  scene.document.layers = { L: { base: { x: 1 } } }; scene.document.revision = 5; // re-apply changes the fingerprint
  assert.match((await inspectProjectProduction(project, { sceneReview })).errors.join(), /chưa review/);
});
