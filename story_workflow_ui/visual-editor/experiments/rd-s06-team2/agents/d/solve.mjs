// Agent D: observe -> decide -> verify on real Studio stills (rd-s06 Team Cloud 2).
// The solver sees what each action FX really adds to the frame (still of a measurement copy with that layer hidden vs
// the full still), decides edits from that, applies them to the OUTPUT take and verifies them by capturing again.
// Measurement copies (hidden layers, removed fx) never reach the output. opts.ablate: same edit operations, same order,
// decisions and acceptance from the declared tuples only (geometry.frameElements + alpha masks), no stills.
import { classify, loadMasks, projectileAxis, angleDeg, W } from '../../../s06-evaluation/geometry.mjs';
import { buildScene } from '../../../s06-evaluation/adapter.mjs';
import { frameElements } from '../../../s06-evaluation/geometry.mjs';
import { deriveRequirements } from './lib/req.mjs';
import { reconcileIdentity, instances } from './lib/identity.mjs';
import { declaredObserver, imageObserver, sourceBand, diffCells, GW, GH } from './lib/observe.mjs';

export const AGENT = Object.freeze({
  id: 'd', name: 'Vòng sửa dựa trên ảnh thực tế (quan sát → quyết định → kiểm lại)',
  mechanism: 'Ảnh Studio thật + ảnh đối chứng ẩn từng layer FX trên bản đo: đo phần FX thực sự nhìn thấy (điểm phát, đầu sáng, phủ mặt), sửa bằng tập phép cố định, chụp lại để chấp nhận hoặc hoàn tác. Ablate: cùng phép sửa, quyết định từ tuple khai báo.',
});

