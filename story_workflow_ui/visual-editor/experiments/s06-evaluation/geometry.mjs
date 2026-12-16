// Geometry of one built S06 scene, measured on the Studio's own frame compiler (compileFrameIR, the matrices the
// canvas renderer draws with) and the existing alpha-mask builder of the critic. No intent text is read here.
import { compileFrameIR } from '../../canvas-renderer/frame-ir.mjs';
import { buildAssetAlphaMask } from '../../critic/alpha-mask.mjs';
import { abs, INPUTS } from './contract.mjs';

export const W = 1920, H = 1080;
/** Opaque alpha, face-occlusion share and occluder opacity floor reused from critic/index.mjs (FACE_OCCLUDED). */
export const ALPHA_OPAQUE = 160, FACE_OCCLUDED_MIN = 0.35, OCCLUDER_OPACITY_MIN = 0.7;
/** Face cut share reused from pipeline/draft-review.mjs (FACE_CUT_MIN). */
export const FACE_CUT_MIN = 0.1;

const NAME_RULES = [
  [/Naruto|鸣人/i, { role: 'character', who: 'naruto' }],
  [/鬼鲛|Kisame/i, { role: 'character', who: 'kisame' }],
  [/Itachi|鼬/i, { role: 'character', who: 'itachi' }],
  [/Luồng lửa phun/i, { role: 'projectile', element: 'fire', shape: 'stream' }],
  [/Cầu lửa/i, { role: 'projectile', element: 'fire', shape: 'ball' }],
  [/Biển lửa/i, { role: 'projectile', element: 'fire', shape: 'sea' }],
  [/hơi nước|mây hơi/i, { role: 'steam', element: 'water', shape: 'burst' }],
  [/Khiên cầu nước/i, { role: 'projectile', element: 'water', shape: 'shield' }],
  [/Dòng nước|vòi rồng nước/i, { role: 'projectile', element: 'water', shape: 'stream' }],
  [/Cầu nước/i, { role: 'projectile', element: 'water', shape: 'ball' }],
];

/** Role of an asset from its table entry (name and type). Never from cut intent. */
export function classify(asset) {
  if (!asset) return { role: 'unknown' };
  if (asset.type === 'backgrounds') return { role: 'background' };
  for (const [re, v] of NAME_RULES) if (re.test(asset.name ?? '')) return { ...v };
  return { role: asset.type === 'characters' ? 'character' : 'prop', who: asset.type === 'characters' ? 'other' : undefined };
}

export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const applyVec = (m, x, y) => [m[0] * x + m[2] * y, m[1] * x + m[3] * y];
export function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-9) return null;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}
const norm = v => { const l = Math.hypot(v[0], v[1]); return l > 1e-9 ? [v[0] / l, v[1] / l] : [0, 0]; };
export const angleDeg = (a, b) => Math.acos(Math.max(-1, Math.min(1, norm(a)[0] * norm(b)[0] + norm(a)[1] * norm(b)[1]))) * 180 / Math.PI;

/** Alpha masks (critic/alpha-mask.mjs) for every asset of the table, keyed by asset id. Missing media -> null. */
export async function loadMasks(assets, mediaDir = abs(INPUTS.media), maxDim = 256) {
  const masks = new Map(), cache = new Map();
  for (const [id, a] of Object.entries(assets)) masks.set(Number(id), await buildAssetAlphaMask(a, mediaDir, { maxDim, cache }));
  return masks;
}

/**
 * Shape axis of a projectile image from its alpha mask: principal axis, thickness of both ends.
 * front points from the narrow end to the wide end (jet: mouth tip -> flame head; fireball: tail -> bright head).
 * ambiguous when both ends are about as thick (e.g. water strips): then the shape gives no direction.
 */
export function projectileAxis(asset, mask) {
  if (!mask) return null;
  const pts = [];
  for (let y = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++) if (mask.alpha[y * mask.width + x] >= 128) pts.push([(x + 0.5) * asset.width / mask.width, (y + 0.5) * asset.height / mask.height]);
  if (pts.length < 20) return null;
  const c = pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length], [0, 0]);
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pts) { sxx += (x - c[0]) ** 2; syy += (y - c[1]) ** 2; sxy += (x - c[0]) * (y - c[1]); }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), axis = [Math.cos(th), Math.sin(th)];
  const t = pts.map(p => (p[0] - c[0]) * axis[0] + (p[1] - c[1]) * axis[1]);
  const tmin = Math.min(...t), tmax = Math.max(...t), L = tmax - tmin, band = 0.15 * L;
  const lo = t.filter(v => v <= tmin + band).length, hi = t.filter(v => v >= tmax - band).length;
  const ratio = Math.min(lo, hi) / Math.max(lo, hi);
  const narrowIsLo = lo < hi;
  const tip = (narrowIsLo ? pts.filter((p, i) => t[i] <= tmin + 0.03 * L) : pts.filter((p, i) => t[i] >= tmax - 0.03 * L));
  const tipPt = tip.reduce((s, p) => [s[0] + p[0] / tip.length, s[1] + p[1] / tip.length], [0, 0]);
  const front = narrowIsLo ? axis : [-axis[0], -axis[1]];
  return { center: c, axis, front, tail: tipPt, endRatio: +ratio.toFixed(3), ambiguous: ratio > 0.6, length: L };
}

