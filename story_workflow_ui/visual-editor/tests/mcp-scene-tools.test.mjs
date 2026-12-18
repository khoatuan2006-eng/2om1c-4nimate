import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StudioClient, episodePaths, readJson, writeJson } from '../pipeline/common.mjs';
import * as stage1 from '../pipeline/stage1-beats.mjs';
import * as stage2 from '../pipeline/stage2-casting.mjs';
import * as stage4 from '../pipeline/stage4-direct.mjs';
import { createStudioMcp, WORKING_LAYER_V2_TOOLS } from '../studio-mcp.mjs';
import { episodeFixture } from '../test-episode-fixture.mjs';

const protocolHeader = { status: 'ready', runtime: 'standalone', identity: 'a'.repeat(64), version: 'b'.repeat(64), agentProtocol: { name: 'doyin-studio-production', version: 1 } };
const log = () => {};

const fixture = () => episodeFixture();

async function connect({ studio, root, projectId = 'proj-3' }) {
  const server = createStudioMcp({ baseUrl: studio + '/', projectId, mode: 'v2', preproductionRoot: root });
  const client = new Client({ name: 'ide-agent', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

const direct = (dir, { intent = true } = {}) => {
  const doc = structuredClone(dir);
  doc.location = 'street'; doc.cast = ['minh'];
  doc.beats.forEach(b => { b.cuts = [{ ...(intent ? { _intent: 'Giới thiệu Minh đứng giữa phố' } : {}), ratio: 1, shot: 'wide', camera: 'drift', actors: [{ who: 'minh', pose: '站立', face: '认真', at: 'left' }] }]; });
  return doc;
};

test('MCP scene tools: an IDE agent can brief, guard and review one scene without the autonomous loop', async () => {
  const f = await fixture();
  try {
  const { client, close } = await connect(f);
  try {
    const { tools } = await client.listTools();
    for (const name of ['scene_brief', 'scene_guard_check', 'scene_review_packet', 'studio_ontology_query']) {
      assert.ok(WORKING_LAYER_V2_TOOLS.includes(name), `${name} in v2`);
      assert.ok(tools.some(t => t.name === name), `${name} listed`);
    }
    const args = { series: 'demo-series', episode: 'ep01', sceneId: 'S01' };

    // brief: markdown + director guide, no Studio call needed
    const brief = (await client.callTool({ name: 'scene_brief', arguments: args })).structuredContent.value;
    assert.match(brief.brief, /S01/);
    assert.ok(brief.directorGuide.length > 100);
    assert.equal(brief.outputSchema, undefined, 'schema only on request');
    const unknown = await client.callTool({ name: 'scene_brief', arguments: { ...args, sceneId: 'S99' } });
    assert.equal(unknown.isError, true);
    assert.match(unknown.structuredContent.error, /S99/);

    // guard: a missing _intent is a structured error, the direction is saved, no plan returned
    const bad = (await client.callTool({ name: 'scene_guard_check', arguments: { ...args, direction: direct(brief.currentDirection, { intent: false }) } })).structuredContent.value;
    assert.equal(bad.passed, false);
    assert.ok(bad.errors.length >= 1);
    assert.ok(bad.errors.every(e => typeof e.message === 'string' && 'code' in e));
    assert.equal(bad.plan, undefined);
    assert.equal(readJson(join(f.paths.scenesDir, 'S01.json')).cast[0], 'minh');
    assert.equal(process.exitCode ?? 0, 0, 'guard findings do not leak into the server exit code');

    const mismatch = await client.callTool({ name: 'scene_guard_check', arguments: { ...args, direction: { ...direct(brief.currentDirection), scene: 'S02' } } });
    assert.equal(mismatch.isError, true);

    const good = (await client.callTool({ name: 'scene_guard_check', arguments: { ...args, direction: direct(brief.currentDirection) } })).structuredContent.value;
    assert.equal(good.passed, true, JSON.stringify(good.errors));
    assert.ok(good.plan?.beats?.length >= 1, 'passed guard returns the composed plan for scene_plan_apply');

    // brief now carries the real palette of the cast in this direction
    const brief2 = (await client.callTool({ name: 'scene_brief', arguments: args })).structuredContent.value;
    assert.ok(brief2.palettes.minh.pose.some(p => p.startsWith('站立')), JSON.stringify(brief2.palettes));

    // review packet: per-cut images + checklist + rubric, nothing exported or applied
    const review = await client.callTool({ name: 'scene_review_packet', arguments: args });
    assert.equal(review.isError, undefined, JSON.stringify(review.structuredContent));
    const images = review.content.filter(c => c.type === 'image');
    assert.equal(images.length, 2, 'one image per cut');
    const value = review.structuredContent.value;
    assert.equal(value.packet.checklist.length, 4);
    assert.ok(value.packet.rubric.length > 0);
    assert.deepEqual(value.packet.cuts.map(c => c.cutId), ['b1.1', 'b2.1']);
    assert.ok(!f.calls.some(c => /export|scene-plans\/apply/.test(c.path)), 'no export and no apply from these tools');
  } finally { await close(); }

  // review packet refuses an episode bound to another Studio project
  const other = await connect({ ...f, projectId: 'proj-other' });
  try {
    const r = await other.client.callTool({ name: 'scene_review_packet', arguments: { series: 'demo-series', episode: 'ep01', sceneId: 'S01' } });
    assert.equal(r.isError, true);
    assert.match(r.structuredContent.error, /proj-3/);
  } finally { await other.close(); }
  } finally { f.server.closeAllConnections?.(); f.server.close(); }
});