export const P = Object.freeze({
  srcTolFaceH: 0.75,       // a stream source within 3/4 of a face height of its mouth reads as leaving the mouth: no move
  frontTolDeg: 25,         // a ball whose bright head points within this angle of its target needs no turn
  staticPx: 20,            // centroid travel below this over a cut = static
  approachFrac: 0.08,      // a static ball is given an approach of this share of the frame width, ending at its declared place
  faceCoverMax: 0.35,      // geometry.FACE_OCCLUDED_MIN reused: more than this share of a face covered = covered
  emitterCoverMax: 0.3,    // the emitter's own face may be covered around the mouth, not more than this (round 1: 0.5 → 0.3)
  behindWeight: 1.0,       // a source behind the mouth (along the flight) counts this much more: fire/water must not start behind the head (round 1)
  coverAdd: 0.15,          // an edit may not add more than this face cover to a non-emitter (round 1)
  visibleKeep: 0.6,        // an edit may not reduce the visible area of a layer below this share of before
  collisionVisibleMin: 0.002, // a collision fx is "seen" when it changes at least this share of the frame
  maxIter: 3,
  anisoMin: 0.2,           // texture orientation is trusted above this anisotropy, else the visible blob's PCA axis
  trustVisible: 0.4,       // image mode: below this share of its declared in-frame area visible, a layer is too occluded to read -> declared fallback
});
const FALLBACKS = { n: 0 };

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const norm = v => { const l = Math.hypot(v[0], v[1]); return l > 1e-9 ? [v[0] / l, v[1] / l] : [0, 0]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const r1 = v => Math.round(v * 10) / 10;
const isFx = (assets, l) => classify(assets[l[0]]).role === 'projectile';
const COLLISION_FX = fx => (fx.kind === 'particles' && /smoke|steam/i.test(fx.preset ?? '')) || (fx.kind === 'slashWave' && /shock/i.test(fx.style ?? ''));

// ---------- edit operations (identical in both modes) ----------
export const ops = {
  translate(l, d0, d1) {
    const e = l[8] && typeof l[8] === 'object' ? l[8] : null;
    const ex = e?.x ?? l[1], ey = e?.y ?? l[2];
    l[1] = r1(l[1] + d0[0]); l[2] = r1(l[2] + d0[1]);
    if (e) { e.x = r1(ex + d1[0]); e.y = r1(ey + d1[1]); }
    else if (dist(d0, d1) > 12) l[8] = { x: r1(ex + d1[0]), y: r1(ey + d1[1]), h: l[3], r: l[4] ?? 0, o: l[7] ?? 1 };
  },
  rotate(l, dr) {
    l[4] = r1((l[4] ?? 0) + dr);
    if (l[8] && typeof l[8] === 'object' && l[8].r != null) l[8].r = r1(l[8].r + dr);
  },
  reversePath(l) {
    const e = l[8]; const bx = l[1], by = l[2];
    l[1] = e.x ?? bx; l[2] = e.y ?? by; e.x = bx; e.y = by;
  },
  approach(l, tdir, mag) {
    const e = l[8] && typeof l[8] === 'object' ? l[8] : null;
    const end = { x: l[1], y: l[2], h: e?.h ?? l[3], r: e?.r ?? (l[4] ?? 0), o: e?.o ?? (l[7] ?? 1) };
    l[1] = r1(l[1] - tdir[0] * mag); l[2] = r1(l[2] - tdir[1] * mag); l[8] = end;
  },
  setZ(l, z) { l[5] = z; },
  deferFx(take, ci, k, ti) {
    const fx = take.cuts[ci].fx.splice(k, 1)[0];
    const dst = take.cuts[ti];
    const same = (dst.fx ?? []).some(g => g.kind === fx.kind && (g.preset ?? g.style) === (fx.preset ?? fx.style));
    if (!same) { const g = { ...fx }; delete g.from; delete g.to; (dst.fx ??= []).push(g); }
    return same ? 'merged' : 'moved';
  },
};

/** Screen-angle → Studio rotation sign for one layer, from the Studio's own matrices (declared, both modes). */
function rotationSign(take, ci, j, ctx) {
  const probe = d => { const t = structuredClone(take); t.cuts[ci].layers[j][4] = (t.cuts[ci].layers[j][4] ?? 0) + d; delete t.cuts[ci].layers[j][8];
    const { scene, layerMeta } = buildScene(t, { template: ctx.template, assets: ctx.assets, tag: 'R' });
    const e = frameElements(scene, layerMeta, ctx.assets, take.cuts[ci].from, ctx.axes).find(x => x.cutId === take.cuts[ci].id && x.index === j);
    return Math.atan2(e.matrix[1], e.matrix[0]); };
  const a0 = probe(0), a1 = probe(10);
  let d = (a1 - a0) * 180 / Math.PI; d = ((d + 540) % 360) - 180;
  return d >= 0 ? 1 : -1;
}
const signedAngle = (a, b) => { let d = (Math.atan2(b[1], b[0]) - Math.atan2(a[1], a[0])) * 180 / Math.PI; return ((d + 540) % 360) - 180; };

// ---------- decision helpers (identical in both modes; only the features differ) ----------
function meanX(take, assets) {
  const m = {};
  for (const row of instances(take, assets)) for (const x of row) if (x.op >= 0.5) (m[x.who] ??= []).push(x.cx);
  const avg = v => v.reduce((a, b) => a + b, 0) / v.length, out = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, avg(v)]));
  for (const k of Object.keys(m)) { const o = Object.entries(m).filter(([q]) => q !== k).flatMap(([, v]) => v); if (o.length) out['~' + k] = avg(o); }
  return out;
}
function targetPoint(req, element, ob, fxEls, mx, from) {
  const t = req.target[element];
  if (!t) return null;
  if (t.who) {
    const c = Object.values(ob.chars).find(x => x.who === t.who && x.op >= 0.15);
    if (c) return { p: c.faceCenter, faceH: c.faceH, who: t.who };
    if (mx[t.who] != null) { const o = mx['~' + t.who] ?? 960; return { p: [from[0] + Math.sign(mx[t.who] - o) * 1000, from[1]], faceH: 0, who: t.who, side: true }; }
    return null;
  }
  const pts = fxEls.filter(x => x.element === t.element && x.F?.n).map(x => x.F.centroid);
  if (pts.length) return { p: pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length], [0, 0]), faceH: 0 };
  return null;
}
/** Candidate source ends of a stream as observed: [{ band: [points], flight }]. Image: the trailing edge of the visible
 *  part along its texture axis oriented toward the target; declared: the alpha-mask tail / axis ends. */
