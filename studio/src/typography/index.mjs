// P3.5 Typography Engine: single source of truth for fonts, resolution-scaled sizes, line-heights,
// width measurement, Vietnamese line-breaking, multi-segment subtitle splitting, and CJK detection.
// Pure & browser-safe (zero node:* imports) so compiler, layout solver, Canvas2D, and Remotion share it.

import { placeSubtitleSegments, subtitleTimeline, subtitleWords } from './subtitle-timing.mjs';

export const BASE_HEIGHT = 1080;

export const TYPOGRAPHY_FONTS = Object.freeze({
  ui: '"Segoe UI", Arial, sans-serif',
  display: '"System Vietnamese", "Segoe UI", Arial, sans-serif',
  sfx: 'Impact, "Arial Black", "Segoe UI", sans-serif',
  serif: 'Cambria, "Constantia", "Times New Roman", serif',
  soft: '"Doyin Potta One", "Segoe UI Black", Arial, sans-serif',
});

export const TYPOGRAPHY_PRESETS = Object.freeze({
  subtitle: Object.freeze({
    fontFamily: TYPOGRAPHY_FONTS.ui,
    fontSize: 42,
    fontWeight: 700,
    italic: false,
    lineHeight: 1.28,
    padX: 18,
    padY: 10,
    maxWidth: 1684,
    maxLines: 2,
  }),
  speech: Object.freeze({
    fontFamily: TYPOGRAPHY_FONTS.ui,
    fontSize: 36,
    fontWeight: 700,
    italic: false,
    lineHeight: 1.34,
    padX: 28,
    padY: 20,
  }),
  speechShout: Object.freeze({
    fontFamily: TYPOGRAPHY_FONTS.ui,
    fontSize: 38,
    fontWeight: 800,
    italic: false,
    lineHeight: 1.34,
    padX: 32,
    padY: 22,
  }),
  speechThought: Object.freeze({
    fontFamily: TYPOGRAPHY_FONTS.ui,
    fontSize: 36,
    fontWeight: 700,
    italic: false,
    lineHeight: 1.34,
    padX: 36,
    padY: 24,
  }),
  speechWhisper: Object.freeze({
    fontFamily: TYPOGRAPHY_FONTS.ui,
    fontSize: 34,
    fontWeight: 600,
    italic: true,
    lineHeight: 1.34,
    padX: 28,
    padY: 20,
  }),
  comic: Object.freeze({
    fontFamily: TYPOGRAPHY_FONTS.ui,
    fontSize: 38,
    fontWeight: 500,
    italic: false,
    lineHeight: 1.34,
    padX: 36,
    padY: 28,
  }),
  system: Object.freeze({
    fontFamily: TYPOGRAPHY_FONTS.ui,
    fontSize: 38,
    fontWeight: 500,
    italic: false,
    lineHeight: 1.45,
    padX: 34,
    padY: 28,
  }),
  popText: Object.freeze({
    fontFamily: TYPOGRAPHY_FONTS.display,
    fontSize: 78,
    fontWeight: 900,
    italic: false,
    lineHeight: 1.08,
    subFontSize: 36,
    subFontWeight: 800,
    padX: 0,
    padY: 0,
  }),
  sfxText: Object.freeze({
    fontFamily: TYPOGRAPHY_FONTS.sfx,
    fontSize: 84,
    fontWeight: 900,
    italic: true,
    lineHeight: 1.05,
    padX: 0,
    padY: 0,
  }),
  titleCard: Object.freeze({
    fontFamily: TYPOGRAPHY_FONTS.ui,
    fontSize: 84,
    fontWeight: 900,
    italic: false,
    lineHeight: 1.12,
    padX: 34,
    padY: 14,
  }),
});

export function scaleFontSize(px, height = BASE_HEIGHT) {
  const h = Number.isFinite(height) && height > 0 ? height : BASE_HEIGHT;
  return Math.round(px * (h / BASE_HEIGHT) * 100) / 100;
}

export function panelTypographyRole(style = 'speech', variant = 'normal') {
  if (style === 'comic') return 'comic';
  if (style === 'system') return 'system';
  if (variant === 'shout') return 'speechShout';
  if (variant === 'thought') return 'speechThought';
  if (variant === 'whisper') return 'speechWhisper';
  return 'speech';
}

