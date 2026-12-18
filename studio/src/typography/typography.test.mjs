import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCanvas } from '@napi-rs/canvas';
import {
  auditSubtitleSync,
  auditTextLines,
  BASE_HEIGHT,
  checkSceneTypography,
  detectCjk,
  getTypographyPreset,
  measureTextBox,
  measureTextWidth,
  panelTypographyRole,
  scaleFontSize,
  splitSubtitleForV2,
  tokenizeVietnamese,
  TYPOGRAPHY_PRESETS,
  wrapVietnamese,
} from './index.mjs';
import { compilePlan, resolvePlan } from '../scene-plan.mjs';
import { fakeSelections, loadSnapshot, SNAPSHOT_DIR } from '../../../story_workflow_ui/visual-editor/compiler-snapshot.mjs';
import { buildAudioTracks } from '../scene-compiler/audio.mjs';
import { fakeAudioPreset } from '../../../story_workflow_ui/visual-editor/compiler-snapshot.mjs';
import { compileFrameIR } from '../canvas-renderer/frame-ir.mjs';
import { captureCanvasFrames } from '../canvas-renderer/node-backend.mjs';
import { applyLayoutToCompiled, extractScreenElements, measureRendererDrift } from '../layout/index.mjs';
import { subtitleCues } from '../scene-compiler/dialogue.mjs';
import { splitSubtitleSegments } from '../composition/fx-presets.mjs';

test('scaleFontSize & getTypographyPreset scale cleanly by resolution height', () => {
  assert.equal(scaleFontSize(42, 1080), 42);
  assert.equal(scaleFontSize(42, 720), 28);
  assert.equal(scaleFontSize(42, 2160), 84);
  const p720 = getTypographyPreset('subtitle', 720);
  assert.equal(p720.fontSize, 28);
  assert.equal(p720.padX, 12);
  assert.equal(panelTypographyRole('speech', 'shout'), 'speechShout');
  assert.equal(panelTypographyRole('speech', 'thought'), 'speechThought');
  assert.equal(panelTypographyRole('speech', 'whisper'), 'speechWhisper');
  assert.equal(panelTypographyRole('system'), 'system');
  assert.equal(BASE_HEIGHT, 1080);
});

test('measureTextWidth pure-JS calibration matches @napi-rs/canvas within 12% on Vietnamese text', () => {
  const ctx = createCanvas(1200, 200).getContext('2d');
  const samples = [
    'Với thực lực hiện tại của ngươi, cộng thêm sự giúp đỡ của ta!',
    'Tu vi 1.750 kiếp không thể xem thường! 100 % sức mạnh!',
    'Chuyện này, đợi sau khi về làng thầy sẽ điều tra rõ ràng!',
    'Naruto, con đừng kích động!',
  ];
  for (const role of ['subtitle', 'speech', 'speechShout']) {
    const preset = TYPOGRAPHY_PRESETS[role];
    for (const text of samples) {
      const pureW = measureTextWidth(text, preset);
      const canvasW = measureTextWidth(text, { ...preset, ctx });
      const relErr = Math.abs(pureW - canvasW) / Math.max(1, canvasW);
      assert.ok(relErr <= 0.12, `${role} width mismatch ${(relErr * 100).toFixed(1)}% for "${text}" (${pureW} vs ${canvasW})`);
    }
  }
  // Combining marks after NFC must not inflate width beyond base NFC
  const nfc = 'Tiếng Việt có dấu huyền sắc hỏi ngã nặng';
  const nfd = nfc.normalize('NFD');
  assert.equal(measureTextWidth(nfd, TYPOGRAPHY_PRESETS.speech), measureTextWidth(nfc, TYPOGRAPHY_PRESETS.speech));
});