function streamSources(F, tdir, mode) {
  if (!F?.n) return [];
  const neg = v => [-v[0], -v[1]];
  const fallback = mode === 'image' && F.declAxis && F.visFrac < P.trustVisible;
  if ((mode === 'declared' || fallback) && F.declAxis) {
    if (fallback) FALLBACKS.n++;
    const [a, b] = F.declAxis.ends, ax = norm([b[0] - a[0], b[1] - a[1]]);
    if (!F.declAxis.ambiguous) return [{ band: [F.declAxis.tail], flight: F.declAxis.front }];
    if (tdir && Math.abs(dot(ax, tdir)) >= 0.7) return dot(ax, tdir) > 0 ? [{ band: [a], flight: ax }] : [{ band: [b], flight: neg(ax) }];
    return [{ band: [a], flight: ax }, { band: [b], flight: neg(ax) }];
  }
  const axis = F.aniso >= P.anisoMin ? F.texAxis : F.pcaAxis;
  if (tdir && Math.abs(dot(axis, tdir)) >= 0.7) { const fl = dot(axis, tdir) > 0 ? axis : neg(axis); return [{ band: sourceBand(F, fl), flight: fl }]; }
  return [{ band: sourceBand(F, axis), flight: axis }, { band: sourceBand(F, neg(axis)), flight: neg(axis) }];
}
function ballFront(F, mode) {
  if (!F?.n) return null;
  if (mode === 'declared' || (F.declAxis && F.visFrac < P.trustVisible)) { if (mode === 'image') FALLBACKS.n++; return F.declAxis && !F.declAxis.ambiguous ? F.declAxis.front : null; }
  const v = [F.bright[0] - F.centroid[0], F.bright[1] - F.centroid[1]];
  return Math.hypot(...v) >= 0.04 * F.radius ? norm(v) : null;
}
/** Nearest point of a source band to a mouth. */
/** Source-to-mouth distance; the part of the offset that lies behind the mouth along the flight is weighted up. */
export const srcDist = (p, m, fl) => { const v = [p[0] - m[0], p[1] - m[1]], a = dot(v, fl), q = [v[0] - a * fl[0], v[1] - a * fl[1]]; return Math.hypot(Math.hypot(...q), a < 0 ? a * P.behindWeight : a); };
const nearestW = (band, m, fl) => band.reduce((b, p) => (srcDist(p, m, fl) < srcDist(b, m, fl) ? p : b), band[0]);
/** Min-cost assignment of streams to emitters (exhaustive, small sets); capacity 1 when the story fixes the count. */
function assign(streams, emitters, capacity) {
  let best = { cost: Infinity, pick: [] };
  const pick = [], load = new Map();
  const rec = i => {
    if (i === streams.length) { const cost = pick.reduce((s, p) => s + (p ? p.d : 1e6), 0); if (cost < best.cost) best = { cost, pick: [...pick] }; return; }
    let any = false;
    for (const e of emitters) {
      if (capacity && (load.get(e.j) ?? 0) >= capacity) continue;
      const c = streams[i].cands.map(k => { const s = nearestW(k.band, e.mouth, k.flight); return { s, k, d: srcDist(s, e.mouth, k.flight) / e.faceH }; }).sort((a, b) => a.d - b.d)[0];
      if (!c) continue;
      any = true; load.set(e.j, (load.get(e.j) ?? 0) + 1); pick.push({ e, src: c.s, band: c.k.band, flight: c.k.flight, d: c.d }); rec(i + 1); pick.pop(); load.set(e.j, load.get(e.j) - 1);
    }
    if (!any) { pick.push(null); rec(i + 1); pick.pop(); }
  };
  rec(0);
  return best.pick;
}

