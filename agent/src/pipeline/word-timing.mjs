import { editorRoot } from '../../../workspace-paths.mjs';
// Word-level audio sync (Bước 2 ②). Optional and local-only:
//   1. `--align` runs scripts/align-words.py (faster-whisper, local_files_only: it never downloads a model) on each
//      beat's narration file and writes scenes-independent word-timings.json next to timing-lock.json.
//   2. Directions may anchor on a spoken word instead of guessing a ratio:
//        beat:  "cutAtWords": ["chakra"]                    → cut ratios so cut 2 starts on that word
//        cut:   faceSteps[i].atWord / eyeCut.atWord         → atRatio inside the cut
//        cut:   impact / impactFrame / cameraShake / signatureFx / sfxText .atWord → frame offset inside the cut
//      `resolveWordAnchors` rewrites them before compose. Without word timings the anchors stay unresolved and the
//      guard reports them (never a silent guess).
//   node visual-editor/pipeline/word-timing.mjs --series=<s> --episode=<e> --align [--model=small] [--python=python]
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { episodePaths, fail, readJson, runCli, writeJson } from './common.mjs';
import { expandBeatCuts } from '../../../studio/src/scene-compiler/beats.mjs';

import { wordTimingsPath } from '../../../projects/src/episode-paths.mjs';
export { wordTimingsPath };
const norm = (w) =>
  String(w ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

/** First word index matching `word` (a single word or a short phrase) at or after `from`. */
export function findWord(words, word, from = 0) {
  const parts = String(word).split(/\s+/).map(norm).filter(Boolean);
  for (let i = from; i <= words.length - parts.length; i++)
    if (parts.every((p, k) => norm(words[i + k].w) === p)) return i;
  return -1;
}

/**
 * @param direction director JSON (recipes already expanded)
 * @param wordTimings {beats: {b1: {words: [{w, start, end}] (seconds from the beat audio start)}}}
 * @param timingLock  {fps, beats: {b1: {frames}}}
 * @returns {direction, resolved: string[], unresolved: string[]}
 */
export function resolveWordAnchors(direction, wordTimings, timingLock) {
  const doc = structuredClone(direction),
    resolved = [],
    unresolved = [];
  const fps = timingLock?.fps ?? 30;
  for (const beat of doc.beats ?? []) {
    const words = wordTimings?.beats?.[beat.ref]?.words ?? null;
    const beatFrames = timingLock?.beats?.[beat.ref]?.frames ?? null;
    const where = `beat ${beat.ref}`;
    const wordFrame = (word, from = 0) => {
      const i = words ? findWord(words, word, from) : -1;
      return i < 0 ? null : Math.round(words[i].start * fps);
    };
    // cut boundaries on spoken words
    if (Array.isArray(beat.cutAtWords) && beat.cuts?.length === beat.cutAtWords.length + 1) {
      const marks = beat.cutAtWords.map((w) => wordFrame(w));
      if (
        beatFrames &&
        marks.every((m, i) => m !== null && m > 0 && m < beatFrames && (i === 0 || m > marks[i - 1]))
      ) {
        const edges = [0, ...marks, beatFrames];
        beat.cuts.forEach((c, i) => {
          c.ratio = +((edges[i + 1] - edges[i]) / beatFrames).toFixed(4);
        });
        resolved.push(`${where}: cắt tại ${beat.cutAtWords.join(', ')}`);
      } else
        unresolved.push(
          `${where}: cutAtWords ${JSON.stringify(beat.cutAtWords)} không khớp lời đọc (thiếu word-timings hoặc từ không có)`,
        );
      delete beat.cutAtWords;
    } else if (beat.cutAtWords) {
      unresolved.push(`${where}: cutAtWords cần đúng số cut − 1 mốc`);
      delete beat.cutAtWords;
    }
    // anchors inside cuts
    const cuts = Array.isArray(beat.cuts) && beat.cuts.length ? beat.cuts : [beat];
    const expanded = beatFrames ? expandBeatCuts({ ...beat, frames: beatFrames }) : null;
    const weights = cuts.map((c) => (Number.isFinite(c.ratio) && c.ratio > 0 ? c.ratio : 1));
    const sum = weights.reduce((s, w) => s + w, 0);
    let acc = 0,
      cursor = 0;
    cuts.forEach((cut, ci) => {
      const from = expanded ? cursor : beatFrames ? Math.round((acc / sum) * beatFrames) : null;
      const span = expanded ? expanded[ci].frames : null;
      acc += weights[ci];
      const to = expanded ? (cursor += span) : beatFrames ? Math.round((acc / sum) * beatFrames) : null;
      const label = `${where}[${ci + 1}]`;
      const inCut = (word) => {
        const f = wordFrame(word);
        return f === null || from === null ? null : f - from;
      };
      const toRatio = (obj, key = 'atWord') => {
        const off = inCut(obj[key]);
        if (off !== null && off >= 0 && off <= to - from) {
          obj.atRatio = +(off / Math.max(1, to - from)).toFixed(3);
          resolved.push(`${label}: "${obj[key]}" → atRatio ${obj.atRatio}`);
        } else unresolved.push(`${label}: atWord "${obj[key]}" không rơi vào cut này`);
        delete obj[key];
      };
      for (const step of cut.faceSteps ?? []) if (step?.atWord) toRatio(step);
      for (const a of cut.actors ?? []) for (const step of a.faceSteps ?? []) if (step?.atWord) toRatio(step);
      if (cut.eyeCut?.atWord) toRatio(cut.eyeCut);
      for (const key of ['impact', 'impactFrame', 'cameraShake', 'signatureFx', 'sfxText']) {
        const fx = cut[key];
        if (!fx || typeof fx !== 'object' || !fx.atWord) continue;
        const off = inCut(fx.atWord),
          field = key === 'sfxText' ? 'start' : 'at';
        if (off !== null && off >= 0 && off <= to - from) {
          fx[field] = off;
          resolved.push(`${label}: ${key} "${fx.atWord}" → ${field} ${off}f`);
        } else unresolved.push(`${label}: ${key}.atWord "${fx.atWord}" không rơi vào cut này`);
        delete fx.atWord;
      }
    });
  }
  return { direction: doc, resolved, unresolved };
}

/** Run the local aligner for one audio file. Returns [{w, start, end}] or throws with the reason. */
export function alignAudio(
  audioFile,
  text,
  { python = 'python', model = 'small', language = 'vi', run = spawnSync } = {},
) {
  const script = resolve(editorRoot, 'scripts/align-words.py');
  const res = run(python, [script, '--audio', audioFile, '--model', model, '--language', language], {
    input: text,
    encoding: 'utf8',
    timeout: 600_000,
  });
  if (res.status !== 0)
    throw Error(
      String(res.stderr || res.stdout || 'align-words failed')
        .trim()
        .slice(0, 400),
    );
  return JSON.parse(res.stdout).words;
}

import { sceneInputs, selectScene } from './scene-scope.mjs';

export async function main({ flags }, { log = console.log, align = alignAudio } = {}) {
  const paths = episodePaths({
    series: flags.series,
    episode: flags.episode,
    root: flags.root ? resolve(flags.root) : undefined,
  });
  if (!flags.align) fail('Dùng --align để tạo word-timings.json');
  const scene = selectScene(paths, readJson(paths.storyBeats), flags.scene);
  const lock = readJson(sceneInputs(paths, scene.id).timingLock) ?? fail('Chưa có timing-lock.json');
  const { mediaRoot } = await import('../../../projects/src/data-paths.mjs');
  const out = readJson(wordTimingsPath(paths), { version: 1, model: flags.model ?? 'small', beats: {} });
  let done = 0;
  for (const [ref, b] of Object.entries(lock.beats ?? {})) {
    if (b.scene !== scene.id) continue;
    const audio = b.audio ?? b;
    if (out.beats[ref]?.sha256 === audio.sha256 && !flags.force) continue;
    const file = audio.publicPath ? resolve(mediaRoot, audio.publicPath) : null;
    if (!file || !existsSync(file)) {
      log(`⚠ ${ref}: không có file âm thanh`);
      continue;
    }
    const words = align(file, scene.beats.find((beat) => beat.id === ref)?.quote ?? b.quote ?? '', {
      python: flags.python,
      model: flags.model,
    });
    out.beats[ref] = { sha256: audio.sha256, words };
    done++;
  }
  writeJson(wordTimingsPath(paths), out);
  log(`✓ word-timings: ${done} beat mới → ${wordTimingsPath(paths)}`);
  return out;
}

if (import.meta.main) await runCli((args) => main(args));
