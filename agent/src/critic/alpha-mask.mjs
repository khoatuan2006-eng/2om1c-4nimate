// Sprite alpha-mask loader and face occlusion estimator for P3.1 Critic Engine.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';

const mediaPath = (directory, src) => resolve(directory, String(src ?? '').replace(/^\/+/, ''));

const assetKey = asset => `${asset.width}x${asset.height}|` + (asset.parts ?? []).map(p => `${p.src}@${p.left ?? 0},${p.top ?? 0},${p.width},${p.height}`).join(';');

/**
 * Build a downscaled alpha mask { width, height, alpha: Uint8Array } for a multi-part asset.
 * Returns null if mediaDirectory is missing or any asset PNG file is not on disk.
 */
export async function buildAssetAlphaMask(asset, mediaDirectory, { maxDim = 256, cache = new Map() } = {}) {
  if (!asset || !mediaDirectory || !(asset.parts?.length) || !(asset.width > 0 && asset.height > 0)) return null;
  const key = `${maxDim}|${assetKey(asset)}`;
  if (cache.has(key)) return cache.get(key);

  const composites = [];
  for (const part of asset.parts) {
    if (!part?.src) return null;
    const filePath = mediaPath(mediaDirectory, part.src);
    if (!existsSync(filePath)) return null;
    const pw = Math.max(1, Math.round(part.width));
    const ph = Math.max(1, Math.round(part.height));
    let partBuf = await sharp(filePath).ensureAlpha().resize(pw, ph, { fit: 'fill' }).png().toBuffer();
    const pl = Math.round(part.left ?? 0);
    const pt = Math.round(part.top ?? 0);
    const x0 = Math.max(0, pl), y0 = Math.max(0, pt);
    const x1 = Math.min(Math.round(asset.width), pl + pw);
    const y1 = Math.min(Math.round(asset.height), pt + ph);
    if (x1 <= x0 || y1 <= y0) continue;
    if (x0 > pl || y0 > pt || x1 < pl + pw || y1 < pt + ph) {
      partBuf = await sharp(partBuf).extract({ left: x0 - pl, top: y0 - pt, width: x1 - x0, height: y1 - y0 }).png().toBuffer();
    }
    composites.push({ input: partBuf, left: x0, top: y0 });
  }

  const fullW = Math.max(1, Math.round(asset.width));
  const fullH = Math.max(1, Math.round(asset.height));
  const fullPng = await sharp({ create: { width: fullW, height: fullH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(composites)
    .png()
    .toBuffer();

  const scale = Math.min(1, maxDim / Math.max(fullW, fullH));
  const mw = Math.max(1, Math.round(fullW * scale));
  const mh = Math.max(1, Math.round(fullH * scale));
  const { data, info } = await sharp(fullPng).resize(mw, mh, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  const alpha = new Uint8Array(info.width * info.height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
  const mask = { width: info.width, height: info.height, alpha };
  cache.set(key, mask);
  return mask;
}

/**
 * Preload alpha masks for layers in a compiled document.
 * @returns {Promise<Map<string, { width: number, height: number, alpha: Uint8Array }>>}
 */
export async function preloadAlphaMasks(document, mediaDirectory, { layerIds = null, maxDim = 256, cache = new Map() } = {}) {
  const masks = new Map();
  const layers = document?.layers ?? {};
  const filterSet = layerIds ? new Set(layerIds) : null;
  for (const [id, layer] of Object.entries(layers)) {
    if (filterSet && !filterSet.has(id)) continue;
    if (!layer?.asset || layer.asset.type === 'backgrounds') continue;
    const mask = await buildAssetAlphaMask(layer.asset, mediaDirectory, { maxDim, cache });
    if (mask) masks.set(id, mask);
  }
  return masks;
}

/**
 * Compute alpha overlap statistics over faceRect against mask inside occRect:
 * - opaqueRatio: fraction of faceRect samples with alpha >= alphaThreshold (default 160, ~63% opacity)
 * - meanAlpha: mean alpha [0..255] over all faceRect samples
 */
export function computeAlphaOverlapStats(faceRect, occRect, mask, { flipX = false, alphaThreshold = 160, grid = 32 } = {}) {
  if (!faceRect || !occRect || !mask || faceRect.width <= 0 || faceRect.height <= 0 || occRect.width <= 0 || occRect.height <= 0) {
    return { opaqueRatio: 0, meanAlpha: 0 };
  }
  let hits = 0;
  let sumAlpha = 0;
  const total = grid * grid;
  for (let gy = 0; gy < grid; gy++) {
    const sy = faceRect.top + ((gy + 0.5) / grid) * faceRect.height;
    if (sy < occRect.top || sy >= occRect.top + occRect.height) continue;
    const v = (sy - occRect.top) / occRect.height;
    const py = Math.min(mask.height - 1, Math.max(0, Math.floor(v * mask.height)));
    for (let gx = 0; gx < grid; gx++) {
      const sx = faceRect.left + ((gx + 0.5) / grid) * faceRect.width;
      if (sx < occRect.left || sx >= occRect.left + occRect.width) continue;
      let u = (sx - occRect.left) / occRect.width;
      if (flipX) u = 1 - u;
      const px = Math.min(mask.width - 1, Math.max(0, Math.floor(u * mask.width)));
      const a = mask.alpha[py * mask.width + px];
      sumAlpha += a;
      if (a >= alphaThreshold) hits++;
    }
  }
  return { opaqueRatio: hits / total, meanAlpha: sumAlpha / total };
}

/**
 * Estimate the fraction of faceRect covered by opaque pixels (alpha >= alphaThreshold) of mask inside occRect.
 */
export function computeAlphaOverlapRatio(faceRect, occRect, mask, opts = {}) {
  return computeAlphaOverlapStats(faceRect, occRect, mask, opts).opaqueRatio;
}
