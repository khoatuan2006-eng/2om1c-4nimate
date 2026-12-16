// Director Harness V3 — Agent A: source and spatial candidates.
// For every stream (anchor kind 'emitter', image layer or fx) in a cut:
//   * owners are character INSTANCES (layer indexes), so two copies of one asset are told apart;
//   * streams get one mouth each (joint assignment, never two streams on one mouth); when two assignments cost
//     about the same, both are offered;
//   * a stream that leaves backwards relative to its owner's facing is mirrored to the facing side;
//   * the stream start stays on the mouth at the start AND end of the cut (end keys added when the owner moves);
//   * a stream from a person behind that crosses the face of a person in front gets a candidate where the two are
//     moved apart vertically (left/right order and motion kept, faces kept inside the frame and above subtitles).
// Generic: all per-asset numbers come from the anchor table; nothing here names a scene, cut, actor or asset id.
import { tuple, toTuple, poseAt, dirOn, mouthOf, faceOf, emitterOf, anchorOf, isCharacter, deg, DEFAULTS } from '../anchors.mjs';
import { layerCovers, FRAMING_DEFAULTS } from '../framing.mjs';

export const STRATEGY = 'source';
export const SOURCE_DEFAULTS = Object.freeze({
  maxDistance: DEFAULTS.ownerMaxDistance, // px: a mouth farther than this cannot own a stream
  attachedPx: 3,                          // px: closer than this counts as already on the mouth
  ambiguity: 0.15,                        // second assignment offered when its cost is within 15% (or 40 px) of the best
  ambiguityPx: 40,
  backwardsDot: -0.25,                    // stream direction · owner facing below this = leaves backwards
  faceCovered: 0.05,                      // fraction of a face box covered by a stream that counts as crossing it (strict: a jaw hit shows)
  minGapFactor: FRAMING_DEFAULTS.minStreamGapFactor,
  maxShiftFactor: 0.25,                   // each person moves at most this × own height
  stepPx: 10,
  safeTop: FRAMING_DEFAULTS.safeTop, subtitleTop: FRAMING_DEFAULTS.subtitleTop,
});

const r1 = v => Math.round(v * 10) / 10;
const angle = v => deg(Math.atan2(v.y, v.x));
const norm180 = a => { const x = ((a + 180) % 360 + 360) % 360 - 180; return Object.is(x, -0) ? 0 : x; };
const fxKey = fx => `${fx.kind}:${fx.style}`;
const isFxEmitter = (fx, anchors) => anchors?.fx?.[fxKey(fx)]?.kind === 'emitter';

/** Characters (by layer index) with a mouth anchor, visible in the cut. */
function mouths(cut, anchors, assets) {
  const out = [];
  (cut.layers ?? []).forEach((l, i) => {
    const t = tuple(l);
    if (!isCharacter(anchors, assets, t.asset) || t.opacity <= 0.05) return;
    out.push({ i, t, m0: mouthOf(t, anchors, 0), a: anchorOf(anchors, t.asset) });
  });
  return out;
}
/** Streams in the cut: {key:'L3'|'F2', kind:'layer'|'fx', index, src0}. */
function streams(cut, anchors) {
  const out = [];
  (cut.layers ?? []).forEach((l, i) => { const e = emitterOf(l, anchors, 0); if (e) out.push({ key: `L${i}`, kind: 'layer', index: i, src0: e.source, dir0: e.dir }); });
  (cut.fx ?? []).forEach((fx, k) => { if (isFxEmitter(fx, anchors)) { const e = emitterOf(fx, anchors, 0); out.push({ key: `F${k}`, kind: 'fx', index: k, src0: e.source, dir0: e.dir }); } });
  return out;
}

