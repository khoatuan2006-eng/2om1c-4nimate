// Director Harness V3 / Agent C — occlusion and composition candidates.
// Looks at the start, the eased middle and the end of a cut and proposes up to three alternatives that reduce:
//   face   — a stream/projectile covers the face of someone who did not emit it
//   own    — a stream covers its own owner's face above the mouth
//   out    — a projectile that started inside the frame ends outside it
//   hidden — an effect sits behind a person who covers most of it
//   large  — an effect fills most of the frame
// Moves tried: layer order, a small offset of a projectile's path, moving the covered non-owner a little
// (left/right order and motion kept), and a moderate scale (≥ 0.75×; streams scale about their start point so they
// stay on the mouth). Sheets without an anchor entry (mist, steam) and ghosted layers are intentional cover: left alone.
// Generic: nothing here knows a character, scene, cut or asset id; all geometry comes from the anchor table.
import { tuple, toTuple, anchorOf, isCharacter, faceOf, emitterOf, assignOwners, DEFAULTS } from '../anchors.mjs';
import { layerCovers, roleOrder } from '../framing.mjs';
import { visualHash } from '../contract.mjs';

export const STRATEGY = 'visibility';
export const OPTS = Object.freeze({
  width: 1920, height: 1080,
  faceFraction: 0.15,     // face counts as covered from this fraction on
  ownFraction: 0.2,       // own stream covering the upper face (eyes) from this fraction on
  hiddenFraction: 0.6,    // effect counts as hidden when this share of it is behind a body
  largeArea: 0.55,        // effect bounding box above this share of the frame is "too large"
  minScale: 0.75, maxPersonShift: 0.12, samples: 9, attachPx: 140, subtitleTop: 930,
  keepBelow: 0.6,         // a candidate must bring the problem score under this share of the original
});
const STAGES = [0, 0.5, 1];
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
const mix = (a, b, u) => a + (b - a) * u;

/** Layer as a still tuple at eased progress u (smooth easing passes the midpoint at u = 0.5). */
export function stillAt(t, u) {
  if (!t.end || u === 0) return { ...t, end: null };
  const e = t.end;
  return { ...t, cx: mix(t.cx, e.x ?? t.cx, u), cy: mix(t.cy, e.y ?? t.cy, u), h: mix(t.h, e.h ?? t.h, u), rot: mix(t.rot, e.r ?? t.rot, u), opacity: mix(t.opacity, e.o ?? t.opacity, u), end: null };
}
function coverage(box, test, n) {
  let hit = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (test({ x: box.x - box.w / 2 + box.w * (i + 0.5) / n, y: box.y - box.h / 2 + box.h * (j + 0.5) / n })) hit++;
  return hit / (n * n);
}
function bbox(t, a) {
  const w = a.width * t.h / a.height, h = t.h, r = t.rot * Math.PI / 180, c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r));
  const W = w * c + h * s, H = w * s + h * c;
  return { x0: t.cx - W / 2, x1: t.cx + W / 2, y0: t.cy - H / 2, y1: t.cy + H / 2, W, H };
}
const inFrame = (b, o) => Math.max(0, Math.min(o.width, b.x1) - Math.max(0, b.x0)) * Math.max(0, Math.min(o.height, b.y1) - Math.max(0, b.y0)) / (b.W * b.H || 1);

function classify(cut, anchors, assets) {
  const items = (cut.layers ?? []).map((l, i) => ({ i, t: tuple(l) }));
  const chars = items.filter(x => isCharacter(anchors, assets, x.t.asset) && x.t.opacity > 0.05);
  const effects = [], intentional = [];
  for (const x of items) {
    if (isCharacter(anchors, assets, x.t.asset) || x.t.asset === 0 || assets[x.t.asset]?.type === 'backgrounds' || x.t.opacity <= 0.05) continue;
    const kind = anchorOf(anchors, x.t.asset)?.kind;
    if (kind === 'emitter' || kind === 'projectile') effects.push({ ...x, kind }); else intentional.push(x);
  }
  return { chars, effects, intentional };
}

