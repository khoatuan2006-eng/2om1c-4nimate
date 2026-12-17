// Agent E — executing the plan on the Studio document (path B) with the read -> minimal edit -> check -> rollback loop.
// "Read" and "check" use the Studio's own frame compiler (compileFrameIR through geometry.frameElements) and the critic's
// alpha masks: real mouth points (face part of the asset), real emitting end of a projectile (its alpha mask), real face
// cover. With `declared: true` (the ablation) the same plan and the same operations are used, but positions come from the
// DSL's declared anchor model (pose-anchors.resolveAnchor 'head' fallback, bounding-box edge as the emitting end) and
// there is no reading, no gate, no check and no rollback.
import { frameElements, faceCoverage, projectileAxis } from '../../../s06-evaluation/geometry.mjs';
import { resolveAnchor } from '../../../../pose-anchors.mjs';
import * as S from './studio.mjs';

const DEG = Math.PI / 180;
const unit = v => { const l = Math.hypot(v[0], v[1]); return l > 1e-9 ? [v[0] / l, v[1] / l] : [1, 0]; };
const ang = v => Math.atan2(v[1], v[0]);
const angDiff = (a, b) => { let d = (a - b) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return Math.abs(d); };
const rot = (v, t) => [v[0] * Math.cos(t) - v[1] * Math.sin(t), v[0] * Math.sin(t) + v[1] * Math.cos(t)];
export const LIMITS = Object.freeze({ tail: 0.45, otherFace: 0.12, ownFace: 0.35, heading: 30 * DEG });

/** Native flow axis of a projectile asset: from its name when the name says to rotate it ("xoay 90°"), else the mask. */
export function nativeFlow(asset, mask) {
  const ax = projectileAxis(asset, mask);
  const m = /xoay\s*(-?\d+)\s*°/i.exec(asset.name ?? '');
  let dir = ax?.front ?? [1, 0], ambiguous = ax?.ambiguous ?? true;
  if (m) { dir = unit(rot([1, 0], -Number(m[1]) * DEG)); ambiguous = true; }
  // ends along that axis, from the opaque pixels (asset px)
  const pts = [];
  if (mask) for (let y = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++) if (mask.alpha[y * mask.width + x] >= 128) pts.push([(x + 0.5) * asset.width / mask.width, (y + 0.5) * asset.height / mask.height]);
  if (!pts.length) return { dir, ambiguous, tail: [0, asset.height / 2], head: [asset.width, asset.height / 2] };
  const t = pts.map(p => p[0] * dir[0] + p[1] * dir[1]), tmin = Math.min(...t), tmax = Math.max(...t), L = tmax - tmin;
  const mean = sel => { const q = pts.filter((_, i) => sel(t[i])); return q.reduce((s, p) => [s[0] + p[0] / q.length, s[1] + p[1] / q.length], [0, 0]); };
  return { dir, ambiguous, tail: mean(v => v <= tmin + 0.04 * L), head: mean(v => v >= tmax - 0.04 * L), length: L };
}
/** Declared emitting end (ablation): edge centre of the bounding box opposite to the flow direction. */
function declaredFlow(asset, flow) {
  const d = flow.dir, c = [asset.width / 2, asset.height / 2];
  const k = Math.min(Math.abs(d[0]) > 1e-6 ? asset.width / 2 / Math.abs(d[0]) : Infinity, Math.abs(d[1]) > 1e-6 ? asset.height / 2 / Math.abs(d[1]) : Infinity);
  return { ...flow, tail: [c[0] - d[0] * k, c[1] - d[1] * k], head: [c[0] + d[0] * k, c[1] + d[1] * k] };
}

/** Screen point of an asset-local point for a take tuple state {cx,cy,h,rot,flip}. */
export function toScreen(asset, st, p) {
  const s = st.h / asset.height, f = st.flip ? -1 : 1, r = st.rot * DEG;
  const u = [(p[0] - asset.width / 2) * s * f, (p[1] - asset.height / 2) * s];
  const w = rot(u, r);
  return [st.cx + w[0], st.cy + w[1]];
}
/** Screen direction of an asset-local direction. */
const dirToScreen = (st, d) => unit(rot([d[0] * (st.flip ? -1 : 1), d[1]], st.rot * DEG));

/** Tuple <-> state helpers (start or end state of a take layer). */
export const stateOf = (l, end = false) => end && l[8] ? { cx: l[8].x ?? l[1], cy: l[8].y ?? l[2], h: l[8].h ?? l[3], rot: l[8].r ?? l[4], flip: l[6] ? 1 : 0, op: l[8].o ?? l[7] ?? 1 } : { cx: l[1], cy: l[2], h: l[3], rot: l[4] ?? 0, flip: l[6] ? 1 : 0, op: l[7] ?? 1 };

/**
 * State that puts the emitting end of a projectile at `mouth` and points its flow along `dir` (screen unit vector).
 * Chooses the flip that keeps the art upright (|rotation| <= 90) and, for an ambiguous strip, the axis sign that needs
 * the least rotation.
 */
