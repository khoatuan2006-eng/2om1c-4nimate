import { createHash, randomUUID } from 'node:crypto';
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  renameSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { motionRoot, publicRoot, probeAudioDuration, sha256 } from './audio-runtime.mjs';

import { VOICE_REGISTRY, getVoiceById, DEFAULT_VOICE_ID } from './voice-registry.service.mjs';
import { dispatchTtsGeneration } from './tts-providers.service.mjs';

const sanitizeFileName = (str) =>
  String(str || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .toLowerCase();
export const TTS_ADAPTER_VERSION = 'tts-adapter-v2';
export const TTS_PROVIDER_SETTINGS_VERSION = 'tts-provider-settings-v1';
const DEFAULT_TTS_TIMEOUT_MS = Math.max(10_000, Number(process.env.TTS_TIMEOUT_MS || 130_000));

function normalizeSpeed(value) {
  const speed = Number(value == null ? 1 : value);
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) {
    const error = new Error('TTS speed phải nằm trong khoảng 0.5–2.0x.');
    error.code = 'TTS_SPEED_INVALID';
    throw error;
  }
  return Number(speed.toFixed(3));
}

function withTimeout(promise, timeoutMs, label, signal) {
  const limit = Math.max(1_000, Number(timeoutMs) || DEFAULT_TTS_TIMEOUT_MS);
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(
        `${label} timeout sau ${limit}ms; request status không xác định, không tự retry.`,
      );
      error.code = 'TTS_TIMEOUT';
      error.retryable = false;
      reject(error);
    }, limit);
  });
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () =>
      reject(
        Object.assign(new Error('Tạo audio đã dừng; kết quả phía dịch vụ có thể chưa xác định.'), {
          code: 'TTS_ABORTED',
          retryable: false,
        }),
      );
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
  });
  return Promise.race([Promise.resolve(promise), timeout, aborted]).finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  });
}

function cacheKeyFor({ text, voice, language, speed, providerSettings }) {
  return sha256({
    adapterVersion: TTS_ADAPTER_VERSION,
    providerSettingsVersion: TTS_PROVIDER_SETTINGS_VERSION,
    text: text.trim(),
    voiceId: voice.id,
    provider: voice.provider,
    language,
    speed,
    providerSettings: providerSettings || {},
  });
}

function resultFromFile({
  cueId,
  sceneId,
  text,
  voice,
  language,
  speed,
  providerSettings,
  localFilePath,
  durationSec,
  cacheKey,
  cacheHit,
  dispatchResult,
}) {
  const fileSize = statSync(localFilePath).size;
  if (!(fileSize > 0)) throw new Error(`TTS output rỗng cho cue ${cueId}.`);
  const contentHash = `sha256:${createHash('sha256').update(readFileSync(localFilePath)).digest('hex')}`;
  const publicPath = `/generated/audio/${localFilePath
    .split(/[\\/]generated[\\/]audio[\\/]/i)
    .pop()
    .replace(/\\/g, '/')}`;
  return {
    cueId,
    sceneId,
    text,
    fileName: localFilePath.split(/[\\/]/).pop(),
    localFilePath,
    publicPath: `${publicPath}?v=${cacheKey.slice(0, 12)}`,
    durationSec,
    voiceId: voice.id,
    voiceName: voice.name,
    voiceLabel: voice.label,
    provider: voice.provider,
    language,
    speed,
    providerSettings: providerSettings || {},
    providerSettingsVersion: TTS_PROVIDER_SETTINGS_VERSION,
    adapterVersion: TTS_ADAPTER_VERSION,
    cacheKey,
    cacheHit,
    fileSize,
    contentHash,
    providerReceipt:
      dispatchResult?.receipt || dispatchResult?.jobId || dispatchResult?.providerJobId || null,
    measuredWith: 'ffprobe',
  };
}

/**
 * Generates an MP3 audio file for a dialogue cue with the selected voice model,
 * and measures the exact duration in seconds using ffprobe.
 */
