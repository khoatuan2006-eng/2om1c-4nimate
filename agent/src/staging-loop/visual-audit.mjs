// Visual audit of a compiled scene, measured on the same geometry Studio renders.
// Every visible layer is placed with screenTransform (CreatedScene's matrix) and trimmed to the alpha bounds of its
// artwork; the background's set marks are mapped through the real camera of that frame (stage-space.mjs). A finding is
// a measurement with code, numbers and threshold. What geometry cannot see (the story action itself, V10) is reported
// as UNASSESSED, never as a pass.
import sharp from 'sharp';
import { resolve } from 'node:path';
import { valueAt } from '../../../studio/src/model.mjs';
import { visibleInHierarchy } from '../../../studio/src/composition/scene-graph.mjs';
import { screenTransform } from '../../../studio/src/composition/screen-transform.mjs';
import { effectiveZ } from '../../../studio/src/authoring/layer-order.mjs';
import { bubbleBox } from '../../../studio/src/scene-compiler/bubble-solver.mjs';
import { inPolygon, overlapArea, boxArea, arrBox, personHeightAt } from './set-marks.mjs';
import { cameraAt, boxToStage, polyToScreen } from './stage-space.mjs';

export const V_CODES = Object.freeze({
  V01: 'Chân nhân vật không tiếp xúc mặt sàn hợp lệ',
  V02: 'Nhân vật/đạo cụ đứng trên bàn, ghế hoặc chỗ đỡ sai',
  V03: 'Đạo cụ có tỷ lệ bất hợp lý',
  V04: 'Bóng thoại che mặt',
  V05: 'Nhân vật chồng lên nhau bất hợp lý',
  V06: 'Sai quan hệ chiều sâu và che khuất',
  V07: 'Khoảng cách không phù hợp với tương tác đã khai báo',
  V08: 'Đạo cụ che phần quan trọng của nhân vật',
  V09: 'Chủ thể chính bị cắt hoặc ra khỏi khung',
  V10: 'Hành động trong truyện không xuất hiện trên hình',
  C10: 'Đạo cụ dàn cảnh bị nhân bản: một vật đạo diễn khai báo hiện thành nhiều vật',
});
// Thresholds are constants of the bench: the same numbers measure before and after a repair.
export const LIMITS = Object.freeze({
  feetVisibleMargin: 4, propScaleTolerance: 0.35, overlapSameDepth: 0.25, sameDepthDy: 40,
  nearerDy: 20, occluderOverlap: 0.05, propOverFace: 0.10, propOverBody: 0.30, faceCut: 0.10,
});

const W = 1920, H = 1080;
const alphaCache = new Map();

/** Alpha bounds of an asset as fractions of its own box (union of its parts), read once per artwork. */
export async function alphaBounds(asset, mediaDirectory) {
  const key = asset.parts.map(p => `${p.src}@${p.left},${p.top},${p.width},${p.height}`).join('|') + `#${asset.width}x${asset.height}`;
  if (alphaCache.has(key)) return alphaCache.get(key);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const part of asset.parts) {
    const { data, info } = await sharp(resolve(mediaDirectory, part.src)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const sx = part.width / info.width, sy = part.height / info.height;
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3] <= 40) continue;
      const ax = part.left + x * sx, ay = part.top + y * sy;
      if (ax < x0) x0 = ax; if (ax > x1) x1 = ax; if (ay < y0) y0 = ay; if (ay > y1) y1 = ay;
    }
  }
  const box = Number.isFinite(x0) ? [x0 / asset.width, y0 / asset.height, (x1 + 1) / asset.width, (y1 + 1) / asset.height] : [0, 0, 1, 1];
  alphaCache.set(key, box);
  return box;
}

/** Who/what each layer is, from the Stage IR of the same compile (actors by piece layer id, props by stage geometry). */
export function layerRoles({ stageIR, plan }) {
  const actorOf = new Map(), faceOf = new Map();
  for (const c of stageIR.cuts) for (const a of c.actors) for (const p of a.pieces ?? []) { actorOf.set(p.layerId, a.who); faceOf.set(p.layerId, a.faceBox); }
  const aliasAsset = new Map();
  for (const b of plan.beats) for (const c of b.cuts ?? []) for (const p of c.props ?? []) if (p.id && p.prop) aliasAsset.set(p.id, p.prop);
  const assetOfPropId = id => aliasAsset.get(id) ?? String(id).replace(/:\d+$/, '');
  return { actorOf, faceOf, assetOfPropId };
}

