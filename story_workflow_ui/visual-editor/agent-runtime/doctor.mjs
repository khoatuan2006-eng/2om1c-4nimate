// Read-only preflight diagnostics for Studio 3022 Agent Runtime.
//   node visual-editor/agent-runtime/doctor.mjs [--studio=http://127.0.0.1:3022] [--json]
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { DEFAULT_STUDIO, runCli } from '../pipeline/common.mjs';

export const VISUAL_EDITOR_ROOT = resolve(import.meta.dirname, '..');

function defaultCheckBin(cmd) {
  try {
    const out = execFileSync(cmd, ['-version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return { ok: true, detail: out.split(/\r?\n/)[0]?.trim() ?? 'ok' };
  } catch (err) {
    return { ok: false, detail: err.message };
  }
}

/** Run read-only environment, Studio 3022 connectivity, and workspace hygiene checks. */
export async function runDoctor({
  studio = process.env.STUDIO_URL ?? DEFAULT_STUDIO,
  root = VISUAL_EDITOR_ROOT,
  fetchImpl = globalThis.fetch,
  checkBin = defaultCheckBin,
  nodeVersion = process.versions.node,
} = {}) {
  const checks = [];
  const warnings = [];

  const major = Number(String(nodeVersion).split('.')[0]);
  checks.push({
    id: 'node-version',
    ok: Number.isFinite(major) && major >= 22,
    status: Number.isFinite(major) && major >= 22 ? 'pass' : 'fail',
    detail: `Node.js v${nodeVersion} (yêu cầu >= 22)`,
  });

  for (const bin of ['ffmpeg', 'ffprobe']) {
    const res = checkBin(bin);
    checks.push({
      id: `bin-${bin}`,
      ok: res.ok,
      status: res.ok ? 'pass' : 'warn',
      detail: res.ok ? res.detail : `Không tìm thấy ${bin} trong PATH`,
    });
    if (!res.ok) warnings.push(`Thiếu ${bin} trong PATH (cần cho TTS/audio probe và export)`);
  }

  let studioOnline = false, studioDetail = '';
  try {
    const res = await fetchImpl(`${String(studio).replace(/\/$/, '')}/api/library/catalog`, {
      signal: AbortSignal.timeout(2500),
    });
    studioOnline = res.ok;
    studioDetail = res.ok ? `Studio online (${studio}, HTTP ${res.status})` : `Studio trả HTTP ${res.status}`;
  } catch (err) {
    studioDetail = `Studio offline tại ${studio} (${err.message})`;
  }
  checks.push({
    id: 'studio-http',
    ok: studioOnline,
    status: studioOnline ? 'online' : 'offline',
    detail: studioDetail,
  });
  if (!studioOnline) warnings.push(`Studio 3022 chưa chạy — chạy \`npm.cmd run video:edit:start\` trước khi apply/capture.`);

  let staleLeaseCount = 0;
  if (existsSync(root)) {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('data.lease-stale-')) staleLeaseCount++;
    }
  }
  checks.push({
    id: 'workspace-stale-leases',
    ok: staleLeaseCount === 0,
    status: staleLeaseCount === 0 ? 'clean' : 'warn',
    detail: staleLeaseCount === 0 ? 'Không có thư mục data.lease-stale-*' : `Có ${staleLeaseCount} thư mục data.lease-stale-* trong visual-editor/`,
  });
  if (staleLeaseCount > 0) {
    warnings.push(`Phát hiện ${staleLeaseCount} thư mục data.lease-stale-* cũ (nên dọn khi Studio đã tắt hẳn để gọn workspace).`);
  }

  const hasApiKeys = {
    gemini: Boolean(process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEYS) || existsSync(join(homedir(), '.doyin', 'gemini-keys.txt')),
    openai: Boolean(process.env.OPENAI_API_KEY),
  };
  checks.push({
    id: 'provider-keys',
    ok: true,
    status: 'ide-mode',
    detail: `Chế độ IDE (mặc định): agent Antigravity/Claude Code/Codex làm đạo diễn qua MCP (scene_next_step → … → scene_label). Vòng tự động chạy --provider=mock; model trả phí chỉ khi thêm --real-api. Key: GEMINI=${hasApiKeys.gemini ? 'có' : 'không'}, OPENAI=${hasApiKeys.openai ? 'có' : 'không'}.`,
  });

  const hardFail = checks.some(c => c.status === 'fail');
  return { ok: !hardFail, studio, staleLeaseCount, checks, warnings };
}

export function formatDoctorReport(report) {
  const lines = [`# Studio 3022 Agent Doctor (${report.ok ? 'READY' : 'FAILED'})`, ''];
  for (const c of report.checks) {
    const icon = c.status === 'pass' || c.status === 'online' || c.status === 'clean' || c.status === 'configured' || c.status === 'ide-mode' ? '✓'
      : c.status === 'fail' ? '✗' : '⚠';
    lines.push(`- ${icon} **${c.id}** [${c.status}]: ${c.detail}`);
  }
  if (report.warnings.length) {
    lines.push('', '## Khuyến nghị', '');
    for (const w of report.warnings) lines.push(`- ${w}`);
  }
  return lines.join('\n');
}

export async function main({ flags }, { log = console.log, fetchImpl, checkBin } = {}) {
  const report = await runDoctor({
    ...(flags.studio ? { studio: String(flags.studio) } : {}),
    ...(flags.root ? { root: resolve(String(flags.root)) } : {}),
    fetchImpl,
    checkBin,
  });
  log(flags.json ? JSON.stringify(report, null, 2) : formatDoctorReport(report));
  if (!report.ok) process.exitCode = 1;
  return report;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