/** All one-to-one stream→mouth assignments within reach, cheapest first (small n only). */
export function rankAssignments(ss, ms, opts = SOURCE_DEFAULTS) {
  const res = [];
  const rec = (k, used, pairs, cost) => {
    if (k === ss.length) { res.push({ pairs: [...pairs], cost }); return; }
    let any = false;
    for (const m of ms) {
      if (used.has(m.i) || !m.m0) continue;
      const d = Math.hypot(m.m0.x - ss[k].src0.x, m.m0.y - ss[k].src0.y);
      if (d > opts.maxDistance) continue;
      any = true; used.add(m.i); pairs.push([ss[k].key, m.i, d]); rec(k + 1, used, pairs, cost + d); pairs.pop(); used.delete(m.i);
    }
    if (!any) { pairs.push([ss[k].key, null, 0]); rec(k + 1, used, pairs, cost); pairs.pop(); } // no free mouth in reach
  };
  if (ss.length && ss.length <= 5 && ms.length <= 6) rec(0, new Set(), [], 0);
  const owned = r => r.pairs.filter(p => p[1] !== null).length;
  res.sort((a, b) => owned(b) - owned(a) || a.cost - b.cost || a.pairs.map(p => p[1]).join() .localeCompare(b.pairs.map(p => p[1]).join()));
  return res;
}

/** Put a layer stream's start on the owner's mouth at t=0 and (if anything moves) t=1. Optionally mirror it. */
function placeLayer(t, ownerT, anchors, mirror) {
  let n = { ...t, end: t.end ? { ...t.end } : null };
  if (mirror) { n.flip = n.flip ? 0 : 1; n.rot = r1(-n.rot); if (n.end && n.end.r !== undefined) n.end.r = r1(-n.end.r); }
  const m0 = mouthOf(ownerT, anchors, 0), s0 = emitterOf(toTuple(n), anchors, 0).source;
  n.cx += m0.x - s0.x; n.cy += m0.y - s0.y;
  if (n.end) { n.end.x = (t.end.x ?? t.cx) + (m0.x - s0.x); n.end.y = (t.end.y ?? t.cy) + (m0.y - s0.y); }
  if (ownerT.end || n.end) {
    const m1 = mouthOf(ownerT, anchors, 1);
    const e = { ...(n.end ?? {}), x: n.end?.x ?? n.cx, y: n.end?.y ?? n.cy };
    const s1 = emitterOf(toTuple({ ...n, end: e }), anchors, 1).source;
    e.x += m1.x - s1.x; e.y += m1.y - s1.y;
    n.end = e;
  }
  n.cx = r1(n.cx); n.cy = r1(n.cy);
  if (n.end) for (const k of ['x', 'y']) n.end[k] = r1(n.end[k]);
  if (!n.end) delete n.end;
  return n;
}
function placeFx(fx, ownerT, anchors, mirror) {
  const n = { ...fx };
  if (mirror) n.angle = r1(norm180(180 - (fx.angle ?? -22)));
  const m0 = mouthOf(ownerT, anchors, 0), s0 = emitterOf(n, anchors, 0).source;
  n.x = r1((n.x ?? 960) + m0.x - s0.x); n.y = r1((n.y ?? 540) + m0.y - s0.y);
  return n;
}

