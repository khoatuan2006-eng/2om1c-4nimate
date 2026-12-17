// Agent A, RD S06 Team 1: asset catalogue, narration events and geometry. No cut id, character name, coordinate or
// frame of the story is written here: identities come from asset names (+ declared aliases), events from the declared
// phrases of the narration, shapes from the alpha masks of the real images.

export const W = 1920, H = 1080;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const r1 = v => Math.round(v * 10) / 10;
export const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };
const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
export const normAngle = a => { let x = a % 360; if (x > 180) x -= 360; if (x <= -180) x += 360; return x; };

// ---- geometry of a layer (same transform as the Studio frame IR: flip, then rotate about the image centre) ----------
/** Screen point of an asset-local point (ax, ay in asset px) for a placement {cx, cy, h, rot, flip}. */
export function toScreen(asset, pl, ax, ay) {
  const s = pl.h / asset.height, f = pl.flip ? -1 : 1, r = rad(pl.rot ?? 0);
  const dx = (ax - asset.width / 2) * s * f, dy = (ay - asset.height / 2) * s;
  return [pl.cx + Math.cos(r) * dx - Math.sin(r) * dy, pl.cy + Math.sin(r) * dx + Math.cos(r) * dy];
}
/** Centre that puts asset-local point (ax, ay) on screen point P for {h, rot, flip}. */
export function centreFor(asset, { h, rot = 0, flip = 0 }, ax, ay, P) {
  const p0 = toScreen(asset, { cx: 0, cy: 0, h, rot, flip }, ax, ay);
  return [P[0] - p0[0], P[1] - p0[1]];
}
/** Screen direction (degrees) of an asset-local direction angle a0 under {rot, flip}. */
export const screenAngle = (a0, rot, flip) => normAngle((flip ? 180 - a0 : a0) + rot);
/** {rot, flip} that turn local direction a0 into screen direction theta, keeping the image as upright as possible. */
export function orient(a0, theta) {
  const r0 = normAngle(theta - a0), r1_ = normAngle(theta - (180 - a0));
  return Math.abs(r0) <= Math.abs(r1_) ? { rot: r0, flip: 0 } : { rot: r1_, flip: 1 };
}

// ---- asset catalogue ----------------------------------------------------------------------------------------------
/** Shape axis from an alpha mask: thin end, thick end, local front angle (thin -> thick), ambiguity. */
export function shapeAxis(asset, mask) {
  if (!mask) return null;
  const pts = [];
  for (let y = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++) if (mask.alpha[y * mask.width + x] >= 128) pts.push([(x + 0.5) * asset.width / mask.width, (y + 0.5) * asset.height / mask.height]);
  if (pts.length < 20) return null;
  const n = pts.length, c = pts.reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n], [0, 0]);
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pts) { sxx += (x - c[0]) ** 2; syy += (y - c[1]) ** 2; sxy += (x - c[0]) * (y - c[1]); }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ax = [Math.cos(th), Math.sin(th)];
  const t = pts.map(p => (p[0] - c[0]) * ax[0] + (p[1] - c[1]) * ax[1]);
  const tmin = Math.min(...t), tmax = Math.max(...t), L = tmax - tmin;
  const end = sel => { const q = pts.filter((_, i) => sel(t[i])); return { n: q.length, at: q.reduce((s, p) => [s[0] + p[0] / q.length, s[1] + p[1] / q.length], [0, 0]) }; };
  const lo = end(v => v <= tmin + 0.15 * L), hi = end(v => v >= tmax - 0.15 * L);
  const tipLo = end(v => v <= tmin + 0.03 * L), tipHi = end(v => v >= tmax - 0.03 * L);
  const ambiguous = Math.max(lo.n, hi.n) < 1.35 * Math.min(lo.n, hi.n);
  const loThin = lo.n <= hi.n;
  const thin = loThin ? tipLo.at : tipHi.at, thick = loThin ? tipHi.at : tipLo.at;
  return { centroid: c, thin, thick, front: deg(Math.atan2(thick[1] - thin[1], thick[0] - thin[0])), ambiguous, lengthPx: L };
}