export async function generateCueAudio(
  { cueId, text, sceneId, voiceId = null, language = 'vi-VN', speed = 1, providerSettings = {} },
  {
    dispatch = dispatchTtsGeneration,
    probe = probeAudioDuration,
    outputRoot = publicRoot,
    remotionOutputRoot = resolve(motionRoot, 'public'),
    timeoutMs = DEFAULT_TTS_TIMEOUT_MS,
    signal,
  } = {},
) {
  signal?.throwIfAborted();
  if (!text || !text.trim()) {
    throw new Error('Nội dung câu thoại trống, không thể tạo audio.');
  }

  const targetVoice = getVoiceById(voiceId || DEFAULT_VOICE_ID);
  const normalizedLanguage = String(language || 'vi-VN').trim();
  const normalizedSpeed = normalizeSpeed(speed);
  const normalizedSettings =
    providerSettings && typeof providerSettings === 'object' && !Array.isArray(providerSettings)
      ? structuredClone(providerSettings)
      : {};
  const cacheKey = cacheKeyFor({
    text,
    voice: targetVoice,
    language: normalizedLanguage,
    speed: normalizedSpeed,
    providerSettings: normalizedSettings,
  });
  const fileName = `tts-${cacheKey}.mp3`;

  // Output directories: local UI public folder and Remotion public folder
  const localAudioDir = join(outputRoot, 'generated/audio');
  const remotionAudioDir = join(remotionOutputRoot, 'generated/audio');

  mkdirSync(localAudioDir, { recursive: true });
  if (existsSync(motionRoot)) {
    mkdirSync(remotionAudioDir, { recursive: true });
  }

  const localFilePath = join(localAudioDir, fileName);
  const remotionFilePath = join(remotionAudioDir, fileName);

  if (existsSync(localFilePath)) {
    let durationSec;
    try {
      durationSec = await probe(localFilePath);
    } catch (error) {
      const invalid = new Error(
        `TTS cache tồn tại nhưng không decode được cho cue ${cueId}: ${error.message}`,
      );
      invalid.code = 'TTS_CACHE_INVALID';
      throw invalid;
    }
    if (!(Number.isFinite(durationSec) && durationSec > 0))
      throw new Error(`TTS cache có duration không hợp lệ cho cue ${cueId}.`);
    if (existsSync(motionRoot) && resolve(localFilePath) !== resolve(remotionFilePath))
      writeFileSync(remotionFilePath, readFileSync(localFilePath));
    return resultFromFile({
      cueId,
      sceneId,
      text: text.trim(),
      voice: targetVoice,
      language: normalizedLanguage,
      speed: normalizedSpeed,
      providerSettings: normalizedSettings,
      localFilePath,
      durationSec,
      cacheKey,
      cacheHit: true,
      dispatchResult: null,
    });
  }

  const stagingFilePath = `${localFilePath}.staging-${randomUUID()}`;
  const controller = new AbortController(),
    onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) controller.abort();
  let dispatchResult;
  try {
    // Providers write only to a staging file. It is never exposed as a published cue.
    dispatchResult = await withTimeout(
      dispatch({
        text: text.trim(),
        voiceId: targetVoice.id,
        language: normalizedLanguage,
        speed: normalizedSpeed,
        providerSettings: normalizedSettings,
        outputFile: stagingFilePath,
        signal: controller.signal,
      }),
      timeoutMs,
      `TTS ${targetVoice.provider}/${targetVoice.id}`,
      controller.signal,
    );
    if (!existsSync(stagingFilePath) || !(statSync(stagingFilePath).size > 0))
      throw new Error(`Provider ${targetVoice.provider} không tạo output audio hợp lệ cho cue ${cueId}.`);
    // Probe before publishing. A failed measurement must never become a guessed duration.
    const durationSec = await probe(stagingFilePath);
    controller.signal.throwIfAborted();
    if (!Number.isFinite(durationSec) || durationSec <= 0)
      throw new Error(`Không đo được thời lượng audio cue ${cueId}.`);
    renameSync(stagingFilePath, localFilePath);
    if (existsSync(motionRoot) && resolve(localFilePath) !== resolve(remotionFilePath))
      writeFileSync(remotionFilePath, readFileSync(localFilePath));
    return resultFromFile({
      cueId,
      sceneId,
      text: text.trim(),
      voice: targetVoice,
      language: normalizedLanguage,
      speed: normalizedSpeed,
      providerSettings: normalizedSettings,
      localFilePath,
      durationSec,
      cacheKey,
      cacheHit: false,
      dispatchResult,
    });
  } catch (error) {
    controller.abort();
    try {
      if (existsSync(stagingFilePath)) unlinkSync(stagingFilePath);
    } catch (_) {}
    throw error;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}