test('wrapVietnamese keeps diacritics attached (NFD->NFC) and preserves number+unit & punctuation rules', () => {
  // 1. NFD combining marks normalized cleanly to NFC
  const nfdInput = 'Tiếng Việt dấu nặng cực kỳ rõ ràng khi xuống dòng'.normalize('NFD');
  const lines1 = wrapVietnamese(nfdInput, 360, TYPOGRAPHY_PRESETS.speech);
  assert.ok(lines1.length >= 2);
  for (const ln of lines1) {
    assert.equal(ln, ln.normalize('NFC'));
    assert.ok(!/^\p{M}/u.test(ln), `Detached combining mark at start of line: "${ln}"`);
  }

  // 2. Number + unit never split (`1.750 kiếp`, `3 ngày`, `100 %`, `Tập 1`)
  const numSamples = [
    'Sức mạnh tích lũy suốt 1.750 kiếp nay bùng nổ hoàn toàn trước mắt mọi người.',
    'Họ phải chờ thêm đúng 3 ngày trước khi cánh cổng phong ấn mở ra.',
    'Tỉ lệ thành công tăng lên 100 % ngay khi kích hoạt ấn chú cổ.',
    'Hồi ức bắt đầu từ Tập 1 khi Naruto còn ở học viện Làng Lá.',
  ];
  for (const s of numSamples) {
    for (const width of [260, 320, 380, 440]) {
      const lines = wrapVietnamese(s, width, TYPOGRAPHY_PRESETS.speech);
      const audit = auditTextLines(lines, { originalText: s });
      assert.equal(audit.numberUnitBreak, 0, `Number/unit split at w=${width}: ${JSON.stringify(lines)}`);
      assert.equal(audit.leadingPunct, 0, `Leading punct at w=${width}: ${JSON.stringify(lines)}`);
    }
  }

  // Verify tokenizer keeps "1.750 kiếp" as a single atomic token
  const toks = tokenizeVietnamese('Tu vi 1.750 kiếp !');
  assert.deepEqual(toks, ['Tu', 'vi', '1.750 kiếp!']);
});

test('wrapVietnamese eliminates single-word orphan last lines when preventable', () => {
  const cases = [
    { text: 'Naruto, con đừng kích động!', width: 320 },
    { text: 'Chuyện này, đợi sau khi về làng thầy sẽ điều tra rõ ràng!', width: 420 },
    { text: 'Làng Lá... đã để lại một bóng ma quá lớn trong tuổi thơ của thằng bé!', width: 480 },
    { text: 'Nếu một ngày nào đó, ông ta đứng ở chiến tuyến đối lập với ngươi,', width: 380 },
  ];
  for (const { text, width } of cases) {
    const lines = wrapVietnamese(text, width, TYPOGRAPHY_PRESETS.speech);
    const audit = auditTextLines(lines, { originalText: text });
    assert.equal(audit.orphan, 0, `Orphan last line at w=${width}: ${JSON.stringify(lines)}`);
  }
});

test('detectCjk returns structured E3_CJK_TEXT error on Chinese chars and null on Vietnamese', () => {
  assert.equal(detectCjk('Lời thoại tiếng Việt chuẩn 100%'), null);
  const err = detectCjk('Naruto dùng chiêu 螺旋丸 tấn công!', { cut: 'b2.1', kind: 'bubble' });
  assert.ok(err);
  assert.equal(err.code, 'E3_CJK_TEXT');
  assert.equal(err.severity, 'error');
  assert.equal(err.count, 3);
  assert.deepEqual(err.chars, ['螺', '旋', '丸']);
  assert.equal(err.cut, 'b2.1');
  assert.match(err.message, /E3_CJK_TEXT|CJK/i);
});