/** Problems of one cut at start, middle and end. */
export function issuesOf(cut, ctx, o = OPTS) {
  const { anchors, assets, masks } = ctx, out = [];
  const { chars, effects } = classify(cut, anchors, assets);
  const owners = assignOwners(cut, anchors, assets, 0, { ...DEFAULTS, ownerMaxDistance: o.attachPx });
  for (const e of effects) {
    const owner = e.kind === 'emitter' ? owners.get(e.i)?.i ?? null : null;
    const a = assets[e.t.asset]; if (!a) continue;
    for (const u of STAGES) {
      if (u > 0 && !e.t.end && !chars.some(c => c.t.end)) continue;
      const E = stillAt(e.t, u);
      for (const c of chars) {
        if (c.t.opacity < 0.3) continue;                               // ghosted on purpose
        const C = stillAt(c.t, u), face = faceOf(C, anchors, 0); if (!face) continue;
        const covers = p => layerCovers(E, 0, p, assets, masks);
        if (c.i === owner) {
          const eyes = { x: face.x, y: face.y - face.h * 0.2, w: face.w, h: face.h * 0.6 };
          const f = E.z > C.z ? coverage(eyes, covers, o.samples) : 0;
          if (f >= o.ownFraction) out.push({ kind: 'own', e: e.i, c: c.i, u, f: r2(f) });
          continue;
        }
        if (E.z > C.z) {
          const f = coverage(face, covers, o.samples);
          if (f >= o.faceFraction) out.push({ kind: 'face', e: e.i, c: c.i, u, f: r2(f) });
        } else if (E.z < C.z && u === 0.5) {
          // share of the effect's own pixels that a body in front hides (body as its box, slightly narrowed)
          const b = bbox(E, a), body = bbox(C, assets[C.asset] ?? { width: C.h * 0.35, height: C.h });
          const narrowed = { x0: mix(body.x0, body.x1, 0.15), x1: mix(body.x1, body.x0, 0.15), y0: body.y0, y1: body.y1 };
          let tot = 0, hid = 0;
          for (let i = 0; i < o.samples; i++) for (let j = 0; j < o.samples; j++) {
            const p = { x: mix(b.x0, b.x1, (i + 0.5) / o.samples), y: mix(b.y0, b.y1, (j + 0.5) / o.samples) };
            if (!layerCovers(E, 0, p, assets, masks)) continue;
            tot++; if (p.x > narrowed.x0 && p.x < narrowed.x1 && p.y > narrowed.y0 && p.y < narrowed.y1) hid++;
          }
          if (tot && hid / tot >= o.hiddenFraction) out.push({ kind: 'hidden', e: e.i, c: c.i, u, f: r2(hid / tot) });
        }
      }
    }
    const b0 = bbox(stillAt(e.t, 0), a), b1 = bbox(stillAt(e.t, 1), a);
    if (e.kind === 'projectile' && e.t.end && inFrame(b0, o) >= 0.5 && inFrame(b1, o) < 0.5) out.push({ kind: 'out', e: e.i, u: 1, f: r2(1 - inFrame(b1, o)) });
    for (const [u, b] of [[0, b0], [1, b1]]) if (e.kind === 'projectile' && b.W * b.H / (o.width * o.height) > o.largeArea) { out.push({ kind: 'large', e: e.i, u, f: r2(b.W * b.H / (o.width * o.height)) }); break; }
  }
  return out;
}
const WEIGHT = { face: 1, own: 0.8, out: 1, hidden: 0.8, large: 0.6 };
export const score = issues => issues.reduce((s, x) => s + WEIGHT[x.kind] * (x.kind === 'out' || x.kind === 'large' ? 1 : x.f + 0.25), 0);

// ---- moves --------------------------------------------------------------------------------------------------
function reorder(cut, moves) {
  // moves: [{e, before|after: charIndex}] — renumber z so the order of everything else is kept
  const out = structuredClone(cut), ts = out.layers.map(tuple);
  const order = ts.map((t, i) => ({ i, z: t.z })).sort((a, b) => a.z - b.z || a.i - b.i).map(x => x.i);
  for (const m of moves) {
    order.splice(order.indexOf(m.e), 1);
    const k = order.indexOf(m.before ?? m.after);
    order.splice(m.before !== undefined ? k : k + 1, 0, m.e);
  }
  const z0 = Math.min(...ts.map(t => t.z));
  order.forEach((i, k) => { out.layers[i] = toTuple({ ...ts[i], z: z0 + k }); });
  return out;
}
function shift(t, dx, dy) { const n = { ...t, cx: t.cx + dx, cy: t.cy + dy }; if (t.end) n.end = { ...t.end, x: (t.end.x ?? t.cx) + dx, y: (t.end.y ?? t.cy) + dy }; return n; }
function setLayer(cut, i, t) { const out = structuredClone(cut); out.layers[i] = toTuple(t); return out; }
function scaleAbout(t, k, pivot0, pivot1) {
  const s = (cx, cy, h, p) => ({ cx: p ? p.x + (cx - p.x) * k : cx, cy: p ? p.y + (cy - p.y) * k : cy, h: h * k });
  const a = s(t.cx, t.cy, t.h, pivot0), n = { ...t, ...a };
  if (t.end) { const b = s(t.end.x ?? t.cx, t.end.y ?? t.cy, t.end.h ?? t.h, pivot1 ?? pivot0); n.end = { ...t.end, x: b.cx, y: b.cy, h: b.h }; }
  return n;
}

