// Two observers with one interface. observe(take, ci, frames) -> { [frame]: { fx: {[j]: F}, chars: {[j]: C} } }
//  F (an action FX layer as seen): { n, share, centroid, pcaAxis, texAxis, aniso, ends, bright, radius, cover: {[charJ]: share} }
//  C (a character, always declared: the image cannot locate a mouth without a model): { who, mouth, faceH, faceCenter, faceCorners, z, op }
// image observer: real Studio stills of a MEASUREMENT copy of the take (full + one still per hidden FX layer); the
//   difference is what that layer really adds to the frame (after crop, occlusion, opacity and Studio fx on top).
// declared observer (ablation): the same features from the declared tuples (geometry.frameElements + alpha masks).
import { buildScene } from '../../../../s06-evaluation/adapter.mjs';
import { frameElements, alphaAt, apply, W, H } from '../../../../s06-evaluation/geometry.mjs';

export const CELL = 6;                 // analysis grid in 1920x1080 px (320x180 cells)
export const GW = W / CELL, GH = H / CELL;
export const DIFF_ON = 20;             // per-pixel max channel difference counted as "changed" (identical renders give 0)
export const CELL_ON = 0.15;           // share of a cell's pixels that must change (thin jet tips are 1-2 px wide)
const norm = v => { const l = Math.hypot(v[0], v[1]); return l > 1e-9 ? [v[0] / l, v[1] / l] : [0, 0]; };

/** Character facts at a frame from the declared geometry (both observers). */
export function charFacts(els) {
  const out = {};
  for (const e of els) if (e.role === 'character' && e.face) {
    const fc = e.faceCorners, cx = fc.reduce((s, p) => s + p[0], 0) / 4, cy = fc.reduce((s, p) => s + p[1], 0) / 4;
    out[e.index] = { who: e.who, mouth: e.mouth, faceH: e.faceH, faceCenter: [cx, cy], faceCorners: fc, z: e.z, order: e.order, op: e.opacity, center: e.center };
  }
  return out;
}

/** Features of a set of on-cells (cell indices) with optional pixel access for texture/brightness. */
export function cellFeatures(cells, pix = null) {
  const n = cells.length;
  if (!n) return { n: 0, share: 0 };
  const pts = cells.map(i => [((i % GW) + 0.5) * CELL, (Math.floor(i / GW) + 0.5) * CELL]);
  const c = pts.reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n], [0, 0]);
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pts) { sxx += (x - c[0]) ** 2; syy += (y - c[1]) ** 2; sxy += (x - c[0]) * (y - c[1]); }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), pcaAxis = [Math.cos(th), Math.sin(th)];
  const f = { n, share: n / (GW * GH), centroid: c, pcaAxis, pts };
  const t = pts.map(p => (p[0] - c[0]) * pcaAxis[0] + (p[1] - c[1]) * pcaAxis[1]);
  f.radius = Math.max(...t.map(Math.abs));
  if (pix) {
    // structure tensor of luminance inside the visible cells: streak direction is normal to the dominant gradient
    const { data, width, height, scale } = pix, L = (x, y) => { const k = 4 * (y * width + x); return (data[k] + data[k + 1] + data[k + 2]) / 3; };
    let jxx = 0, jyy = 0, jxy = 0, bw = 0, bx = 0, by = 0;
    const r = Math.max(1, Math.round(CELL * scale / 2));
    for (const [X, Y] of pts) {
      const px = Math.round(X * scale), py = Math.round(Y * scale);
      for (let dy = -r; dy <= r; dy += 1) for (let dx = -r; dx <= r; dx += 1) {
        const x = px + dx, y = py + dy;
        if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue;
        const gx = L(x + 1, y) - L(x - 1, y), gy = L(x, y + 1) - L(x, y - 1);
        jxx += gx * gx; jyy += gy * gy; jxy += gx * gy;
      }
      if (px >= 0 && py >= 0 && px < width && py < height) { const w = (L(px, py) / 255) ** 4; bw += w; bx += w * X; by += w * Y; }
    }
    const tg = 0.5 * Math.atan2(2 * jxy, jxx - jyy), tr = jxx + jyy, det = Math.sqrt((jxx - jyy) ** 2 + 4 * jxy * jxy);
    f.texAxis = [-Math.sin(tg), Math.cos(tg)];
    f.aniso = tr > 0 ? det / tr : 0;
    f.bright = bw > 0 ? [bx / bw, by / bw] : c;
  }
  return f;
}