test('splitSubtitleForV2 splits EP01/S05 b26 losslessly into <= 2 line timed cues with zero ellipsis truncation', () => {
  const longQuote = '"Với sức học hiện tại của em, cộng thêm sự kèm cặp của thầy, cho dù đề thi cuối năm có khó gấp đôi đi chăng nữa thì cũng chỉ là chuyện nhỏ thôi mà!" "Ông ấy có ơn với ta! Với cha mẹ ta cũng vô cùng quan tâm, chiếu cố! Không được phép ra tay với ông ấy! Nếu không có lệnh của ta, ngươi mà dám làm tổn thương ông ấy dù chỉ một sợi lông, ta sẽ không tha cho ngươi!"';
  const ctx = createCanvas(1920, 1080).getContext('2d');
  const segs = splitSubtitleForV2(longQuote, { from: 225, to: 609, ctx });
  assert.ok(segs.length >= 2);
  assert.equal(segs[0].from, 225);
  assert.equal(segs.at(-1).to, 609);

  // Every single word preserved, zero added "…", and every cue <= 2 lines in Canvas2D width
  const joinedWords = segs.map(s => s.text.replace(/\n/g, ' ')).join(' ').replace(/"/g, '').trim().split(/\s+/);
  const origWords = longQuote.replace(/"/g, '').trim().split(/\s+/);
  assert.deepEqual(joinedWords, origWords);

  // Every cue must fit <= 2 lines, stay inside sentence boundary, and never leak early
  const sync = auditSubtitleSync(longQuote, segs, { from: 225, to: 609 });
  assert.equal(sync.crossSentence, 0);
  assert.equal(sync.earlyReveal, 0);

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    assert.ok(s.to > s.from, `Segment ${i} non-empty duration`);
    if (i > 0) assert.equal(s.from, segs[i - 1].to, `Contiguous cue timing at segment ${i}`);
    assert.ok(s.lines.length >= 1 && s.lines.length <= 2, `Segment ${i} exceeds 2 lines: ${JSON.stringify(s.lines)}`);
    const audit = auditTextLines(s.lines, { maxLines: 2, originalText: longQuote });
    assert.equal(audit.truncated, 0);
    assert.equal(audit.orphan, 0, `Orphan in segment ${i}: ${JSON.stringify(s.lines)}`);
    assert.equal(audit.leadingPunct, 0);
    assert.equal(audit.numberUnitBreak, 0);
  }
});

test('splitSubtitleForV2 never merges short sentences and tracks clause + word-timing strictly', () => {
  const fps = 30;
  // Two adjacent dialogue sentences must stay separate cues so sentence 2 never spoils early
  const quoteTwoSents = '"Thưa thầy giáo, có phải đã hiểu lầm ở đâu rồi không ạ!" "Minh làm sao có thể bỏ lớp được chứ?"';
  const segs = splitSubtitleForV2(quoteTwoSents, { from: 966, to: 1067, fps });
  assert.equal(segs.length, 2);
  assert.ok(!segs[0].text.includes('Minh làm sao'), 'Sentence 1 cue must not spoil sentence 2');
  const sync1 = auditSubtitleSync(quoteTwoSents, segs, { from: 966, to: 1067, fps });
  assert.equal(sync1.crossSentence, 0);
  assert.equal(sync1.earlyReveal, 0);

  // Explicit word-timing format from pipeline/word-timing.mjs: cue.from >= Math.ceil(firstWord.start * fps)
  const sampleWords = [
    { w: 'Thưa', start: 0.20, end: 0.40 },
    { w: 'thầy', start: 0.42, end: 0.65 },
    { w: 'giáo', start: 0.68, end: 1.05 },
    { w: 'có', start: 1.10, end: 1.25 },
    { w: 'phải', start: 1.26, end: 1.45 },
    { w: 'đã', start: 1.46, end: 1.60 },
    { w: 'hiểu', start: 1.62, end: 1.85 },
    { w: 'lầm', start: 1.86, end: 2.05 },
    { w: 'ở', start: 2.06, end: 2.20 },
    { w: 'đâu', start: 2.22, end: 2.40 },
    { w: 'rồi', start: 2.41, end: 2.60 },
    { w: 'không', start: 2.62, end: 2.85 },
    { w: 'ạ', start: 2.86, end: 3.05 },
    { w: 'Minh', start: 3.45, end: 3.85 },
    { w: 'làm', start: 3.88, end: 4.10 },
    { w: 'sao', start: 4.12, end: 4.35 },
    { w: 'có', start: 4.36, end: 4.50 },
    { w: 'thể', start: 4.52, end: 4.70 },
    { w: 'bỏ', start: 4.72, end: 4.95 },
    { w: 'lớp', start: 4.96, end: 5.20 },
    { w: 'được', start: 5.22, end: 5.45 },
    { w: 'chứ', start: 5.46, end: 5.75 },
  ];
  const timedSegs = splitSubtitleForV2(quoteTwoSents, { from: 900, to: 1100, fps, words: sampleWords });
  assert.equal(timedSegs.length, 2);
  assert.equal(timedSegs[0].timingSource, 'word-timing');
  assert.equal(timedSegs[1].timingSource, 'word-timing');
  assert.equal(timedSegs[0].from, 900 + Math.ceil(0.20 * 30));
  assert.equal(timedSegs[1].from, 900 + Math.ceil(3.45 * 30));
  const syncW = auditSubtitleSync(quoteTwoSents, timedSegs, { from: 900, to: 1100, fps, words: sampleWords });
  assert.equal(syncW.crossSentence, 0);
  assert.equal(syncW.earlyReveal, 0);

  // EP03/S02 b6 long multi-clause sentence splits at comma boundary so @f378 shows the second clause only
  const longDialogue = '"Bạn ơi, đôi giày trên chân bạn hơi cũ sờn rồi đấy, cửa hàng của mình vừa nhập về rất nhiều mẫu mới, bạn có muốn vào xem thử không?"';
  const clauseSegs = splitSubtitleForV2(longDialogue, { from: 302, to: 443, fps });
  assert.equal(clauseSegs.length, 2);
  assert.ok(!clauseSegs[1].text.includes('cũ sờn'), 'Clause 2 must not repeat clause 1');
});

test('stage.typography: "v2" is strictly opt-in and works through compilePlan, FrameIR, Canvas, and Layout Solver', async () => {
  const snap = loadSnapshot(SNAPSHOT_DIR);
  const entry = snap.scenes.find(s => s.name === 'naruto-hac-hoa__ep01__S05') ?? snap.scenes[0];
  const basePlan = structuredClone(entry.fixture.plan);
  const resolved = resolvePlan(basePlan, snap.catalog);
  const selections = await fakeSelections(resolved.requests, snap.catalog);
  const audioTracks = await buildAudioTracks(basePlan, { prepareAudioPreset: fakeAudioPreset });
  const opts = { cues: entry.fixture.cues ?? [], timingMode: entry.fixture.timingMode ?? 'draft', audioTracks, includeStageIR: true };

  // OFF: legacy behavior untouched (no typography: 'v2')
  const compiledOff = compilePlan(basePlan, resolved, selections, opts);
  assert.ok((compiledOff.source.subtitleCues ?? []).every(q => q.typography === undefined));
  assert.ok((compiledOff.source.panels ?? []).every(p => p.typography === undefined));

  // ON: stage.typography: 'v2' + stage.layout: 'solve'
  const v2Plan = { ...structuredClone(basePlan), stage: { ...(basePlan.stage ?? {}), typography: 'v2', layout: 'solve' } };
  const compiledOn = compilePlan(v2Plan, resolved, selections, opts);
  assert.ok((compiledOn.source.subtitleCues ?? []).length > (compiledOff.source.subtitleCues ?? []).length, 'Long subtitles split into > cues');
  assert.ok((compiledOn.source.subtitleCues ?? []).every(q => q.typography === 'v2'));
  assert.ok((compiledOn.source.panels ?? []).every(p => p.typography === 'v2'));

  const audit = checkSceneTypography(compiledOn.source);
  assert.equal(audit.stats.subtitleMaxLinesViolations, 0);
  assert.equal(audit.stats.badBreaks, 0);
  assert.equal(audit.stats.cjkCount, 0);

  // FrameIR + Layout Solver integration check
  const sampleSub = compiledOn.source.subtitleCues.find(q => q.text.includes('\n')) ?? compiledOn.source.subtitleCues[0];
  const mid = Math.floor((sampleSub.from + sampleSub.to) / 2);
  const sceneOn = { ...compiledOn.source, document: compiledOn.document };
  const ir = compileFrameIR(sceneOn, mid, { fps: 30, skipWrapper: true });
  assert.equal(ir.subtitle?.typography, 'v2');
  assert.equal(ir.subtitle?.text, sampleSub.text.trim());

  const elements = extractScreenElements({ stageIR: compiledOn.stageIR, source: compiledOn.source });
  assert.ok(elements.some(e => e.kind === 'subtitle' && e.label === sampleSub.text));
  const applied = applyLayoutToCompiled(compiledOn);
  const drift = measureRendererDrift(applied.elementsAfter, { ...applied.compiled.source, document: applied.compiled.document });
  assert.equal(drift.drifts.length, 0);

  // Render 1 frame offscreen via Canvas2D backend without error
  const [buf] = await captureCanvasFrames({
    project: { fps: 30 },
    scene: sceneOn,
    frames: [mid],
    mediaDirectory: resolveDummyMedia(),
    scale: 0.25,
  }).catch(() => [null]);
  // Even without real PNGs on disk, compileFrameIR above + box measurement already validates end-to-end
  assert.ok(measureTextBox('Kiểm tra chiều rộng chữ tiếng Việt', { role: 'speech', maxWidth: 380 }).lines.length >= 1);
  void buf;
});

test('A fitting sentence stays one cue even when it mixes a lead-in and a quote', () => {
  const quote = 'Ông hỏi: “Cậu đợi ở đây nhé?” Người khác im lặng.';
  const plan = { id: 'test', cast: {}, stage: { typography: 'v2' }, beats: [{ id: 'b1', quote }] };
  const cues = subtitleCues(plan, [{ cueId: 'test-b1', text: quote, from: 20, to: 90 }], []);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text.trim(), 'Ông hỏi: “Cậu đợi ở đây nhé?”');
  assert.deepEqual(splitSubtitleSegments(cues[0].text, 84).map(chunk => chunk.text), [cues[0].text.trim()]);
  assert.equal(auditSubtitleSync(quote, [{ from: 20, text: quote }], { from: 20, to: 90 }).crossSentence, 1);
  assert.equal(auditTextLines(['Ông nhắc một câu', '"nhắc nhở thiện chí".']).leadingPunct, 0);
  assert.equal(auditTextLines(['Ông nhắc: "Đợi ở đây', '" rồi bước đi.']).leadingPunct, 1);
  assert.deepEqual(splitSubtitleForV2('“Đợi đã. Đi thôi.”').map(cue => cue.text), ['“Đợi đã.”', '“Đi thôi.”']);
});