/** Catalogue: character identity/costume/pose tags/mouth/face, FX element/form/shape. */
export function buildCatalog(assets, allowedIds, masks, decl) {
  const cat = new Map();
  const aliasOf = label => decl.aliases?.[label] ?? label;
  for (const id of allowedIds) {
    const a = assets[id];
    if (!a) continue;
    const segs = String(a.name ?? '').split('·').map(s => s.trim());
    if (a.type === 'characters') {
      const face = a.parts?.[a.parts.length - 1] ?? { left: a.width * 0.35, top: a.height * 0.15, width: a.width * 0.3, height: a.height * 0.1 };
      const pose = segs[segs.length - 1] ?? '';
      const tags = new Set();
      for (const [k, v] of Object.entries(decl.poseLexicon ?? {})) if (pose.includes(k)) v.forEach(x => tags.add(x));
      cat.set(id, { id, kind: 'character', asset: a, char: aliasOf(segs[0]), costume: segs.length >= 3 ? segs[1] : '', body: a.parts?.[0]?.src ?? String(id), tags,
        mouth: [face.left + face.width / 2, face.top + 0.74 * face.height], face: [face.left, face.top, face.left + face.width, face.top + face.height] });
    } else if (a.type === 'backgrounds') cat.set(id, { id, kind: 'background', asset: a });
    else {
      const lex = (decl.fxLexicon ?? []).find(e => String(a.name).includes(e.match));
      const shape = shapeAxis(a, masks.get(Number(id)));
      const m = /xoay\s*(-?\d+)\s*°/i.exec(a.name ?? '');           // name hint: "rotate N° into a horizontal stream"
      cat.set(id, { id, kind: 'fx', asset: a, element: lex?.element ?? null, form: lex?.form ?? null, shape, nameRot: m ? Number(m[1]) : null });
    }
  }
  return cat;
}

