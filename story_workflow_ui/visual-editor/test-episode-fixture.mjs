// Shared test fixture: a two-scene episode (approved beats, locked casting, timing) and a fake Studio 3022.
import { scenePaths } from './pipeline/scene-scope.mjs';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { StudioClient, episodePaths, readJson, writeJson } from './pipeline/common.mjs';
import * as stage1 from './pipeline/stage1-beats.mjs';
import * as stage2 from './pipeline/stage2-casting.mjs';
import * as stage4 from './pipeline/stage4-direct.mjs';

const protocolHeader = { status: 'ready', runtime: 'standalone', identity: 'a'.repeat(64), version: 'b'.repeat(64), agentProtocol: { name: 'doyin-studio-production', version: 1 } };
const log = () => {};
export const fakeAudio = async () => ({ publicPath: 'audio/p.mp3', sha256: 'c'.repeat(64), durationSec: 2.0 });

export async function episodeFixture({ onApply } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'mcp-scene-tools-'));
  const paths = scenePaths(episodePaths({ series: 'demo-series', episode: 'ep01', root }), 'S01');
  mkdirSync(paths.seriesDir, { recursive: true });
  writeFileSync(join(paths.seriesDir, 'source.txt'), 'Đoạn một Minh đứng ngoài phố.\n\nĐoạn hai Minh bước vào rừng đêm.');
  const h = c => c.repeat(64);
  const item = (id, name, extra = {}) => ({ id: h(id), name, width: 100, height: 100, bbox: [0, 0, 100, 100], ...extra });
  const catalog = [
    { id: 'eval/street', name: 'Đường phố', type: 'backgrounds', collection: 'eval', canvas: [1920, 1080], groups: { layers: [item('1', 'nền')] } },
    { id: 'eval/hero', name: 'Minh', type: 'characters', collection: 'eval', canvas: [900, 1200], groups: { poses: [item('2', '站立'), item('3', '双手抱胸')], faces: [item('4', '认真', { style: 'detailed' })] } },
  ];
  const gradient = Buffer.alloc(96 * 54 * 3); for (let i = 0; i < 96 * 54; i++) gradient.fill(Math.round((i % 96) * 255 / 95), i * 3, i * 3 + 3);
  const png = await sharp(gradient, { raw: { width: 96, height: 54, channels: 3 } }).png().toBuffer();
  // distinct frames per capture id so pixel checks (near-duplicate, static motion) see a real, moving picture
  const frames = await Promise.all(Array.from({ length: 10 }, (_, k) => { const px = Buffer.alloc(96 * 54 * 3); for (let i = 0; i < 96 * 54; i++) px.fill(Math.round((((i % 96) + k * 17) % 96) * 255 / 95), i * 3, i * 3 + 3); return sharp(px, { raw: { width: 96, height: 54, channels: 3 } }).png().toBuffer(); }));
  const calls = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    calls.push({ method: req.method, path: url.pathname });
    const send = (code, payload, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type }); res.end(type === 'application/json' ? JSON.stringify(payload) : payload); };
    if (url.pathname === '/api/health') return send(200, protocolHeader);
    if (url.pathname === '/api/library/catalog') return send(200, catalog);
    if (url.pathname === '/api/library/sheet' || url.pathname === '/api/library/combo') return send(200, png, 'image/png');
    if (url.pathname === '/api/psd-archive/search') return send(200, { items: [] });
    if (url.pathname === '/api/projects' && req.method === 'POST') return send(201, { id: 'proj-3', title: body?.title ?? 'ep01', revision: 0, scenes: [] });
    if (url.pathname === '/api/scene-plans/apply') { if (onApply) onApply(body); return send(201, { created: true, sceneId: body.plan.id, documentRevision: 5 + calls.filter(c => c.path === '/api/scene-plans/apply').length, projectRevision: 2, duration: 180, warnings: [] }); }
    if (url.pathname === '/api/projects/proj-3') return send(200, { id: 'proj-3', fps: 30, scenes: [{ id: 'EP01-S01', title: 'S01', duration: 180, shots: [{ from: 0, to: 90, label: 'b1.1' }, { from: 90, to: 180, label: 'b2.1' }], document: { revision: 5, beats: { items: [] } } }] });
    const ev = /^\/api\/preview-evidence\/proj-3\/?([a-f0-9-]{36})?$/.exec(url.pathname);
    if (ev) {
      if (ev[1]) return send(200, frames[parseInt(ev[1].slice(-1), 16) % frames.length], 'image/png');
      return send(201, { fingerprint: 'f'.repeat(64), evidence: (body?.frames ?? [45]).map((frame, i) => ({ captureId: `00000000-0000-4000-8000-00000000000${i + 1}`, frame })) });
    }
    return send(404, { error: 'not found ' + url.pathname });
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const studio = `http://127.0.0.1:${server.address().port}`;
  const client = new StudioClient({ base: studio, timeoutMs: 10000 });
  const flags = { series: 'demo-series', episode: 'ep01', root };
  await stage1.main({ flags: { ...flags, source: 'source.txt', 'max-paras': '1', scenes: '1-1,2-2', force: true } }, { log });
  await stage1.main({ flags: { ...flags, approve: true } }, { log });
  await stage2.main({ flags: { ...flags, 'no-images': true }, getAll: () => [] }, { client, log });
  const draft = readJson(paths.castingDraft);
  draft.entities.characters.minh = { ...(draft.entities.characters.minh ?? {}), asset: 'eval/hero', faceStyle: 'detailed', status: 'chosen' };
  draft.entities.locations.street = { asset: 'eval/street', status: 'chosen' };
  writeJson(paths.castingDraft, draft);
  await stage2.main({ flags: { ...flags, lock: true, 'no-images': true }, getAll: () => [] }, { client, log });
  await stage4.main({ flags: { ...flags, prepare: true } }, { client, log, prepareAudio: async () => ({ publicPath: 'audio/p.mp3', sha256: 'c'.repeat(64), durationSec: 2.0 }) });
  return { root, paths, server, studio, calls, client, close: () => { server.closeAllConnections?.(); server.close(); } };
}