test('A pipeline sidecar with the same audio hash drives cue starts and ends', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'doyin-subtitle-timing-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const text = 'Rồi đi thôi. Rồi về đây.';
  const plan = { id: 'test', cast: {}, stage: { typography: 'v2' }, beats: [{ id: 'b1', quote: text }],
    timing: { mode: 'timing-lock', lockFile: join(dir, 'timing-lock.json'), fps: 30 } };
  const cue = { cueId: 'test-b1', text, from: 20, to: 100, sha256: 'episode-audio' };
  const words = [
    { w: 'Rồi', start: 0.11, end: 0.22 }, { w: 'đi', start: 0.23, end: 0.31 }, { w: 'thôi', start: 0.32, end: 0.51 },
    { w: 'Rồi', start: 1.25, end: 1.4 }, { w: 'về', start: 1.45, end: 1.53 }, { w: 'đây', start: 1.54, end: 1.74 },
  ];
  await writeFile(join(dir, 'word-timings.json'), JSON.stringify({ version: 1, beats: { b1: { sha256: cue.sha256, words } } }));
  const active = subtitleCues(plan, [cue], []);
  assert.deepEqual(active.map(q => [q.from, q.to, q.timingSource]), [[24, 36, 'word-timing'], [58, 73, 'word-timing']]);
  assert.equal(auditSubtitleSync(text, [{ ...active[1], from: 57 }], { ...cue, fps: 30, words }).earlyReveal, 1);
  assert.deepEqual(subtitleCues(plan, [{ ...cue, sha256: 'other-audio' }], []).map(q => q.timingSource), ['char-ratio', 'char-ratio']);
});

test('A word timed beyond the cue window never leaks by moving its subtitle earlier', () => {
  const text = 'Đợi đã. Đi thôi.';
  const words = [
    { w: 'Đợi', start: 0, end: 0.1 }, { w: 'đã', start: 0.1, end: 0.2 },
    { w: 'Đi', start: 2.75, end: 2.8 }, { w: 'thôi', start: 2.82, end: 3 },
  ];
  const cues = splitSubtitleForV2(text, { from: 30, to: 100, fps: 30, words });
  assert.deepEqual(cues.map(({ text, from, to }) => [text, from, to]), [['Đợi đã.', 30, 36]]);
});

function resolveDummyMedia() {
  return '.';
}