function zMove(cut, ctx, issues) {
  const moves = [], seen = new Set();
  for (const x of issues) {
    const key = `${x.e}:${x.c}`; if (seen.has(key)) continue; seen.add(key);
    if (x.kind === 'face') moves.push({ e: x.e, before: x.c });
    if (x.kind === 'hidden') moves.push({ e: x.e, after: x.c });
  }
  if (!moves.length) return null;
  return { cut: reorder(cut, moves), how: moves.map(m => m.before !== undefined ? `đưa layer ${m.e} ra sau layer ${m.before}` : `đưa layer ${m.e} ra trước layer ${m.after}`), kind: 'z' };
}
function pathOffset(cut, ctx, issues, o) {
  // projectiles only: streams keep their start on the owner's mouth
  const targets = [...new Set(issues.filter(x => ['face', 'out'].includes(x.kind)).map(x => x.e))].filter(i => anchorOf(ctx.anchors, tuple(cut.layers[i]).asset)?.kind === 'projectile');
  if (!targets.length) return null;
  let cur = cut; const how = [];
  for (const i of targets) {
    const t = tuple(cur.layers[i]);
    if (issues.some(x => x.e === i && x.kind === 'out') && t.end) {
      // pull the end back inside the frame along the path (start kept)
      const a = ctx.assets[t.asset], b = bbox(stillAt(t, 1), a);
      const ex = Math.min(Math.max(t.end.x ?? t.cx, b.W / 2), o.width - b.W / 2), ey = Math.min(Math.max(t.end.y ?? t.cy, b.H / 2), o.height - b.H / 2);
      if (Number.isFinite(ex) && Number.isFinite(ey)) { cur = setLayer(cur, i, { ...t, end: { ...t.end, x: ex, y: ey } }); how.push(`kéo điểm cuối layer ${i} vào trong khung (${r1(ex)},${r1(ey)})`); }
    }
    if (!issues.some(x => x.e === i && x.kind === 'face')) continue;
    let best = null;
    for (const f of [0.15, 0.25, 0.35, 0.45]) for (const sgn of [-1, 1]) {
      const tt = tuple(cur.layers[i]), dy = sgn * f * tt.h, cand = setLayer(cur, i, shift(tt, 0, dy));
      const left = issuesOf(cand, ctx, o).filter(x => x.e === i && x.kind === 'face');
      // the moved path must stay inside the frame vertically, its centre well above the subtitle band, at start and end
      const nt = tuple(cand.layers[i]), a = ctx.assets[tt.asset];
      if ([0, 1].some(u => { const st = stillAt(nt, u), b = bbox(st, a); return inFrame(b, o) < 0.75 || b.y1 > o.height || b.y0 < 0 || st.cy > 0.65 * o.height; })) continue;
      const s = left.reduce((q, x) => q + x.f, 0);
      if (!best || s < best.s - 1e-9) best = { s, cand, dy };
      if (s === 0) break;
    }
    if (best) { cur = best.cand; how.push(`dời đường bay layer ${i} theo chiều dọc ${r1(best.dy)}px`); }
  }
  return how.length ? { cut: cur, how, kind: 'offset' } : null;
}
function personMove(cut, ctx, issues, o) {
  const pairs = issues.filter(x => x.kind === 'face');
  if (!pairs.length) return null;
  const { anchors, assets } = ctx;
  let cur = cut; const how = [];
  const owners = assignOwners(cut, anchors, assets, 0, { ...DEFAULTS, ownerMaxDistance: o.attachPx });
  for (const ci of [...new Set(pairs.map(x => x.c))]) {
    const c = tuple(cur.layers[ci]);
    if (c.opacity < 0.3) continue;
    const carried = [...owners.entries()].filter(([, w]) => w?.i === ci).map(([e]) => e);
    let best = null;
    for (const f of [0.04, 0.08, o.maxPersonShift]) for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const d = f * c.h, cand = structuredClone(cur);
      cand.layers[ci] = toTuple(shift(c, dx * d, dy * d));
      for (const e of carried) cand.layers[e] = toTuple(shift(tuple(cur.layers[e]), dx * d, dy * d));
      if (roleOrder(cand, anchors, assets) !== roleOrder(cut, anchors, assets)) continue;
      const fc = faceOf(tuple(cand.layers[ci]), anchors, 0);
      if (fc && (fc.y - fc.h / 2 < 0 || fc.y + fc.h / 2 > o.subtitleTop)) continue;      // keep the face in the safe area
      const s = score(issuesOf(cand, ctx, o));
      if (!best || s < best.s - 1e-9) best = { s, cand, d: [dx * d, dy * d] };
    }
    if (best && best.s < score(issuesOf(cur, ctx, o)) - 1e-9) { cur = best.cand; how.push(`dời người layer ${ci} (${r1(best.d[0])},${r1(best.d[1])})px${carried.length ? `, kéo theo luồng ${carried.join(',')}` : ''}`); }
  }
  return how.length ? { cut: cur, how, kind: 'person' } : null;
}
function scaleDown(cut, ctx, issues, o) {
  const ids = [...new Set(issues.filter(x => x.kind !== 'hidden').map(x => x.e))];
  if (!ids.length) return null;
  let cur = cut; const how = [];
  for (const i of ids) {
    const t = tuple(cur.layers[i]), kind = anchorOf(ctx.anchors, t.asset)?.kind;
    const p0 = kind === 'emitter' ? emitterOf(cur.layers[i], ctx.anchors, 0)?.source : null;
    const p1 = kind === 'emitter' && t.end ? emitterOf(cur.layers[i], ctx.anchors, 1)?.source : p0;
    let best = null;
    for (const k of [0.9, 0.85, 0.8, o.minScale]) {
      const cand = setLayer(cur, i, scaleAbout(t, k, p0, p1));
      const s = score(issuesOf(cand, ctx, o).filter(x => x.e === i));
      if (!best || s < best.s - 1e-9) best = { s, cand, k };
      if (s === 0) break;
    }
    if (best && best.s < score(issuesOf(cur, ctx, o).filter(x => x.e === i)) - 1e-9) { cur = best.cand; how.push(`thu layer ${i} còn ${best.k}×${p0 ? ' quanh điểm phát' : ''}`); }
  }
  return how.length ? { cut: cur, how, kind: 'scale' } : null;
}

