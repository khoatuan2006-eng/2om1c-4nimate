// Pluggable Asset Request Gate (Rule A2): create -> user approve -> fulfill via provider.
//   node visual-editor/pipeline/asset-request.mjs --series=<s> --episode=<e> --create --id=req-01 --scene=S03 --kind=prop-png --target=frogWallet --desc="Ví cóc xanh mở miệng"
//   node visual-editor/pipeline/asset-request.mjs --series=<s> --episode=<e> --approve=req-01 [--note="OK"]
//   node visual-editor/pipeline/asset-request.mjs --series=<s> --episode=<e> --fulfill=req-01
//   node visual-editor/pipeline/asset-request.mjs --series=<s> --episode=<e> --import=req-01 --file=<png> [--tool="Krita"] [--upload --studio=http://127.0.0.1:3022 --project=<id>]
//   node visual-editor/pipeline/asset-request.mjs --series=<s> --episode=<e> --list
// Image providers are pluggable and OFF by default: --provider-module=<file.mjs> only loads when DOYIN_IMAGE_PROVIDER=1.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { episodePaths, fail, nowIso, readJson, runCli, writeJson } from './common.mjs';

export const ASSET_REQUEST_KINDS = Object.freeze(['sprite-overlay', 'prop-png', 'background-empty']);
/** Technical acceptance per kind: overlays/props must be transparent; empty backgrounds are exactly 1920x1080. */
export const KIND_SPECS = Object.freeze({
  'sprite-overlay': { alpha: true, minSide: 64, maxSide: 4096, catalogType: 'characters' },
  'prop-png': { alpha: true, minSide: 32, maxSide: 4096, catalogType: 'props' },
  'background-empty': { alpha: false, width: 1920, height: 1080, catalogType: 'backgrounds' },
});
const MAX_IMPORT_BYTES = 8 * 1024 * 1024;

export const requestsDir = paths => join(paths.episodeDir, 'asset-requests');
export const requestPath = (paths, id) => {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id ?? '')) fail('id yêu cầu tài nguyên không hợp lệ (chữ, số, _ hoặc -)');
  return join(requestsDir(paths), `${id}.json`);
};

/** Create a pending-approval asset request under `asset-requests/<id>.json` (only static 2D Studio kinds allowed). */
export function createAssetRequest(paths, { id, scene, kind, targetKey, description, referenceAsset, styleNotes }) {
  if (!ASSET_REQUEST_KINDS.includes(kind)) {
    fail(`[A2] kind "${kind ?? ''}" không hợp lệ (chỉ nhận ${ASSET_REQUEST_KINDS.join(', ')}; tuyệt đối cấm vẽ hành động AI 16:9)`, { code: 'INVALID_ASSET_KIND' });
  }
  if (typeof targetKey !== 'string' || !targetKey.trim()) fail('thiếu targetKey cho yêu cầu tài nguyên');
  if (typeof description !== 'string' || description.trim().length < 6) fail('description phải dài >= 6 ký tự');
  const file = requestPath(paths, id);
  const record = {
    version: 1,
    id,
    scene: scene ?? null,
    kind,
    targetKey: targetKey.trim(),
    description: description.trim(),
    referenceAsset: referenceAsset ?? null,
    styleNotes: styleNotes ?? '',
    status: 'pending-approval',
    createdAt: nowIso(),
    approval: null,
    fulfillment: null,
  };
  writeJson(file, record);
  return { file, record };
}

/** Explicit Rule A2 approval gate before any provider can generate or extract an asset. */
export function approveAssetRequest(file, { approvedBy = 'user', note = '' } = {}) {
  const req = readJson(file);
  const updated = {
    ...req,
    status: 'approved',
    approval: { approvedBy, approvedAt: nowIso(), note },
  };
  writeJson(file, updated);
  return updated;
}

