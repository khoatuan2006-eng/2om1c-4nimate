// Pluggable Asset Request Gate (Rule A2): create -> user approve -> fulfill via provider.
//   node visual-editor/pipeline/asset-request.mjs --series=<s> --episode=<e> --create --id=req-01 --scene=S03 --kind=prop-png --target=frogWallet --desc="Ví cóc xanh mở miệng"
//   node visual-editor/pipeline/asset-request.mjs --series=<s> --episode=<e> --approve=req-01 [--note="OK"]
//   node visual-editor/pipeline/asset-request.mjs --series=<s> --episode=<e> --fulfill=req-01
//   node visual-editor/pipeline/asset-request.mjs --series=<s> --episode=<e> --list
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { episodePaths, fail, nowIso, readJson, runCli, writeJson } from './common.mjs';

export const ASSET_REQUEST_KINDS = Object.freeze(['sprite-overlay', 'prop-png', 'background-empty']);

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

export function listAssetRequests(paths) {
  const dir = requestsDir(paths);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .sort()
    .map(f => readJson(join(dir, f)));
}

export async function main({ flags }, { provider = manualPromptProvider, log = console.log } = {}) {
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
    const updated = await fulfillAssetRequest(file, { provider });
    log(`✓ Đã xuất hướng dẫn/kết quả từ provider "${updated.fulfillment.provider}" cho "${updated.id}"`);
    return updated;
  }
  const items = listAssetRequests(paths);
  if (!items.length) log('Chưa có phiếu yêu cầu tài nguyên nào.');
  for (const r of items) log(`- [${r.status}] ${r.id} (${r.kind}) → ${r.targetKey}: ${r.description}`);
  return items;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runCli(args => main(args));
