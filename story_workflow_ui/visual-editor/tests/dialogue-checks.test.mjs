import test from 'node:test';
import assert from 'node:assert/strict';
import { dialogueChecks } from '../pipeline/dialogue-checks.mjs';

const beat = (quote, frames = 300) => ({ id: 'b1', quote, frames });
const item = (b, i, frames, speech) => ({ beat: b, cut: { index: i, frames, ...(speech ? { speech } : {}) }, label: `beat b1[${i}]` });

test('dialogue: a long sentence split over consecutive bubbles is fine; a cut-off or missing line is reported', () => {
  const b = beat('Cậu ấy nói: "Xin hãy giải phóng một chút chakra, ta sẽ nuốt lấy nó và mang về kiểm tra." Rồi im lặng.');
  const split = [item(b, 0, 150, { who: 'a', text: 'Xin hãy giải phóng một chút chakra, ta sẽ nuốt' }), item(b, 1, 150, { who: 'a', text: 'lấy nó và mang về kiểm tra.' })];
  assert.deepEqual(dialogueChecks(split).warnings, []);
  const cut = [item(b, 0, 300, { who: 'a', text: 'Xin hãy giải phóng một chút chakra, ta sẽ nuốt' })];
  assert.match(dialogueChecks(cut).warnings.join('\n'), /cắt mất vế sau.*thiếu "lấy nó/);

  const two = beat('"Jiraiya đâu rồi?" Tsunade hỏi. "Chắc ở suối nước nóng." Naruto đáp.');
  const missing = [item(two, 0, 300, { who: 'naruto', text: 'Chắc ở suối nước nóng.' })];
  assert.match(dialogueChecks(missing).warnings.join('\n'), /thiếu bong bóng cho 1 câu thoại: "Jiraiya đâu rồi\?"/);
  const both = [item(two, 0, 150, { who: 't', text: 'Jiraiya đâu rồi?' }), item(two, 1, 150, { who: 'n', text: 'Chắc ở suối nước nóng.' })];
  assert.deepEqual(dialogueChecks(both).warnings, []);
});

test('dialogue: invented words, maxChars truncation and a bubble that leaves before the line is read', () => {
  const b = beat('"Về làng với cháu đi, bà Tsunade!" Naruto nói.', 150);
  assert.match(dialogueChecks([item(b, 0, 150, { who: 'n', text: 'Đi về thôi bà ơi!' })]).warnings[0], /không khớp nguyên văn/);
  assert.match(dialogueChecks([item(b, 0, 150, { who: 'n', text: 'Về làng với cháu đi, bà Tsunade!', maxChars: 10 })]).warnings.join('\n'), /maxChars 10/);
  const short = [item(b, 0, 20, { who: 'n', text: 'Về làng với cháu đi, bà Tsunade!' }), item(b, 1, 130)];
  assert.match(dialogueChecks(short).warnings.join('\n'), /tắt trước khi đọc xong/);
  assert.deepEqual(dialogueChecks([item(b, 0, 150, { who: 'n', fromQuote: true })]).warnings, []);
  assert.deepEqual(dialogueChecks([item(beat('Lời dẫn không có ngoặc.'), 0, 90)]).warnings, [], 'narration without bubbles is not checked');
});