/** Apply one assignment: attach every owned stream to its mouth, mirroring backwards ones when asked. */
function attach(cut, ss, ms, assignment, anchors, { fixFacing }) {
  const out = structuredClone(cut), changes = [], limits = [];
  for (const [key, mi, d] of assignment.pairs) {
    const s = ss.find(x => x.key === key);
    if (mi === null) { limits.push(`${key}: không có miệng nào còn trống trong ${SOURCE_DEFAULTS.maxDistance}px, giữ nguyên.`); continue; }
    const owner = ms.find(m => m.i === mi), ownerT = tuple(out.layers[mi]);
    let mirror = false;
    const fw = owner.a?.facing ? dirOn(poseAt(ownerT, 0), owner.a.facing) : null;
    if (!fw) limits.push(`${key}: chủ thể layer ${mi} không có hướng mặt trong bảng neo, không kiểm hướng phát.`);
    else if (s.dir0.x * fw.x + s.dir0.y * fw.y < SOURCE_DEFAULTS.backwardsDot) {
      if (fixFacing) mirror = true; else limits.push(`${key}: luồng phát ngược hướng mặt của layer ${mi}.`);
    }
    if (owner.a?.mouthOpen === false) limits.push(`${key}: layer ${mi} dùng tư thế "${owner.a.pose}" không há miệng.`);
    if (s.kind === 'layer') {
      const t = tuple(out.layers[s.index]), n = placeLayer(t, ownerT, anchors, mirror);
      out.layers[s.index] = toTuple(n);
      changes.push({ item: `layer ${s.index}`, owner: mi, beforePx: r1(d), from: [t.cx, t.cy, t.rot, t.flip], to: [n.cx, n.cy, n.rot, n.flip], end: n.end ?? null, mirrored: mirror });
    } else {
      const fx = out.fx[s.index], n = placeFx(fx, ownerT, anchors, mirror);
      out.fx[s.index] = n;
      changes.push({ item: `fx ${s.index}`, owner: mi, beforePx: r1(d), from: [fx.x, fx.y, fx.angle], to: [n.x, n.y, n.angle], mirrored: mirror });
      if (ownerT.end) {
        const m1 = mouthOf(ownerT, anchors, 1), e = emitterOf(n, anchors, 0).source;
        limits.push(`fx ${s.index}: hiệu ứng fx không có khóa cuối; người phát di chuyển nên cuối cut điểm gốc lệch miệng ${r1(Math.hypot(m1.x - e.x, m1.y - e.y))}px.`);
      }
    }
  }
  return { cut: out, changes, limits };
}

/** Front/back order of two layers as drawn: higher z in front, ties broken by layer order. */
const inFront = (cut, a, b) => { const A = tuple(cut.layers[a]), B = tuple(cut.layers[b]); return A.z !== B.z ? A.z > B.z : a > b; };

function streamCoversFace(cut, s, faceT, at, anchors, assets, masks) {
  const face = faceOf(faceT, anchors, at); if (!face) return null;
  const test = s.kind === 'layer'
    ? p => layerCovers(tuple(cut.layers[s.index]), at, p, assets, masks)
    : (() => { const spec = anchors.fx[fxKey(cut.fx[s.index])], e = emitterOf(cut.fx[s.index], anchors, 0);
        return p => { const vx = p.x - e.source.x, vy = p.y - e.source.y, al = vx * e.dir.x + vy * e.dir.y, ac = Math.abs(-vx * e.dir.y + vy * e.dir.x); return al >= 0 && al <= spec.length && ac <= spec.thickness / 2; }; })();
  let hit = 0; const n = 9;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (test({ x: face.x - face.w / 2 + face.w * (i + .5) / n, y: face.y - face.h / 2 + face.h * (j + .5) / n })) hit++;
  return hit / (n * n);
}

/** Crossings: a stream from a person behind covering the face of a person in front. */
export function crossings(cut, owners, anchors, assets, masks, opts = SOURCE_DEFAULTS) {
  const ss = streams(cut, anchors), ms = mouths(cut, anchors, assets), out = [];
  const anyEnd = (cut.layers ?? []).some(l => tuple(l).end);
  for (const s of ss) {
    const oi = owners.get(s.key); if (oi == null) continue;
    for (const m of ms) {
      if (m.i === oi || !inFront(cut, m.i, oi)) continue;
      for (const at of anyEnd ? [0, 1] : [0]) {
        const f = streamCoversFace(cut, s, tuple(cut.layers[m.i]), at, anchors, assets, masks);
        if (f !== null && f >= opts.faceCovered) { out.push({ stream: s.key, owner: oi, front: m.i, at, covered: r1(f * 100) }); break; }
      }
    }
  }
  return out;
}

