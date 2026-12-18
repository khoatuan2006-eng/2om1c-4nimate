import { writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import https from 'node:https';
import { spawn } from 'node:child_process';
import { getVoiceById, BYTEDANCE_TTS_CAPABILITY } from './voice-registry.service.mjs';

export const BYTEDANCE_TTS_ENDPOINT = 'https://editor-api-sg.capcutapi.com/lv/v1/common_task/new';

/**
 * Maps the workflow multiplier to the existing ByteDance SDK's `rate`
 * parameter only when the provider capability has been explicitly verified.
 * The checked-in SDK accepts the parameter, but does not prove a valid
 * provider range for the production voices, so non-1x values fail closed.
 */
export function byteDanceRateFromSpeed(speed, capability = BYTEDANCE_TTS_CAPABILITY) {
  const value = Number(speed == null ? 1 : speed);
  if (!Number.isFinite(value) || value <= 0) {
    const error = new Error('ByteDance rate yêu cầu speed multiplier dương.');
    error.code = 'TTS_SPEED_INVALID';
    throw error;
  }
  if (value === 1) return '1.0';
  if (capability?.supportsSpeed !== true || !Array.isArray(capability.speedRange)) {
    const error = new Error(
      'ByteDance chưa có bằng chứng capability cho thay đổi tốc độ nói; không gửi rate khác 1.0.',
    );
    error.code = 'TTS_SPEED_UNSUPPORTED';
    error.details = {
      provider: 'capcut_bytedance',
      requestedSpeed: value,
      parameter: 'rate',
      capabilityStatus: capability?.status || 'unverified',
    };
    throw error;
  }
  const [minimum, maximum] = capability.speedRange;
  if (value < minimum || value > maximum) {
    const error = new Error(
      `Speed ${value} nằm ngoài capability ByteDance đã xác minh (${minimum}–${maximum}).`,
    );
    error.code = 'TTS_SPEED_UNSUPPORTED';
    throw error;
  }
  return String(Number(value.toFixed(3)));
}

function speedToEdgeRate(speed) {
  const value = Number(speed == null ? 1 : speed);
  return `${value >= 1 ? '+' : ''}${Math.round((value - 1) * 100)}%`;
}

/**
 * 1. ByteDance / CapCut Native TTS Provider (Primary Production Engine)
 */
export async function generateWithCapCutByteDance(
  text,
  vendorSpeaker = 'BV562_streaming',
  resourceId = '7483736254694035984',
  outputFile,
  settings = {},
) {
  return new Promise((resolvePromise, rejectPromise) => {
    const runnerPath = resolve(import.meta.dirname, 'capcut-tts-runner.py');
    const p = spawn(process.env.STUDIO_PYTHON || 'python', [runnerPath], {
      windowsHide: true,
      signal: settings.signal,
    });
    let stdout = '';
    let stderr = '';

    p.stdout.on('data', (d) => (stdout += d.toString()));
    p.stderr.on('data', (d) => (stderr += d.toString()));

    p.on('error', rejectPromise);
    p.stdin.on('error', rejectPromise);
    const timeout = setTimeout(() => {
      p.kill();
      rejectPromise(
        Object.assign(new Error('TTS provider timeout; kết quả phía dịch vụ chưa xác định.'), {
          code: 'TTS_TIMEOUT',
          retryable: false,
        }),
      );
    }, 120000);
    p.once('close', () => clearTimeout(timeout));
    p.once('error', () => clearTimeout(timeout));
    p.on('close', (code) => {
      if (code === 0 && existsSync(outputFile)) {
        try {
          const resJson = JSON.parse(stdout);
          return resolvePromise({
            success: true,
            provider: 'capcut_bytedance',
            outputFile,
            durationSec: resJson.durationSec,
            receipt: {
              provider: 'capcut_bytedance',
              providerJobId: resJson.providerJobId || null,
              vendorSpeaker: resJson.voice || vendorSpeaker,
              resourceId: resJson.resource_id || resourceId,
              rate: resJson.rate || '1.0',
              telemetry: resJson.providerJobId ? 'provider' : 'unavailable',
            },
          });
        } catch (error) {
          return rejectPromise(new Error(`CapCut trả về metadata không hợp lệ: ${error.message}`));
        }
      }
      rejectPromise(new Error(stderr || stdout || `CapCut TTS exited with code: ${code}`));
    });

    p.stdin.write(
      JSON.stringify({
        text,
        voice: vendorSpeaker,
        resource_id: resourceId,
        rate: byteDanceRateFromSpeed(settings.speed),
        language: settings.language || 'vi-VN',
        outputFile,
      }),
    );
    p.stdin.end();
  });
}

/**
 * 2. Microsoft Edge Neural TTS Provider (Explicit Selection)
 */
export async function generateWithEdgeTts(
  text,
  vendorSpeaker = 'vi-VN-NamMinhNeural',
  outputFile,
  settings = {},
) {
  return new Promise((resolvePromise, rejectPromise) => {
    const runnerPath = resolve(import.meta.dirname, 'edge-tts-runner.py');
    const p = spawn(process.env.STUDIO_PYTHON || 'python', [runnerPath], {
      windowsHide: true,
      signal: settings.signal,
    });
    let stdout = '';
    let stderr = '';

    p.stdout.on('data', (d) => (stdout += d.toString()));
    p.stderr.on('data', (d) => (stderr += d.toString()));

    p.on('error', rejectPromise);
    p.stdin.on('error', rejectPromise);
    const timeout = setTimeout(() => {
      p.kill();
      rejectPromise(
        Object.assign(new Error('TTS provider timeout; kết quả phía dịch vụ chưa xác định.'), {
          code: 'TTS_TIMEOUT',
          retryable: false,
        }),
      );
    }, 120000);
    p.once('close', () => clearTimeout(timeout));
    p.once('error', () => clearTimeout(timeout));
    p.on('close', (code) => {
      if (code === 0 && existsSync(outputFile)) {
        return resolvePromise({
          success: true,
          provider: 'edge',
          outputFile,
          receipt: { provider: 'edge', providerJobId: null, vendorSpeaker, telemetry: 'unavailable' },
        });
      }
      rejectPromise(new Error(stderr || stdout || `Edge TTS exited with code: ${code}`));
    });

    p.stdin.write(
      JSON.stringify({
        text,
        voice: vendorSpeaker,
        rate: settings.rate || speedToEdgeRate(settings.speed),
        pitch: settings.pitch || '+0Hz',
        language: settings.language || null,
        outputFile,
      }),
    );
    p.stdin.end();
  });
}

/**
 * 3. Google Translate TTS Provider (Explicit Selection)
 */
export async function generateWithGoogleTts(text, lang = 'vi', outputFile, settings = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    if (text.length > 300)
      return rejectPromise(
        new Error('Google TTS chỉ nhận tối đa 300 ký tự; hãy chia cue trước khi tạo audio.'),
      );
    const encoded = encodeURIComponent(text);
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=${lang}&client=tw-ob&q=${encoded}`;

    const request = https
      .get(
        url,
        { signal: settings.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            return rejectPromise(new Error(`Google TTS error code: ${res.statusCode}`));
          }
          res.on('error', rejectPromise);
          res.on('aborted', () =>
            rejectPromise(new Error('Google TTS ngắt kết nối trước khi tải xong audio.')),
          );
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            try {
              const buffer = Buffer.concat(chunks);
              if (!buffer.length) throw new Error('Google TTS trả về audio rỗng.');
              writeFileSync(outputFile, buffer);
              resolvePromise({
                success: true,
                provider: 'google',
                outputFile,
                receipt: { provider: 'google', providerJobId: null, telemetry: 'unavailable' },
              });
            } catch (error) {
              rejectPromise(error);
            }
          });
        },
      )
      .on('error', (err) => rejectPromise(err));
    request.setTimeout(45000, () => request.destroy(new Error('Google TTS timeout')));
  });
}

/**
 * Dispatcher: only the explicitly selected voice/provider is allowed
 */
export async function dispatchTtsGeneration(
  { text, voiceId, outputFile, speed = 1, language = null, providerSettings = {}, signal },
  providers = {
    capcut: generateWithCapCutByteDance,
    edge: generateWithEdgeTts,
    google: generateWithGoogleTts,
  },
) {
  const voice = getVoiceById(voiceId);
  const normalizedSpeed = Number(speed == null ? 1 : speed);
  if (!Number.isFinite(normalizedSpeed) || normalizedSpeed < 0.5 || normalizedSpeed > 2) {
    const error = new Error('TTS speed phải nằm trong khoảng 0.5–2.0x.');
    error.code = 'TTS_SPEED_INVALID';
    throw error;
  }
  if (normalizedSpeed !== 1 && voice.supportsSpeed !== true) {
    const error = new Error(
      `Provider ${voice.provider} của voice ${voice.id} không hỗ trợ điều khiển tốc độ nói.`,
    );
    error.code = 'TTS_SPEED_UNSUPPORTED';
    error.details = {
      voiceId: voice.id,
      provider: voice.provider,
      requestedSpeed: normalizedSpeed,
      alternative: 'Chọn voice/provider có supportsSpeed hoặc giữ nguyên tốc độ.',
    };
    throw error;
  }
  const cancellation = signal ? { signal } : {};
  if (voice.provider === 'capcut')
    return providers.capcut(
      text,
      voice.vendorSpeaker || voice.vendorVoice || voice.name,
      voice.resourceId,
      outputFile,
      { ...providerSettings, speed: normalizedSpeed, language, ...cancellation },
    );
  if (voice.provider === 'edge')
    return providers.edge(text, voice.vendorSpeaker, outputFile, {
      ...providerSettings,
      speed: normalizedSpeed,
      language,
      ...cancellation,
    });
  if (voice.provider === 'google')
    return providers.google(text, voice.vendorSpeaker || 'vi', outputFile, {
      ...providerSettings,
      ...cancellation,
    });
  throw new Error(`TTS provider không được hỗ trợ: ${voice.provider}`);
}