/** Face rect of a character asset: its last part (the expression overlay), as critic/index.mjs resolves it. */
export function facePart(asset) {
  if (!(asset?.parts?.length >= 2)) return null;
  const p = asset.parts[asset.parts.length - 1];
  return { left: p.left ?? 0, top: p.top ?? 0, width: p.width, height: p.height };
}

/** Screen geometry of every layer at one frame, with roles from the asset table. */
export function frameElements(scene, layerMeta, assets, frame, axes = new Map()) {
  const ir = compileFrameIR(scene, frame);
  const out = [];
  // ir.layers is sorted in draw order (z, then insertion); L.order is the insertion index, so the draw position is the index here
  for (const [drawIndex, L] of ir.layers.entries()) {
    const meta = layerMeta.get(L.id);
    if (!meta) continue;
    const asset = assets[meta.assetId], cls = classify(asset), m = L.matrix;
    const corners = [[0, 0], [asset.width, 0], [asset.width, asset.height], [0, asset.height]].map(([x, y]) => apply(m, x, y));
    const el = { ...meta, layerId: L.id, ...cls, asset, matrix: m, order: drawIndex, z: L.z, opacity: L.opacity, corners,
      center: apply(m, asset.width / 2, asset.height / 2), screenH: Math.hypot(...applyVec(m, 0, asset.height)) };
    if (cls.role === 'character') {
      const f = facePart(asset);
      if (f) {
        el.face = f;
        el.faceCorners = [[f.left, f.top], [f.left + f.width, f.top], [f.left + f.width, f.top + f.height], [f.left, f.top + f.height]].map(([x, y]) => apply(m, x, y));
        el.faceH = Math.hypot(...applyVec(m, 0, f.height));
        el.mouth = apply(m, f.left + f.width / 2, f.top + 0.72 * f.height);
      }
    }
    const ax = axes.get(meta.assetId);
    if (ax && (cls.role === 'projectile' || cls.role === 'steam')) {
      el.axis = { ambiguous: ax.ambiguous, endRatio: ax.endRatio, front: norm(applyVec(m, ...ax.front)), tail: apply(m, ...ax.tail),
        ends: [apply(m, ax.center[0] - ax.axis[0] * ax.length / 2, ax.center[1] - ax.axis[1] * ax.length / 2), apply(m, ax.center[0] + ax.axis[0] * ax.length / 2, ax.center[1] + ax.axis[1] * ax.length / 2)] };
    }
    out.push(el);
  }
  return out;
}

/** Alpha of a layer at a screen point (0 outside the image). */
export function alphaAt(el, mask, x, y) {
  const inv = el.inv ?? (el.inv = invert(el.matrix));
  if (!inv || !mask) return 0;
  const [lx, ly] = apply(inv, x, y);
  if (lx < 0 || ly < 0 || lx >= el.asset.width || ly >= el.asset.height) return 0;
  const px = Math.min(mask.width - 1, Math.floor(lx / el.asset.width * mask.width)), py = Math.min(mask.height - 1, Math.floor(ly / el.asset.height * mask.height));
  return mask.alpha[py * mask.width + px];
}

/** Share of a character's face covered by opaque pixels of occluder (grid sampled in the face's own space). */
export function faceCoverage(face, occ, occMask, grid = 20) {
  let hit = 0;
  const f = face.face, m = face.matrix;
  for (let gy = 0; gy < grid; gy++) for (let gx = 0; gx < grid; gx++) {
    const [x, y] = apply(m, f.left + (gx + 0.5) / grid * f.width, f.top + (gy + 0.5) / grid * f.height);
    if (alphaAt(occ, occMask, x, y) >= ALPHA_OPAQUE) hit++;
  }
  return hit / (grid * grid);
}

/** Opaque overlap (screen px², sampled) of two layers; 0 when they do not touch. */
export function opaqueOverlap(a, b, maskA, maskB, step = 12) {
  const bb = e => { const xs = e.corners.map(p => p[0]), ys = e.corners.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  const A = bb(a), B = bb(b);
  const x0 = Math.max(A[0], B[0], 0), y0 = Math.max(A[1], B[1], 0), x1 = Math.min(A[2], B[2], W), y1 = Math.min(A[3], B[3], H);
  if (x1 <= x0 || y1 <= y0) return 0;
  let n = 0;
  for (let y = y0 + step / 2; y < y1; y += step) for (let x = x0 + step / 2; x < x1; x += step) if (alphaAt(a, maskA, x, y) >= 128 && alphaAt(b, maskB, x, y) >= 128) n++;
  return n * step * step;
}

/** Visible share of a layer's opaque area inside the frame (sampled). */
export function screenCoverage(el, mask, step = 24) {
  let n = 0, tot = 0;
  for (let y = step / 2; y < H; y += step) for (let x = step / 2; x < W; x += step) { tot++; if (alphaAt(el, mask, x, y) >= 128) n++; }
  return n / tot;
}

/** Effects active at a frame (raw fx objects as built by the adapter; ids are `${tag}-${cutId}-${k}`). */
export function activeEffects(scene, frame) {
  return (scene.effects ?? []).filter(fx => fx.from <= frame && frame < fx.to);
}