const KIND_TEMPLATES = {
  'sprite-overlay': req => ({
    prompt: `Edit ONLY on top of the reference Studio PSD sprite (${req.referenceAsset ?? req.targetKey}) to add: ${req.description}. Keep 100% original chibi proportions, head/body ratio, dark ink linework, and pose silhouette on flat #00FF00 or transparent background. Do NOT redraw from scratch or invent a new face.`,
    constraints: ['Giữ nguyên 100% tỷ lệ & nét vẽ PSD gốc', 'Nền #00FF00 hoặc trong suốt', 'Không vẽ tranh hành động 16:9'],
  }),
  'prop-png': req => ({
    prompt: `Isolated 2D anime/chibi prop PNG on transparent background: ${req.description}. Clean dark ink outline matching Studio 3022 sprites, centered, no drop shadow or scenery.${req.styleNotes ? ` Style: ${req.styleNotes}` : ''}`,
    constraints: ['PNG nền trong suốt', 'Nét viền mực khớp nhân vật Studio 3022', 'Không kèm nhân vật hoặc nền'],
  }),
  'background-empty': req => ({
    prompt: `1920x1080 2D cel-shaded anime background scene with ZERO characters or people: ${req.description}. Clear continuous ground plane/sidewalk at the bottom 25% so standing characters rest naturally without floating.${req.styleNotes ? ` Style: ${req.styleNotes}` : ''}`,
    constraints: ['1920x1080 tỷ lệ 16:9', 'TUYỆT ĐỐI không có người trong nền', 'Chừa mặt đất thật ở vùng chân (y ~ 960)'],
  }),
};

/** Default provider: outputs a ready-to-copy Studio-3022-compliant GPT/image prompt ticket without external API calls. */
export const manualPromptProvider = {
  name: 'manual-prompt',
  async generate(req) {
    const tpl = KIND_TEMPLATES[req.kind](req);
    return {
      ...tpl,
      checklist: [
        `Đối chiếu kết quả với kind="${req.kind}" và targetKey="${req.targetKey}"`,
        'Nạp vào catalog / staging rồi chạy lại stage2-casting.mjs --lock trước khi --apply',
      ],
    };
  },
};

/** Fulfill an asset request using the given provider; hard-blocked unless status === 'approved' (Rule A2). */
export async function fulfillAssetRequest(file, { provider = manualPromptProvider } = {}) {
  const req = readJson(file);
  if (req.status !== 'approved' && req.status !== 'fulfilled') {
    fail(`[A2] Yêu cầu "${req.id}" chưa được người dùng duyệt — chạy --approve=${req.id} trước khi gọi provider`, { code: 'A2_UNAPPROVED' });
  }
  const result = await provider.generate(req);
  const updated = {
    ...req,
    status: 'fulfilled',
    fulfillment: {
      provider: provider.name ?? 'custom',
      fulfilledAt: nowIso(),
      result,
    },
  };
  writeJson(file, updated);
  return updated;
}

/** Read PNG header facts without decoding: size, colour type, transparency. */
export function inspectPng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 33 || buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return { ok: false, error: 'không phải PNG' };
  if (buffer.subarray(12, 16).toString('latin1') !== 'IHDR') return { ok: false, error: 'PNG thiếu IHDR' };
  const width = buffer.readUInt32BE(16), height = buffer.readUInt32BE(20), colorType = buffer[25];
  let tRNS = false;
  for (let at = 8; at + 8 <= buffer.length;) {
    const len = buffer.readUInt32BE(at), type = buffer.subarray(at + 4, at + 8).toString('latin1');
    if (type === 'tRNS') { tRNS = true; break; }
    if (type === 'IDAT' || type === 'IEND') break;
    at += 12 + len;
  }
  return { ok: true, width, height, colorType, hasAlpha: colorType === 4 || colorType === 6 || tRNS };
}

/** Check an imported PNG against its request kind; returns problems as strings. */
export function checkImportedPng(info, kind) {
  const spec = KIND_SPECS[kind], problems = [];
  if (!info.ok) return [info.error];
  if (spec.alpha && !info.hasAlpha) problems.push(`[${kind}] cần nền trong suốt (PNG có kênh alpha)`);
  if (spec.width && (info.width !== spec.width || info.height !== spec.height)) problems.push(`[${kind}] cần đúng ${spec.width}×${spec.height}, nhận ${info.width}×${info.height}`);
  if (spec.minSide && Math.min(info.width, info.height) < spec.minSide) problems.push(`[${kind}] quá nhỏ (${info.width}×${info.height}, cạnh ngắn ≥ ${spec.minSide})`);
  if (spec.maxSide && Math.max(info.width, info.height) > spec.maxSide) problems.push(`[${kind}] quá lớn (${info.width}×${info.height}, cạnh dài ≤ ${spec.maxSide})`);
  return problems;
}

