import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { episodePaths, writeJson } from '../pipeline/common.mjs';
import { diffDocuments, mineDetach, snapshotApplied } from '../pipeline/detach-mining.mjs';

const aiDoc = { revision: 3, layers: { 'S/shot-1/minh': { x: 700, y: 1000, keyframes: [{ f: 0, x: 700 }] }, 'S/shot-1/bubble': { left: 600, top: 220 } } };
const userDoc = { revision: 4, layers: { 'S/shot-1/minh': { x: 760, y: 1000, keyframes: [{ f: 0, x: 760 }] }, 'S/shot-1/table': { z: 500 } } };

test('detach diff: layer added/removed/changed and generalised field kinds', () => {
  const d = diffDocuments(aiDoc, userDoc);
  assert.deepEqual(d.layersAdded, ['S/shot-1/table']);
  assert.deepEqual(d.layersRemoved, ['S/shot-1/bubble']);
  assert.equal(d.layersChanged[0].layer, 'S/shot-1/minh');
  assert.equal(d.fieldKinds.x, 1); assert.equal(d.fieldKinds['keyframes.x'], 1);
  assert.equal(diffDocuments(aiDoc, aiDoc).empty, true);
});

test('detach mining: snapshot after apply (GET only), pair stored when the user edited the scene', async () => {
  const paths = episodePaths({ series: 's', episode: 'e', root: mkdtempSync(join(tmpdir(), 'detach-')) });
  writeJson(join(paths.scenesDir, 'S01.json'), { scene: 'S01', beats: [] });
  let doc = aiDoc; const calls = [];
  const client = { json: async (url, init) => { calls.push([init?.method ?? 'GET', url]); return { scenes: [{ id: 'EP-S01', planState: { status: 'detached' }, document: doc }] }; } };
  await snapshotApplied(client, paths, { projectId: 'p', sceneId: 'S01' });
  doc = userDoc;
  const outDir = mkdtempSync(join(tmpdir(), 'pairs-'));
  const pair = await mineDetach(client, paths, { projectId: 'p', sceneId: 'S01', series: 's', episode: 'e', outDir });
  assert.equal(pair.diff.layersChanged.length, 1);
  assert.deepEqual(readdirSync(outDir), ['s-e-S01-r4.json']);
  assert.ok(calls.every(([m]) => m === 'GET'), 'Studio is only read');
});
