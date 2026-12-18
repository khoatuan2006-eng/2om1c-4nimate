import { preproductionRoot } from '../../../workspace-paths.mjs';
// Shared helpers for the 5-stage production pipeline (pipeline/stage1..5-*.mjs).
// The pipeline never owns state of its own beyond small JSON gates next to the episode source:
//   preproduction/<series>/<episode>/{story-beats,casting-lock,timing-lock}.json + scenes/<id>.json
// Everything that touches Studio goes through its existing HTTP API (StudioClient); nothing here writes SQLite.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { resolve, dirname, join, isAbsolute, relative } from 'node:path';

export const PIPELINE_VERSION = 1;
export const DEFAULT_STUDIO = 'http://127.0.0.1:3022';
export const PREPRODUCTION_ROOT = preproductionRoot;

export const sha256 = (value) =>
  createHash('sha256')
    .update(typeof value === 'string' ? Buffer.from(value, 'utf8') : value)
    .digest('hex');
export const nowIso = () => new Date().toISOString();

/** `--key=value`, `--flag` and positional arguments. Repeatable flags (`--add-character=a --add-character=b`) become arrays via getAll. */
export function parseArgs(argv) {
  const flags = {},
    positional = [],
    multi = {};
  for (const arg of argv) {
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf('='),
      key = arg.slice(2, eq < 0 ? undefined : eq),
      value = eq < 0 ? true : arg.slice(eq + 1);
    flags[key] = value;
    (multi[key] ??= []).push(value);
  }
  return { flags, positional, getAll: (key) => multi[key] ?? [] };
}

export class PipelineError extends Error {
  constructor(message, { code = 'PIPELINE_ERROR', details } = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
export const fail = (message, options) => {
  throw new PipelineError(message, options);
};

/** Generic retry with back-off. `isTransient(error)` decides retryability; `delayMs(attempt, error)` the wait. */
export async function retryAsync(
  task,
  {
    attempts = 4,
    isTransient = () => true,
    delayMs = (attempt) => 1000 * 2 ** (attempt - 1),
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    before,
    onRetry,
  } = {},
) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await before?.(attempt);
      return await task(attempt);
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isTransient(error)) throw error;
      const waitMs = Math.max(0, Number(delayMs(attempt, error)) || 0);
      onRetry?.({ attempt, waitMs, error });
      await sleep(waitMs);
    }
  }
  throw lastError;
}

const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
/** fetch with per-attempt timeout (AbortSignal) and retry on 408/429/5xx/network errors; honours Retry-After (seconds). */
export async function fetchWithRetry(
  fetchImpl,
  url,
  init = {},
  { attempts = 4, timeoutMs = 120000, sleep, baseDelayMs = 1500, onRetry, retryStatuses = RETRY_STATUS } = {},
) {
  return retryAsync(
    async () => {
      let res;
      try {
        res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      } catch (e) {
        throw new PipelineError(`Lỗi mạng/timeout: ${e?.message ?? e}`, {
          code: 'PROVIDER_NETWORK',
          details: { transient: true },
        });
      }
      if (retryStatuses.has(res.status)) {
        const retryAfter = Number(res.headers?.get?.('retry-after'));
        throw new PipelineError(`HTTP ${res.status} tạm thời`, {
          code: 'PROVIDER_HTTP_TRANSIENT',
          details: {
            transient: true,
            status: res.status,
            retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : null,
            response: res,
          },
        });
      }
      return res;
    },
    {
      attempts,
      sleep,
      onRetry,
      isTransient: (e) => Boolean(e?.details?.transient),
      delayMs: (attempt, e) => e?.details?.retryAfterMs ?? baseDelayMs * 2 ** (attempt - 1),
    },
  ).catch((e) => {
    // after the last attempt hand back the transient HTTP response so callers report the real status/body
    if (e?.details?.response) return e.details.response;
    throw e;
  });
}