/** Measure what each FX layer of a cut looks like; returns metrics used for decisions and acceptance. */
async function measure(take, ci, obsv, ctx, req, mx) {
  const cut = take.cuts[ci], frames = [cut.from, cut.to - 1];
  const fxIdx = cut.layers.map((l, j) => j).filter(j => isFx(ctx.assets, cut.layers[j]));
  const ob = await obsv.observe(take, ci, frames, fxIdx);
  const rc = req.cuts[cut.id] ?? { emit: [], present: [] };
  const res = { frames, ob, layers: {} };
  for (const f of frames) {
    const fxEls = fxIdx.map(j => ({ j, ...classify(ctx.assets[cut.layers[j][0]]), F: ob[f].fx[j] }));
    // streams with a story emitter: assign to emitter mouths
    for (const el of new Set(fxEls.map(x => x.element))) {
      const em = rc.emit.find(e => e.element === el);
      const streams = fxEls.filter(x => x.element === el && x.shape !== 'ball' && x.shape !== 'shield' && x.F?.n);
      for (const s of streams) {
        const tp = targetPoint(req, el, ob[f], fxEls, mx, s.F.centroid);
        const tdir = tp ? norm([tp.p[0] - s.F.centroid[0], tp.side ? 0 : tp.p[1] - s.F.centroid[1]]) : null;
        s.cands = streamSources(s.F, tdir, obsv.kind);
      }
      if (em && streams.length) {
        const emitters = Object.entries(ob[f].chars).filter(([, c]) => c.who === em.who && c.op >= 0.5).map(([j, c]) => ({ j: Number(j), ...c }));
        const pk = assign(streams, emitters, em.count ? 1 : 0);
        streams.forEach((s, k) => {
          const L = (res.layers[s.j] ??= { kind: 'stream', element: el, per: {} });
          const p = pk[k];
          L.per[f] = p ? { emitter: p.e.j, mouth: p.e.mouth, faceCenter: p.e.faceCenter, src: p.src, band: p.band, flight: p.flight, err: p.d, faceH: p.e.faceH } : { emitter: null };
        });
      }
    }
    for (const b of fxEls.filter(x => x.shape === 'ball' && x.F?.n)) {
      const tp = targetPoint(req, b.element, ob[f], fxEls, mx, b.F.centroid);
      const L = (res.layers[b.j] ??= { kind: 'ball', element: b.element, per: {} });
      const tdir = tp ? norm([tp.p[0] - b.F.centroid[0], tp.side ? 0 : tp.p[1] - b.F.centroid[1]]) : null;
      const front = ballFront(b.F, obsv.kind);
      L.per[f] = { centroid: b.F.centroid, radius: b.F.radius, tdir, tp, front, frontErr: front && tdir ? angleDeg(front, tdir) : null };
    }
    for (const x of fxEls) {
      const L = (res.layers[x.j] ??= { kind: 'other', element: x.element, per: {} });
      (L.per[f] ??= {}).share = x.F?.share ?? 0;
      L.per[f].cover = x.F?.cover ?? {};
    }
  }
  for (const L of Object.values(res.layers)) if (L.kind === 'ball') {
    const a = L.per[frames[0]], b = L.per[frames[1]];
    if (a?.centroid && b?.centroid) { L.disp = [b.centroid[0] - a.centroid[0], b.centroid[1] - a.centroid[1]]; L.toward = a.tdir ? dot(L.disp, a.tdir) : null; }
  }
  return res;
}

/** Worst non-emitter face cover of a layer across the measured frames. */
function worstCover(L, frames, exclude) {
  let w = 0;
  for (const f of frames) for (const [cj, v] of Object.entries(L?.per?.[f]?.cover ?? {})) if (Number(cj) !== exclude) w = Math.max(w, v);
  return w;
}
const srcErr = (L, frames) => Math.max(...frames.map(f => L?.per?.[f]?.err ?? Infinity));