const KIND_TEXT = { z: 'Đổi thứ tự lớp', offset: 'Dời đường bay của projectile', person: 'Dời nhẹ người bị che', scale: 'Thu nhỏ vừa phải hiệu ứng' };

export function generate(ctx, o = OPTS) {
  const { cut, anchors, assets } = ctx;
  const base = issuesOf(cut, ctx, o), baseScore = score(base);
  const { intentional } = classify(cut, anchors, assets);
  const limits = [];
  for (const x of intentional) limits.push(`layer ${x.i} (asset ${x.t.asset}) không có neo: coi là che có chủ ý (sương, khói…), không sửa.`);
  for (const c of (cut.layers ?? []).map((l, i) => ({ i, t: tuple(l) })).filter(x => isCharacter(anchors, assets, x.t.asset) && x.t.opacity > 0.05 && x.t.opacity < 0.3)) limits.push(`layer ${c.i} mờ (${c.t.opacity}): coi là ẩn có chủ ý, không xét.`);
  if ((cut.fx ?? []).some(f => /mist|smoke|fog/.test(String(f.preset ?? '')))) limits.push('Sương, khói, mây của fx được coi là che có chủ ý.');
  if (!base.length) return [];
  const tried = [];
  const add = r => { if (!r) return; const left = issuesOf(r.cut, ctx, o), s = score(left); if (s < baseScore * o.keepBelow - 1e-9 && roleOrder(r.cut, anchors, assets) === roleOrder(cut, anchors, assets)) tried.push({ ...r, left, s }); };
  add(zMove(cut, ctx, base));
  add(pathOffset(cut, ctx, base, o));
  add(personMove(cut, ctx, base, o));
  add(scaleDown(cut, ctx, base, o));
  // a joint try: order first, then whatever still remains is offset or scaled
  const z = zMove(cut, ctx, base);
  if (z) { const rest = issuesOf(z.cut, ctx, o); const p = pathOffset(z.cut, ctx, rest, o) ?? scaleDown(z.cut, ctx, rest, o); if (p) add({ cut: p.cut, how: [...z.how, ...p.how], kind: `z+${p.kind}` }); }
  const rank = ['z', 'offset', 'person', 'scale', 'z+offset', 'z+scale'];
  tried.sort((a, b) => a.s - b.s || rank.indexOf(a.kind) - rank.indexOf(b.kind));
  const seen = new Set([visualHash(cut)]), out = [];
  const describe = xs => xs.map(x => `${x.kind} layer ${x.e}${x.c !== undefined ? `→${x.c}` : ''} @${x.u} (${x.f})`).join('; ') || 'không còn';
  for (const t of tried) {
    const h = visualHash(t.cut); if (seen.has(h)) continue; seen.add(h);
    out.push({
      id: `visibility-${String(out.length + 1).padStart(2, '0')}`, cut: t.cut,
      assumptions: [`${t.kind.split('+').map(k => KIND_TEXT[k]).join(' rồi ')}: ${t.how.join('; ')}.`, `Lỗi che khuất trước: ${describe(base)}. Sau: ${describe(t.left)}.`],
      limitations: [...limits, 'Kiểm tra ở đầu, giữa (ước lượng easing) và cuối cut; khung mặt lấy từ bảng neo (±0,01h).'],
      changes: t.how, score: { before: r2(baseScore), after: r2(t.s) },
    });
    if (out.length >= 3) break;
  }
  return out;
}
