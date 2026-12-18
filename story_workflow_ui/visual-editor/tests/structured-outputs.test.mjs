import test from 'node:test';
import assert from 'node:assert/strict';
import { terms } from '../ontology/index.mjs';
import {
  directorOutputSchema, directorPatchSchema, reviewerOutputSchema, validateAgainstSchema, openAIResponseFormat, geminiSchemaConfig,
} from '../agent-runtime/output-schemas.mjs';
import { createGeminiProvider, createOpenAICompatibleProvider } from '../agent-runtime/providers.mjs';

const storyBeats = { episode: 'ep01', scenes: [{ id: 'S01', beats: [{ id: 'b1', quote: 'Minh bước ra phố.' }, { id: 'b2', quote: 'Phong cười lạnh.' }] }] };
const castingLock = {
  cast: { minh: { asset: 'a/minh', posePalette: { 站立: 'đứng' }, facePalette: { 认真: 'nghiêm' } }, phong: { asset: 'a/phong', omitFace: true } },
  locations: { street: { asset: 'a/street' } },
  props: { amulet: { asset: 'a/amulet' } },
};
// good() is the older actors[] scene form: these tests check that form's schema (the stage DSL's is in dsl-spec.test)
const schema = directorOutputSchema({ sceneId: 'S01', storyBeats, castingLock, form: 'legacy' });
const good = () => ({
  version: 1, scene: 'S01', location: 'street', cast: ['minh', 'phong'], persistStage: true, flatCamera: true, lockedStage: true,
  bgm: [{ preset: terms('bgm')[0] }, { at: 'b2.1', preset: 'off' }],
  beats: [
    { ref: 'b1', _quote: 'helper note kept', cuts: [{ _intent: 'Toàn cảnh phố mở màn', ratio: 1, shot: 'wide', camera: 'drift', sfx: [terms('sfx')[0]], actors: [{ who: 'minh', pose: 'pose-ngoài-palette', face: '认真', at: 'left', motion: 'nod' }], props: [{ prop: 'amulet', attach: { who: 'minh', point: 'hand' } }] }] },
    { ref: 'b2', _intent: 'Cận Phong cười lạnh đáp trả', shot: 'close', angle: 'reverse', speech: { who: 'phong', fromQuote: true }, actors: [{ who: 'phong', at: 'keep' }] },
  ],
});
const errorsOf = mutate => { const d = good(); mutate(d); return validateAgainstSchema(d, schema).map(e => `${e.path} ${e.message}`); };

test('director schema accepts a valid direction and uses ontology enums + casting aliases + beat refs', () => {
  assert.deepEqual(validateAgainstSchema(good(), schema), []);
  const cut = schema.properties.beats.items.properties.cuts.items.properties;
  assert.deepEqual(cut.camera.anyOf[0].enum, terms('camera'));
  assert.deepEqual(cut.actors.items.properties.who.enum, ['minh', 'phong']);
  assert.deepEqual(schema.properties.beats.items.properties.ref.enum, ['b1', 'b2']);
  assert.equal(schema.properties.beats.minItems, 2);
  assert.ok(JSON.stringify(schema).length < 60000, 'schema stays small enough for provider limits');
});

test('director schema rejects what the guard/validator would reject', () => {
  assert.match(errorsOf(d => { d.beats[0].cuts[0].camera = 'spin-360'; }).join(), /camera/);
  assert.match(errorsOf(d => { d.beats[0].cuts[0].actors[0].who = 'stranger'; }).join(), /who/);
  assert.match(errorsOf(d => { delete d.beats[0].cuts[0]._intent; }).join(), /thiếu "_intent"/);
  assert.match(errorsOf(d => { d.beats[0].cuts[0]._intent = 'ngắn'; }).join(), /_intent ngắn hơn/);
  assert.match(errorsOf(d => { d.beats[1].ref = 'b9'; }).join(), /ref/);
  assert.match(errorsOf(d => { d.beats.pop(); }).join(), /cần ≥ 2/);
  assert.match(errorsOf(d => { d.beats[0].cuts[0].repeat = 3; }).join(), /repeat trường không có/);
  assert.match(errorsOf(d => { d.beats[0].quote = 'tự gõ quote'; }).join(), /quote trường không có/);
  assert.match(errorsOf(d => { d.beats[0].cuts[0].sfx = ['không-có-preset']; }).join(), /sfx/);
  assert.match(errorsOf(d => { d.location = 'moon'; }).join(), /location/);
});

test('patch schema mirrors the full schema for repair rounds', () => {
  const patch = directorPatchSchema(schema);
  assert.deepEqual(validateAgainstSchema({ patches: [{ ref: 'b1', cutIndex: 0, set: { shot: 'close', _intent: 'Đẩy cận vào biểu cảm' }, remove: ['camera'] }] }, patch), []);
  assert.ok(validateAgainstSchema({ patches: [{ ref: 'b1', set: { camera: 'spin-360' } }] }, patch).length);
  assert.ok(validateAgainstSchema({ patches: [{ ref: 'b1', set: { bogus: 1 } }] }, patch).length);
  assert.ok(validateAgainstSchema({ sceneSet: { scene: 'S02' }, patches: [] }, patch).length, 'scene id cannot be patched');
});