function cutAt(stageIR, frame) { return stageIR.cuts.find(c => frame >= c.from && frame < c.to) ?? stageIR.cuts.at(-1); }
const cutId = c => `${c.beatId}.${c.cutIndex + 1}`;

/** Visible layers of one frame, in draw order, with screen and stage boxes (alpha-trimmed). */
export async function frameLayers({ document, stageIR, plan, frame, mediaDirectory, roles }) {
  const layers = document.layers, cut = cutAt(stageIR, frame), cam = cameraAt(document, cut.backgroundLayerId, frame);
  const out = [];
  for (const [id, layer] of Object.entries(layers)) {
    const a = layer?.asset;
    if (!a || a.type === 'backgrounds' || !visibleInHierarchy(layers, id, frame)) continue;
    const v = valueAt(layer, frame);
    if (v.opacity <= 0.001 || v.scale <= 0.001) continue;
    const t = screenTransform(layers, id, frame, a, v);
    const w = a.width * t.scale, h = a.height * t.scale, full = { x0: t.cx - w / 2, y0: t.cy - h / 2, x1: t.cx + w / 2, y1: t.cy + h / 2 };
    let [fx0, fy0, fx1, fy1] = await alphaBounds(a, mediaDirectory);
    if (t.flipX) [fx0, fx1] = [1 - fx1, 1 - fx0];
    const screen = { x0: full.x0 + fx0 * w, y0: full.y0 + fy0 * h, x1: full.x0 + fx1 * w, y1: full.y0 + fy1 * h };
    // off-screen layers are not on the picture: nothing to judge there
    if (overlapArea(screen, { x0: 0, y0: 0, x1: W, y1: H }) < 0.02 * boxArea(screen)) continue;
    const who = roles.actorOf.get(id);
    let face = null;
    const fb = roles.faceOf.get(id);
    if (who && fb) {
      // Stage IR faceBox: [centre offset, half width, top, bottom] as fractions of the figure height, above the feet.
      const [c, hw, top, bottom] = fb, cx = (full.x0 + full.x1) / 2 + (t.flipX ? -c : c) * h;
      face = { x0: cx - hw * h, y0: full.y1 - top * h, x1: cx + hw * h, y1: full.y1 - bottom * h };
    }
    out.push({ id, kind: who ? 'actor' : /-prop\d+$/.test(id) ? 'prop' : 'other', who, name: a.name, z: effectiveZ('object', layer, v.z, 100),
      screen, full, face, stage: boxToStage(screen, cam), fullStage: boxToStage(full, cam), parentId: layer.parentId });
  }
  // props: the compiler emits prop layer -prop{i} for Stage IR cut.props[i]; the stage footprint must agree.
  for (const l of out.filter(l => l.kind === 'prop')) {
    const i = Number(l.id.match(/-prop(\d+)$/)[1]), p = cut.props[i];
    const fx = (l.fullStage.x0 + l.fullStage.x1) / 2, fy = l.fullStage.y1, fh = l.fullStage.y1 - l.fullStage.y0;
    if (!p || Math.abs(p.x - fx) + Math.abs(p.y - fy) + Math.abs(p.h - fh) > 30) { l.unmatched = true; continue; }
    l.propId = p.id; l.asset = roles.assetOfPropId(p.id); l.held = p.held; l.stageMark = p;
  }
  return { cut, cam, layers: out };
}

const feetOf = b => [(b.x0 + b.x1) / 2, b.y1];
const r2 = v => Math.round(v * 100) / 100;

/** Table-like props that offer a surface: their top region in stage space. */
function surfacesOf(layers, sizes) {
  return layers.filter(l => l.kind === 'prop' && sizes.byAsset[l.asset]?.surface).map(l => {
    const s = sizes.byAsset[l.asset].surface, fb = l.fullStage, hgt = fb.y1 - fb.y0, wdt = fb.x1 - fb.x0;
    const y = fb.y1 - s.fromBottom * hgt;
    return { id: l.propId ?? l.id, layer: l, x0: fb.x0 + s.xFrac[0] * wdt, x1: fb.x0 + s.xFrac[1] * wdt, y0: y - 0.12 * hgt, y1: y + 0.12 * hgt, y, feetY: fb.y1 };
  });
}

