import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { embedMissingDocuments, expandRagQuery, indexCreativeMemory, openMemoryDb, queryKnowledge, retrieveSceneContext } from '../memory/knowledge-rag.mjs';
import { createEmbedder, createGeminiEmbedder, createHashEmbedder, resolveEmbedder } from '../memory/embedder.mjs';
import { buildRuleProposals, summarizeMetrics, main as metricsMain } from '../pipeline/metrics.mjs';
import { cosineSimilarity } from '../memory/knowledge-rag.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'rag-up-'));

test('user feedback reaches the craft quota; rule cards are indexed in the creative tier', () => {
  const dir = tmp();
  try {
    const feedbackFile = join(dir, 'feedback.json'), dbPath = join(dir, 'memory.sqlite');
    writeFileSync(feedbackFile, JSON.stringify([{ id: 'fb1', date: '2026-01-01', scope: ['zoom'], userQuote: 'Đừng zoom lặp đi lặp lại trong cùng một bối cảnh quán trà', meaning: 'zoom lặp gây chóng mặt' }]));
    const db = openMemoryDb(dbPath);
    try { indexCreativeMemory(db, { series: 's', feedbackFile, craftFile: join(dir, 'none.json'), antiPatternsFile: join(dir, 'none.json') }); } finally { db.close(); }
    const ctx = retrieveSceneContext(dbPath, { series: 's', episode: 'ep02', sceneText: 'zoom lặp quán trà bối cảnh', limits: { continuity: 1, creative: 4, capability: 0 } });
    assert.ok(ctx.creative.some(h => h.category === 'user-feedback'), JSON.stringify(ctx.creative.map(h => h.category)));
    const db2 = openMemoryDb(dbPath, { readonly: true });
    try {
      const hits = queryKnowledge(db2, { tier: 'creative', query: 'C7 bàn quầy lớp trước', categories: ['rule-card'], limit: 3 });
      assert.ok(hits.some(h => h.title.startsWith('[C7]')));
    } finally { db2.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('ontology query expansion adds aliases and implied capabilities', () => {
  const castingLock = { cast: { hero: { name: 'Minh', names: ['Tiểu Minh'], assetName: 'MinhAsset' } }, locations: { tea: { name: 'quán trà', assetName: 'TeaHouse' } } };
  const ex = expandRagQuery({ sceneText: 'Minh giật mình', cast: ['hero'], castingLock, location: 'tea' });
  for (const t of ['Tiểu Minh', 'MinhAsset', 'quán trà', 'TeaHouse', 'tremble', 'faceSteps']) assert.ok(ex.includes(t), t);
  assert.ok(!ex.includes('bob'), 'looping motions are never suggested');
  assert.deepEqual(expandRagQuery({ sceneText: 'trời yên' }), []);
});

test('embedders are pluggable, off by default; hybrid score uses stored vectors', async () => {
  assert.equal(resolveEmbedder(undefined), null);
  assert.throws(() => createEmbedder({}), /embed/);
  assert.throws(() => createGeminiEmbedder({ apiKey: '' }), /GEMINI_API_KEY/);
  const calls = [];
  const gem = createGeminiEmbedder({ apiKey: 'k', fetchImpl: async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ embeddings: JSON.parse(init.body).requests.map(() => ({ values: [1, 0] })) })); } });
  assert.deepEqual(await gem.embed(['a', 'b']), [[1, 0], [1, 0]]);
  assert.ok(!calls[0].url.includes('key='), 'key not in URL');
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'k');
  const h = createHashEmbedder({ dims: 64 });
  const [a, b, c] = await h.embed(['bát mì nóng quán ramen', 'quán ramen bát mì', 'kiếm chém sấm sét']);
  assert.ok(cosineSimilarity(a, b) > cosineSimilarity(a, c));
  const dir = tmp();
  try {
    const dbPath = join(dir, 'm.sqlite'), db = openMemoryDb(dbPath);
    try {
      indexCreativeMemory(db, { series: 's', feedbackFile: join(dir, 'x.json'), craftFile: join(dir, 'x.json'), antiPatternsFile: join(dir, 'x.json') });
      const n = await embedMissingDocuments(db, h);
      assert.ok(n >= 36);
      assert.equal(await embedMissingDocuments(db, h), 0, 'idempotent');
      const [qv] = await h.embed(['bàn quầy lớp trước nhân vật đứng sau']);
      const hits = queryKnowledge(db, { tier: 'creative', query: 'bàn quầy', categories: ['rule-card'], limit: 2, queryVector: qv });
      assert.equal(hits[0].title.slice(0, 4), '[C7]');
    } finally { db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('metrics --propose writes a reviewable proposal file, never touching rules', async () => {
  const summary = summarizeMetrics([...Array(3)].map(() => ({ event: 'stage4_guard', errorsCount: 1, ruleCodes: ['C4'] })));
  const doc = buildRuleProposals(summary, { series: 's', date: '2026-12-09' });
  assert.equal(doc.proposals[0].ruleCode, 'C4');
  assert.equal(doc.proposals[0].status, 'proposed');
  const dir = tmp();
  try {
    await metricsMain({ flags: { series: 's', root: dir, propose: true, 'proposals-dir': join(dir, 'proposals') } }, { log: () => {} });
    const written = JSON.parse(readFileSync(join(dir, 'proposals', `${new Date().toISOString().slice(0, 10)}-s.json`), 'utf8'));
    assert.equal(written.version, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('agent-eval RAG signals: every value of multi-value titles, whole-token matching, no generic words', async () => {
  const { extractRagSignals } = await import('../evals/agent-eval.mjs');
  const signals = extractRagSignals({
    capability: [
      { title: 'motion: "leap-out-left|right" / "drop-in"' },
      { title: 'camera: "push-in"', metadata: { ontologyId: 'camera:push-in' } },
      { title: 'sfx: "whoosh"', metadata: { preset: 'whoosh' } },
      { title: 'shot: "wide"' },
    ],
    continuity: [{ title: 'ep01', metadata: { props: ['amulet'] } }],
  });
  assert.deepEqual(signals.sort(), ['amulet', 'drop-in', 'leap-out-left', 'leap-out-right', 'push-in', 'whoosh']);
});
