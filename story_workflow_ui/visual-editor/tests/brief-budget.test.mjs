import test from 'node:test';
import assert from 'node:assert/strict';
import { budgetBrief, estimateTokens, renderDirectorGuide, sceneLocations, splitBriefSections } from '../pipeline/stage4-direct.mjs';
import { structureGuardMessage } from '../pipeline/structured-errors.mjs';
import { buildDirectorPrompt, directorSystemPrompt, DIRECTOR_SYSTEM_PROMPT } from '../agent-runtime/providers.mjs';

const brief = [
  '# Hồ sơ đạo diễn — S01', 'intro',
  '## 0. Phản hồi', 'defect',
  '## 1. Beat', 'b1 quote',
  '## 2. Thực đơn', 'cast',
  '## 2d. Ký ức', ...Array.from({ length: 40 }, (_, i) => `- mục ${i} ${'x'.repeat(400)}`),
  '## 2f. Công cụ', ...Array.from({ length: 30 }, (_, i) => `- cap ${i} ${'y'.repeat(300)}`),
  '## 4. Mẫu', '```json', '{}', '```',
].join('\n');

test('budgetBrief keeps defects/beats/assets, trims RAG first, reports per-section stats', () => {
  assert.deepEqual(splitBriefSections(brief).map(s => s.id), ['head', '0', '1', '2', '2d', '2f', '4']);
  const roomy = budgetBrief(brief, { maxTokens: 100000 });
  assert.equal(roomy.markdown, brief);
  assert.deepEqual(roomy.stats.trimmed, []);
  const tight = budgetBrief(brief, { maxTokens: 1500 });
  assert.ok(tight.stats.tokens <= 1500, `tokens ${tight.stats.tokens}`);
  assert.ok(tight.stats.trimmed.includes('rag-bodies'));
  assert.ok(tight.stats.trimmed.includes('2f'));
  for (const keep of ['## 0. Phản hồi', '## 1. Beat', 'b1 quote', '## 2. Thực đơn']) assert.ok(tight.markdown.includes(keep), keep);
  assert.ok(tight.stats.sections['2d'].tokens > 1000);
  assert.equal(estimateTokens('abcdef'), 2);
});

test('static director guide is identical for every scene and goes to the system instruction', () => {
  const a = renderDirectorGuide().join('\n'), b = renderDirectorGuide().join('\n');
  assert.equal(a, b);
  assert.match(a, /## 3\. Quy tắc/);
  assert.match(a, /sfx \(\d+\)/);
  assert.ok(!/S0\d/.test(a), 'no scene id in the static guide');
  assert.ok(directorSystemPrompt({ systemGuide: a }).startsWith(DIRECTOR_SYSTEM_PROMPT));
  assert.equal(directorSystemPrompt({}), DIRECTOR_SYSTEM_PROMPT);
});

test('guard messages reach the LLM as {code, path, message, fix}', () => {
  assert.deepEqual(structureGuardMessage('beat b2[0]: [C4] đạo cụ "x" lơ lửng cạnh a — dùng prop.attach {who, point}'),
    { code: 'RULE_C4', path: 'beat b2[0]', message: 'đạo cụ "x" lơ lửng cạnh a', fix: 'dùng prop.attach {who, point}' });
  assert.deepEqual(structureGuardMessage('Kế hoạch cảnh: [INVALID_VALUE] beats[0].cuts[0].mood: beat b1.cuts[0]: mood phải thuộc a/b → đổi "x" thành "a"'),
    { code: 'INVALID_VALUE', path: 'beats[0].cuts[0].mood', message: 'beat b1.cuts[0]: mood phải thuộc a/b', fix: 'đổi "x" thành "a"' });
  assert.equal(structureGuardMessage('lỗi lạ').code, 'GUARD');
  const prompt = buildDirectorPrompt({ briefMarkdown: 'B', guardErrors: ['beat b1: [E3] chữ Trung — Việt hóa'] });
  const errs = JSON.parse(prompt.split('GUARD_ERRORS:')[1]);
  assert.equal(errs[0].code, 'RULE_E3');
  assert.equal(errs[0].fix, 'Việt hóa');
});

test('sceneLocations lists only used/named locations, falling back to all', () => {
  const castingLock = { locations: { street: { assetName: 'Phố', name: 'phố chợ' }, forest: { assetName: 'Rừng', name: 'rừng đêm' }, cave: { assetName: 'Hang' } } };
  assert.deepEqual(sceneLocations({ direction: { location: 'forest', beats: [{ cuts: [{ location: 'cave' }] }] }, castingLock }), ['forest', 'cave']);
  assert.deepEqual(sceneLocations({ castingLock, text: 'Minh đi qua phố chợ đông đúc' }), ['street']);
  assert.deepEqual(sceneLocations({ castingLock, text: 'không nhắc gì' }), ['street', 'forest', 'cave']);
});