/** Import a finished PNG for an approved request: validates kind specs, records sha256 + provenance (Rule A2/F1). */
export function importAssetPng(file, pngPath, { tool = 'manual', provenanceKind = 'generated', note = '' } = {}) {
  const req = readJson(file);
  if (!['approved', 'fulfilled', 'imported'].includes(req.status)) fail(`[A2] Yêu cầu "${req.id}" chưa được duyệt — không nhập ảnh`, { code: 'A2_UNAPPROVED' });
  const bytes = readFileSync(pngPath);
  if (bytes.length > MAX_IMPORT_BYTES) fail(`ảnh vượt ${MAX_IMPORT_BYTES / 1024 / 1024}MB`, { code: 'ASSET_TOO_LARGE' });
  const info = inspectPng(bytes), problems = checkImportedPng(info, req.kind);
  if (problems.length) fail(`Ảnh "${basename(pngPath)}" không đạt: ${problems.join('; ')}`, { code: 'ASSET_SPEC_MISMATCH' });
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const updated = {
    ...req,
    status: 'imported',
    import: { sha256, width: info.width, height: info.height, hasAlpha: info.hasAlpha, bytes: bytes.length, sourceName: basename(pngPath), importedAt: nowIso(), provenance: { kind: provenanceKind, tool, note } },
  };
  writeJson(file, updated);
  return { record: updated, bytes };
}

/** Build the /api/supplements payload: always a review candidate; the human approves it in Studio. */
export function supplementPayload(req, bytes) {
  const prompt = req.fulfillment?.result?.prompt ?? req.description;
  const promptDoc = Buffer.from(JSON.stringify({ requestId: req.id, description: req.description, prompt, styleNotes: req.styleNotes ?? '' }, null, 2));
  const docHash = createHash('sha256').update(promptDoc).digest('hex');
  return {
    pngBase64: bytes.toString('base64'),
    attachments: [{ sha256: docHash, base64: promptDoc.toString('base64') }],
    record: {
      version: 1, name: req.targetKey, type: KIND_SPECS[req.kind].catalogType,
      purpose: req.description, tags: [req.targetKey, req.kind, req.scene].filter(Boolean),
      capabilities: ['static'], limitations: [`asset-request ${req.id}`],
      provenance: { kind: req.import?.provenance?.kind ?? 'generated', tool: req.import?.provenance?.tool ?? 'manual', prompt: { text: String(prompt).slice(0, 4000) }, documents: [{ path: 'upload:' + docHash, sha256: docHash }] },
      review: { status: 'candidate' },
    },
  };
}