/** One cut: decide edits from measurements, apply them to the output take, verify, roll back what did not improve. */
async function fixCut(take, ci, obsv, ctx, req, mx, log, edits) {
  const cut = take.cuts[ci];
  if (!cut.layers.some(l => isFx(ctx.assets, l))) return;
  for (let it = 0; it < P.maxIter; it++) {
    const m = await measure(take, ci, obsv, ctx, req, mx), [f0, f1] = m.frames;
    const planned = [];
    for (const [js, L] of Object.entries(m.layers)) {
      const j = Number(js), l = cut.layers[j];
      if (L.kind === 'stream' && L.per[f0]?.emitter != null && L.per[f1]?.emitter != null) {
        const tol = P.srcTolFaceH;
        if (srcErr(L, m.frames) > tol) {
          const d0 = [L.per[f0].mouth[0] - L.per[f0].src[0], L.per[f0].mouth[1] - L.per[f0].src[1]];
          const d1 = [L.per[f1].mouth[0] - L.per[f1].src[0], L.per[f1].mouth[1] - L.per[f1].src[1]];
          planned.push({ j, op: 'translate', args: [d0, d1], why: `điểm phát cách miệng ${L.per[f0].err.toFixed(2)}/${L.per[f1].err.toFixed(2)} lần cao mặt`, metric: 'src' });
        } else {
          const own = Math.max(...m.frames.map(f => L.per[f].cover?.[L.per[f].emitter] ?? 0));
          const ez = m.ob[f0].chars[L.per[f0].emitter]?.z;
          if (own > P.emitterCoverMax) {
            // slide along the source edge so the stream lies on the side away from the emitter's face, mouth still on the edge
            const slide = f => { const q = L.per[f], n0 = [q.faceCenter[0] - q.mouth[0], q.faceCenter[1] - q.mouth[1]], k = dot(n0, q.flight);
              const n = norm([n0[0] - k * q.flight[0], n0[1] - k * q.flight[1]]), top = q.band.reduce((b, p) => (dot(p, n) > dot(b, n) ? p : b), q.band[0]);
              return [q.mouth[0] - top[0], q.mouth[1] - top[1]]; };
            const alt = ez != null && ez - 1 > 0 && (l[5] ?? j) > ez - 1 ? { j, op: 'setZ', args: [ez - 1], why: `phủ ${Math.round(own * 100)}% mặt người phát → ra sau người phát`, metric: 'own' } : null;
            planned.push({ j, op: 'translate', args: [slide(f0), slide(f1)], why: `phủ ${Math.round(own * 100)}% mặt người phát → trượt dọc mép phát ra phía không có mặt`, metric: 'own', alt });
          }
        }
      } else if (L.kind === 'ball' && L.per[f0]?.tdir) {
        const a = L.per[f0];
        if (a.front && a.frontErr > P.frontTolDeg) {
          const sg = rotationSign(take, ci, j, ctx), dr = signedAngle(a.front, a.tdir) * sg;
          planned.push({ j, op: 'rotate', args: [r1(dr)], why: `đầu sáng lệch ${Math.round(a.frontErr)}° so với hướng tới đích`, metric: 'front' });
        }
        const cov = worstCover(L, m.frames, -1);
        if (cov > P.faceCoverMax) {
          const rad = Math.max(...m.frames.map(f => L.per[f]?.radius ?? 0));
          const back = k => [-a.tdir[0] * rad * k, -a.tdir[1] * rad * k];
          planned.push({ j, op: 'translate', args: [back(0.6), back(0.6)], why: `phủ ${Math.round(cov * 100)}% một mặt → lùi đường bay khỏi mặt`, metric: 'cover',
            alt: { j, op: 'translate', args: [back(1.2), back(1.2)], why: `phủ ${Math.round(cov * 100)}% một mặt → lùi xa hơn`, metric: 'cover' } });
        }
        const moving = Math.hypot(...L.disp) >= P.staticPx;
        if (moving && L.toward < -0.3 * Math.hypot(...L.disp) && l[8]) planned.push({ j, op: 'reversePath', args: [], why: `đi ngược đích ${Math.round(Math.hypot(...L.disp))} px → đảo đường đi`, metric: 'motion' });
        else if (!moving) planned.push({ j, op: 'approach', args: [a.tdir, Math.round(P.approachFrac * W)], why: 'đứng yên → tiến về đích, dừng ở vị trí khai báo', metric: 'motion' });
      }
    }
    if (!planned.length) { if (it === 0) log.push(`${cut.id}: đo xong, không cần sửa`); return; }
    const before = structuredClone(cut.layers);
    let accepted = 0;
    // variants: the full plan, then a shorter approach, then no approach (only when an approach was planned)
    const variants = [planned];
    if (planned.some(p => p.alt)) variants.push(planned.map(p => p.alt ?? p));
    if (planned.some(p => p.op === 'approach')) {
      variants.push(planned.map(p => p.op === 'approach' ? { ...p, args: [p.args[0], Math.round(p.args[1] / 2)] } : p));
      const rest = planned.filter(p => p.op !== 'approach'); if (rest.length) variants.push(rest);
    }
    const pending = new Set(planned.map(p => p.j));
    for (const [vi, plan] of variants.entries()) {
    const todo = plan.filter(p => pending.has(p.j));
    if (!todo.length) break;
    for (const p of todo) ops[p.op](cut.layers[p.j], ...p.args);
    const m2 = await measure(take, ci, obsv, ctx, req, mx);
    // acceptance per layer
    for (const j of [...new Set(todo.map(p => p.j))]) {
      const ps = todo.filter(p => p.j === j), A = m.layers[j], B = m2.layers[j];
      const em = A?.per?.[f0]?.emitter ?? null;
      const why = [];
      let ok = true;
      for (const p of ps) {
        if (p.metric === 'src' && !(srcErr(B, m.frames) <= P.srcTolFaceH || srcErr(B, m.frames) < 0.7 * srcErr(A, m.frames))) { ok = false; why.push(`điểm phát không gần hơn (${srcErr(B, m.frames).toFixed(2)})`); }
        if (p.metric === 'own' && p.op === 'translate' && !(srcErr(B, m.frames) <= Math.max(P.srcTolFaceH, srcErr(A, m.frames)))) { ok = false; why.push(`điểm phát xa ra (${srcErr(B, m.frames).toFixed(2)})`); }
        if (p.metric === 'own' && !(Math.max(...m.frames.map(f => B?.per?.[f]?.cover?.[em] ?? 0)) < Math.max(...m.frames.map(f => A.per[f].cover?.[em] ?? 0)))) { ok = false; why.push('không giảm phủ mặt người phát'); }
        if (p.metric === 'front' && !(B?.per?.[f0]?.frontErr != null && B.per[f0].frontErr <= Math.max(P.frontTolDeg, A.per[f0].frontErr - 5))) { ok = false; why.push(`hướng sau sửa ${Math.round(B?.per?.[f0]?.frontErr ?? -1)}°`); }
        if (p.metric === 'motion' && !(B?.toward > Math.max(0, A.toward ?? 0))) { ok = false; why.push('không tiến về đích'); }
      }
      const cA = worstCover(A, m.frames, em), cB = worstCover(B, m.frames, em);
      if (ps.some(p => p.metric === 'cover') && !(cB <= P.faceCoverMax || cB < cA - 0.1)) { ok = false; why.push(`phủ mặt còn ${Math.round(cB * 100)}%`); }
      else if (cB > Math.max(cA + 0.02, Math.min(P.faceCoverMax, cA + P.coverAdd))) { ok = false; why.push(`phủ mặt người khác ${Math.round(cA * 100)}% → ${Math.round(cB * 100)}%`); }
      const vA = Math.min(...m.frames.map(f => A?.per?.[f]?.share ?? 0)), vB = Math.min(...m.frames.map(f => B?.per?.[f]?.share ?? 0));
      if (vB < P.visibleKeep * vA) { ok = false; why.push(`phần nhìn thấy giảm ${(vA * 100).toFixed(2)}% → ${(vB * 100).toFixed(2)}%`); }
      for (const p of ps) log.push(`${cut.id} layer ${j} (asset ${cut.layers[j][0]}): ${p.op} ${JSON.stringify(p.args)}${vi ? ' (phương án ' + (vi + 1) + ')' : ''} vì ${p.why} → ${ok ? 'CHẤP NHẬN' : 'HOÀN TÁC: ' + why.join('; ')}`);
      if (ok) { accepted++; pending.delete(j); for (const p of ps) edits.push({ cutId: cut.id, layer: j, op: p.op, args: p.args, why: p.why, iter: it, variant: vi }); }
      else cut.layers[j] = structuredClone(before[j]);
    }
    }
    if (!accepted) return;
  }
}

