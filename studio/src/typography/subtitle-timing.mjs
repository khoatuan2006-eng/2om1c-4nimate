const parts = text => String(text ?? '').normalize('NFC').trim().split(/\s+/).filter(Boolean);
const normalize = word => word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const lexicalParts = text => parts(text).map(raw => ({ raw, word: normalize(raw) })).filter(part => part.word);
export const subtitleWords = text => lexicalParts(text).map(part => part.word);

function transcriptionWords(words) {
  return (Array.isArray(words) ? words : []).flatMap(mark => {
    if (!Number.isFinite(mark?.start) || mark.start < 0) return [];
    return subtitleWords(mark.w ?? mark.word).map((word, i) => ({
      word, start: i === 0 ? mark.start : mark.end, end: mark.end,
    })).filter(part => Number.isFinite(part.start) && part.start >= mark.start);
  });
}

// Match ordered words across the whole beat. A missing or extra ASR word must
// not cause a repeated phrase to borrow the timing of a different sentence.
function matchWords(source, spoken) {
  const dp = Array.from({ length: source.length + 1 }, () => new Uint32Array(spoken.length + 1));
  const score = (i, j) => {
    if (source[i].word !== spoken[j].word) return 0;
    const prior = i > 0 && j > 0 && source[i - 1].word === spoken[j - 1].word;
    const next = i + 1 < source.length && j + 1 < spoken.length && source[i + 1].word === spoken[j + 1].word;
    return 4 + Number(prior) + Number(next);
  };
  for (let i = source.length - 1; i >= 0; i--) for (let j = spoken.length - 1; j >= 0; j--) {
    const weight = score(i, j);
    dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1], weight ? weight + dp[i + 1][j + 1] : 0);
  }
  const matched = Array(source.length).fill(null);
  for (let i = 0, j = 0; i < source.length && j < spoken.length;) {
    const weight = score(i, j);
    if (weight && weight + dp[i + 1][j + 1] === dp[i][j]) matched[i++] = spoken[j++];
    else if (dp[i + 1][j] > dp[i][j + 1]) i++;
    else j++;
  }
  return matched;
}

export function subtitleTimeline(text, { from, to, fps, words }) {
  const source = lexicalParts(text);
  const spoken = transcriptionWords(words);
  const matched = spoken.length ? matchWords(source, spoken) : [];
  const hasTiming = matched.some(Boolean);
  const chars = source.map(part => Array.from(part.raw).length + 1);
  const totalChars = chars.reduce((sum, count) => sum + count, 0);
  const frame = sec => from + Math.ceil(sec * fps);
  let prefix = 0;
  return source.map((_, i) => {
    const estimated = from + Math.ceil((to - from) * prefix / totalChars);
    prefix += chars[i];
    const mark = matched[i];
    if (mark) return {
      from: frame(mark.start),
      to: Number.isFinite(mark.end) && mark.end >= mark.start ? frame(mark.end) : null,
      timingSource: 'word-timing',
    };
    if (hasTiming) {
      const next = matched.slice(i + 1).find(Boolean);
      // If the ASR missed this word, wait for the next observed word or the beat end.
      return { from: next ? frame(next.start) : to, to: null, timingSource: 'word-timing-bound' };
    }
    return { from: estimated, to: null, timingSource: 'char-ratio' };
  });
}

export function placeSubtitleSegments(segments, timeline, to) {
  let wordIndex = 0, nextFrame = -Infinity;
  const timed = [];
  for (const segment of segments) {
    const count = subtitleWords(segment.text).length;
    const first = timeline[wordIndex], last = timeline[wordIndex + count - 1];
    wordIndex += count;
    if (!count || !first) continue;
    const from = Math.max(nextFrame, first.from);
    if (from >= to) continue;
    timed.push({ ...segment, from, spokenTo: last?.to, timingSource: first.timingSource });
    nextFrame = from + 1;
  }
  return timed.map(({ spokenTo, ...segment }, i) => ({
    ...segment,
    to: Math.min(timed[i + 1]?.from ?? to, spokenTo === null || spokenTo === undefined ? to : Math.max(segment.from + 1, spokenTo)),
  }));
}
