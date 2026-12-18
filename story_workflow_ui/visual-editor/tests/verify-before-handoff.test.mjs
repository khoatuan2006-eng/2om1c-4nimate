// P0/P1 (2026-12-10): verify before handing a scene to the human, positive memory only from human passes,
// and the director restating intent before apply.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { visualCoverageErrors, understandingErrors } from '../agent-runtime/ide-workflow.mjs';
import { directionSha } from '../agent-runtime/events.mjs';
import { humanApproval } from '../memory/knowledge-rag.mjs';
import { FX_PEEK_KINDS } from '../pipeline/stage5-qa.mjs';

const packet = (over = {}) => ({
  sceneKey: 'S03', documentRevision: 2,
  cuts: [{ cutId: 'b1.1' }, { cutId: 'b1.2' }],
  boards: { cutImages: [{ cutId: 'b1.1', file: 'a.jpg' }, { cutId: 'b1.2', file: 'b.jpg' }] },
  ...over,
});
const seenAll = { scene: 'S03', observations: [{ cutId: 'b1.1', seen: 'Naruto trái, Kisame phải, mặt rõ' }, { cutId: 'b1.2', seen: 'Vệt chém đỏ chéo khung, mặt rõ' }] };

test('a review must describe every cut it saw', () => {
  assert.deepEqual(visualCoverageErrors(packet(), seenAll), []);
  const missing = visualCoverageErrors(packet(), { scene: 'S03', observations: [seenAll.observations[0]] });
  assert.match(missing.join('\n'), /cut b1\.2/);
  const vague = visualCoverageErrors(packet(), { scene: 'S03', observations: [{ cutId: 'b1.1', seen: 'ok' }, seenAll.observations[1]] });
  assert.match(vague.join('\n'), /b1\.1/);
});

test('a packet without an image per cut, or of an older revision, is not evidence', () => {
  assert.match(visualCoverageErrors(packet({ boards: { cutImages: [{ cutId: 'b1.1', file: 'a.jpg' }] } }), seenAll).join('\n'), /thiếu ảnh cho cut b1\.2/);
  const dir = mkdtempSync(join(tmpdir(), 'vbh-')), scenesDir = join(dir, 'scenes');
  mkdirSync(scenesDir);
  writeFileSync(join(scenesDir, 'S03.applied-doc.json'), JSON.stringify({ revision: 3 }));
  assert.match(visualCoverageErrors(packet(), seenAll, { scenesDir }).join('\n'), /rev 2.*rev 3/);
});

test('intent must be restated in the director\'s own words before apply', () => {
  assert.equal(understandingErrors({}).length, 1);
  assert.match(understandingErrors({ _understanding: 'ngắn' })[0], /quá ngắn/);
  assert.match(understandingErrors({ _understanding: '<điền ý định của cảnh ở đây cho đủ sáu mươi ký tự nhé nhé nhé nhé>' })[0], /mẫu/);
  assert.deepEqual(understandingErrors({ _understanding: 'Naruto một mình đối đầu Itachi và Kisame trên sườn núi mưa; Kisame khinh thường rồi bị phân thân phá chiêu.' }), []);
});

test('adding _understanding does not mark an applied scene as changed', () => {
  const d = { version: 1, beats: [{ ref: 'b1' }] };
  assert.equal(directionSha(d), directionSha({ _understanding: 'x'.repeat(80), ...d }));
  assert.notEqual(directionSha(d), directionSha({ ...d, beats: [] }));
});