function shiftLayerY(t, dy) { const n = { ...t, cy: r1(t.cy + dy) }; if (t.end) n.end = { ...t.end, y: r1((t.end.y ?? t.cy) + dy) }; return n; }
function faceSafe(t, anchors, opts) {
  for (const at of t.end ? [0, 1] : [0]) { const f = faceOf(t, anchors, at); if (!f) continue; if (f.y - f.h / 2 < opts.safeTop || f.y + f.h / 2 > opts.subtitleTop) return false; }
  return true;
}

/** Move the owner and the person in front apart vertically (each carrying the streams that leave its mouth). */
function stagger(cut, owners, crossing, anchors, assets, masks, opts) {
  const ss = streams(cut, anchors);
  const carried = who => ss.filter(s => owners.get(s.key) === who);
  const ownerT = tuple(cut.layers[crossing.owner]), frontT = tuple(cut.layers[crossing.front]);
  const cap = Math.min(ownerT.h, frontT.h) * opts.maxShiftFactor;
  for (let d = opts.stepPx; d <= 2 * cap + 1e-9; d += opts.stepPx) {
    for (const sign of [-1, 1]) { // -1: owner up, person in front down; +1: the other way
      const dOwner = sign * d / 2, dFront = -sign * d / 2;
      const out = structuredClone(cut);
      const move = (who, dy) => {
        out.layers[who] = toTuple(shiftLayerY(tuple(out.layers[who]), dy));
        for (const s of carried(who)) {
          if (s.kind === 'layer') out.layers[s.index] = toTuple(shiftLayerY(tuple(out.layers[s.index]), dy));
          else out.fx[s.index] = { ...out.fx[s.index], y: r1((out.fx[s.index].y ?? 540) + dy) };
        }
      };
      move(crossing.owner, dOwner); move(crossing.front, dFront);
      if (!faceSafe(tuple(out.layers[crossing.owner]), anchors, opts) || !faceSafe(tuple(out.layers[crossing.front]), anchors, opts)) continue;
      if (crossings(out, owners, anchors, assets, masks, opts).some(c => c.owner === crossing.owner && c.front === crossing.front)) continue;
      // two streams leaving at nearly one height overlap: keep their starts apart too
      const starts = ss.filter(s => s.kind === 'layer' && owners.get(s.key) != null).map(s => ({ y: emitterOf(out.layers[s.index], anchors, 0).source.y, h: tuple(out.layers[s.index]).h }));
      if (starts.length >= 2 && starts.some((a, i) => starts.some((b, j) => j > i && Math.abs(a.y - b.y) < opts.minGapFactor * Math.min(a.h, b.h)))) continue;
      return { cut: out, dOwner: r1(dOwner), dFront: r1(dFront) };
    }
  }
  return null;
}