/** All geometric findings of one frame. */
export function auditLayers({ frameInfo, marks, sizes, plan, relations = [], scene = 'S01' }) {
  const { cut, cam, layers } = frameInfo, frame = cam.frame, findings = [], unassessed = new Set(['V10']);
  const base = { scene, beat: cut.beatId, cut: cutId(cut), frame };
  const add = (code, severity, subjects, observed, expected, evidence, repairable = true) =>
    findings.push({ ...base, code, severity, subjects, observed, expected, evidence, repairable, method: 'geometry' });
  const actors = layers.filter(l => l.kind === 'actor'), props = layers.filter(l => l.kind === 'prop');
  const surfaces = surfacesOf(layers, sizes);
  const planCut = plan.beats.find(b => b.id === cut.beatId)?.cuts?.[cut.cutIndex] ?? {};

  for (const a of actors) {
    const [fx, fy] = feetOf(a.stage), [sx, sy] = feetOf(a.screen);
    const feetVisible = sy <= H - LIMITS.feetVisibleMargin && sx >= 0 && sx <= W;
    if (!feetVisible) { unassessed.add(`V01:${a.who}`); continue; }
    const ns = (marks.noStand ?? []).find(n => inPolygon([fx, fy], n.polygon));
    const onSurface = surfaces.find(s => fx >= s.x0 && fx <= s.x1 && fy >= s.y0 && fy <= s.y1 && fy < s.feetY - 20);
    if (ns || onSurface) add('V02', 'error', [a.who], { feet: [Math.round(fx), Math.round(fy)], on: ns?.id ?? onSurface.id }, { on: 'floor' }, `chân ở ${ns ? 'vùng ' + ns.id : 'mặt ' + onSurface.id}`);
    else if (!inPolygon([fx, fy], marks.floor.polygon)) add('V01', 'error', [a.who], { feet: [Math.round(fx), Math.round(fy)] }, { floorBackEdgeY: marks.floor.backEdgeY }, `chân y ${Math.round(fy)} ngoài đa giác sàn`);
    let occ = 0, occId = null;
    const area = boxArea(a.stage);
    for (const o of marks.occluders ?? []) { const v = overlapArea(a.stage, arrBox(o.box)) / area; if (v > occ) { occ = v; occId = o.id; } }
    if (occ > LIMITS.occluderOverlap) add('V06', 'error', [a.who, occId], { overlap: r2(occ) }, { max: LIMITS.occluderOverlap }, `thân chồng lên ${occId} của nền (nền luôn vẽ phía sau)`);
  }
  for (let i = 0; i < actors.length; i++) for (let j = i + 1; j < actors.length; j++) {
    const a = actors[i], b = actors[j], v = overlapArea(a.stage, b.stage) / Math.min(boxArea(a.stage), boxArea(b.stage));
    if (v <= 0) continue;
    const dy = feetOf(a.stage)[1] - feetOf(b.stage)[1];
    const contact = relations.some(r => r.type === 'contact' && [r.a, r.b].includes(a.who) && [r.a, r.b].includes(b.who));
    if (Math.abs(dy) < LIMITS.sameDepthDy && v > (contact ? 0.55 : LIMITS.overlapSameDepth))
      add('V05', v > 0.5 ? 'error' : 'warning', [a.who, b.who], { overlap: r2(v), dy: Math.round(dy) }, { max: contact ? 0.55 : LIMITS.overlapSameDepth }, 'hai người cùng độ sâu chồng lên nhau');
    else if (Math.abs(dy) >= LIMITS.nearerDy && ((dy > 0) !== (a.z > b.z)) && a.z !== b.z)
      add('V06', 'error', [a.who, b.who], { nearer: dy > 0 ? a.who : b.who, zNearer: dy > 0 ? a.z : b.z, zFarther: dy > 0 ? b.z : a.z }, { nearerDrawnInFront: true }, 'người gần hơn bị vẽ sau người xa hơn');
  }
  for (const p of props) {
    const spec = sizes.byAsset[p.asset];
    if (p.held) continue;
    if (!spec) { unassessed.add(`V03:${p.propId ?? p.name}`); }
    const [px, py] = feetOf(p.fullStage), hp = p.fullStage.y1 - p.fullStage.y0;
    if (spec) {
      const surface = spec.support === 'table' ? surfaces.find(s => px >= s.x0 && px <= s.x1 && py >= s.y0 && py <= s.y1) : null;
      // resting on a prop whose top is not described: its support and size cannot be judged here
      const unknownBase = spec.support === 'table' && !surface && props.find(q => q !== p && !sizes.byAsset[q.asset] && px >= q.fullStage.x0 && px <= q.fullStage.x1 && py >= q.fullStage.y0 - 0.1 * (q.fullStage.y1 - q.fullStage.y0) && py < q.fullStage.y1);
      if (unknownBase) { unassessed.add(`V02:${p.propId} trên ${unknownBase.propId ?? unknownBase.name} (chưa có mặt trên)`); unassessed.add(`V03:${p.propId}`); }
      else if (spec.support === 'table' && !surface) add('V02', 'error', [p.propId], { base: [Math.round(px), Math.round(py)] }, { support: 'table surface' }, `${spec.label} không nằm trên mặt bàn nào`);
      if (spec.support === 'floor' && (marks.noStand ?? []).some(n => inPolygon([px, py], n.polygon))) add('V02', 'error', [p.propId], { base: [Math.round(px), Math.round(py)] }, { support: 'floor' }, `${spec.label} đặt trên vùng ghế/bàn của nền`);
      const refY = surface ? surface.feetY : py, want = personHeightAt(marks, refY) * spec.ratio, ratio = hp / want;
      if (!unknownBase && Math.abs(ratio - 1) > LIMITS.propScaleTolerance) add('V03', Math.abs(ratio - 1) > 0.8 ? 'error' : 'warning', [p.propId], { heightStage: Math.round(hp), ratio: r2(ratio) }, { heightStage: Math.round(want), tolerance: LIMITS.propScaleTolerance }, `${spec.label} cao ${Math.round(hp)} px, cỡ thật ở độ sâu này ~${Math.round(want)} px`);
    }
    for (const a of actors) {
      if (p.z <= a.z) {
        const [, ay] = feetOf(a.stage);
        const nearerProp = spec?.support === 'floor' && py > ay + LIMITS.nearerDy;
        if (nearerProp && overlapArea(p.stage, a.stage) / boxArea(p.stage) > 0.15) add('V06', 'error', [p.propId, a.who], { propBaseY: Math.round(py), actorFeetY: Math.round(ay), zProp: p.z, zActor: a.z }, { nearerDrawnInFront: true }, 'đạo cụ đứng gần hơn nhưng bị vẽ sau người');
        continue;
      }
      const upper = { ...a.screen, y1: a.screen.y0 + 0.6 * (a.screen.y1 - a.screen.y0) };
      const onFace = a.face ? overlapArea(p.screen, a.face) / boxArea(a.face) : 0, onBody = overlapArea(p.screen, upper) / boxArea(upper);
      if (onFace > LIMITS.propOverFace || onBody > LIMITS.propOverBody) add('V08', onFace > 0.3 ? 'error' : 'warning', [p.propId, a.who], { face: r2(onFace), body: r2(onBody) }, { face: LIMITS.propOverFace, body: LIMITS.propOverBody }, 'đạo cụ vẽ đè lên người');
    }
  }
  const byAsset = new Map();
  for (const p of props.filter(p => p.asset && !p.held)) byAsset.set(p.asset, [...(byAsset.get(p.asset) ?? []), p]);
  for (const [asset, list] of byAsset) {
    const alias = list.find(p => !/:\d+$/.test(p.propId));
    if (!alias) continue;
    for (const dup of list.filter(p => p !== alias)) add('C10', 'error', [dup.propId, alias.propId], { instances: list.length }, { instances: 1 }, `${sizes.byAsset[asset]?.label ?? asset} hiện thành ${list.length} vật; bí danh ${alias.propId} có bản sao ${dup.propId}`);
  }
  for (const b of cut.bubbles ?? []) {
    if (frame < b.from || frame >= b.to) continue;
    const box = bubbleBox({ left: b.left, top: b.top, width: b.width, text: b.text });
    for (const a of actors) {
      if (!a.face) continue;
      const v = overlapArea(box, a.face) / boxArea(a.face);
      if (v > 0) add('V04', v > 0.2 ? 'error' : 'warning', [a.who, b.id], { faceCovered: r2(v) }, { faceCovered: 0 }, 'bóng thoại đè lên mặt');
    }
  }
  const subjects = new Set([...(planCut.focus ?? []), ...(planCut.speech?.who ? [planCut.speech.who] : [])]);
  for (const a of actors.filter(a => subjects.has(a.who))) {
    if (!a.face) continue;
    const fw = a.face.x1 - a.face.x0, out = Math.max(0, -a.face.x0) + Math.max(0, a.face.x1 - W), outY = Math.max(0, -a.face.y0);
    if (out / fw > LIMITS.faceCut || outY > 0) add('V09', 'error', [a.who], { faceOutside: r2(out / fw), faceTopY: Math.round(a.face.y0) }, { max: LIMITS.faceCut }, 'mặt chủ thể bị mép khung cắt', true);
  }
  const by = new Map(actors.map(a => [a.who, a]));
  for (const r of relations) {
    if (r.cutIndex !== undefined && r.cutIndex !== cut.cutIndex) continue;
    if (r.phase === 'end' && frame < cut.to - 1) continue;
    const a = by.get(r.a), b = by.get(r.b);
    if (!a || !b) { unassessed.add(`V07:${r.type}:${r.a}+${r.b}`); continue; }
    const [ax, ay] = feetOf(a.stage), [bx, by_] = feetOf(b.stage), hm = ((a.stage.y1 - a.stage.y0) + (b.stage.y1 - b.stage.y0)) / 2;
    const gap = Math.abs(ax - bx) / hm, dy = Math.abs(ay - by_);
    if (r.type === 'approach') {
      const [lo, hi] = r.gap;
      if (gap < lo || gap > hi) add('V07', 'error', [r.a, r.b], { gap: r2(gap) }, { gap: [lo, hi] }, `đạo diễn khai báo ${r.a} tiến sát ${r.b} (${r.source}) nhưng cuối cut còn cách ${r2(gap)} lần chiều cao`);
    } else if (r.type === 'contact') {
      const [lo, hi] = r.gap ?? [0.28, 0.45];
      if (gap < lo || gap > hi || dy > (r.maxDy ?? 25)) add('V07', 'error', [r.a, r.b], { gap: r2(gap), dy: Math.round(dy) }, { gap: [lo, hi], maxDy: r.maxDy ?? 25 }, `khai báo chạm (${r.source ?? 'staging'}) nhưng cách ${r2(gap)} lần chiều cao`);
    } else if (r.type === 'near' || r.type === 'apart') {
      const [lo, hi] = r.type === 'near' ? (r.dist ?? [0.4, 1.2]) : [r.min ?? 1, Infinity];
      if (gap < lo || gap > hi) add('V07', 'warning', [r.a, r.b], { gap: r2(gap) }, { gap: [lo, hi] }, `khai báo ${r.type === 'near' ? 'gần' : 'tách'} nhưng cách ${r2(gap)} lần chiều cao`);
    }
  }
  return { findings, unassessed: [...unassessed] };
}

