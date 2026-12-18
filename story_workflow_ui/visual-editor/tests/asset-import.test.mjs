import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { episodePaths } from '../pipeline/common.mjs';
import { approveAssetRequest, checkImportedPng, createAssetRequest, createImageProvider, importAssetPng, inspectPng, resolveImageProvider, supplementPayload, uploadImportedAsset, manualPromptProvider } from '../pipeline/asset-request.mjs';

const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]); };
const png = (w, h, colorType, { trns = false } = {}) => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = colorType;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), ...(trns ? [chunk('tRNS', Buffer.alloc(6))] : []), chunk('IDAT', Buffer.alloc(2)), chunk('IEND', Buffer.alloc(0))]);
};

test('inspectPng / kind specs: alpha for props+overlays, exact 1920x1080 for backgrounds', () => {
  assert.deepEqual(inspectPng(png(300, 200, 6)), { ok: true, width: 300, height: 200, colorType: 6, hasAlpha: true });
  assert.equal(inspectPng(png(300, 200, 2, { trns: true })).hasAlpha, true);
  assert.equal(inspectPng(Buffer.from('nope')).ok, false);
  assert.deepEqual(checkImportedPng(inspectPng(png(300, 200, 6)), 'prop-png'), []);
  assert.match(checkImportedPng(inspectPng(png(300, 200, 2)), 'prop-png').join(), /trong suốt/);
  assert.match(checkImportedPng(inspectPng(png(1280, 720, 2)), 'background-empty').join(), /1920×1080/);
  assert.deepEqual(checkImportedPng(inspectPng(png(1920, 1080, 2)), 'background-empty'), []);
});

test('importAssetPng is A2-gated, records sha256/provenance, uploads as a candidate via Studio HTTP only', async () => {
  const root = mkdtempSync(join(tmpdir(), 'asset-import-'));
  try {
    const paths = episodePaths({ series: 's', episode: 'ep01', root });
    const { file } = createAssetRequest(paths, { id: 'req-1', scene: 'S01', kind: 'prop-png', targetKey: 'frogWallet', description: 'Ví cóc xanh nền trong suốt' });
    const good = join(root, 'good.png'), flat = join(root, 'flat.png');
    writeFileSync(good, png(400, 300, 6)); writeFileSync(flat, png(400, 300, 2));
    assert.throws(() => importAssetPng(file, good), /A2_UNAPPROVED|chưa được duyệt/);
    approveAssetRequest(file, { note: 'ok' });
    assert.throws(() => importAssetPng(file, flat), /trong suốt/);
    const { record, bytes } = importAssetPng(file, good, { tool: 'Krita' });
    assert.equal(record.status, 'imported');
    assert.match(record.import.sha256, /^[a-f0-9]{64}$/);
    assert.equal(record.import.provenance.tool, 'Krita');
    const payload = supplementPayload(record, bytes);
    assert.equal(payload.record.review.status, 'candidate');
    assert.equal(payload.record.type, 'props');
    assert.equal(payload.record.provenance.documents[0].path, 'upload:' + payload.attachments[0].sha256);
    const calls = [];
    const fetchImpl = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ id: 'sup-1', revision: 1 }), { status: 201 }); };
    await assert.rejects(uploadImportedAsset(file, bytes, { baseUrl: 'http://example.com', projectId: 'p', fetchImpl }), /loopback/);
    const up = await uploadImportedAsset(file, bytes, { baseUrl: 'http://127.0.0.1:3022', projectId: 'p1', fetchImpl });
    assert.equal(up.status, 'uploaded'); assert.equal(up.upload.catalogId, 'sup-1');
    assert.equal(calls[0].url, 'http://127.0.0.1:3022/api/supplements/p1');
    assert.equal(calls[0].init.headers.Origin, 'http://127.0.0.1:3022');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('image provider is pluggable and off by default', async () => {
  assert.equal(await resolveImageProvider({}), manualPromptProvider);
  await assert.rejects(resolveImageProvider({ 'provider-module': 'x.mjs' }, {}), /IMAGE_PROVIDER_DISABLED|đang tắt/);
  assert.throws(() => createImageProvider({}), /generate/);
  const p = createImageProvider({ name: 'fake', generate: async r => ({ prompt: r.description }) });
  assert.deepEqual(await p.generate({ description: 'x' }), { prompt: 'x' });
});
