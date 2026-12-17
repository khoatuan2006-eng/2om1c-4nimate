// Agent B — scene model: asset facts from names + real alpha masks, narration events, layer geometry.
// Nothing here knows a cut id, a character coordinate or a frame answer. Manual input comes only from declarations.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { loadMasks } from '../shared/studio.mjs';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const W = 1920, H = 1080;
export const readDecl = () => JSON.parse(fs.readFileSync(path.join(HERE, 'declarations.json'), 'utf8'));

/** Number of manual declaration items (each role alias, pose word, fx class, constant, event = 1). */
export function countItems(decl) {
  return Object.values(decl.roles).reduce((s, a) => s + a.length, 0) + Object.keys(decl.poseWords).length
    + decl.fxClasses.length + 1 + decl.events.length;
}

// ---------------------------------------------------------------------------------------------------------------- assets
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const norm = v => { const n = Math.hypot(v[0], v[1]) || 1; return [v[0] / n, v[1] / n]; };

function maskStats(mask) {
  const { width: w, height: h, alpha: a } = mask;
  let n = 0, sx = 0, sy = 0, minx = w, maxx = -1, miny = h, maxy = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (a[y * w + x] >= 128) { n++; sx += x; sy += y; if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y; }
  return { n, gx: sx / Math.max(1, n), gy: sy / Math.max(1, n), minx, maxx, miny, maxy };
}
/** Chamfer distance transform (inside distance), returns {d, max, at}. */
function distanceInside(mask) {
  const { width: w, height: h, alpha: a } = mask, INF = 1e9, d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = a[i] >= 128 ? INF : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h) ? 0 : d[y * w + x];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!d[i]) continue; d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.414, at(x + 1, y - 1) + 1.414); }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (!d[i]) continue; d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.414, at(x - 1, y + 1) + 1.414); }
  let max = 0, mi = 0; for (let i = 0; i < w * h; i++) if (d[i] > max) { max = d[i]; mi = i; }
  return { max, at: [mi % w, Math.floor(mi / w)] };
}
/** Mean opaque run length along rows (horizontal) and columns (vertical). */
function runLengths(mask) {
  const { width: w, height: h, alpha: a } = mask, on = (x, y) => a[y * w + x] >= 128;
  const runs = (outer, inner, get) => { let tot = 0, cnt = 0; for (let o = 0; o < outer; o++) { let r = 0; for (let i = 0; i < inner; i++) { if (get(o, i)) r++; else if (r) { tot += r; cnt++; r = 0; } } if (r) { tot += r; cnt++; } } return tot / Math.max(1, cnt); };
  return { hor: runs(h, w, (y, x) => on(x, y)) / w, ver: runs(w, h, (x, y) => on(x, y)) / h };
}

