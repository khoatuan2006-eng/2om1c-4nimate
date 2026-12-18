import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { ttsProviders } from '../providers/index.mjs';
import { mediaRoot } from '../../../projects/src/data-paths.mjs';
import { atomicWriteBytes } from '../../../projects/src/storage/atomic-write.mjs';
const hash = (x) => createHash('sha256').update(x).digest('hex');

export function normalizeSpeed(speed = 1) {
  const v = Number(speed === undefined ? 1 : speed);
  if (!Number.isFinite(v) || v < 0.5 || v > 2.0)
    throw Error(`Tốc độ TTS (${speed}) phải nằm trong khoảng 0.5–2.0`);
  return Number(v.toFixed(3));
}

/** Existing voice dispatcher, measured audio, immutable publication and durable request receipts. */
export async function prepareNarration(text, { voiceId = 'voice.capcut.mai.v1', speed = 1 } = {}) {
  const normSpeed = normalizeSpeed(speed);
  const key = hash(JSON.stringify({ text, voiceId, speed: normSpeed })),
    folder = path.join(mediaRoot, 'narration-cache'),
    receiptPath = path.join(folder, key + '.json');
  await fs.mkdir(folder, { recursive: true });
  let saved;
  try {
    saved = JSON.parse(await fs.readFile(receiptPath, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  if (saved?.status === 'complete') {
    const bytes = await fs.readFile(path.join(mediaRoot, saved.publicPath));
    if (hash(bytes) !== saved.sha256) throw Error('Narration cache hash mismatch');
    return saved;
  }
  if (saved) throw Error('Prior narration request unresolved: ' + key);
  if (normSpeed !== 1) {
    // Reuse/prepare 1x audio once and apply pitch-preserving ffmpeg atempo so CapCut's fail-closed rate limit is never hit and 1x cache costs 0 extra TTS calls.
    const base = await prepareNarration(text, { voiceId, speed: 1 });
    const temp = path.join(folder, key + '.mp3');
    await fs.writeFile(
      receiptPath,
      JSON.stringify({ status: 'running', voiceId, speed: normSpeed, text, at: new Date().toISOString() }),
      { flag: 'wx' },
    );
    try {
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-v',
          'error',
          '-i',
          path.join(mediaRoot, base.publicPath),
          '-filter:a',
          `atempo=${normSpeed}`,
          '-codec:a',
          'libmp3lame',
          '-b:a',
          '192k',
          temp,
        ],
        { windowsHide: true, timeout: 30000 },
      );
      const bytes = await fs.readFile(temp),
        sha256 = hash(bytes),
        publicPath = 'audio/' + sha256 + '.mp3';
      const durationSec = Number(
        execFileSync(
          'ffprobe',
          [
            '-v',
            'error',
            '-show_entries',
            'format=duration',
            '-of',
            'default=noprint_wrappers=1:nokey=1',
            temp,
          ],
          { windowsHide: true, encoding: 'utf8', timeout: 20000 },
        ).trim(),
      );
      if (!(durationSec > 0)) throw Error('Invalid narration duration');
      await atomicWriteBytes(path.join(mediaRoot, publicPath), bytes);
      saved = {
        status: 'complete',
        text,
        voiceId,
        speed: normSpeed,
        publicPath,
        sha256,
        durationSec,
        sourceSha256: base.sha256,
        receipt: { ...(base.receipt ?? {}), atempo: normSpeed },
      };
      await fs.writeFile(receiptPath, JSON.stringify(saved, null, 2) + '\n');
      await fs.unlink(temp);
      return saved;
    } catch (e) {
      await fs.writeFile(
        receiptPath,
        JSON.stringify({
          status: 'uncertain',
          voiceId,
          speed: normSpeed,
          text,
          error: String(e.message).slice(0, 300),
        }),
      );
      throw e;
    }
  }
  const temp = path.join(folder, key + '.mp3');
  await fs.writeFile(
    receiptPath,
    JSON.stringify({ status: 'running', voiceId, speed: 1, text, at: new Date().toISOString() }),
    { flag: 'wx' },
  );
  try {
    const result = await (
        await ttsProviders()
      ).dispatchTtsGeneration({ text, voiceId, outputFile: temp, speed: 1, language: 'vi-VN' }),
      bytes = await fs.readFile(temp),
      sha256 = hash(bytes),
      publicPath = 'audio/' + sha256 + '.mp3';
    const durationSec = Number(
      execFileSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'format=duration',
          '-of',
          'default=noprint_wrappers=1:nokey=1',
          temp,
        ],
        { windowsHide: true, encoding: 'utf8', timeout: 20000 },
      ).trim(),
    );
    if (!(durationSec > 0)) throw Error('Invalid narration duration');
    await atomicWriteBytes(path.join(mediaRoot, publicPath), bytes);
    saved = {
      status: 'complete',
      text,
      voiceId,
      speed: 1,
      publicPath,
      sha256,
      durationSec,
      receipt: result.receipt,
    };
    await fs.writeFile(receiptPath, JSON.stringify(saved, null, 2) + '\n');
    await fs.unlink(temp);
    return saved;
  } catch (e) {
    await fs.writeFile(
      receiptPath,
      JSON.stringify({
        status: 'uncertain',
        voiceId,
        speed: 1,
        text,
        error: String(e.message).slice(0, 300),
      }),
    );
    throw e;
  }
}
