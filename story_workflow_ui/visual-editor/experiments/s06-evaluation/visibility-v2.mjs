// B: pixel visibility of layers on the frame, offline. A layer is rasterised from its real alpha mask with the Studio's
// own matrices (compileFrameIR via geometry.frameElements): crop by the frame, opacity, scale and draw order (z) all act.
// What a later opaque layer covers is hidden. Studio overlay effects (cut.fx: particles, aura, lines, flash, mist) are
// not rasterised: they are translucent overlays drawn on top; their presence is reported apart and never as visibility.
import { W, H, alphaAt } from './geometry.mjs';
import { VIS } from './criteria-v2.mjs';
import { fxClass } from './assets-verified.mjs';

const RW = VIS.raster.w, RH = VIS.raster.h, CW = W / RW, CH = H / RH;

function bbox(el) {
  const xs = el.corners.map(p => p[0]), ys = el.corners.map(p => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Full opaque area of a layer in screen px² (in or out of frame), from its mask and matrix scale. */
export function ownArea(el, mask) {
  if (!mask) return 0;
  let n = 0;
  for (let i = 0; i < mask.alpha.length; i++) if (mask.alpha[i] >= VIS.alphaOn) n++;
  const det = Math.abs(el.matrix[0] * el.matrix[3] - el.matrix[1] * el.matrix[2]);
  return n * (el.asset.width / mask.width) * (el.asset.height / mask.height) * det;
}

/**
 * Visibility of every layer at one frame. els: frameElements() output (draw order = el.order).
 * Returns Map layerId -> { cells, visibleCells, frameShare, ownShare, inFrameShare, occludedShare, class, opacity }.
 */
export function visibilityAt(els, masks) {
  const sorted = [...els].sort((a, b) => b.order - a.order); // front to back
  const occluded = new Uint8Array(RW * RH);
  const out = new Map();
  for (const el of sorted) {
    const mask = masks.get(el.assetId);
    const [x0, y0, x1, y1] = bbox(el);
    const cx0 = Math.max(0, Math.floor(x0 / CW)), cy0 = Math.max(0, Math.floor(y0 / CH)), cx1 = Math.min(RW - 1, Math.ceil(x1 / CW)), cy1 = Math.min(RH - 1, Math.ceil(y1 / CH));
    let cells = 0, vis = 0, hidden = 0;
    const occNow = [];
    const visCells = [];
    if (mask && el.role !== 'background') {
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
        const a = alphaAt(el, mask, (cx + 0.5) * CW, (cy + 0.5) * CH) / 255 * el.opacity;
        if (a <= 0) continue;
        const i = cy * RW + cx;
        if (a * 255 >= VIS.alphaOn * el.opacity && a >= VIS.shownMin) { cells++; if (occluded[i]) hidden++; else { vis++; visCells.push(i); } }
        if (a >= VIS.occluderMin) occNow.push(i);
      }
    }
    for (const i of occNow) occluded[i] = 1;
    const area = ownArea(el, mask), cellArea = CW * CH;
    out.set(el.layerId, {
      layerId: el.layerId, assetId: el.assetId, index: el.index, role: el.role, element: el.element, shape: el.shape, class: fxClass(el.asset), opacity: el.opacity,
      cells, visibleCells: vis, visCells,
      frameShare: vis / (RW * RH),
      ownShare: area > 0 ? Math.min(1, vis * cellArea / area) : 0,
      inFrameShare: area > 0 ? Math.min(1, cells * cellArea / area) : 0,
      occludedShare: cells ? hidden / cells : 0,
    });
  }
  return out;
}

/** Does one layer's visibility meet its class threshold? Returns { ok, reason }. */
export function meetsVisibility(v) {
  const t = VIS.classes[v.class];
  if (!t) return { ok: v.frameShare >= VIS.slivers, reason: 'no class' };
  if (v.frameShare < VIS.slivers) return { ok: false, reason: v.inFrameShare < 0.05 ? 'ngoài khung' : v.occludedShare > 0.9 ? 'bị che hoàn toàn' : v.opacity < VIS.shownMin ? 'gần trong suốt' : 'chỉ còn vài pixel' };
  if (v.frameShare < t.frameMin) return { ok: false, reason: v.occludedShare > 0.6 ? 'bị che gần hết' : v.inFrameShare < 0.4 ? 'phần lớn ngoài khung' : 'quá nhỏ hoặc quá mờ' };
  if (v.ownShare < t.ownMin) return { ok: false, reason: v.occludedShare > 0.6 ? 'bị che gần hết' : v.inFrameShare < 0.4 ? 'phần lớn ngoài khung' : 'phần nhìn thấy quá ít' };
  return { ok: true, reason: 'nhìn thấy' };
}

/** Screen box (px) of the visible cells of one layer, for image checks; null when nothing is visible. */
export function visibleBox(v) {
  if (!v.visCells.length) return null;
  let a = RW, b = RH, c = 0, d = 0;
  for (const i of v.visCells) { const x = i % RW, y = Math.floor(i / RW); a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
  return [a * CW, b * CH, (c + 1) * CW, (d + 1) * CH];
}

/**
 * Tier 2 image check: share of fire-orange (or water-cyan) pixels of a real captured frame inside the cells that the
 * raster predicts visible for one layer. Returns { share, n } or null when the frame or the cells are missing.
 * rgb: { data, width, height } raw RGB of the captured frame (any size, cells are scaled).
 */
export function colourInCells(rgb, cells, element) {
  if (!rgb || !cells.length) return null;
  let hit = 0, n = 0;
  const sx = rgb.width / RW, sy = rgb.height / RH;
  for (const i of cells) {
    const x = Math.min(rgb.width - 1, Math.floor(((i % RW) + 0.5) * sx)), y = Math.min(rgb.height - 1, Math.floor((Math.floor(i / RW) + 0.5) * sy));
    const k = 3 * (y * rgb.width + x), r = rgb.data[k] / 255, g = rgb.data[k + 1] / 255, b = rgb.data[k + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), dd = mx - mn, s = mx ? dd / mx : 0;
    let h = 0;
    if (dd) h = mx === r ? 60 * (((g - b) / dd) % 6) : mx === g ? 60 * ((b - r) / dd + 2) : 60 * ((r - g) / dd + 4);
    if (h < 0) h += 360;
    n++;
    if (element === 'fire' ? (h >= 10 && h <= 55 && s >= 0.5 && mx >= 0.6) : (h >= 170 && h <= 225 && s >= 0.3 && mx >= 0.45)) hit++;
  }
  return { share: n ? hit / n : 0, n };
}
export const RASTER = { RW, RH, CW, CH };