export function generate(ctx, opts = SOURCE_DEFAULTS) {
  const { cut, anchors, assets, masks } = ctx;
  const ss = streams(cut, anchors);
  if (!ss.length) return [];
  const ms = mouths(cut, anchors, assets);
  const baseLimits = [];
  for (const m of ms) if (!m.m0) baseLimits.push(`Layer ${m.i} (asset ${m.t.asset}) không có neo miệng; không gắn luồng vào người này.`);
  (cut.layers ?? []).forEach((l, i) => { const t = tuple(l); if (!anchorOf(anchors, t.asset) && !isCharacter(anchors, assets, t.asset) && assets?.[t.asset]?.type !== 'backgrounds') baseLimits.push(`Layer ${i} (asset ${t.asset}) không có neo; nếu đó là luồng phát thì không gắn được, giữ nguyên.`); });
  const ranked = rankAssignments(ss, ms, opts);
  if (!ranked.length) return [];
  const best = ranked[0];
  const options = [best];
  const alt = ranked.find(r => r !== best && r.pairs.filter(p => p[1] !== null).length === best.pairs.filter(p => p[1] !== null).length);
  if (alt && (alt.cost - best.cost <= Math.max(opts.ambiguityPx, opts.ambiguity * best.cost))) options.push(alt);
  const out = [], seen = new Set([JSON.stringify(cut.layers) + JSON.stringify(cut.fx ?? [])]);
  const describe = a => a.pairs.map(([k, i, d]) => i === null ? `${k}→(không)` : `${k}→layer ${i} (${r1(d)}px)`).join(', ');
  // two copies of one stream swapped between layers draw the same picture: compare layers as a sorted multiset
  const picture = c => JSON.stringify([...(c.layers ?? [])].map(l => JSON.stringify(l)).sort()) + JSON.stringify(c.fx ?? []);
  seen.add(picture(cut));
  const push = (id, c, assumptions, limitations, changes) => {
    const sig = picture(c);
    if (seen.has(sig) || out.length >= 3) return;
    seen.add(sig); out.push({ id, cut: c, assumptions, limitations: [...baseLimits, ...limitations], changes });
  };
  const attached = options.map(a => ({ a, ...attach(cut, ss, ms, a, anchors, { fixFacing: true }) }));
  // 1. best assignment
  const first = attached[0];
  push(`source-0${out.length + 1}`, first.cut, [`Mỗi luồng gắn vào miệng của một người riêng (theo layer, kể cả khi cùng asset): ${describe(first.a)}.`, 'Điểm gốc khớp miệng ở đầu và cuối cut; luồng phát ngược hướng mặt thì được lật sang phía mặt.'], first.limits, first.changes);
  // 2. the other assignment when the two cost about the same
  if (attached[1]) push(`source-0${out.length + 1}`, attached[1].cut, [`Cách ghép khác gần bằng chi phí (${r1(attached[1].a.cost)}px so với ${r1(first.a.cost)}px): ${describe(attached[1].a)}.`], attached[1].limits, attached[1].changes);
  // 3. move people apart when a stream from behind crosses the face of the person in front
  for (const base of attached) {
    const owners = new Map(base.a.pairs.map(([k, i]) => [k, i]));
    const cr = crossings(base.cut, owners, anchors, assets, masks, opts);
    if (!cr.length) continue;
    const s = stagger(base.cut, owners, cr[0], anchors, assets, masks, opts);
    if (!s) { baseLimits.push(`Luồng ${cr[0].stream} của layer ${cr[0].owner} che ${cr[0].covered}% mặt layer ${cr[0].front} đứng trước; không tìm được độ lệch dọc ≤ ${opts.maxShiftFactor}×chiều cao giữ mặt trong khung.`); continue; }
    push(`source-0${out.length + 1}`, s.cut, [`Như cách ghép ${describe(base.a)}, rồi tách dọc: layer ${cr[0].owner} ${s.dOwner > 0 ? 'xuống' : 'lên'} ${Math.abs(s.dOwner)}px, layer ${cr[0].front} ${s.dFront > 0 ? 'xuống' : 'lên'} ${Math.abs(s.dFront)}px để luồng không đi qua mặt người đứng trước (trước: che ${cr[0].covered}%). Giữ thứ tự trái phải và chuyển động.`], base.limits, [...base.changes, { item: 'stagger', owner: cr[0].owner, front: cr[0].front, dOwner: s.dOwner, dFront: s.dFront }]);
    break;
  }
  // drop the plain attachment when it changed nothing worth showing (already on the mouth, not mirrored)
  const useful = out.filter(c => !c.changes.every(ch => ch.item !== 'stagger' && !ch.mirrored && ch.beforePx < opts.attachedPx));
  const late = baseLimits.filter(l => !useful.some(c => c.limitations.includes(l)));
  return useful.map((c, k) => ({ ...c, id: `source-0${k + 1}`, limitations: [...c.limitations, ...late] }));
}
