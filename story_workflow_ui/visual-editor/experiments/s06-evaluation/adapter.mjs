// Offline adapter: take-schema timeline -> Studio preview project, the same mapping as buildScene() in the E2 copy
// (scratch/S06-director-E2/harness.mjs). Re-implemented here because the harness module runs a CLI at import time and
// does not export buildScene; adapter.test.mjs compares both on the same input. No dependency on Team 1 modules.
import { templateCuts } from './contract.mjs';

/**
 * @returns {{ project, scene, problems: string[], layerMeta: Map<string,{cutId,index,assetId,end:boolean}> }}
 */
export function buildScene(take, { template, assets, tag = 'T2' }) {
  const T = template.scenes[0], CUTS = templateCuts(template);
  const layers = {}, effects = [], problems = [], layerMeta = new Map();
  for (const cut of take.cuts ?? []) {
    const ref = CUTS.find(c => c.id === cut.id);
    if (!ref) { problems.push(`unknown cut ${cut.id}`); continue; }
    const { from, to } = ref;
    (cut.layers ?? []).forEach((l, j) => {
      const [aid, cx, cy, h, rot = 0, z = j, flip = 0, op = 1, end] = l;
      const a = assets[aid];
      if (!a) { problems.push(`${cut.id}: asset ${aid} không có trong bảng`); return; }
      const sc = v => v / a.height, bx = v => v - a.width / 2, by = v => v - a.height / 2;
      const base = { x: bx(cx), y: by(cy), scale: sc(h), rotation: rot, z, flipX: Boolean(flip), opacity: op };
      const keys = {};
      if (end && typeof end === 'object') {
        const e = { x: bx(end.x ?? cx), y: by(end.y ?? cy), scale: sc(end.h ?? h), rotation: end.r ?? rot, opacity: end.o ?? op };
        for (const k of ['x', 'y', 'scale', 'rotation', 'opacity']) keys[k] = [{ frame: from, value: base[k], easing: 'smooth' }, { frame: to - 1, value: e[k], easing: 'smooth' }];
      }
      const id = `EP09-S06/shot-${from}/op-${tag}-${j + 1}`;
      layers[id] = { base, asset: { ...a, from, to, left: 0, top: 0 }, keys };
      layerMeta.set(id, { cutId: cut.id, index: j, assetId: Number(aid), end: Boolean(end && typeof end === 'object') });
    });
    for (const [k, fx] of (cut.fx ?? []).entries()) {
      const f = Math.max(from, fx.from ?? from), t = Math.min(to, fx.to ?? to);
      effects.push({ ...fx, from: f, to: t > f ? t : to, z: 8400, id: `${tag}-${cut.id}-${k}` });
    }
  }
  const scene = { ...structuredClone(T), effects, document: { ...structuredClone(T.document), layers } };
  const project = { ...structuredClone(template), id: `preview-S06-${tag}`, title: `S06 ${tag}`, scenes: [scene] };
  return { project, scene, problems, layerMeta };
}