/** Collision fx (smoke/steam particles, shockwave) in cuts that end before the narration's collision paragraph. */
async function deferCollisionFx(take, req, obsv, log, edits) {
  if (req.collisionEarliest == null) return;
  const ti = take.cuts.findIndex(c => c.from >= req.collisionEarliest);
  if (ti < 0) return;
  for (const [ci, cut] of take.cuts.entries()) {
    if (cut.to > req.collisionEarliest) continue;
    for (let k = (cut.fx ?? []).length - 1; k >= 0; k--) {
      const fx = cut.fx[k];
      if (!COLLISION_FX(fx)) continue;
      let seen = true, share = null;
      if (obsv.kind === 'image') {
        const mid = Math.floor((cut.from + cut.to) / 2), m = structuredClone(take);
        m.cuts[ci].fx.splice(k, 1);
        const a = await obsv.stills(take, [mid]), b = await obsv.stills(m, [mid]);
        const { readPixels } = obsv; // set by solve
        share = diffCells(await readPixels(a[mid]), await readPixels(b[mid])).length / (GW * GH);
        seen = share >= P.collisionVisibleMin;
      }
      if (!seen) { log.push(`${cut.id}: fx ${fx.kind}/${fx.preset ?? fx.style} trước va chạm nhưng gần như không thấy (${(share * 100).toFixed(2)}%), giữ`); continue; }
      const how = ops.deferFx(take, ci, k, ti);
      edits.push({ cutId: cut.id, op: 'deferFx', fx: `${fx.kind}/${fx.preset ?? fx.style}`, to: take.cuts[ti].id, how });
      log.push(`${cut.id}: fx ${fx.kind}/${fx.preset ?? fx.style} thấy được ${share == null ? '(khai báo)' : (share * 100).toFixed(1) + '% khung'} trước đoạn va chạm (frame ${req.collisionEarliest}) → ${how === 'moved' ? 'dời sang' : 'gộp vào fx sẵn có của'} ${take.cuts[ti].id}`);
    }
  }
}