export function getTypographyPreset(role = 'speech', height = BASE_HEIGHT) {
  const base = TYPOGRAPHY_PRESETS[role] ?? TYPOGRAPHY_PRESETS.speech;
  const k = (Number.isFinite(height) && height > 0 ? height : BASE_HEIGHT) / BASE_HEIGHT;
  const fontSize = scaleFontSize(base.fontSize, height);
  const lineHeightPx = Math.round(fontSize * base.lineHeight * 100) / 100;
  const padX = Math.round((base.padX ?? 0) * k * 100) / 100;
  const padY = Math.round((base.padY ?? 0) * k * 100) / 100;
  const cssFont = `${base.italic ? 'italic ' : ''}${base.fontWeight} ${fontSize}px ${base.fontFamily}`;
  return {
    role,
    ...base,
    fontSize,
    lineHeightPx,
    padX,
    padY,
    ...(base.maxWidth ? { maxWidth: Math.round(base.maxWidth * k) } : {}),
    ...(base.subFontSize ? { subFontSize: scaleFontSize(base.subFontSize, height) } : {}),
    cssFont,
  };
}

// ---------------------------------------------------------------------------
// Width measurement (Canvas2D ctx when available, calibrated model in pure JS)
// ---------------------------------------------------------------------------

const NARROW_LOWER = new Set('iljtfri\'|!.,:;'.split(''));
const WIDE_LOWER = new Set('mw'.split(''));
const WIDE_UPPER = new Set('MWOQGD'.split(''));
const NARROW_UPPER = new Set('IJ'.split(''));
const TIGHT_PUNCT = new Set('.,:;\'!|()[]{}'.split(''));
const WIDE_PUNCT = new Set(['—', '–', '…', '%', '@', '&']);

function charWidthRatio(ch) {
  if (ch === ' ') return 0.28;
  if (TIGHT_PUNCT.has(ch)) return 0.27;
  if (WIDE_PUNCT.has(ch)) return 0.85;
  if (ch === '-' || ch === '"' || ch === '“' || ch === '”') return 0.40;
  // Strip combining marks after NFD to get base glyph width without detaching diacritics in output
  const base = ch.normalize('NFD').replace(/\p{M}+/gu, '').normalize('NFC');
  const b = base[0] ?? ch;
  if (/\d/.test(b)) return 0.56;
  const lower = b.toLowerCase();
  if (b !== lower) {
    if (NARROW_UPPER.has(b)) return 0.36;
    if (WIDE_UPPER.has(b)) return 0.80;
    return 0.66;
  }
  if (NARROW_LOWER.has(lower)) return 0.32;
  if (WIDE_LOWER.has(lower)) return 0.82;
  return 0.56;
}

/**
 * Measure single-line text width consistently across compiler, layout, Canvas2D, and Remotion.
 * Uses `opts.ctx.measureText` when a Canvas2D context is provided; falls back to calibrated font metrics.
 */
export function measureTextWidth(text, opts = {}) {
  const s = String(text ?? '').normalize('NFC');
  if (!s) return 0;
  const {
    ctx = null,
    fontSize = 36,
    fontWeight = 700,
    italic = false,
    fontFamily = TYPOGRAPHY_FONTS.ui,
    cssFont = null,
  } = opts;
  if (ctx && typeof ctx.measureText === 'function') {
    const targetFont = cssFont ?? `${italic ? 'italic ' : ''}${fontWeight} ${fontSize}px ${fontFamily}`;
    if (ctx.font !== targetFont) ctx.font = targetFont;
    return ctx.measureText(s).width;
  }
  const weightFactor = fontWeight >= 900 ? 1.11 : fontWeight >= 800 ? 1.08 : fontWeight >= 700 ? 1.05 : 0.99;
  const familyFactor = String(fontFamily).includes('Impact') ? 0.88 : 1.0;
  let units = 0;
  for (const ch of s) {
    units += charWidthRatio(ch);
  }
  return Math.round(units * fontSize * weightFactor * familyFactor * 100) / 100;
}

