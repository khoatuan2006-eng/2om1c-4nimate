import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { analyzeFrame, hammingHex, pixelFindings } from '../pipeline/pixel-checks.mjs';
import { buildReviewerPrompt, compactPacketForPrompt } from '../agent-runtime/providers.mjs';
import { loadBoardImages } from '../agent-runtime/orchestrator.mjs';
import { reviewRubric, validateReviewReport, REVIEW_CHECKLIST } from '../pipeline/stage5-qa.mjs';
import { aggregateAgreement, compareReview } from '../evals/review-agreement.mjs';

const solid = (r, g, b) => sharp({ create: { width: 320, height: 180, channels: 3, background: { r, g, b } } }).png().toBuffer();
const pattern = async (seed) => {
  // ascending (odd seed) or descending (even seed) horizontal gradient with a seed-placed dark bar
  const raw = Buffer.alloc(320 * 180 * 3);
  for (let y = 0; y < 180; y++) for (let x = 0; x < 320; x++) {
    const g = Math.round((seed % 2 ? x : 319 - x) * 255 / 319), bar = Math.abs(x - (seed * 37) % 320) < 12 ? 0 : g, i = (y * 320 + x) * 3;
    raw[i] = bar; raw[i + 1] = bar; raw[i + 2] = bar;
  }
  return sharp(raw, { raw: { width: 320, height: 180, channels: 3 } }).png().toBuffer();
};

test('pixel checks flag blank, dark and near-duplicate cuts, leave varied frames alone', async () => {
  const a = await pattern(1), b = await pattern(2), black = await solid(2, 2, 2), white = await solid(250, 250, 250);
  const fa = await analyzeFrame(a);
  assert.ok(fa.std > 30 && /^[0-9a-f]{16}$/.test(fa.dhash));
  assert.equal(hammingHex('ff', 'f0'), 4);
  const findings = await pixelFindings([{ cutId: 'b1.1', buffer: a }, { cutId: 'b1.2', buffer: a }, { cutId: 'b2.1', buffer: black }, { cutId: 'b2.2', buffer: b }, { cutId: 'b3.1', buffer: white }]);
  const by = id => findings.filter(f => f.cutId === id).map(f => f.check);
  assert.deepEqual(by('b1.1'), []);
  assert.deepEqual(by('b1.2'), ['near-duplicate']);
  assert.deepEqual(by('b2.1'), ['blank']);
  assert.deepEqual(by('b2.2'), []);
  assert.ok(by('b3.1').includes('blank'));
  assert.ok(findings.find(f => f.check === 'blank').severity === 'blocker');
  assert.equal((await pixelFindings([{ cutId: 'x', buffer: Buffer.from('bad') }]))[0].check, 'decode');
});

test('reviewer sees the numbered checklist, a frames rubric from the ontology, pixel findings and its own past errors', () => {
  const rubric = reviewRubric();
  assert.ok(rubric.some(r => r.code === 'C6') && rubric.some(r => r.code === 'E4'));
  assert.ok(!rubric.some(r => r.code === 'A1'));
  const packet = { sceneKey: 'S01', documentRevision: 3, checklist: [...REVIEW_CHECKLIST], rubric, pixelFindings: [{ cutId: 'b1.2', check: 'blank', severity: 'blocker' }], boards: { cutImages: [] }, cuts: [] };
  const prompt = buildReviewerPrompt({ packet, boardImages: [{ cutId: 'b1.1' }, { cutId: 'b1.2' }], validationErrors: ['review.documentRevision cũ'] });
  assert.match(prompt, /CHECKLIST[\s\S]*0\. Biểu cảm[\s\S]*3\. Đúng người nói/);
  assert.match(prompt, /RUBRIC[\s\S]*\[C6\]/);
  assert.match(prompt, /PIXEL_FINDINGS/);
  assert.match(prompt, /#1=b1\.1, #2=b1\.2/);
  assert.match(prompt, /PREVIOUS_REVIEW_INVALID/);
  const compact = compactPacketForPrompt(packet);
  assert.equal(compact.checklist, undefined, 'checklist travels in its own block, not twice');
});

test('a pass verdict over a pixel blocker is invalid', () => {
  const packet = { sceneKey: 'S01', sceneId: 'EP-S01', documentRevision: 2, pixelFindings: [{ cutId: 'b1.2', check: 'blank', severity: 'blocker' }] };
  const review = { version: 1, scene: 'S01', documentRevision: 2, reviewer: 'vision', verdict: 'pass', checklist: [true, true, true, true], defects: [] };
  assert.ok(validateReviewReport(review, { packet }).errors.some(e => /\[A5\] pixel-check/.test(e)));
  assert.ok(!validateReviewReport({ ...review }, { packet: { ...packet, pixelFindings: [] } }).errors.some(e => /pixel/.test(e)));
});

test('loadBoardImages sends one labelled image per cut (sampled to maxCuts)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cutimg-'));
  try {
    mkdirSync(join(dir, 'boards'));
    const cutImages = [];
    for (let i = 0; i < 5; i++) { const f = `boards/S01-cut-0${i}.jpg`; writeFileSync(join(dir, f), await sharp(await pattern(i)).jpeg().toBuffer()); cutImages.push({ cutId: `b${i}.1`, file: f }); }
    const imgs = await loadBoardImages({ episodeDir: dir }, { boards: { cutImages } }, { maxCuts: 3 });
    assert.deepEqual(imgs.map(i => i.cutId), ['b0.1', 'b2.1', 'b4.1']);
    assert.ok(imgs.every(i => i.mimeType === 'image/jpeg' && i.base64.length > 100));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('review agreement: precision/recall by cut+rule and by cut', () => {
  const human = { scene: 'S01', verdict: 'revise', defects: [{ cutId: 'b1.1', ruleId: 'C4' }, { cutId: 'b2.1', ruleId: 'E4' }] };
  const agent = { scene: 'S01', verdict: 'revise', defects: [{ cutId: 'b1.1', ruleId: 'C4', severity: 'major' }, { cutId: 'b2.1', ruleId: 'C6', severity: 'major' }, { cutId: 'b3.1', ruleId: 'D2', severity: 'minor' }] };
  const r = compareReview(agent, human);
  assert.equal(r.verdictAgrees, true);
  assert.deepEqual([r.byCutAndRule.precision, r.byCutAndRule.recall], [0.5, 0.5]);
  assert.deepEqual([r.byCut.precision, r.byCut.recall], [1, 1]);
  const agg = aggregateAgreement([r, compareReview({ verdict: 'pass', defects: [] }, { scene: 'S02', verdict: 'revise', defects: [{ cutId: 'x', ruleId: 'A5' }] })]);
  assert.equal(agg.scenes, 2);
  assert.equal(agg.verdictAgreement, 0.5);
  assert.equal(agg.byCut.recall, 0.667);
});
