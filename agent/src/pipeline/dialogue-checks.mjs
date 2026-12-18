// Dialogue fidelity checks on the composed plan (Chặng 2): things the vision reviewer reported from frames
// (a line cut short, a line missing) are measurable from the plan before anything is applied.
//   [E4] a beat with bubbles must give every quoted sentence its own bubble (no missing line)
//   [E4] bubble text must be the story's words (no invented or reworded line) and not cut short
//   [E4] maxChars shorter than the line truncates it on screen
//   [E4] a bubble must stay on screen while the voice reads its sentence (≥ 70% of the spoken share of the beat)
import { quotedLines } from './shot-recipes.mjs';

export const MIN_ON_SCREEN_SHARE = 0.7;
const norm = s => String(s ?? '').normalize('NFC').toLowerCase().replace(/[“”"「」『』…!?.,;:—–\-]/g, ' ').replace(/\s+/g, ' ').trim();

/** flat: [{beat, cut, label}] with cut.frames (guardScene's expansion). */
export function dialogueChecks(flat, { fps = 30 } = {}) {
  const warnings = [];
  const byBeat = new Map();
  for (const item of flat) { if (!byBeat.has(item.beat.id)) byBeat.set(item.beat.id, []); byBeat.get(item.beat.id).push(item); }
  for (const [ref, items] of byBeat) {
    const lines = quotedLines(items[0].beat.quote);
    const speeches = items.filter(i => i.cut.speech && typeof i.cut.speech === 'object');
    if (!lines.length || !speeches.length) continue;
    const covered = new Set();
    const allLines = norm(lines.join(' '));
    const bubbleTexts = [];
    for (const { cut, label } of speeches) {
      const sp = cut.speech;
      const texts = sp.fromQuote ? lines : [sp.text, ...(sp.chunks ?? []).map(c => (typeof c === 'string' ? c : c?.text))].filter(Boolean);
      const shown = texts.join(' ');
      if (sp.fromQuote) lines.forEach((_, i) => covered.add(i));
      else {
        bubbleTexts.push(shown);
        if (!allLines.includes(norm(shown))) warnings.push(`${label}: [E4] bong bóng "${shown.slice(0, 40)}" không khớp nguyên văn lời truyện — chép đúng câu trong ngoặc`);
      }
      const longest = Math.max(...texts.map(t => String(t).length));
      if (sp.maxChars && longest > sp.maxChars) warnings.push(`${label}: [E4] maxChars ${sp.maxChars} < ${longest} ký tự — câu bị cắt trên màn hình`);
      // the voice reads the whole beat quote over the beat: a bubble that leaves before its words are spoken cuts them off
      const sec = (cut.frames ?? 0) / fps, beatSec = (items[0].beat.frames ?? 0) / fps, quoteLen = String(items[0].beat.quote ?? '').length || 1;
      const spoken = beatSec * Math.min(1, shown.length / quoteLen);
      if (sec > 0 && spoken > 0 && sec < spoken * MIN_ON_SCREEN_SHARE) warnings.push(`${label}: [E4] bong bóng hiện ${sec.toFixed(1)}s nhưng câu được đọc ~${spoken.toFixed(1)}s — bong bóng tắt trước khi đọc xong, tăng ratio cut này hoặc chia câu theo cut`);
    }
    // bubbles of one beat read in order may split a long sentence across cuts
    const joined = norm(bubbleTexts.join(' '));
    lines.forEach((l, i) => {
      if (covered.has(i)) return;
      const nl = norm(l);
      if (joined.includes(nl)) { covered.add(i); return; }
      const words = nl.split(' ');
      let k = words.length - 1;
      while (k > 0 && !joined.includes(words.slice(0, k).join(' '))) k--;
      if (k >= Math.max(3, words.length * 0.4)) { covered.add(i); warnings.push(`beat ${ref}: [E4] bong bóng cắt mất vế sau của câu "${l.slice(0, 50)}…" (thiếu "${words.slice(k).join(' ').slice(0, 40)}") — đưa đủ câu`); }
    });
    const missing = lines.filter((_, i) => !covered.has(i));
    if (missing.length) warnings.push(`beat ${ref}: [E4] thiếu bong bóng cho ${missing.length} câu thoại: ${missing.map(l => `"${l.slice(0, 40)}"`).join(', ')} — mỗi câu trong ngoặc một bong bóng`);
  }
  return { errors: [], warnings };
}