/** Audit a list of frames. `relationsFor(beatId)` gives the interactions declared for that beat (or none). */
export async function auditScene({ document, stageIR, plan, frames, mediaDirectory, marks, sizes, relationsFor = () => [], scene = 'S01' }) {
  const roles = layerRoles({ stageIR, plan }), perFrame = [];
  for (const frame of frames) {
    const info = await frameLayers({ document, stageIR, plan, frame, mediaDirectory, roles });
    const res = auditLayers({ frameInfo: info, marks, sizes, plan, relations: relationsFor(info.cut.beatId), scene });
    for (const l of info.layers) if (l.unmatched) res.unassessed.push(`match:${l.id}`);
    const rb = b => ({ x0: Math.round(b.x0), y0: Math.round(b.y0), x1: Math.round(b.x1), y1: Math.round(b.y1) });
    const geometry = {
      camera: { s: +info.cam.s.toFixed(4), ox: Math.round(info.cam.ox), oy: Math.round(info.cam.oy) },
      floor: polyToScreen(marks.floor.polygon, info.cam).map(p => p.map(Math.round)),
      noStand: (marks.noStand ?? []).map(n => polyToScreen(n.polygon, info.cam).map(p => p.map(Math.round))),
      actors: info.layers.filter(l => l.kind === 'actor').map(l => ({ who: l.who, screen: rb(l.screen), face: l.face && rb(l.face) })),
      props: info.layers.filter(l => l.kind === 'prop').map(l => ({ id: l.propId ?? l.id, screen: rb(l.screen), z: l.z })),
    };
    perFrame.push({ frame, cut: cutId(info.cut), ...res, geometry });
  }
  return summarize(perFrame);
}

/** Totals: every finding instance, and unique defects (cut, code, subjects) so a defect held for 3 frames counts once. */
export function summarize(perFrame) {
  const all = perFrame.flatMap(f => f.findings);
  const key = f => `${f.cut}|${f.code}|${[...f.subjects].sort().join('+')}`;
  const unique = new Map();
  for (const f of all) if (!unique.has(key(f))) unique.set(key(f), f);
  const count = list => Object.fromEntries(Object.keys(V_CODES).map(c => [c, list.filter(f => f.code === c).length]));
  const repairable = [...unique.values()].filter(f => f.repairable && f.code !== 'V10');
  return {
    frames: perFrame.length,
    instances: all.length, uniqueDefects: unique.size,
    byCodeInstances: count(all), byCodeUnique: count([...unique.values()]),
    repairableUnique: repairable.length, errorsUnique: [...unique.values()].filter(f => f.severity === 'error').length,
    unassessed: [...new Set(perFrame.flatMap(f => f.unassessed))].sort(),
    perFrame,
  };
}