/** Display face height (px) of a character placement. */
export const faceH = (ce, h) => (ce.face[3] - ce.face[1]) * h / ce.asset.height;
/** Screen face box [x0,y0,x1,y1] of a character placement. */
export function faceBox(ce, pl) {
  const [x0, y0, x1, y1] = ce.face, pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(p => toScreen(ce.asset, pl, ...p));
  return [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
}
/** Axis-aligned screen box of a layer image. */
export function layerBox(asset, pl) {
  const pts = [[0, 0], [asset.width, 0], [0, asset.height], [asset.width, asset.height]].map(p => toScreen(asset, pl, ...p));
  return [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
}
export const boxOverlap = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

// ---- narration events ---------------------------------------------------------------------------------------------
/** Resolve declared events against the narration: time of the phrase start/end (linear in characters of the cue). */
export function resolveEvents(decl, narration) {
  const out = [], missing = [];
  for (const [i, e] of (decl.events ?? []).entries()) {
    const cue = narration.find(c => c.text.includes(e.phrase));
    if (!cue) { missing.push(`sự kiện ${i} (${e.verb}): không tìm thấy cụm "${e.phrase}" trong lời dẫn`); continue; }
    const k = cue.text.indexOf(e.phrase), len = cue.text.length, span = cue.to - cue.from;
    out.push({ ...e, index: i, cue: { from: cue.from, to: cue.to }, t: cue.from + k / len * span, tEnd: cue.from + (k + e.phrase.length) / len * span });
  }
  out.sort((a, b) => a.t - b.t || a.index - b.index);
  return { events: out, missing };
}
const sameObj = (a, b) => a && b && a.element === b.element && a.form === b.form;
export const findEvent = (events, verb, obj) => events.find(e => e.verb === verb && (!obj || sameObj(e.object, obj)));

/** Derived story timeline: object windows, collision time, camps (origin of the flow / destination). */
export function storyTimeline(events, totalTo) {
  const emits = events.filter(e => e.verb === 'emit'), first = emits[0] ?? null;
  const travel = events.find(e => e.verb === 'travel') ?? null;
  const collide = events.find(e => e.verb === 'collide') ?? null;
  const burst = events.find(e => e.verb === 'burst') ?? null;
  const tc = collide?.t ?? (burst?.t ?? totalTo);
  const tBurst = burst?.t ?? tc;
  const origin = new Set(), dest = new Set();
  if (first?.actor) origin.add(first.actor.char);
  for (const e of [first, travel]) if (e?.target?.char) dest.add(e.target.char);
  for (const e of emits.slice(1)) if (e.actor && dest.has(e.actor.char)) dest.add(e.actor.char);
  const camp = ch => origin.has(ch) ? 'origin' : dest.has(ch) ? 'dest' : null;
  const windows = [];
  // stream of the first emitter lasts until the object it becomes travels; a travelling object lasts until the burst
  if (first) windows.push({ key: 'jet', event: first, element: first.object?.element, from: first.t, to: travel?.t ?? first.tEnd + 30 });
  if (travel) windows.push({ key: 'projectile', event: travel, element: travel.object?.element, from: travel.t, to: tBurst });
  for (const e of emits.slice(1)) windows.push({ key: 'counter', event: e, element: e.object?.element, from: e.t, to: tBurst });
  return { first, travel, collide, burst, tc, tBurst, camp, origin, dest, windows, totalTo };
}
/** Overlap of [a0,a1) with [b0,b1). */
export const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
/** A window is shown in a cut when it covers at least half the cut, or lies inside it. */
export const windowInCut = (w, cut) => { const o = overlap(w.from, w.to, cut.from, cut.to); return o >= 0.5 * (cut.to - cut.from) || (w.from >= cut.from && w.to <= cut.to && o > 0); };
/** Events whose narration cue overlaps the cut (nearest cue when none). */
export function cueEventsOf(events, cut) {
  const on = events.filter(e => overlap(e.cue.from, e.cue.to, cut.from, cut.to) > 0);
  if (on.length) return on;
  let best = null, bd = Infinity;
  for (const e of events) { const d = Math.min(Math.abs(e.cue.from - cut.to), Math.abs(e.cue.to - cut.from)); if (d < bd) { bd = d; best = e; } }
  return best ? events.filter(e => e.cue.from === best.cue.from) : [];
}
export const ROLE_VERBS = new Set(['address', 'seal', 'leanBack', 'lunge', 'emit', 'travel', 'chakra']);

/** Fraction of a screen box covered by the opaque pixels of a layer image (alpha mask, 8x8 samples). */
export function maskCover(asset, mask, pl, box) {
  if (!mask) return boxOverlap(layerBox(asset, pl), box) / Math.max(1, (box[2] - box[0]) * (box[3] - box[1]));
  const s = pl.h / asset.height, f = pl.flip ? -1 : 1, r = (pl.rot ?? 0) * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
  let hit = 0, n = 0;
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
    const X = box[0] + (i + 0.5) / 8 * (box[2] - box[0]), Y = box[1] + (j + 0.5) / 8 * (box[3] - box[1]);
    const dx = X - pl.cx, dy = Y - pl.cy, u = c * dx + sn * dy, v = -sn * dx + c * dy;
    const ax = u / (s * f) + asset.width / 2, ay = v / s + asset.height / 2;
    n++;
    if (ax < 0 || ay < 0 || ax >= asset.width || ay >= asset.height) continue;
    const mx = Math.floor(ax / asset.width * mask.width), my = Math.floor(ay / asset.height * mask.height);
    if (mask.alpha[my * mask.width + mx] >= 128) hit++;
  }
  return hit / n;
}
