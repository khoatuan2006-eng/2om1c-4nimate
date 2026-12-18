import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { wordTimingsPath } from '../../../agent/src/pipeline/word-timing.mjs';

/** Read the optional pipeline sidecar next to the timing lock, never regenerating audio or alignment. */
export function readEpisodeSubtitleTimings(plan) {
  const lock = plan.timing?.lockFile;
  if (plan.timing?.mode !== 'timing-lock' || typeof lock !== 'string' || !lock) return null;
  const file = wordTimingsPath({ episodeDir: dirname(resolve(lock)) });
  try {
    const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (data.version !== 1 || !data.beats || typeof data.beats !== 'object' || Array.isArray(data.beats)) {
      throw new Error('cần version 1 và beats');
    }
    return data.beats;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`Word-timing phụ đề không hợp lệ tại "${file}" (${error.message})`, { cause: error });
  }
}

export function wordsForSubtitleCue(plan, cue, episodeTimings) {
  if (Array.isArray(cue.words) && cue.words.length) return cue.words;
  const prefix = `${plan.id}-`;
  if (!cue.sha256 || !cue.cueId?.startsWith(prefix)) return null;
  const entry = episodeTimings?.[cue.cueId.slice(prefix.length)];
  return entry?.sha256 === cue.sha256 && Array.isArray(entry.words) ? entry.words : null;
}