// ---------------------------------------------------------------------------
// Vietnamese line-breaking rules
// ---------------------------------------------------------------------------

const CJK_REGEX = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/gu;
const COMBINING_START = /^\p{M}/u;
const PURE_CLOSING_PUNCT = /^[,.!?;:…)\]}"”»]+$|^\.{2,}$/;
const PURE_OPENING_PUNCT = /^[([{"“«]+$/;
const LEADING_CLOSING_PUNCT = /^[,.!?;:…)\]"”»]/;
const TAIL_NUMBER_RE = /(?:^|[\s("“[])(\d[\d.,]*)$/;
const HEAD_NUMBER_RE = /^(\d[\d.,]*)(?:[,.!?;:…)\]"”»]|$)/;

export const VIETNAMESE_UNITS = new Set([
  'kiếp', 'năm', 'tháng', 'tuần', 'ngày', 'đêm', 'giờ', 'tiếng', 'phút', 'giây',
  'lần', 'lượt', 'hiệp', 'phát', 'nhát', 'chiêu', 'thức', 'đòn', 'cú', 'trận',
  'người', 'tên', 'gã', 'kẻ', 'đứa', 'thằng', 'con', 'cái', 'chiếc', 'bộ',
  'thanh', 'cây', 'ngọn', 'giọt', 'sợi', 'viên', 'hạt', 'mảnh', 'tấm', 'bức', 'tờ',
  'quyển', 'cuốn', 'trang', 'chữ', 'lời', 'câu', 'dòng', 'bước', 'tầng', 'cấp', 'bậc',
  'vạn', 'triệu', 'tỷ', 'tỉ', 'nghìn', 'ngàn', 'trăm', 'chục', 'tá', 'đôi', 'cặp',
  'tuổi', 'mạng', 'đồng', 'lượng', 'xu', 'yên', 'tệ', 'đô', 'vàng', 'bạc',
  'mét', 'm', 'km', 'cm', 'mm', 'kg', 'g', 'lít', 'px', 'fps', '%', 'độ',
  'tập', 'chương', 'hồi', 'màn', 'cảnh', 'số', 'hạng',
]);

export const NUMBER_PREFIXES = new Set([
  'tập', 'chương', 'hồi', 'cấp', 'tầng', 'số', 'bước', 'phần', 'mục', 'lần', 'hạng', 'top',
]);

const CLOSING_PUNCT_TAIL_RE = /[,.!?;:…)\]}"”»]$/;
const stripPunctNorm = w => String(w ?? '').normalize('NFC').replace(/^[([{"“«]+|[,.!?;:…)\]}"”»]+$/g, '').toLowerCase();

function isStandaloneNumberToken(tok) {
  return /^[([{"“«]?\d[\d.,]*[,.!?;:…)\]}"”»]*$/.test(tok) && !CLOSING_PUNCT_TAIL_RE.test(tok);
}

/**
 * Group whitespace tokens into atomic Vietnamese tokens so:
 *  - Closing punctuation stays attached to previous token
 *  - Opening punctuation stays attached to next token
 *  - Number + unit (`1.750 kiếp`, `100 %`, `3 ngày`) or prefix + number (`Tập 1`) stay unbroken
 */
export function tokenizeVietnamese(paragraph) {
  const nfc = String(paragraph ?? '').normalize('NFC').trim();
  if (!nfc) return [];
  const raw = nfc.split(/\s+/).filter(Boolean);
  // Step 1: attach standalone opening punct forward & closing punct backward
  const glued = [];
  let pendingOpen = '';
  for (let i = 0; i < raw.length; i++) {
    let cur = raw[i];
    if (PURE_OPENING_PUNCT.test(cur)) {
      pendingOpen += cur;
      continue;
    }
    if (pendingOpen) {
      cur = pendingOpen + cur;
      pendingOpen = '';
    }
    if (PURE_CLOSING_PUNCT.test(cur) && glued.length) {
      glued[glued.length - 1] = `${glued[glued.length - 1]}${cur}`;
    } else {
      glued.push(cur);
    }
  }
  if (pendingOpen) {
    if (glued.length) glued[glued.length - 1] += pendingOpen;
    else glued.push(pendingOpen);
  }

  // Step 2: bind atomic number-unit & prefix-number pairs
  const atomic = [];
  for (let i = 0; i < glued.length; i++) {
    const cur = glued[i];
    const next = glued[i + 1];
    if (next) {
      const nextNorm = stripPunctNorm(next);
      const curNorm = stripPunctNorm(cur);
      const nextRawUnit = next === '%' ? '%' : nextNorm;
      if (isStandaloneNumberToken(cur) && VIETNAMESE_UNITS.has(nextRawUnit)) {
        atomic.push(`${cur} ${next}`);
        i++;
        continue;
      }
      if (NUMBER_PREFIXES.has(curNorm) && !CLOSING_PUNCT_TAIL_RE.test(cur) && /^\d[\d.,]*[,.!?;:…)\]}"”»]*$/.test(next)) {
        atomic.push(`${cur} ${next}`);
        i++;
        continue;
      }
    }
    atomic.push(cur);
  }
  return atomic;
}

const wordCount = line => String(line ?? '').trim().split(/\s+/).filter(Boolean).length;

/**
 * Wrap Vietnamese text within `maxWidth` respecting diacritics, number-unit integrity,
 * punctuation rules, and orphan last-line elimination.
 */
export function wrapVietnamese(text, maxWidth, opts = {}) {
  const nfc = String(text ?? '').normalize('NFC');
  if (!nfc.trim()) return [];
  const limitW = Math.max(40, Number(maxWidth) || 500);
  const measure = s => measureTextWidth(s, opts);
  const paragraphs = nfc.split('\n');
  const out = [];

  for (const para of paragraphs) {
    const tokens = tokenizeVietnamese(para);
    if (!tokens.length) {
      out.push('');
      continue;
    }

    // Track lines as arrays of atomic tokens so rebalancing never breaks atomic tokens
    const tokenLines = [[tokens[0]]];
    for (let i = 1; i < tokens.length; i++) {
      const lastLine = tokenLines[tokenLines.length - 1];
      const candidate = `${lastLine.join(' ')} ${tokens[i]}`;
      if (measure(candidate) <= limitW) {
        lastLine.push(tokens[i]);
      } else {
        tokenLines.push([tokens[i]]);
      }
    }

    // Orphan prevention & rebalancing on the last line
    if (tokenLines.length >= 2) {
      let guard = 0;
      while (guard++ < 4) {
        const lastIdx = tokenLines.length - 1;
        const lastTokens = tokenLines[lastIdx];
        const prevTokens = tokenLines[lastIdx - 1];
        const lastText = lastTokens.join(' ');
        const lastWords = wordCount(lastText);
        if (lastWords !== 1 || prevTokens.length < 2) break;

        // Moving last atomic token of prevTokens must not turn prevTokens into a 1-word orphan
        // unless there is an earlier line we can also pull from or prevTokens has >= 3 words
        const movedTok = prevTokens[prevTokens.length - 1];
        const newLastText = `${movedTok} ${lastText}`;
        if (measure(newLastText) > limitW) break;

        const remainingPrev = prevTokens.slice(0, -1);
        const remainingWords = wordCount(remainingPrev.join(' '));
        if (remainingWords === 1 && tokenLines.length === 2) {
          // Only pull if prevTokens had 2 tokens (so remaining stays 1 word) -> only helps if moved makes 2 words;
          // 1 word on line 1 + 2 words on line 2 is awkward, skip unless previous has >= 2 words left.
          break;
        }
        prevTokens.pop();
        lastTokens.unshift(movedTok);
        // Cascade once if prevTokens dropped to 1 word and there's a line before it
        if (tokenLines.length >= 3 && wordCount(prevTokens.join(' ')) === 1) {
          const prev2 = tokenLines[lastIdx - 2];
          if (prev2.length >= 2 && wordCount(prev2.slice(0, -1).join(' ')) >= 2) {
            const pull2 = prev2[prev2.length - 1];
            const candPrev = `${pull2} ${prevTokens.join(' ')}`;
            if (measure(candPrev) <= limitW) {
              prev2.pop();
              prevTokens.unshift(pull2);
            }
          }
        }
        break;
      }
    }

    for (const tl of tokenLines) out.push(tl.join(' '));
  }

  return out;
}

export function measureTextBox(text, { role = 'speech', maxWidth = 500, height = BASE_HEIGHT, ctx = null, lines: prewrappedLines = null } = {}) {
  const preset = getTypographyPreset(role, height);
  const contentMaxW = Math.max(40, maxWidth);
  const lines = Array.isArray(prewrappedLines) && prewrappedLines.length
    ? prewrappedLines
    : wrapVietnamese(text, contentMaxW, { ...preset, ctx });
  const lineWidths = lines.map(l => measureTextWidth(l, { ...preset, ctx }));
  const contentWidth = lineWidths.length ? Math.max(...lineWidths) : 0;
  const contentHeight = Math.max(1, lines.length) * preset.lineHeightPx;
  return {
    lines,
    width: Math.round(contentWidth + preset.padX * 2),
    height: Math.round(contentHeight + preset.padY * 2),
    contentWidth: Math.round(contentWidth),
    contentHeight: Math.round(contentHeight),
    lineHeightPx: preset.lineHeightPx,
    preset,
  };
}

// ---------------------------------------------------------------------------
// Structured CJK detection (rule E3) & typography quality audit
// ---------------------------------------------------------------------------

export function detectCjk(text, meta = {}) {
  const s = String(text ?? '').normalize('NFC');
  const matches = s.match(CJK_REGEX);
  if (!matches || !matches.length) return null;
  const chars = [...new Set(matches)];
  return {
    code: 'E3_CJK_TEXT',
    severity: 'error',
    chars,
    count: matches.length,
    sample: s.slice(0, 80),
    ...meta,
    message: `Phát hiện ${matches.length} ký tự CJK (${chars.slice(0, 6).join('')}) trong chữ hiển thị "${s.slice(0, 48)}"`,
  };
}

export function auditTextLines(lines, { maxLines = Infinity, originalText = '' } = {}) {
  const list = Array.isArray(lines) ? lines.map(l => String(l ?? '')) : [];
  const joined = list.join('\n');
  const cjk = detectCjk(joined);
  let detachedDiacritic = 0;
  let orphan = 0;
  let numberUnitBreak = 0;
  let leadingPunct = 0;
  let straightQuoteOpen = false;

  for (let i = 0; i < list.length; i++) {
    const cur = list[i].trim();
    if (COMBINING_START.test(cur)) detachedDiacritic++;
    if ((cur.match(/"/g)?.length ?? 0) % 2) straightQuoteOpen = !straightQuoteOpen;
    if (i < list.length - 1) {
      const next = list[i + 1].trim();
      if (LEADING_CLOSING_PUNCT.test(next) && (!next.startsWith('"') || straightQuoteOpen)) leadingPunct++;
      const mNum = TAIL_NUMBER_RE.exec(cur);
      const nextFirst = next.split(/\s+/)[0] ?? '';
      const nextUnit = nextFirst === '%' ? '%' : stripPunctNorm(nextFirst);
      if (mNum && VIETNAMESE_UNITS.has(nextUnit)) numberUnitBreak++;
      const curLastWord = stripPunctNorm(cur.split(/\s+/).at(-1) ?? '');
      if (NUMBER_PREFIXES.has(curLastWord) && HEAD_NUMBER_RE.test(nextFirst)) numberUnitBreak++;
    }
  }
  if (list.length >= 2) {
    const lastWords = wordCount(list[list.length - 1]);
    // Unavoidable single-word paragraph if previous line already has <= 2 words
    if (lastWords === 1 && wordCount(list[list.length - 2]) >= 3) orphan = 1;
  }
  const orig = String(originalText ?? '').trim();
  const addedEllipsis = Boolean(orig) && !/[…]$|\.\.\.$/.test(orig) && /[…]$|\.\.\.$/.test(joined.trim());
  const overMaxLines = list.length > maxLines ? 1 : 0;

  return {
    truncated: addedEllipsis || overMaxLines > 0 ? 1 : 0,
    overMaxLines,
    orphan,
    numberUnitBreak,
    leadingPunct,
    detachedDiacritic,
    cjkError: cjk,
  };
}

// ---------------------------------------------------------------------------
// Long subtitle splitting for stage.typography: "v2" (0 truncation "…")
// ---------------------------------------------------------------------------


const SUBTITLE_V2_WIDTH = 1280;
const DANGLING_VN = new Set([
  'của', 'trong', 'với', 'cho', 'từ', 'và', 'hay', 'để', 'về', 'mà', 'là',
  'đã', 'sẽ', 'đang', 'những', 'các', 'một', 'rất', 'bị', 'được', 'ở', 'như', 'khi', 'nếu', 'thì',
]);
const ABBREVIATIONS = /^(?:TS|ThS|PGS|GS|TP|v\.v)\.$/iu;

export function splitSubtitleSentences(text) {
  const tokens = tokenizeVietnamese(text);
  const sentences = [];
  let from = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tail = tokens[i].replace(/["”’»)\]}]+$/u, '');
    const next = tokens[i + 1];
    const terminal = /[.?!…]$/u.test(tail) && !ABBREVIATIONS.test(tail);
    const paused = /(?:\.{3}|…)$/.test(tail) && /^["“]?\p{Ll}/u.test(next ?? '');
    if (!next || (terminal && !paused)) {
      sentences.push(tokens.slice(from, i + 1).join(' '));
      from = i + 1;
    }
  }
  return sentences;
}

function splitLongSubtitleSentence(sentence, maxWidth, maxLines, opts) {
  const lines = wrapVietnamese(sentence, maxWidth, opts);
  const tokens = tokenizeVietnamese(sentence);
  if (lines.length <= maxLines || tokens.length <= 1) return [{ text: lines.join('\n'), lines }];
  const midpoint = sentence.length / 2;
  let prefix = 0;
  const choices = tokens.slice(0, -1).map((token, i) => {
    prefix += token.length + (i ? 1 : 0);
    const tail = token.replace(/["”’»)\]}]+$/u, '');
    const tier = /[;:—]$/u.test(tail) ? 0 : /(?:,|…|\.{3})$/u.test(tail) ? 1 : 2;
    const orphan = Math.min(i + 1, tokens.length - i - 1) === 1 ? 1 : 0;
    const conjunction = DANGLING_VN.has(stripPunctNorm(token.split(/\s+/).at(-1))) ? 24 : 0;
    return { i, tier, orphan, score: Math.abs(prefix - midpoint) + conjunction };
  });
  choices.sort((a, b) => a.orphan - b.orphan || a.tier - b.tier || a.score - b.score);
  const at = choices[0].i + 1;
  return [
    ...splitLongSubtitleSentence(tokens.slice(0, at).join(' '), maxWidth, maxLines, opts),
    ...splitLongSubtitleSentence(tokens.slice(at).join(' '), maxWidth, maxLines, opts),
  ];
}

// A quote can span several sentences or clauses. Repeat its delimiters on
// each displayed fragment while tracking only the punctuation in the input.
function balanceSubtitleQuotes(segments) {
  let closing = null;
  return segments.map(segment => {
    const opening = closing === '”' ? '“' : closing;
    for (const mark of segment.text.match(/["“”]/g) ?? []) {
      if (mark === '“') closing = '”';
      else if (mark === closing) closing = null;
      else if (mark === '"' && !closing) closing = '"';
    }
    if (!opening && !closing) return segment;
    const lines = segment.lines.slice();
    if (opening) lines[0] = opening + lines[0];
    if (closing) lines[lines.length - 1] += closing;
    return { text: lines.join('\n'), lines };
  });
}

/** One sentence per cue unless that sentence needs more than two readable lines. */
export function splitSubtitleForV2(text, opts = {}) {
  const { from = 0, to = 100, fps = 30, words = null, height = BASE_HEIGHT, ctx = null, maxLines = 2 } = opts;
  if (to <= from) return [];
  const preset = getTypographyPreset('subtitle', height);
  const maxWidth = opts.maxWidth ?? Math.round(SUBTITLE_V2_WIDTH * height / BASE_HEIGHT);
  const sentences = splitSubtitleSentences(text);
  const segments = sentences.flatMap(sentence => splitLongSubtitleSentence(
    sentence.replace(/…/g, '...'), maxWidth, maxLines, { ...preset, ctx },
  ));
  return placeSubtitleSegments(balanceSubtitleQuotes(segments), subtitleTimeline(text, { from, to, fps, words }), to);
}

/** Compare emitted cues to their positions in the original transcript and its timing. */
export function auditSubtitleSync(origText, v2Cues, { from = 0, to = 100, fps = 30, words = null } = {}) {
  const original = subtitleWords(origText);
  const timeline = subtitleTimeline(origText, { from, to, fps, words });
  const lastWords = [];
  let total = 0;
  for (const sentence of splitSubtitleSentences(origText)) {
    total += subtitleWords(sentence).length;
    if (total > 0) lastWords.push(total);
  }
  let crossSentence = 0, earlyReveal = 0, unmapped = 0, timedCues = 0, estimatedCues = 0, seen = 0, cursor = 0;
  for (const cue of v2Cues ?? []) {
    const current = subtitleWords(cue.text);
    let at = cursor;
    while (at <= original.length - current.length && !current.every((word, i) => original[at + i] === word)) at++;
    if (!current.length || at > original.length - current.length) {
      unmapped++;
      continue;
    }
    cursor = at + current.length;
    seen += current.length;
    if (lastWords.some(end => end > at && end < cursor)) crossSentence++;
    if (cue.from < timeline[at].from) earlyReveal++;
    if (timeline[at].timingSource === 'char-ratio') estimatedCues++;
    else timedCues++;
  }
  return { crossSentence, earlyReveal, unmapped, missingWords: original.length - seen, timedCues, estimatedCues };
}

/** Audit all display text of a compiled `source` (`subtitleCues`, `panels`, `effects`) and detect CJK errors. */
export function checkSceneTypography(source = {}) {
  const cjkErrors = [];
  let maxLinesViolations = 0;
  let orphans = 0;
  let badBreaks = 0;

  const subPreset = getTypographyPreset('subtitle');
  for (const q of source.subtitleCues ?? []) {
    const text = String(q.text ?? '');
    const cjk = detectCjk(text, { kind: 'subtitle', cueId: q.cueId });
    if (cjk) cjkErrors.push(cjk);
    const lines = text.includes('\n') ? text.split('\n') : wrapVietnamese(text, subPreset.maxWidth, subPreset);
    const a = auditTextLines(lines, { maxLines: 2, originalText: text });
    if (a.overMaxLines) maxLinesViolations++;
    orphans += a.orphan;
    badBreaks += a.numberUnitBreak + a.leadingPunct + a.detachedDiacritic;
  }

  for (const p of source.panels ?? []) {
    const style = p.style ?? 'system';
    const role = panelTypographyRole(style, p.variant ?? 'normal');
    const preset = getTypographyPreset(role);
    const text = String(p.text ?? '');
    const cjkT = detectCjk(p.title ?? '', { kind: 'panelTitle', id: p.id });
    const cjkB = detectCjk(text, { kind: 'panel', id: p.id });
    if (cjkT) cjkErrors.push(cjkT);
    if (cjkB) cjkErrors.push(cjkB);
    const maxW = Math.max(80, (p.width ?? 880) - preset.padX * 2);
    const lines = text.includes('\n') ? text.split('\n') : wrapVietnamese(text, maxW, preset);
    const a = auditTextLines(lines, { originalText: text });
    orphans += a.orphan;
    badBreaks += a.numberUnitBreak + a.leadingPunct + a.detachedDiacritic;
  }

  for (const e of source.effects ?? []) {
    for (const k of ['text', 'subtext', 'title', 'subtitle', 'label']) {
      if (!e[k]) continue;
      const err = detectCjk(e[k], { kind: e.kind, field: k, id: e.id });
      if (err) cjkErrors.push(err);
    }
  }

  return {
    cjkErrors,
    stats: {
      subtitleMaxLinesViolations: maxLinesViolations,
      orphans,
      badBreaks,
      cjkCount: cjkErrors.length,
    },
  };
}