test('reviewer schema is strict-mode compatible (closed, every key required) and limits ruleId to rule codes', () => {
  const r = reviewerOutputSchema({ sceneKey: 'S01', documentRevision: 4 });
  const walk = s => { if (s.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort()); Object.values(s.properties).forEach(walk); } if (s.items) walk(s.items); };
  walk(r);
  const review = { version: 1, scene: 'S01', documentRevision: 4, reviewer: 'vision-reviewer', observations: [{ cutId: 'b1.1', seen: 'Lá bùa trôi cạnh tay, không gắn vào bàn tay' }], storyCoverage: [{ actionId: 'b1.a1', cutId: null, how: 'Chưa có ảnh lá bùa cháy' }], verdict: 'revise', checklist: [true, false], defects: [{ cutId: 'b1.1', ruleId: 'C4', severity: 'major', observed: 'Bùa lơ lửng cạnh tay', fixHint: 'Dùng prop.attach' }] };
  assert.deepEqual(validateAgainstSchema(review, r), []);
  assert.ok(validateAgainstSchema({ ...review, defects: [{ ...review.defects[0], ruleId: 'Z9' }] }, r).length);
  assert.ok(validateAgainstSchema({ ...review, documentRevision: 3 }, r).length, 'stale revision rejected');
});

const okGemini = body => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }], usageMetadata: {} }));
const okChat = body => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(body) } }], usage: {} }));

test('providers send the schema: Gemini responseJsonSchema, OpenAI json_schema (strict only for the reviewer)', async () => {
  const sent = [];
  const gem = createGeminiProvider({ apiKey: 'k', fetchImpl: async (u, init) => { sent.push(JSON.parse(init.body)); return okGemini(good()); } });
  const g = await gem.directScene({ briefMarkdown: 'b', outputSchema: schema });
  assert.equal(g.structured, 'schema');
  assert.equal(sent[0].generationConfig.responseMimeType, 'application/json');
  assert.equal(sent[0].generationConfig.responseJsonSchema.properties.scene.enum[0], 'S01');
  assert.equal(sent[0].generationConfig.responseJsonSchema.title, undefined);
  await gem.directScene({ briefMarkdown: 'b', outputSchema: schema, currentDirection: good(), attempt: 2 });
  assert.ok(sent[1].generationConfig.responseJsonSchema.properties.patches, 'repair round uses the PATCH schema');

  const chat = [];
  const oai = createOpenAICompatibleProvider({ apiKey: 'k', fetchImpl: async (u, init) => { const b = JSON.parse(init.body); chat.push(b); return okChat(b.response_format.json_schema?.name === 'scene_review' ? { version: 1, scene: 'S01', documentRevision: 2, reviewer: 'x', verdict: 'pass', checklist: [], defects: [] } : good()); } });
  await oai.directScene({ briefMarkdown: 'b', outputSchema: schema });
  await oai.reviewScene({ packet: { sceneKey: 'S01', documentRevision: 2 }, boardImages: [] });
  assert.deepEqual([chat[0].response_format.type, chat[0].response_format.json_schema.strict], ['json_schema', false]);
  assert.equal(chat[0].response_format.json_schema.name, 'scene_direction_S01');
  assert.deepEqual([chat[1].response_format.json_schema.name, chat[1].response_format.json_schema.strict], ['scene_review', true]);
  const noSchema = await oai.directScene({ briefMarkdown: 'b' });
  assert.equal(chat[2].response_format.type, 'json_object');
  assert.equal(noSchema.structured, 'off');
  assert.deepEqual(openAIResponseFormat(null), { type: 'json_object' });
  assert.deepEqual(geminiSchemaConfig(null), {});
});

test('a schema the API rejects at every compaction level falls back to plain JSON and stays off; other 400s still fail', async () => {
  const chat = [];
  const oai = createOpenAICompatibleProvider({ apiKey: 'k', fetchImpl: async (u, init) => {
    const b = JSON.parse(init.body); chat.push(b);
    if (b.response_format.type === 'json_schema') return new Response(JSON.stringify({ error: { message: "Invalid schema for response_format 'scene_direction_S01'" } }), { status: 400 });
    return okChat(good());
  } });
  const first = await oai.directScene({ briefMarkdown: 'b', outputSchema: schema });
  assert.equal(first.structured, 'fallback');
  assert.equal(first.direction.scene, 'S01');
  const second = await oai.directScene({ briefMarkdown: 'b', outputSchema: schema });
  assert.equal(second.structured, 'off');
  assert.deepEqual(chat.map(b => b.response_format.type), ['json_schema', 'json_schema', 'json_schema', 'json_schema', 'json_object', 'json_object'], 'each ladder level tried once, then off for good');

  const bad = createGeminiProvider({ apiKey: 'k', fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 400 }) });
  await assert.rejects(bad.directScene({ briefMarkdown: 'b', outputSchema: schema }), e => e.code === 'PROVIDER_HTTP');

  const off = [];
  const gemOff = createGeminiProvider({ apiKey: 'k', structuredOutput: false, fetchImpl: async (u, init) => { off.push(JSON.parse(init.body)); return okGemini(good()); } });
  assert.equal((await gemOff.directScene({ briefMarkdown: 'b', outputSchema: schema })).structured, 'off');
  assert.equal(off[0].generationConfig.responseJsonSchema, undefined);
});