/** Visible source end of a stream-like set of points along a flight direction: centroid of the trailing 5%. */
export function sourceBand(f, flight) {
  const t = f.pts.map(p => p[0] * flight[0] + p[1] * flight[1]);
  const lo = Math.min(...t), hi = Math.max(...t), band = lo + 0.05 * (hi - lo) + CELL;
  return f.pts.filter((p, i) => t[i] <= band);
}
export function sourceEnd(f, flight) {
  const sel = sourceBand(f, flight);
  return sel.reduce((s, p) => [s[0] + p[0] / sel.length, s[1] + p[1] / sel.length], [0, 0]);
}
/** Thickness ratio of the two ends along an axis (narrow end first): returns sign +1 when the narrow end is at the low side. */
export function narrowSign(f, axis) {
  const t = f.pts.map(p => (p[0] - f.centroid[0]) * axis[0] + (p[1] - f.centroid[1]) * axis[1]);
  const lo = Math.min(...t), hi = Math.max(...t), b = 0.15 * (hi - lo);
  const nlo = t.filter(v => v <= lo + b).length, nhi = t.filter(v => v >= hi - b).length;
  return { sign: nlo <= nhi ? 1 : -1, ratio: Math.min(nlo, nhi) / Math.max(1, Math.max(nlo, nhi)) };
}

/** Share of a face quad covered by on-cells. */
export function faceCover(corners, onSet, grid = 12) {
  let hit = 0;
  const [a, b, , d] = corners;
  for (let gy = 0; gy < grid; gy++) for (let gx = 0; gx < grid; gx++) {
    const u = (gx + 0.5) / grid, v = (gy + 0.5) / grid;
    const x = a[0] + u * (b[0] - a[0]) + v * (d[0] - a[0]), y = a[1] + u * (b[1] - a[1]) + v * (d[1] - a[1]);
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    if (cx >= 0 && cy >= 0 && cx < GW && cy < GH && onSet.has(cy * GW + cx)) hit++;
  }
  return hit / (grid * grid);
}

/** Copy of a take where one layer of each listed cut is invisible (measurement only, never returned as output). */
export function hiddenCopy(take, hide) {
  const m = structuredClone(take);
  for (const [ci, j] of hide) { const l = m.cuts[ci].layers[j]; l[7] = 0; if (l[8] && typeof l[8] === 'object') l[8].o = 0; }
  return m;
}

/** Per-cell "changed" mask between two decoded stills (RGBA, any scale). */
export function diffCells(A, B) {
  const { width, height, scale } = A, counts = new Uint16Array(GW * GH), tot = new Uint16Array(GW * GH);
  for (let y = 0; y < height; y++) {
    const cy = Math.min(GH - 1, Math.floor(y / scale / CELL));
    for (let x = 0; x < width; x++) {
      const k = 4 * (y * width + x), i = cy * GW + Math.min(GW - 1, Math.floor(x / scale / CELL));
      tot[i]++;
      const d = Math.max(Math.abs(A.data[k] - B.data[k]), Math.abs(A.data[k + 1] - B.data[k + 1]), Math.abs(A.data[k + 2] - B.data[k + 2]));
      if (d > DIFF_ON) counts[i]++;
    }
  }
  const cells = [];
  for (let i = 0; i < GW * GH; i++) if (tot[i] && counts[i] / tot[i] >= CELL_ON) cells.push(i);
  return cells;
}