/** Resolve every path of one episode. `root` defaults to story_workflow_ui/preproduction and is overridable for tests. */
export function episodePaths({ series, episode, root = PREPRODUCTION_ROOT }) {
  if (!/^[a-zA-Z0-9_-]{1,60}$/.test(series ?? '')) fail('--series không hợp lệ (chữ, số, _ hoặc -)');
  if (!/^[a-zA-Z0-9_-]{1,60}$/.test(episode ?? '')) fail('--episode không hợp lệ (chữ, số, _ hoặc -)');
  const seriesDir = resolve(root, series),
    episodeDir = resolve(seriesDir, episode);
  return {
    root,
    seriesDir,
    episodeDir,
    seriesCasting: join(seriesDir, 'series-casting.json'),
    seriesBible: join(seriesDir, 'series-bible.json'),
    seriesMetrics: join(seriesDir, 'metrics.jsonl'),
    seriesMemory: join(seriesDir, 'memory.sqlite'),
    seriesGoldSnippets: join(seriesDir, 'gold-snippets.json'),
    config: join(episodeDir, 'pipeline.json'),
    storyBeats: join(episodeDir, 'story-beats.json'),
    beatsReview: join(episodeDir, '01-beats-review.md'),
    castingDraft: join(episodeDir, 'casting-draft.json'),
    castingLock: join(episodeDir, 'casting-lock.json'),
    boardMd: join(episodeDir, '02-asset-approval-board.md'),
    boardsDir: join(episodeDir, 'boards'),
    timingLock: join(episodeDir, 'timing-lock.json'),
    audioHints: join(episodeDir, 'audio-hints.json'),
    timingReport: join(episodeDir, '03-timing-report.md'),
    episodeArc: join(episodeDir, 'episode-arc.json'),
    scenesDir: join(episodeDir, 'scenes'),
    directReport: join(episodeDir, '04-direction-report.md'),
    qaReport: join(episodeDir, '05-qa-report.md'),
  };
}

// Best effort for optional metadata. Required production data uses readJson.
export function tryReadJson(file, fallback = null) {
  if (!file) return fallback;
  try {
    return readJson(file, fallback);
  } catch {
    return fallback;
  }
}

export function readJson(file, fallback) {
  if (!existsSync(file)) {
    if (arguments.length > 1) return fallback;
    fail(`Thiếu file ${file}`, { code: 'MISSING_FILE' });
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    fail(`${file} không phải JSON hợp lệ: ${error.message}`, { code: 'BAD_JSON' });
  }
}

/** Atomic text/JSON writes: write a sibling temp file, then rename, so an interrupted run never leaves half a gate file. */
export function writeText(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temp, text);
  renameSync(temp, file);
}
/** Pretty JSON where arrays of plain numbers stay on one line (`"sourceParas": [32, 33]`) so gate files stay reviewable. */
export const formatJson = (value) =>
  JSON.stringify(value, null, 2).replace(
    /\[\s*(-?\d+(?:\.\d+)?(?:,\s*-?\d+(?:\.\d+)?)*)\s*\]/g,
    (_, body) => '[' + body.replace(/\s*,\s*/g, ', ') + ']',
  ) + '\n';
export const writeJson = (file, value) => writeText(file, formatJson(value));
export const writeBytes = (file, bytes) => {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temp, bytes);
  renameSync(temp, file);
};

/** Path shown in reports: relative to the episode folder when inside it. */
export const rel = (from, file) => relative(from, file).split('\\').join('/');
export const resolveFrom = (base, file) => (isAbsolute(file) ? file : resolve(base, file));

/** Stable stringify (sorted keys) for comparing configurations. */
export function stableStringify(value) {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.keys(value)
        .filter((k) => value[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + stableStringify(value[k]))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}

async function readStudioJson(response, method, path) {
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!response.ok)
    fail(`Studio ${method} ${path} → ${response.status}: ${data?.error ?? text.slice(0, 300)}`, {
      code: 'STUDIO_HTTP',
      details: { status: response.status, body: data },
    });
  return data;
}

