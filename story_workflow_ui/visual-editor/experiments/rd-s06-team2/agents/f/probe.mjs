// Declared-geometry probe on the Studio's own frame compiler (via the allowed geometry.mjs + adapter.mjs). No pixels,
// no capture: it reads the matrices the canvas renderer would draw with.
import { buildScene } from '../../../s06-evaluation/adapter.mjs';
import { frameElements, loadMasks, projectileAxis, classify, faceCoverage, apply, alphaAt, ALPHA_OPAQUE } from '../../../s06-evaluation/geometry.mjs';

export async function makeProbe({ template, assets, mediaDir, allowedIds }) {
  const sub = Object.fromEntries(allowedIds.map(i => [i, assets[i]]));
  const masks = await loadMasks(sub, mediaDir);
  const axes = new Map();
  for (const id of allowedIds) { const c = classify(assets[id]); if (c.role === 'projectile' || c.role === 'steam') { const ax = projectileAxis(assets[id], masks.get(id)); if (ax) axes.set(id, ax); } }
  /** Elements of one cut at one frame (index = layer index in the cut). */
  const cutElements = (cut, frame) => {
    const { scene, layerMeta } = buildScene({ cuts: [cut] }, { template, assets, tag: 'F' });
    const els = frameElements(scene, layerMeta, assets, frame, axes);
    return els.sort((a, b) => a.index - b.index);
  };
  /** Element of a single static layer (no end keyframe), for solving rotation/position. */
  const staticEl = (cut, layer) => {
    const l = layer.slice(0, 8);
    return cutElements({ id: cut.id, from: cut.from, to: cut.to, layers: [l], fx: [] }, cut.from)[0];
  };
  const coverage = (faceEl, occEl) => faceCoverage(faceEl, occEl, masks.get(occEl.assetId));
  /** Share of the HEAD region (face part grown around its centre) under opaque pixels of occEl: a margin for big FX. */
  const headCoverage = (faceEl, occEl, grow = 1.6, grid = 16) => {
    const f = faceEl.face, m = faceEl.matrix, mask = masks.get(occEl.assetId); let hit = 0;
    const cx = f.left + f.width / 2, cy = f.top + f.height / 2, w = f.width * grow, h = f.height * grow;
    for (let gy = 0; gy < grid; gy++) for (let gx = 0; gx < grid; gx++) { const [x, y] = apply(m, cx - w / 2 + (gx + 0.5) / grid * w, cy - h / 2 + (gy + 0.5) / grid * h); if (alphaAt(occEl, mask, x, y) >= ALPHA_OPAQUE) hit++; }
    return hit / (grid * grid);
  };
  return { masks, axes, cutElements, staticEl, coverage, headCoverage, classify: id => classify(assets[id]) };
}
export const angOf = v => Math.atan2(v[1], v[0]) * 180 / Math.PI;
export const wrap = a => { let x = ((a + 180) % 360 + 360) % 360 - 180; return x === -180 ? 180 : x; };