export async function solve(input, opts = {}) {
  const t0 = performance.now(), log = [], edits = [];
  FALLBACKS.n = 0;
  const { assets, template, allowedIds } = input;
  const req = deriveRequirements(input.story, assets, allowedIds);
  log.push(...req.log.map(s => 'yêu cầu: ' + s));
  const idn = reconcileIdentity(input.take, req, assets, allowedIds);
  log.push(...idn.log.map(s => 'danh tính: ' + s));
  const take = idn.take;
  const masks = await loadMasks(assets, input.mediaDir);
  const axes = new Map();
  for (const id of allowedIds) { const c = classify(assets[id]); if (c.role === 'projectile' || c.role === 'steam') axes.set(id, projectileAxis(assets[id], masks.get(id))); }
  const ctx = { template, assets, masks, axes, classify };
  const mode = opts.ablate ? 'declared' : 'image';
  if (mode === 'image' && (!opts.capture || !opts.readPixels)) throw new Error('image mode cần opts.capture và opts.readPixels');
  const obsv = mode === 'image' ? imageObserver(ctx, opts.capture, opts.readPixels) : declaredObserver(ctx);
  obsv.readPixels = opts.readPixels;
  log.push(`chế độ: ${mode === 'image' ? 'phản hồi ảnh thật' : 'ABLATE — chỉ hình học khai báo, cùng phép sửa'}`);
  await deferCollisionFx(take, req, obsv, log, edits);
  const mx = meanX(take, assets);
  for (const ci of take.cuts.keys()) await fixCut(take, ci, obsv, ctx, req, mx, log, edits);
  // final look (image mode): the measured state of every action cut in the output, for the log
  const unsolved = [...idn.unsolved];
  for (const [ci, cut] of take.cuts.entries()) {
    const rc = req.cuts[cut.id];
    if (!cut.layers.some(l => isFx(assets, l))) continue;
    const m = await measure(take, ci, obsv, ctx, req, mx);
    for (const [j, L] of Object.entries(m.layers)) {
      if (L.kind === 'stream' && rc?.emit.some(e => e.element === L.element)) {
        const e = srcErr(L, m.frames);
        if (!(e <= P.srcTolFaceH * 1.6)) { unsolved.push(cut.id); log.push(`còn lại ${cut.id} layer ${j}: điểm phát cách miệng ${Number.isFinite(e) ? e.toFixed(2) : 'không đo được'} lần cao mặt`); }
      }
      if (L.kind === 'ball' && L.per[m.frames[0]]?.frontErr > P.frontTolDeg + 10) { unsolved.push(cut.id); log.push(`còn lại ${cut.id} layer ${j}: hướng cầu lệch ${Math.round(L.per[m.frames[0]].frontErr)}°`); }
    }
  }
  const extra = { mode, declaredFallbacks: FALLBACKS.n, identityEdits: idn.edits, fxEdits: edits, requirements: { target: req.target, impactFrame: req.impactFrame, collisionEarliest: req.collisionEarliest },
    stills: mode === 'image' ? { newImages: obsv.newImages, cacheHits: obsv.cacheHits, captureMs: Math.round(obsv.captureMs), calls: obsv.calls } : { newImages: 0, cacheHits: 0 }, ms: Math.round(performance.now() - t0) };
  const manual = [{ kind: 'mapping', what: 'bảng từ khóa tiếng Việt (lửa/nước/miệng/phun/về phía/đón/tương ngộ/phân thân, số đếm) trong lib/req.mjs', effort: 'viết tay ~20 phút, chung cho mọi cảnh có lời dẫn tiếng Việt; không chứa tên nhân vật, cut hay tọa độ' }];
  return { timeline: take, log, manual, unsolved: [...new Set(unsolved)], extra };
}
