import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { HANDBOOK_FILE, checkOntology, exportGraph, labels, loadOntology, menuText, relations, rule, rules, ruleSeverity, suggest, term, terms } from '../ontology/index.mjs';
import { CAMERA_PRESETS, MOTION_PRESETS } from '../scene-compiler/constants.mjs';
import { SFX_PRESET_NAMES } from '../composition/fx-presets.mjs';
import { CORE_CAPABILITIES, ontologyCapabilities } from '../memory/knowledge-rag.mjs';
import { createStudioMcp, WORKING_LAYER_V2_TOOLS } from '../studio-mcp.mjs';

test('Ontology: no drift between handbook, rules.json, guards and preset modules', () => {
  const report = checkOntology();
  assert.deepEqual(report.errors, [], report.errors.join('\n'));
  // every code in the handbook's rule table is registered (count follows the handbook, not a fixed number)
  const handbookCodes = new Set([...readFileSync(HANDBOOK_FILE, 'utf8').matchAll(/^\|\s*([A-GW][0-9]{1,2})\s*\|/gm)].map(m => m[1]));
  assert.ok(handbookCodes.size >= 36);
  assert.equal(report.stats.rules, handbookCodes.size);
});

test('Ontology: classes come from their owning modules (no hand copies)', () => {
  const o = loadOntology({ fresh: true });
  assert.deepEqual(terms('camera', o), [...CAMERA_PRESETS]);
  assert.deepEqual(terms('motion', o), [...MOTION_PRESETS]);
  assert.deepEqual(terms('sfx', o).sort(), [...SFX_PRESET_NAMES].sort());
  assert.deepEqual(terms('shot', o), ['wide', 'medium', 'close']);
  assert.ok(terms('ambience', o).every(n => n.startsWith('ambience-')));
  assert.ok(!terms('bgm', o).some(n => n.startsWith('ambience-')));
});

test('Ontology: relations, labels, rules and did-you-mean', () => {
  const o = loadOntology();
  const c7 = rule('C7', o);
  assert.equal(c7.measurability, 'plan');
  assert.equal(ruleSeverity('E3'), 'error');
  assert.equal(ruleSeverity('A5-action-gap'), rule('A5').severity);
  assert.ok(rules({ measurability: 'frames' }, o).some(r => r.code === 'C6'));
  const rel = relations('rule:C7', o);
  assert.ok(rel.out.some(e => e.type === 'inGroup' && e.to === 'ruleGroup:C'));
  assert.ok(rel.in.some(e => e.type === 'violates' && e.from.startsWith('antiPattern:')), 'anti-pattern table-layer-order violates C7');
  assert.ok(relations('motion:bob', o).out.some(e => e.type === 'kind' && e.to === 'motionKind:looping'));
  assert.ok(labels('sfx:whoosh', 'vi', o).length >= 1);
  const pose = terms('pose', o)[0];
  assert.ok(relations(`pose:${pose}`, o).out.some(e => e.type === 'facing'));
  assert.deepEqual(suggest('camera', 'push_in', { o })[0], 'push-in');
  assert.ok(suggest('sfx', 'whosh', { o }).includes('whoosh'));
  assert.equal(term('camera:nope', o), null);
});

test('Ontology: graph export and brief menu cover every sound', () => {
  const g = exportGraph();
  assert.ok(g.nodes.length > 300 && g.edges.length > 100);
  assert.ok(g.nodes.every(n => n.id && n.cls && n.name !== undefined));
  const menu = menuText();
  for (const s of SFX_PRESET_NAMES) assert.ok(menu.includes(s), `menu thiếu sfx ${s}`);
  assert.match(menu, new RegExp(`sfx \\(${SFX_PRESET_NAMES.length}\\)`));
});

test('Ontology: capability docs fill gaps without duplicating curated cards', () => {
  const docs = ontologyCapabilities();
  const ids = new Set(docs.map(d => d.id));
  assert.equal(ids.size, docs.length);
  assert.ok(!ids.has('onto:camera:push-in'), 'push-in is curated');
  assert.ok(ids.has('onto:camera:whip-left'));
  for (const c of CORE_CAPABILITIES) for (const m of c.title.matchAll(/"([^"]+)"/g)) for (const p of m[1].split('|')) assert.ok(!ids.has(`onto:camera:${p}`));
});

test('Ontology: MCP studio_ontology_query (read-only, also in v2 for IDE directors)', async () => {
  assert.ok(WORKING_LAYER_V2_TOOLS.includes('studio_ontology_query'));
  const server = createStudioMcp({ baseUrl: 'http://127.0.0.1:3022', projectId: 'proj-test', fetchImpl: async () => new Response('{}'), mode: 'full' });
  const client = new Client({ name: 't', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  try {
    const { tools } = await client.listTools();
    assert.ok(tools.some(t => t.name === 'studio_ontology_query' && t.annotations?.readOnlyHint));
    const r1 = await client.callTool({ name: 'studio_ontology_query', arguments: { cls: 'camera' } });
    assert.deepEqual(r1.structuredContent.value.names, [...CAMERA_PRESETS]);
    const r2 = await client.callTool({ name: 'studio_ontology_query', arguments: { id: 'sfx:whosh' } });
    assert.ok(r2.structuredContent.value.suggestions.includes('whoosh'));
    const r3 = await client.callTool({ name: 'studio_ontology_query', arguments: { cls: 'rule', measurability: 'frames' } });
    assert.ok(r3.structuredContent.value.rules.every(r => r.measurability === 'frames'));
  } finally { await client.close(); await server.close(); }
});
