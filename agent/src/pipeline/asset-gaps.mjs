// Asset gaps (Chặng 2): when the story needs a pose/face/prop the PSD library does not have, repeating director
// repairs cannot fix it. After the same missing name is rejected twice (or a human labels a defect owner:"asset"),
// open a Rule A2 asset request (status pending-approval: nothing is extracted or generated until the user approves).
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createAssetRequest, requestPath } from './asset-request.mjs';

const MISSING_RE = /([\p{L}\w-]+) "([^"]+)" không có trong ([^.]+?)\. Có:/u;

/** Parse Studio's "pose "X" không có trong <asset>. Có: …" rejection. */
export function parseMissingAsset(message) {
  const m = MISSING_RE.exec(String(message ?? ''));
  return m ? { field: m[1], ref: m[2], asset: m[3].trim() } : null;
}

const gapId = (scene, key) => `gap-${scene}-${createHash('sha256').update(key).digest('hex').slice(0, 10)}`;

/** Counts repeated rejections of the same missing name; returns the gap once it reached `threshold`. */
export function createGapTracker({ threshold = 2 } = {}) {
  const seen = new Map();
  return {
    note(message) {
      const gap = parseMissingAsset(message);
      if (!gap) return null;
      const key = `${gap.asset}|${gap.field}|${gap.ref}`;
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return n === threshold ? gap : null;
    },
  };
}

/** Open (once) a pending-approval A2 request for a missing asset. Idempotent per scene + name. */
export function openGapRequest(paths, { scene, field, ref, asset, who = null, note = '' }) {
  const id = gapId(scene, `${asset}|${field}|${ref}`);
  if (existsSync(requestPath(paths, id))) return { id, existed: true, file: requestPath(paths, id) };
  const kind = field === 'prop' || /prop|đạo cụ/i.test(field) ? 'prop-png' : 'sprite-overlay';
  const { file } = createAssetRequest(paths, {
    id, scene, kind, targetKey: who ?? asset,
    description: `Cảnh ${scene} cần ${field} "${ref}" cho ${who ?? asset} nhưng thư viện PSD "${asset}" không có. ${note}`.trim(),
    referenceAsset: asset,
    styleNotes: 'Tìm trong kho PSD trước (psd_archive_search); chỉ tạo mới khi không có. Chờ người dùng duyệt (A2).',
  });
  return { id, existed: false, file };
}

/** Human-labelled defects owned by "asset" → requests (one per cut). */
export function gapsFromLabels(paths, labels) {
  return (labels?.defects ?? []).filter(d => d.owner === 'asset').map(d => openGapRequest(paths, {
    scene: labels.scene, field: 'pose', ref: d.note || d.cutId, asset: d.asset ?? 'chưa rõ', who: d.who ?? null, note: `Nhãn tay ở ${d.cutId} [${d.ruleId}].`,
  }));
}
