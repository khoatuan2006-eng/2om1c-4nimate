// Compile a frozen plan with stand-in sprites (no PSD, no Studio, no audio). Cameras on a locked stage depend only on
// where people stand, their heights and the shot — never on pixels — so the Stage IR cameras match the real render
// for figures of default height (a registry heightScale for a real asset name is not applied to stand-ins).
import { createHash } from 'node:crypto';
import { buildScene } from '../../../studio/src/scene-plan.mjs';

const item = (seed, name) => ({ id: createHash('sha256').update(seed).digest('hex'), name, width: 100, height: 100, bbox: [0, 0, 100, 100] });

export async function standInStageIR(frozenPlan, timingLock = null) {
  const plan = structuredClone(frozenPlan);
  for (const key of ['timing', 'bgm', 'ambience']) delete plan[key];
  const cutsOf = b => (Array.isArray(b.cuts) && b.cuts.length ? b.cuts : [b]);
  for (const b of plan.beats) {
    b.frames = timingLock?.beats?.[b.id]?.frames ?? b.frames ?? 90;
    for (const key of ['sfx', 'voice']) delete b[key];
    for (const c of b.cuts ?? []) delete c.sfx;
  }
  const uses = new Map(), use = asset => uses.get(asset) ?? uses.set(asset, { poses: new Set(), faces: new Set() }).get(asset);
  for (const c of Object.values(plan.cast ?? {})) use(c.asset);
  const props = new Set();
  for (const b of plan.beats) for (const c of cutsOf(b)) {
    for (const a of c.actors ?? []) { const u = use(plan.cast[a.who].asset); if (a.pose) u.poses.add(a.pose); if (a.face) u.faces.add(a.face); }
    for (const p of c.props ?? []) props.add(p.prop);
  }
  const locations = new Set([plan.location?.asset, ...plan.beats.flatMap(b => cutsOf(b).map(c => c.location?.asset ?? (typeof c.location === 'string' ? c.location : undefined)))].filter(Boolean));
  const catalog = [
    ...[...locations].map(id => ({ id, name: id, type: 'backgrounds', canvas: [1920, 1080], groups: { layers: [item(id, 'bg')] } })),
    ...[...uses].map(([id, u]) => ({ id, name: id, type: 'characters', canvas: [400, 1100], groups: { poses: [...u.poses].map(p => item(id + '|p|' + p, p)), faces: [...u.faces].map(f => item(id + '|f|' + f, f)) } })),
    ...[...props].map(id => ({ id, name: id, type: 'props', canvas: [300, 300], groups: { layers: [item(id, 'prop')] } })),
  ];
  const prepareSelections = async requests => Object.fromEntries(Object.entries(requests).map(([key, r]) => {
    const o = catalog.find(c => c.id === r.catalogId), [width, height] = o?.canvas ?? [300, 300];
    return [key, { name: o?.name ?? key, type: o?.type ?? 'props', width, height, parts: [{ src: `library-assets/${'a'.repeat(64)}.png`, left: 0, top: 0, width, height }] }];
  }));
  return (await buildScene(plan, { catalog, prepareSelections, includeStageIR: true })).stageIR;
}
