// Cheap pixel checks on frames Stage 5 already captured (no extra render): blank frames, extreme exposure,
// flat contrast and near-duplicate consecutive cuts (difference hash). Findings feed the review packet and the repair brief.
import sharp from 'sharp';

export const PIXEL_THRESHOLDS = Object.freeze({
  blankStd: 4,        // almost no variation at all
  darkMean: 18,       // 0..255 luma
  brightMean: 238,
  flatStd: 12,        // very low contrast
  dupHamming: 4,      // of 64 dHash bits
});

/** Luma statistics + 64-bit difference hash of one encoded image (PNG/JPEG buffer). */
export async function analyzeFrame(buffer) {
  const stats = await sharp(buffer).resize(64, 36, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const px = stats.data;
  let sum = 0;
  for (const v of px) sum += v;
  const mean = sum / px.length;
  let varSum = 0;
  for (const v of px) varSum += (v - mean) ** 2;
  const std = Math.sqrt(varSum / px.length);
  const small = await sharp(buffer).resize(9, 8, { fit: 'fill' }).greyscale().raw().toBuffer();
  let hash = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) hash = (hash << 1n) | (small[y * 9 + x] > small[y * 9 + x + 1] ? 1n : 0n);
  return { mean: +mean.toFixed(1), std: +std.toFixed(1), dhash: hash.toString(16).padStart(16, '0') };
}

export function hammingHex(a, b) {
  let x = BigInt('0x' + a) ^ BigInt('0x' + b), n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

/**
 * @param {{buffer: Buffer, cutId: string}[]} shots one representative frame per cut, in timeline order
 * @returns {{cutId, check, severity, observed, ruleId}[]}
 */
export async function pixelFindings(shots, thresholds = PIXEL_THRESHOLDS) {
  const out = [], analyzed = [];
  for (const s of shots) {
    try { analyzed.push({ cutId: s.cutId, ...(await analyzeFrame(s.buffer)) }); }
    catch (e) { out.push({ cutId: s.cutId, check: 'decode', severity: 'major', ruleId: 'A5', observed: `không đọc được khung: ${e.message}` }); }
  }
  for (const [i, f] of analyzed.entries()) {
    if (f.std < thresholds.blankStd) out.push({ cutId: f.cutId, check: 'blank', severity: 'blocker', ruleId: 'A5', observed: `khung gần như một màu (độ lệch sáng ${f.std}, sáng TB ${f.mean}) — nghi thiếu layer/nền` });
    else if (f.mean < thresholds.darkMean) out.push({ cutId: f.cutId, check: 'too-dark', severity: 'major', ruleId: 'A5', observed: `khung quá tối (sáng TB ${f.mean}/255)` });
    else if (f.mean > thresholds.brightMean) out.push({ cutId: f.cutId, check: 'too-bright', severity: 'major', ruleId: 'A5', observed: `khung cháy sáng (sáng TB ${f.mean}/255)` });
    else if (f.std < thresholds.flatStd) out.push({ cutId: f.cutId, check: 'flat', severity: 'minor', ruleId: 'A5', observed: `tương phản rất thấp (độ lệch ${f.std}) — kiểm mood/lighting chồng lớp` });
    const prev = analyzed[i - 1];
    // a flat frame hashes like any smooth gradient, so duplicate detection needs detail on both sides
    if (prev && prev.std >= thresholds.flatStd && f.std >= thresholds.flatStd && hammingHex(prev.dhash, f.dhash) <= thresholds.dupHamming) out.push({ cutId: f.cutId, check: 'near-duplicate', severity: 'major', ruleId: 'D1', observed: `gần trùng hình cut trước ${prev.cutId} (khác ${hammingHex(prev.dhash, f.dhash)}/64 bit) — cut không đổi khung/hành động` });
  }
  return out;
}
