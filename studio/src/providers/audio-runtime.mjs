import {workflowRoot} from '../../../workspace-paths.mjs';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const workspace = resolve(process.env.WORKSPACE_ROOT ?? resolve(import.meta.dirname, '../../..'));
export const motionRoot = resolve(process.env.MOTION_ROOT ?? resolve(workspace, 'motion_intro'));
export const publicRoot = resolve(
  process.env.ORBIT_PUBLIC_ROOT ?? resolve(workflowRoot, 'public'),
);
const DEFAULT_FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
const asText = (value) => String(value ?? '').trim();
const asPositiveNumber = (value) =>
  Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;

export const probeAudioDuration = async (audioPath, ffprobePath = DEFAULT_FFPROBE) => {
  const path = asText(audioPath);
  if (!path) throw new Error('Thiếu audioPath để đo duration.');
  if (!existsSync(path)) throw new Error(`Không tìm thấy audio file: ${path}`);

  try {
    const { stdout } = await execFileAsync(
      ffprobePath,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', path],
      { windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 },
    );
    const durationSec = asPositiveNumber(stdout);
    if (!durationSec) throw new Error('ffprobe trả về duration không hợp lệ.');
    return durationSec;
  } catch (error) {
    throw new Error(`Không đo được duration audio: ${error.message}`);
  }
};

// Preserve previously issued TTS cache keys, including nested provider settings.
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!isObject(value)) return value;
  return Object.keys(value)
    .sort()
    .reduce((result, key) => {
      if (value[key] !== undefined) result[key] = canonicalize(value[key]);
      return result;
    }, {});
}

export function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

export function sha256(value) {
  return createHash('sha256')
    .update(typeof value === 'string' ? value : canonicalJson(value))
    .digest('hex');
}