/** Upload through the existing Studio HTTP API (never the database); returns the catalog record. */
export async function uploadImportedAsset(file, bytes, { baseUrl, projectId, fetchImpl = fetch }) {
  const req = readJson(file);
  if (req.status !== 'imported') fail(`Yêu cầu "${req.id}" chưa --import ảnh`, { code: 'ASSET_NOT_IMPORTED' });
  const origin = new URL(baseUrl).origin;
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname)) fail('chỉ tải lên Studio loopback', { code: 'STUDIO_NOT_LOCAL' });
  const res = await fetchImpl(`${origin}/api/supplements/${encodeURIComponent(projectId)}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(supplementPayload(req, bytes)), signal: AbortSignal.timeout(60000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) fail(`Studio từ chối tải lên (${res.status}): ${data.error ?? ''}`, { code: 'SUPPLEMENT_UPLOAD_FAILED' });
  const updated = { ...req, status: 'uploaded', upload: { projectId, catalogId: data.id, revision: data.revision, uploadedAt: nowIso() } };
  writeJson(file, updated);
  return updated;
}

/** Pluggable image provider: validates the {name, generate(req)} shape. */
export function createImageProvider(impl) {
  if (!impl || typeof impl.generate !== 'function') fail('image provider cần hàm generate(req)', { code: 'INVALID_IMAGE_PROVIDER' });
  return { name: impl.name ?? 'custom', generate: req => impl.generate(req) };
}

/** Off by default: a provider module is loaded only with DOYIN_IMAGE_PROVIDER=1; otherwise the manual prompt ticket. */
export async function resolveImageProvider(flags = {}, env = process.env) {
  if (!flags['provider-module']) return manualPromptProvider;
  if (env.DOYIN_IMAGE_PROVIDER !== '1') fail('image provider đang tắt — đặt DOYIN_IMAGE_PROVIDER=1 để bật (vẫn phải qua cổng duyệt A2)', { code: 'IMAGE_PROVIDER_DISABLED' });
  const mod = await import(pathToFileURL(resolve(String(flags['provider-module']))).href);
  return createImageProvider(mod.default ?? mod.provider ?? mod);
}

export function listAssetRequests(paths) {
  const dir = requestsDir(paths);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .sort()
    .map(f => readJson(join(dir, f)));
}

export async function main({ flags }, { provider, log = console.log, fetchImpl = fetch, env = process.env } = {}) {
  const paths = episodePaths({ series: flags.series, episode: flags.episode, root: flags.root ? resolve(flags.root) : undefined });
  if (flags.create) {
    const id = flags.id ?? `${flags.scene ?? 'ep'}-${flags.target ?? 'asset'}`;
    const { file, record } = createAssetRequest(paths, {
      id,
      scene: flags.scene,
      kind: flags.kind,
      targetKey: flags.target,
      description: flags.desc,
      referenceAsset: flags.ref,
      styleNotes: flags.style,
    });
    log(`✓ Đã tạo phiếu yêu cầu (pending-approval) → ${file}\n  Duyệt theo luật A2: node visual-editor/pipeline/asset-request.mjs --series=${flags.series} --episode=${flags.episode} --approve=${record.id}`);
    return record;
  }
  if (flags.approve) {
    const file = requestPath(paths, String(flags.approve));
    const updated = approveAssetRequest(file, { approvedBy: flags.by ?? 'user', note: flags.note ?? '' });
    log(`✓ Đã duyệt yêu cầu "${updated.id}" (approved)`);
    return updated;
  }
  if (flags.fulfill) {
    const file = requestPath(paths, String(flags.fulfill));
    const updated = await fulfillAssetRequest(file, { provider: provider ?? await resolveImageProvider(flags, env) });
    log(`✓ Đã xuất hướng dẫn/kết quả từ provider "${updated.fulfillment.provider}" cho "${updated.id}"`);
    return updated;
  }
  if (flags.import) {
    const file = requestPath(paths, String(flags.import));
    if (!flags.file) fail('--import cần --file=<png>');
    const { record, bytes } = importAssetPng(file, resolve(String(flags.file)), { tool: flags.tool ?? 'manual', provenanceKind: flags.provenance ?? 'generated', note: flags.note ?? '' });
    log(`✓ Đã nhập ảnh cho "${record.id}" (${record.import.width}×${record.import.height}, sha256 ${record.import.sha256.slice(0, 12)}…)`);
    if (!flags.upload) return record;
    if (!flags.studio || !flags.project) fail('--upload cần --studio=<http://127.0.0.1:3022> và --project=<id>');
    const uploaded = await uploadImportedAsset(file, bytes, { baseUrl: String(flags.studio), projectId: String(flags.project), fetchImpl });
    log(`✓ Đã tải lên Studio làm ứng viên (candidate) "${uploaded.upload.catalogId}" — duyệt trong Studio trước khi dùng`);
    return uploaded;
  }
  const items = listAssetRequests(paths);
  if (!items.length) log('Chưa có phiếu yêu cầu tài nguyên nào.');
  for (const r of items) log(`- [${r.status}] ${r.id} (${r.kind}) → ${r.targetKey}: ${r.description}`);
  return items;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