/** Thin client for the existing Studio HTTP API. `fetchImpl` is injectable so tests can run against a fake server. */
export class StudioClient {
  constructor({
    base = process.env.STUDIO_URL ?? DEFAULT_STUDIO,
    cookie = process.env.STUDIO_COOKIE,
    fetchImpl = globalThis.fetch,
    timeoutMs = Number(process.env.STUDIO_TIMEOUT_MS ?? 300000),
  } = {}) {
    this.base = String(base).replace(/\/$/, '');
    this.cookie = cookie;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
  }
  headers(extra = {}) {
    return { Origin: this.base, ...(this.cookie ? { Cookie: this.cookie } : {}), ...extra };
  }
  async request(path, { method = 'GET', body, headers } = {}) {
    let response;
    try {
      response = await this.fetch(this.base + path, {
        method,
        headers: this.headers({
          ...headers,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        }),
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      fail(
        `Không gọi được Studio ${this.base}${path}: ${error.message}. Đã chạy Studio 3022 chưa (npm run video:edit:start)?`,
        { code: 'STUDIO_UNREACHABLE' },
      );
    }
    return response;
  }
  async json(path, options) {
    return readStudioJson(await this.request(path, options), options?.method ?? 'GET', path);
  }
  async previewEvidence(projectId, body) {
    const path = '/api/preview-evidence/' + encodeURIComponent(projectId);
    const response = await this.request(path, {
      method: 'POST',
      body,
      headers: { Accept: 'multipart/form-data' },
    });
    if (!response.ok || !response.headers.get('Content-Type')?.startsWith('multipart/form-data;')) {
      const result = await readStudioJson(response, 'POST', path);
      const images = [];
      for (const { captureId } of result.evidence)
        images.push((await this.bytes(`${path}/${captureId}`)).bytes);
      return { ...result, images };
    }
    const form = await response.formData(),
      result = JSON.parse(form.get('evidence'));
    const images = await Promise.all(
      result.evidence.map(async ({ captureId }) => {
        const file = form.get(captureId);
        if (!(file instanceof Blob) || (file.type !== 'image/png' && file.type !== 'image/jpeg'))
          throw Error(`Studio thiếu ảnh ${captureId}`);
        return Buffer.from(await file.arrayBuffer());
      }),
    );
    return { ...result, images };
  }
  async bytes(path) {
    const response = await this.request(path);
    if (!response.ok)
      fail(`Studio GET ${path} → ${response.status}`, {
        code: 'STUDIO_HTTP',
        details: { status: response.status },
      });
    return { bytes: Buffer.from(await response.arrayBuffer()), headers: response.headers };
  }
  catalog() {
    return this.json('/api/library/catalog');
  }
  project(projectId) {
    return this.json('/api/projects/' + encodeURIComponent(projectId));
  }
}

export function loadEpisodeConfig(paths) {
  const cfg = readJson(paths.config, {});
  return { voiceId: 'voice.capcut.mai.v1', fps: 30, padFrames: 10, speed: 1.25, ...cfg };
}

export const EMPTY_SERIES_BIBLE = Object.freeze({
  version: 1,
  propKeywords: {},
  audioPolicy: null,
  forbiddenSfx: [],
  forbiddenSfxNotes: {},
  characterRules: {},
  rules: [],
});

/** Load series-level rules/keywords/audio policy from `<seriesDir>/series-bible.json`, safe when absent. */
export function loadSeriesBible(paths) {
  if (!paths?.seriesBible) return { ...EMPTY_SERIES_BIBLE };
  const raw = readJson(paths.seriesBible, null);
  if (!raw || typeof raw !== 'object') return { ...EMPTY_SERIES_BIBLE };
  return {
    ...EMPTY_SERIES_BIBLE,
    ...raw,
    propKeywords: raw.propKeywords && typeof raw.propKeywords === 'object' ? raw.propKeywords : {},
    audioPolicy: raw.audioPolicy && typeof raw.audioPolicy === 'object' ? raw.audioPolicy : null,
    forbiddenSfx: Array.isArray(raw.forbiddenSfx) ? raw.forbiddenSfx : [],
    forbiddenSfxNotes:
      raw.forbiddenSfxNotes && typeof raw.forbiddenSfxNotes === 'object' ? raw.forbiddenSfxNotes : {},
    characterRules: raw.characterRules && typeof raw.characterRules === 'object' ? raw.characterRules : {},
    rules: Array.isArray(raw.rules) ? raw.rules : [],
  };
}

/** CLI wrapper: prints errors without stack traces and sets a non-zero exit code. */
export async function runCli(main, argv = process.argv.slice(2)) {
  try {
    await main(parseArgs(argv));
  } catch (error) {
    console.error(error instanceof PipelineError ? `✗ ${error.message}` : (error.stack ?? error.message));
    process.exitCode = error.code === 'STUDIO_UNREACHABLE' ? 3 : 1;
  }
}