/** Torso colour histogram of a character (costume signature), from the body part pixels below the face part. */
async function costumeSignature(asset, mediaDir) {
  const p = asset.parts[0], f = asset.parts[asset.parts.length - 1], k = 4;
  const { data, info } = await sharp(path.join(mediaDir, p.src)).ensureAlpha().resize(Math.max(1, Math.round(p.width / k)), Math.max(1, Math.round(p.height / k)), { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  const y0 = Math.round((f.top + f.height) / k), y1 = Math.round(asset.height * 0.75 / k), hist = { red: 0, dark: 0, white: 0, gray: 0, other: 0 };
  let n = 0;
  for (let y = y0; y < Math.min(y1, info.height); y++) for (let x = 0; x < info.width; x++) {
    const i = (y * info.width + x) * 4; if (data[i + 3] < 128) continue; n++;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    hist[(r > 150 && g < 90 && b < 90) ? 'red' : (r < 70 && g < 70 && b < 80) ? 'dark' : (r > 180 && g > 180 && b > 180) ? 'white' : (Math.abs(r - g) < 20 && Math.abs(g - b) < 20) ? 'gray' : 'other']++;
  }
  for (const key of Object.keys(hist)) hist[key] /= Math.max(1, n);
  return hist;
}
const histDist = (a, b) => Object.keys(a).reduce((s, k) => s + Math.abs(a[k] - b[k]), 0);

/**
 * Asset facts. Returns Map id -> info. Characters: role (name alias), pose tags (name words), face box, mouth, facing,
 * costume cluster. FX: element/shape (name), stream source/tip/axis (thin end of the mask), ball head/heading (deepest
 * inscribed point vs centroid), opaque sample points for coverage tests.
 */
export async function analyzeAssets(assets, ids, mediaDir, decl) {
  const masks = await loadMasks(assets, ids, mediaDir, 256), out = new Map();
  for (const id of ids) {
    const a = assets[id]; if (!a) continue;
    const info = { id, name: a.name ?? '', type: a.type, w: a.width, h: a.height, kind: 'other', pose: new Set() };
    const mask = masks.get(id); info.mask = mask;
    const ms = mask ? mask.width / a.width : 1; info.ms = ms;
    if (a.type === 'backgrounds') info.kind = 'bg';
    else if (a.type === 'characters') {
      info.kind = 'char';
      for (const [role, al] of Object.entries(decl.roles)) if (al.some(s => info.name.includes(s))) info.role = role;
      for (const [word, tag] of Object.entries(decl.poseWords)) if (info.name.includes(word)) info.pose.add(tag);
      const f = a.parts.length > 1 ? a.parts[a.parts.length - 1] : { left: a.width * 0.35, top: a.height * 0.12, width: a.width * 0.3, height: a.height * 0.1 };
      info.face = { x: f.left, y: f.top, w: f.width, h: f.height };
      info.mouth = [f.left + f.width / 2, f.top + decl.mouthInFace * f.height];
      if (mask) {
        // gesture side: the mask reaches much farther on one side of the face centre (an arm pointing that way)
        const st = maskStats(mask), fc = (f.left + f.width / 2) * ms, right = st.maxx - fc, left = fc - st.minx;
        info.facing = right > 1.4 * left ? 1 : left > 1.4 * right ? -1 : 0;
      } else info.facing = 0;
      info.costumeSig = await costumeSignature(a, mediaDir);
    } else {
      const cls = decl.fxClasses.find(c => info.name.includes(c.match));
      if (cls) { info.kind = 'fx'; info.element = cls.element; info.shape = cls.shape; }
    }
    if (mask && info.kind !== 'bg') {
      // opaque sample points (asset px) for coverage / in-frame tests
      const pts = [], step = Math.max(1, Math.round(Math.sqrt(mask.width * mask.height / 400)));
      for (let y = 0; y < mask.height; y += step) for (let x = 0; x < mask.width; x += step) if (mask.alpha[y * mask.width + x] >= 128) pts.push([(x + 0.5) / ms, (y + 0.5) / ms]);
      info.samples = pts;
    }
    if (info.kind === 'fx' && mask) {
      const st = maskStats(mask);
      if (info.shape === 'stream') {
        const rl = runLengths(mask), axisX = rl.hor >= rl.ver;
        const lo = axisX ? st.minx : st.miny, hi = axisX ? st.maxx : st.maxy, span = hi - lo;
        const slice = (from, to) => { let c = 0, s = 0, cnt = 0; for (let y = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++) { if (mask.alpha[y * mask.width + x] < 128) continue; const t = axisX ? x : y; if (t >= from && t <= to) { cnt++; s += axisX ? y : x; } } c = cnt; return { cnt: c, mean: s / Math.max(1, cnt) }; };
        const A = slice(lo, lo + span * 0.12), B = slice(hi - span * 0.12, hi), ratio = Math.min(A.cnt, B.cnt) / Math.max(1, Math.max(A.cnt, B.cnt));
        const pA = axisX ? [lo, A.mean] : [A.mean, lo], pB = axisX ? [hi, B.mean] : [B.mean, hi];
        const thinFirst = A.cnt <= B.cnt, src = thinFirst ? pA : pB, tip = thinFirst ? pB : pA;
        info.stream = { src: [src[0] / ms, src[1] / ms], tip: [tip[0] / ms, tip[1] / ms], ambiguous: ratio > 0.35 };
        info.stream.axis = norm([info.stream.tip[0] - info.stream.src[0], info.stream.tip[1] - info.stream.src[1]]);
        info.stream.len = Math.hypot(info.stream.tip[0] - info.stream.src[0], info.stream.tip[1] - info.stream.src[1]);
        info.stream.thick = (axisX ? (st.maxy - st.miny) : (st.maxx - st.minx)) / ms;
      } else if (info.shape === 'ball') {
        const dt = distanceInside(mask), head = [dt.at[0] / ms, dt.at[1] / ms];
        info.ball = { head, radius: dt.max / ms, heading: norm([head[0] - st.gx / ms, head[1] - st.gy / ms]) };
        info.ball.front = [head[0] + info.ball.heading[0] * info.ball.radius, head[1] + info.ball.heading[1] * info.ball.radius];
      }
    }
    out.set(Number(id), info);
  }
  // costume clusters per role (single-link, torso histogram L1 < 0.06)
  const chars = [...out.values()].filter(i => i.kind === 'char' && i.role);
  let next = 0;
  for (const c of chars) {
    if (c.costume != null) continue;
    c.costume = `${c.role}#${next++}`;
    const stack = [c];
    while (stack.length) { const u = stack.pop(); for (const v of chars) if (v.costume == null && v.role === u.role && histDist(u.costumeSig, v.costumeSig) < 0.06) { v.costume = c.costume; stack.push(v); } }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- events
/** Events with frames from the narration: a quote's position in its cue → frame (text-proportional). */
export function buildEvents(decl, narration) {
  const ev = {};
  for (const e of decl.events) {
    const cue = narration.find(c => c.text.includes(e.quote));
    if (!cue) { ev[e.id] = { ...e, missing: true }; continue; }
    const i = cue.text.indexOf(e.quote), L = cue.text.length, span = cue.to - cue.from;
    ev[e.id] = { ...e, t: Math.round(cue.from + (i / L) * span), tEnd: Math.round(cue.from + ((i + e.quote.length) / L) * span), cue };
  }
  return ev;
}
/** Roles mentioned in a cue by alias. */
export function rolesInText(decl, text) {
  return Object.entries(decl.roles).filter(([, al]) => al.some(s => text.includes(s))).map(([r]) => r);
}

// ---------------------------------------------------------------------------------------------------------------- geometry
export const smooth = t => t * t * (3 - 2 * t);
/** Layer object from a take3 tuple. */
export function fromTuple(t, j) {
  const [aid, x, y, h, r = 0, z = j, flip = 0, o = 1, end] = t;
  const L = { aid: Number(aid), x, y, h, r, z, flip: flip ? 1 : 0, o };
  if (end && typeof end === 'object') L.end = { x: end.x ?? x, y: end.y ?? y, h: end.h ?? h, r: end.r ?? r, o: end.o ?? o };
  return L;
}
const r2 = v => Math.round(v * 10) / 10;
export function toTuple(L) {
  const t = [L.aid, r2(L.x), r2(L.y), r2(L.h), r2(L.r), L.z, L.flip, L.o];
  const e = L.end;
  if (e && (Math.abs(e.x - L.x) > 0.05 || Math.abs(e.y - L.y) > 0.05 || Math.abs(e.h - L.h) > 0.05 || Math.abs(e.r - L.r) > 0.05 || Math.abs(e.o - L.o) > 0.001))
    t.push({ x: r2(e.x), y: r2(e.y), h: r2(e.h), r: r2(e.r), o: e.o });
  return t;
}
/** Pose of a layer at frame f of cut c (Studio: smooth easing between from and to-1). */
export function poseAt(L, c, f) {
  if (!L.end) return L;
  const u = smooth(Math.max(0, Math.min(1, (f - c.from) / Math.max(1, c.to - 1 - c.from))));
  const e = L.end;
  return { ...L, x: L.x + (e.x - L.x) * u, y: L.y + (e.y - L.y) * u, h: L.h + (e.h - L.h) * u, r: L.r + (e.r - L.r) * u, o: L.o + (e.o - L.o) * u };
}
/** Asset px → screen (Studio matrix: scale, flipX, rotate about the asset centre). */
export function toScreen(info, P, [u, v]) {
  const s = P.h / info.h, lx = (u - info.w / 2) * s * (P.flip ? -1 : 1), ly = (v - info.h / 2) * s, a = P.r * Math.PI / 180;
  return [P.x + lx * Math.cos(a) - ly * Math.sin(a), P.y + lx * Math.sin(a) + ly * Math.cos(a)];
}
export function dirToScreen(info, P, [du, dv]) {
  const lx = du * (P.flip ? -1 : 1), a = P.r * Math.PI / 180;
  return norm([lx * Math.cos(a) - dv * Math.sin(a), lx * Math.sin(a) + dv * Math.cos(a)]);
}
/** Screen → asset px. */
export function toAsset(info, P, [X, Y]) {
  const s = P.h / info.h, a = -P.r * Math.PI / 180, dx = X - P.x, dy = Y - P.y;
  const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
  return [lx / s * (P.flip ? -1 : 1) + info.w / 2, ly / s + info.h / 2];
}
/** Centre such that asset point [u,v] lands on screen point [X,Y] (keeps h, r, flip). */
export function centreFor(info, P, [u, v], [X, Y]) {
  const p = toScreen(info, { ...P, x: 0, y: 0 }, [u, v]);
  return [X - p[0], Y - p[1]];
}
export function alphaAt(info, [u, v]) {
  const m = info.mask; if (!m) return 0;
  const x = Math.floor(u * info.ms), y = Math.floor(v * info.ms);
  if (x < 0 || y < 0 || x >= m.width || y >= m.height) return 0;
  return m.alpha[y * m.width + x];
}
/** Face box of a character on screen as sample points (grid n x n). */
export function facePoints(info, P, n = 6) {
  const f = info.face, pts = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) pts.push(toScreen(info, P, [f.x + (i + 0.5) / n * f.w, f.y + (j + 0.5) / n * f.h]));
  return pts;
}
/** Head region (face part widened, hair above) as sample points. */
export function headPoints(info, P, n = 6) {
  const f = info.face, x0 = f.x - 0.3 * f.w, x1 = f.x + 1.3 * f.w, y0 = f.y - 0.7 * f.h, y1 = f.y + f.h, pts = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) pts.push(toScreen(info, P, [x0 + (i + 0.5) / n * (x1 - x0), y0 + (j + 0.5) / n * (y1 - y0)]));
  return pts;
}
export const faceH = (info, P) => info.face.h * P.h / info.h;
export const mouthAt = (info, P) => toScreen(info, P, info.mouth);
/** Share of the screen points covered (alpha ≥ 128) by layer Q of asset info. */
export function coverage(info, P, pts) {
  let c = 0; for (const p of pts) if (alphaAt(info, toAsset(info, P, p)) >= 128) c++;
  return pts.length ? c / pts.length : 0;
}
/** Share of an FX's opaque samples inside the frame. */
export function inFrameShare(info, P) {
  const S = info.samples ?? []; if (!S.length) return 1;
  let c = 0; for (const s of S) { const [X, Y] = toScreen(info, P, s); if (X >= 0 && X <= W && Y >= 0 && Y <= H) c++; }
  return c / S.length;
}