test('positive memory comes only from a human pass on the current revision', () => {
  const ep = mkdtempSync(join(tmpdir(), 'ep-')), scenesDir = join(ep, 'scenes');
  mkdirSync(scenesDir);
  writeFileSync(join(scenesDir, 'S01.applied-doc.json'), JSON.stringify({ revision: 9 }));
  assert.equal(humanApproval(ep, 'S01'), null, 'authored but never approved');
  writeFileSync(join(ep, 'agent-events.jsonl'), [
    { type: 'review', scene: 'S01', verdict: 'pass' },
    { type: 'human-label', scene: 'S01', verdict: 'pass', documentRevision: 8 },
  ].map(e => JSON.stringify(e)).join('\n') + '\n');
  assert.equal(humanApproval(ep, 'S01'), null, 'agent pass and an older human pass do not count');
  writeFileSync(join(ep, 'agent-events.jsonl'), JSON.stringify({ type: 'human-label', scene: 'S01', verdict: 'pass', documentRevision: 9 }) + '\n', { flag: 'a' });
  assert.equal(humanApproval(ep, 'S01')?.documentRevision, 9);
  writeFileSync(join(ep, 'agent-events.jsonl'), JSON.stringify({ type: 'human-label', scene: 'S01', verdict: 'revise', documentRevision: 9 }) + '\n', { flag: 'a' });
  assert.equal(humanApproval(ep, 'S01'), null, 'a later revise on the same revision withdraws it');
});

test('effect frames are captured for timed effects, not for 2-frame flashes first', () => {
  assert.ok(FX_PEEK_KINDS.includes('slashWave') && FX_PEEK_KINDS.includes('popText'));
});

test('a beat over the 50-layer cap says so instead of "missing layer"', async () => {
  const { validateBeats } = await import('../production/beats.mjs');
  const layers = Object.fromEntries(Array.from({ length: 51 }, (_, i) => ['L' + i, {}]));
  const beat = { id: 'b12', quote: 'q', actor: 'a', action: 'x', from: 0, to: 10, layerIds: Object.keys(layers) };
  const wrap = b => ({ version: 1, items: [b] });
  assert.throws(() => validateBeats(wrap(beat), 10, layers), /51 layer, tối đa 50/);
  assert.throws(() => validateBeats(wrap({ ...beat, layerIds: ['ghost'] }), 10, layers), /thiếu: ghost/);
});

test('every story action must be mapped to a cut, or declared missing with a reason', async () => {
  const { storyActions } = await import('../agent-runtime/ide-workflow.mjs');
  const ep = mkdtempSync(join(tmpdir(), 'story-')), scenesDir = join(ep, 'scenes'), storyBeats = join(ep, 'story-beats.json');
  mkdirSync(scenesDir);
  writeFileSync(storyBeats, JSON.stringify({ scenes: [{ id: 'S03', beats: [{ id: 'b1', dialogue: [
    { text: '"Trò vặt vãnh kiểu này!"', quoted: true },
    { text: ' Kisame rút thanh đại đao sau lưng ra; hai phân thân gạt đỡ thành công. Rầm!', quoted: false }] }] }] }));
  const paths = { scenesDir, storyBeats };
  assert.deepEqual(storyActions(paths, 'S03').map(a => a.id), ['b1.a1', 'b1.a2', 'b1.a3'], 'quote + two narration clauses; "Rầm!" is too short to be an action');
  const p = packet({ sceneKey: 'S03' });
  assert.match(visualCoverageErrors(p, seenAll, paths).join('\n'), /storyCoverage thiếu động tác truyện b1\.a1, b1\.a2, b1\.a3/);
  const storyCoverage = [
    { actionId: 'b1.a1', cutId: 'b1.1', how: 'Kisame chỉ tay, bong bóng câu thoại' },
    { actionId: 'b1.a2', cutId: null, how: 'Chưa có ảnh đại đao, tay Kisame trống' },
    { actionId: 'b1.a3', cutId: 'b9.9', how: 'Hai phân thân nghiêng kunai đỡ đòn' },
  ];
  assert.match(visualCoverageErrors(p, { ...seenAll, storyCoverage }, paths).join('\n'), /b1\.a3: cutId "b9\.9"/);
  storyCoverage[2].cutId = 'b1.2';
  assert.deepEqual(visualCoverageErrors(p, { ...seenAll, storyCoverage }, paths), []);
  storyCoverage[1].how = 'thiếu';
  assert.match(visualCoverageErrors(p, { ...seenAll, storyCoverage }, paths).join('\n'), /b1\.a2: "how" quá ngắn/);
});