export function aimState(asset, flow, h, mouth, dir, current = null) {
  let best = null;
  const signs = flow.ambiguous ? [1, -1] : [1];
  for (const sg of signs) for (const flip of [0, 1]) {
    const nd = [flow.dir[0] * sg * (flip ? -1 : 1), flow.dir[1] * sg];
    let r = (ang(dir) - ang(nd)) / DEG; r = ((r + 540) % 360) - 180;
    // round 1: among equally good aims, the smallest change from the current tuple (minimal edit), then upright art
    const change = current ? Math.abs((((r - current.rot) % 360) + 540) % 360 - 180) / 1000 + (flip !== (current.flip ? 1 : 0) ? 0.5 : 0) : 0;
    const score = Math.round(Math.abs(r)) + change + (flip ? 0.001 : 0) + (sg < 0 ? 0.002 : 0);
    if (!best || score < best.score) best = { score, flip, r, sg };
  }
  const tailLocal = best.sg > 0 ? flow.tail : flow.head;
  const st0 = { cx: 0, cy: 0, h, rot: best.r, flip: best.flip };
  const p = toScreen(asset, st0, tailLocal);
  return { cx: Math.round((mouth[0] - p[0]) * 10) / 10, cy: Math.round((mouth[1] - p[1]) * 10) / 10, h, rot: Math.round(best.r * 10) / 10, flip: best.flip };
}

/** Elements of one take at a frame (geometry on the compiled Studio scene). */
export function readFrame(ctx, take, frame) {
  const built = S.takeToStudio(take, ctx);
  return frameElements(built.scene, built.layerMeta, ctx.assets, frame, ctx.axes);
}

/** Declared mouth (ablation): the DSL anchor model, 'head' fallback of pose-anchors (no 'mouth' anchor exists). */
function declaredMouth(asset, st) {
  const feet = st.cy + st.h / 2;
  const p = resolveAnchor({ asset: asset.name, pose: '', x: st.cx, placeX: st.cx, y: feet, h: st.h, flipX: Boolean(st.flip) }, 'head', {});
  return [p.x, p.y];
}

/**
 * Emission check for one projectile layer (index pj) emitted by character layer (index cj) toward dir at a frame:
 * { tail: distance / face height, own: own face cover, other: max other face cover, heading: angle error }.
 */
export function emissionCheck(ctx, take, cutIdx, pj, cj, dirFn, frame) {
  const els = readFrame(ctx, take, frame), cut = take.cuts[cutIdx];
  const P = els.find(e => e.cutId === cut.id && e.index === pj), C = els.find(e => e.cutId === cut.id && e.index === cj);
  if (!P || !C?.mouth) return null;
  const flow = ctx.flows.get(P.assetId), st = stateOf(cut.layers[pj], frame === cut.to - 1);
  const tailLocal = (() => { // the end of the flow axis nearest to the mouth
    const a = toScreen(P.asset, st, flow.tail), b = toScreen(P.asset, st, flow.head);
    return Math.hypot(a[0] - C.mouth[0], a[1] - C.mouth[1]) <= Math.hypot(b[0] - C.mouth[0], b[1] - C.mouth[1]) ? [a, b] : [b, a];
  })();
  const [tail, head] = tailLocal, dist = Math.hypot(tail[0] - C.mouth[0], tail[1] - C.mouth[1]) / C.faceH;
  const flowDir = unit([head[0] - tail[0], head[1] - tail[1]]), want = dirFn(C.mouth, els);
  let other = 0;
  for (const e of els) if (e.role === 'character' && e.face && e !== C && e.cutId === cut.id) other = Math.max(other, faceCoverage(e, P, ctx.masks.get(P.assetId)));
  return { tail: dist, own: faceCoverage(C, P, ctx.masks.get(P.assetId)), other, heading: angDiff(ang(flowDir), ang(want)), mouth: C.mouth, faceH: C.faceH };
}
export const emissionCostOf = c => !c ? 1e9 : emissionBad(c) * 1000 + c.tail + c.other * 5 + Math.max(0, c.own - 0.2) * 3 + c.heading;
export const emissionBad = c => !c ? 9 : (c.tail > LIMITS.tail) * 4 + (c.other > LIMITS.otherFace) * 2 + (c.own > LIMITS.ownFace) + (c.heading > LIMITS.heading);
const emissionCost = c => !c ? 1e9 : emissionBad(c) * 1000 + c.tail + c.other * 5 + c.heading;

/** Replace one take layer tuple in a cut via the Studio ops path: returns the new take (or throws). */
export function studioEdit(ctx, take, cutIdx, j, makeCommands, selections = {}) {
  const built = S.takeToStudio(take, ctx), cut = take.cuts[cutIdx], lid = S.layerIdOf(cut, j);
  const cmds = makeCommands(lid, built.scene.document.layers[lid]);
  const res = S.applyOps(built.scene, built.scene.document, cmds, selections);
  const eff = S.taggedEffects(built.scene, take);
  const next = S.studioToTake(res.document, eff, take, ctx);
  ctx.commandLog.push({ cutId: cut.id, layer: j, commands: cmds.map(c => ({ ...c, values: c.values ? Object.fromEntries(Object.entries(c.values).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 1000) / 1000 : v])) : undefined })) });
  return next;
}
export function setTuple(ctx, take, cutIdx, j, start, end) {
  const cut = take.cuts[cutIdx], aid = cut.layers[j][0], asset = ctx.assets[aid];
  return studioEdit(ctx, take, cutIdx, j, (lid, layer) => S.transformCommands(lid, layer, asset, cut, start, end));
}
export const declaredMouthOf = declaredMouth;
export const dirToScreenPub = dirToScreen;
export { declaredFlow };