export const isActionFx = (cls, assets, l) => cls(assets[l[0]]).role === 'projectile';

/** Declared observer (ablation): features from the tuples. */
export function declaredObserver(ctx) {
  const { template, assets, masks, axes, classify } = ctx;
  return {
    kind: 'declared', stills: 0,
    async observe(take, ci, frames, fxIdx) {
      const { scene, layerMeta } = buildScene(take, { template, assets, tag: 'D' });
      const out = {};
      for (const f of frames) {
        const els = frameElements(scene, layerMeta, assets, f, axes).filter(e => e.cutId === take.cuts[ci].id);
        const chars = charFacts(els), fx = {};
        for (const j of fxIdx) {
          const e = els.find(x => x.index === j); if (!e) continue;
          const mask = masks.get(e.assetId), cells = [];
          if (e.opacity >= 0.35) for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) if (alphaAt(e, mask, (cx + 0.5) * CELL, (cy + 0.5) * CELL) >= 128) cells.push(cy * GW + cx);
          const F = cellFeatures(cells);
          if (e.axis) { F.declAxis = e.axis; F.texAxis = norm([e.axis.ends[1][0] - e.axis.ends[0][0], e.axis.ends[1][1] - e.axis.ends[0][1]]); F.aniso = 1; F.bright = F.n ? [F.centroid[0] + e.axis.front[0] * 50, F.centroid[1] + e.axis.front[1] * 50] : null; }
          const on = new Set(cells); F.cover = {};
          for (const [cj, C] of Object.entries(chars)) if (e.order > C.order) F.cover[cj] = faceCover(C.faceCorners, on);
          fx[j] = F;
        }
        out[f] = { fx, chars };
      }
      return out;
    },
  };
}

/** Image observer: stills of measurement copies through opts.capture. */
export function imageObserver(ctx, capture, readPixels) {
  const { template, assets, axes } = ctx;
  const self = {
    kind: 'image', newImages: 0, cacheHits: 0, captureMs: 0, calls: 0,
    async stills(take, frames) {
      const t0 = performance.now(), r = await capture(take, frames, { keepBrowser: true });
      self.newImages += r.newImages; self.cacheHits += r.cacheHits; self.captureMs += performance.now() - t0; self.calls++;
      return r.files;
    },
    async observe(take, ci, frames, fxIdx) {
      const { scene, layerMeta } = buildScene(take, { template, assets, tag: 'I' });
      const full = await self.stills(take, frames);
      const out = {};
      const pixFull = {};
      for (const f of frames) pixFull[f] = await readPixels(full[f]);
      for (const f of frames) {
        const els = frameElements(scene, layerMeta, assets, f, axes).filter(e => e.cutId === take.cuts[ci].id);
        out[f] = { fx: {}, chars: charFacts(els), els };
      }
      for (const j of fxIdx) {
        const files = await self.stills(hiddenCopy(take, [[ci, j]]), frames);
        for (const f of frames) {
          const cells = diffCells(pixFull[f], await readPixels(files[f]));
          const F = cellFeatures(cells, pixFull[f]), on = new Set(cells);
          // confidence: visible cells against the declared in-frame cells of the same layer (occlusion by later layers/fx)
          const e = out[f].els.find(x => x.index === j);
          if (e) { F.declAxis = e.axis ?? null; let dn = 0; const mask = ctx.masks.get(e.assetId);
            for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) if (alphaAt(e, mask, (cx + 0.5) * CELL, (cy + 0.5) * CELL) >= 128) dn++;
            F.declN = dn; F.visFrac = dn ? F.n / dn : 0; }
          F.cover = {};
          for (const [cj, C] of Object.entries(out[f].chars)) F.cover[cj] = faceCover(C.faceCorners, on);
          out[f].fx[j] = F;
        }
      }
      for (const f of frames) delete out[f].els;
      return out;
    },
  };
  return self;
}
