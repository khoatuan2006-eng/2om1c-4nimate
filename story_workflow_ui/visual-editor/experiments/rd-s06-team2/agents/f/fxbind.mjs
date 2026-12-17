// Secondary components (kept identical in the ablation): bind each emitted stream to its emitter's mouth along the
// measured shape axis, point fireballs at their target, keep streams off other faces, and keep collision aftermath
// effects after the narration's collision clause.
import { angOf, wrap } from './probe.mjs';
import { isAftermathFx } from './lexicon.mjs';

const sideOf = x => Math.sign(x - 960) || 1;
const r1 = v => Math.round(v * 10) / 10;
const FACE_MAX = 0.05, OWN_MAX = 0.25;

/** Solve rotation + centre of a static layer so that its axis front points along dir and its tail sits at P. */
export function anchorLayer(probe, cut, layer, dir, P) {
  // the anchor point: the narrow tail for a directional shape, the back end of the shape axis for an ambiguous one
  const pt = e => { if (!e.axis.ambiguous) return e.axis.tail; const [a, b] = e.axis.ends, f = e.axis.front; return (a[0] - b[0]) * f[0] + (a[1] - b[1]) * f[1] < 0 ? a : b; };
  const l = layer.slice(0, 8);
  const e0 = probe.staticEl(cut, l);
  if (!e0?.axis) return null;
  const l2 = [...l]; l2[4] = (l[4] ?? 0) + 30;
  const e1 = probe.staticEl(cut, l2);
  const s = Math.sign(wrap(angOf(e1.axis.front) - angOf(e0.axis.front))) || 1;
  l[4] = r1(wrap((l[4] ?? 0) + s * wrap(angOf(dir) - angOf(e0.axis.front))));
  for (let k = 0; k < 2 && P; k++) { const e = probe.staticEl(cut, l); const q = pt(e); l[1] = r1(l[1] + P[0] - q[0]); l[2] = r1(l[2] + P[1] - q[1]); }
  return l;
}

/** Face centre of an element. */
const faceCentre = el => el.faceCorners ? [el.faceCorners.reduce((s, p) => s + p[0], 0) / 4, el.faceCorners.reduce((s, p) => s + p[1], 0) / 4] : el.center;
const norm = v => { const d = Math.hypot(v[0], v[1]) || 1; return [v[0] / d, v[1] / d]; };
const rot = (v, deg) => { const a = deg * Math.PI / 180; return [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)]; };

/**
 * Bind FX of one cut. L: ledger, identity per layer. Returns { cut, notes }.
 */
export function bindCut(cutIn, { probe, L, collisionFrame, assets }) {
  const assetH = id => assets[id].height;
  const cut = structuredClone(cutIn), notes = [];
  const f0 = cut.from, f1 = cut.to - 1;
  const roleOf = id => probe.classify(id);
  const actorsAt = f => probe.cutElements(cut, f).filter(e => e.role === 'character').map(e => ({ el: e, id: L.identity(e.assetId) }));
  const entityOf = el => L.identity(el.assetId)?.entity;
  const targetPoint = (element, f, els) => {
    const t = L.target[element];
    if (t?.entity) { const a = els.find(e => e.role === 'character' && entityOf(e) === t.entity); if (a) return faceCentre(a); }
    if (t?.object) { const b = els.find(e => e.role === 'projectile' && e.element === t.object && e.shape === 'ball'); if (b) return b.center; }
    return null;
  };
  const targetSide = element => {
    const t = L.target[element];
    if (t?.entity && L.side[t.entity]) return L.side[t.entity];
    const src = L.emitter[element]?.entity; return src && L.side[src] ? -L.side[src] : null;
  };
  // 1) fireballs (balls): head toward the target; motion toward the target; small advance before the collision
  cut.layers.forEach((l, j) => {
    const c = roleOf(l[0]); if (c.role !== 'projectile' || c.shape !== 'ball') return;
    const els0 = probe.cutElements(cut, f0), me = els0.find(e => e.index === j);
    const ts = targetSide(c.element); if (!me?.axis || !ts) return;
    const P = targetPoint(c.element, f0, els0);
    const dir = P ? norm([P[0] - me.center[0], P[1] - me.center[1]]) : [ts, 0];
    if (P && Math.sign(dir[0]) !== ts) { dir[0] = ts * Math.abs(dir[0]); }
    const before = l[4] ?? 0;
    const nl = anchorLayer(probe, cut, l, dir, null); if (!nl) return;
    const end = l[8] && typeof l[8] === 'object' ? { ...l[8] } : null;
    if (end) {
      end.r = nl[4];
      const dx = (end.x ?? l[1]) - l[1];
      if (dx * ts < 0) { end.x = r1(l[1] - dx); notes.push(`${cut.id} L${j}: cầu lửa đang lùi xa đích, đảo chiều chuyển động`); }
    }
    // a ball that a stream in this cut rushes to meet (before the collision) holds its place: the stream does the closing
    const pre = collisionFrame != null && cut.to <= collisionFrame;
    const metBy = pre && cut.layers.some(x => { const k = roleOf(x[0]); return k.role === 'projectile' && k.shape === 'stream' && L.target[k.element]?.object === c.element; });
    if (metBy && end) { end.x = l[1]; end.y = l[2]; notes.push(`${cut.id} L${j}: cầu lửa giữ chỗ, luồng nhắm vào nó sẽ tiến tới`); }
    let newEnd = end;
    if (!end && !metBy && pre) newEnd = { x: r1(l[1] + ts * 0.06 * 1920), y: l[2], h: l[3], r: nl[4], o: l[7] ?? 1 };
    nl.length = 8;
    const cand = newEnd ? [...nl, newEnd] : nl;
    // never drive the ball onto a face: keep the largest share of the advance that covers no face at the last frame
    if (newEnd) {
      const x0 = l[1], xFull = newEnd.x;
      const covers = t => { newEnd.x = r1(x0 + (xFull - x0) * t); const tk = { ...cut, layers: cut.layers.map((x, i) => (i === j ? cand : x)) };
        const els = probe.cutElements(tk, f1), ball = els.find(e => e.index === j);
        return els.filter(e => e.role === 'character' && e.face).some(e => probe.headCoverage(e, ball) > FACE_MAX); };
      if (covers(1) && !covers(0)) { let lo = 0, hi = 1; for (let k = 0; k < 6; k++) { const m = (lo + hi) / 2; if (covers(m)) hi = m; else lo = m; } covers(lo); notes.push(`${cut.id} L${j}: rút quãng tiến của cầu lửa còn ${lo.toFixed(2)} để không che mặt`); }
      else covers(1);
    }
    // a ball sitting on a face at the first or last frame moves back along its path until both frames are clear
    const faceCov = () => Math.max(...[f0, f1].map(f => { const tk = { ...cut, layers: cut.layers.map((x, i) => (i === j ? cand : x)) };
      const els = probe.cutElements(tk, f), ball = els.find(e => e.index === j);
      return Math.max(0, ...els.filter(e => e.role === 'character' && e.face).map(e => probe.headCoverage(e, ball))); }));
    const c0 = faceCov();
    if (c0 > FACE_MAX) {
      const bx = cand[1], by = cand[2], ex = newEnd?.x, ey = newEnd?.y;
      const place = k => { cand[1] = r1(bx + dir[0] * k); cand[2] = r1(by + dir[1] * k); if (newEnd) { newEnd.x = r1(ex + dir[0] * k); newEnd.y = r1(ey + dir[1] * k); } };
      let best = { k: 0, cov: c0 };
      for (let i = 1; i <= 30 && best.cov > FACE_MAX; i++) for (const k of [-20 * i, 20 * i]) { place(k); const cv = faceCov(); if (cv < best.cov - 1e-9) best = { k, cov: cv }; if (cv <= FACE_MAX) break; }
      place(best.k);
      notes.push(`${cut.id} L${j}: cầu lửa che mặt ${c0.toFixed(2)}, dời ${best.k}px theo đường bay → ${best.cov.toFixed(2)}`);
    }
    cut.layers[j] = cand;
    notes.push(`${cut.id} L${j}: cầu lửa ${l[0]} quay ${before}→${nl[4]} hướng về ${L.target[c.element]?.entity ?? 'phía đích'}${newEnd && !end ? `, thêm tiến ${r1(newEnd.x - l[1])}px` : ''}`);
  });
  // 2) streams: each to its own emitter's mouth, 1:1, axis toward the target
  const streams = cut.layers.map((l, j) => ({ l, j, c: roleOf(l[0]) })).filter(x => x.c.role === 'projectile' && x.c.shape === 'stream');
  const used = new Set();
  for (const s of streams) {
    const em = L.emitter[s.c.element]; if (!em) continue;
    const acts0 = actorsAt(f0);
    let pool = acts0.filter(a => a.id?.entity === em.entity && a.el.mouth);
    if (!pool.length && L.side[em.entity]) pool = acts0.filter(a => a.el.mouth && sideOf(a.el.center[0]) === L.side[em.entity]);   // nearest on the emitter's side
    pool = pool.filter(a => !used.has(a.el.index));
    const els0 = probe.cutElements(cut, f0), me = els0.find(e => e.index === s.j);
    if (!pool.length || !me?.axis) { notes.push(`${cut.id} L${s.j}: không có người phát ${em.entity} trên hình, giữ nguyên`); continue; }
    const pick = pool.sort((a, b) => Math.hypot(a.el.mouth[0] - me.axis.tail[0], a.el.mouth[1] - me.axis.tail[1]) - Math.hypot(b.el.mouth[0] - me.axis.tail[0], b.el.mouth[1] - me.axis.tail[1]))[0];
    used.add(pick.el.index);
    const ts = targetSide(s.c.element) ?? -sideOf(pick.el.center[0]);
    const lenOf = (id, h) => probe.axes.get(id).length * h / assetH(id), hFor = (id, len) => r1(len * assetH(id) / probe.axes.get(id).length);
    const objEl = L.target[s.c.element]?.object;
    const ballAt = f => objEl ? probe.cutElements(cut, f).find(e => e.role === 'projectile' && e.element === objEl && e.shape === 'ball') : null;
    const mouthAt = f => probe.cutElements(cut, f).find(e => e.index === pick.el.index);
    // length plan toward an object target: before the collision the stream leaves the mouth short and grows to just short
    // of the object; in the collision cut it starts just short and ends inside it (they meet); otherwise unchanged
    const pre = collisionFrame != null && cut.to <= collisionFrame, inCol = collisionFrame != null && cut.from <= collisionFrame && collisionFrame < cut.to;
    let len0 = null, len1 = null;
    if (objEl && ballAt(f0) && (pre || inCol)) {
      const gap = f => { const b = ballAt(f), m = mouthAt(f); return Math.hypot(b.center[0] - m.mouth[0], b.center[1] - m.mouth[1]) - 0.45 * b.screenH - 0.3 * (m.faceH ?? 60); };
      const dist = f => { const b = ballAt(f), m = mouthAt(f); return Math.hypot(b.center[0] - m.mouth[0], b.center[1] - m.mouth[1]); };
      if (pre) { len0 = Math.max(30, 0.4 * gap(f0)); len1 = Math.max(1.3 * len0, gap(f1) - 10); }
      else { len0 = Math.max(30, gap(f0) - 10); len1 = Math.max(len0 * 1.15, dist(f1)); }
    }
    const solveAt = (f, base, len) => {
      const els = probe.cutElements(cut, f), mouth = els.find(e => e.index === pick.el.index).mouth;
      const P = targetPoint(s.c.element, f, els);
      let dir = P ? norm([P[0] - mouth[0], P[1] - mouth[1]]) : null;
      if (!dir || Math.sign(dir[0]) !== ts) { const cur = els.find(e => e.index === s.j).axis.front; dir = Math.sign(cur[0]) === ts ? cur : [-cur[0], cur[1]]; }
      let b = [...base];
      if (len != null) b[3] = hFor(b[0], len);
      // keep off every face: smallest tilt / smallest start offset in front of the mouth that clears them
      const me = els.find(e => e.index === pick.el.index), others = els.filter(e => e.role === 'character' && e.face && e.index !== pick.el.index);
      const fh = me.faceH ?? 60, opts = [];
      for (const d of [0, 4, -4, 8, -8, 12, -12, 16, -16, 20, -20]) for (const t of [0, 0.15, 0.3, 0.45]) opts.push({ d, t, cost: Math.abs(d) / 4 + t / 0.15 });
      opts.sort((u, v) => u.cost - v.cost || Math.abs(u.d) - Math.abs(v.d) || u.d - v.d);
      let bestL = null;
      for (const o of opts) {
        const dd = rot(dir, o.d), Pm = [mouth[0] + dd[0] * o.t * fh, mouth[1] + dd[1] * o.t * fh];
        const cand = anchorLayer(probe, cut, b, dd, Pm); if (!cand) break;
        const el = probe.staticEl(cut, cand);
        const own = me.face ? probe.coverage(me, el) : 0;
        // the stream may cover the lower part of its own face (it leaves the mouth), never more than a quarter of it
        const cov = Math.max(own > OWN_MAX ? own : 0, ...others.map(x => probe.coverage(x, el)));
        if (!bestL || cov < bestL.cov - 1e-9) bestL = { cand, cov, d: o.d, t: o.t };
        if (cov <= FACE_MAX) break;
      }
      return bestL;
    };
    const startBase = s.l.slice(0, 8);
    const a0 = solveAt(f0, startBase, len0);
    if (!a0) continue;
    const endIn = s.l[8] && typeof s.l[8] === 'object' ? s.l[8] : null;
    const pickLayer = cut.layers[pick.el.index], actorMoves = pickLayer[8] && typeof pickLayer[8] === 'object';
    let nl = [...a0.cand];
    if (endIn || actorMoves || len1 != null) {
      const endBase = [s.l[0], endIn?.x ?? s.l[1], endIn?.y ?? s.l[2], endIn?.h ?? s.l[3], endIn?.r ?? s.l[4], s.l[5], s.l[6], endIn?.o ?? s.l[7] ?? 1];
      const a1 = solveAt(f1, endBase, len1);
      if (a1) nl = [...a0.cand, { x: a1.cand[1], y: a1.cand[2], h: a1.cand[3], r: a1.cand[4], o: a1.cand[7] }];
    }
    if (len0 != null) notes.push(`${cut.id} L${s.j}: kế hoạch độ dài luồng tới ${objEl} ${Math.round(len0)}→${Math.round(len1)}px (${pre ? 'trước va chạm' : 'cut va chạm'})`);
    if (a0.cov > FACE_MAX) { nl[5] = Math.min(nl[5], ...probe.cutElements(cut, f0).filter(e => e.role === 'character' && e.index !== pick.el.index).map(e => (cut.layers[e.index][5] ?? 0) - 0.5)); notes.push(`${cut.id} L${s.j}: không tránh được mặt bằng góc nghiêng, đặt luồng sau người kia`); }
    cut.layers[s.j] = nl;
    notes.push(`${cut.id} L${s.j}: luồng ${s.l[0]} gắn vào miệng ${pick.id?.entity ?? '?'} (layer ${pick.el.index}), quay ${s.l[4]}→${nl[4]}, cao ${s.l[3]}→${nl[3]}, nghiêng ${a0.d}°, lùi trước miệng ${a0.t}×mặt, che mặt ${a0.cov.toFixed(2)}`);
  }
  return { cut, notes };
}

/**
 * Keep collision aftermath (shockwave, smoke, mist) after the narration's collision frame: inside the collision cut it
 * starts at the collision frame; from an earlier cut it moves to the collision cut (merged when the same effect is
 * already there). Returns { take, notes }.
 */
export function gateAftermath(take, collisionFrame) {
  const out = structuredClone(take), notes = [];
  if (collisionFrame == null) return { take: out, notes };
  const hit = out.cuts.find(c => c.from <= collisionFrame && collisionFrame < c.to);
  if (!hit) return { take: out, notes };
  const same = (a, b) => a.kind === b.kind && (a.preset ?? a.style) === (b.preset ?? b.style);
  for (const c of out.cuts) {
    if (c.from > collisionFrame) continue;
    const keep = [];
    for (const fx of c.fx ?? []) {
      if (!isAftermathFx(fx) || (fx.from ?? c.from) >= collisionFrame) { keep.push(fx); continue; }
      if (c === hit) { keep.push({ ...fx, from: collisionFrame }); notes.push(`${c.id}: ${fx.kind}/${fx.preset ?? fx.style} bắt đầu ở mốc va chạm ${collisionFrame}`); continue; }
      const moved = { ...fx }; delete moved.from; delete moved.to; moved.from = collisionFrame;
      if ((hit.fx ?? []).some(x => same(x, moved))) notes.push(`${c.id}: ${fx.kind}/${fx.preset ?? fx.style} ra trước va chạm; cut va chạm ${hit.id} đã có, bỏ bản sớm`);
      else { (hit.fx ??= []).push(moved); notes.push(`${c.id}: ${fx.kind}/${fx.preset ?? fx.style} ra trước va chạm → dời sang ${hit.id} từ ${collisionFrame}`); }
    }
    c.fx = keep;
  }
  return { take: out, notes };
}

/**
 * Object persistence: a ball that the narration makes collide must still be on screen in the collision cut. When the
 * collision cut has no ball of that element and the previous cut ends with one, carry it over at its last state.
 */
export function carryIntoCollision(prevCut, cut, { probe, L, collisionFrame }) {
  if (!prevCut || collisionFrame == null || !(cut.from <= collisionFrame && collisionFrame < cut.to)) return { cut, notes: [] };
  const out = structuredClone(cut), notes = [];
  const colliding = new Set(Object.values(L.target).filter(t => t?.object).map(t => t.object));
  for (const el of colliding) {
    const has = l => { const k = probe.classify(l[0]); return k.role === 'projectile' && k.shape === 'ball' && k.element === el; };
    if (out.layers.some(has)) continue;
    const src = prevCut.layers.find(has); if (!src) continue;
    const e = src[8] && typeof src[8] === 'object' ? src[8] : {};
    const z = Math.max(0, ...out.layers.map(l => l[5] ?? 0)) + 1;
    out.layers.push([src[0], e.x ?? src[1], e.y ?? src[2], e.h ?? src[3], e.r ?? src[4], z, src[6] ?? 0, e.o ?? src[7] ?? 1]);
    notes.push(`${cut.id}: cầu lửa (${el}) phải còn tới mốc va chạm ${collisionFrame}; mang sang từ trạng thái cuối của ${prevCut.id}`);
  }
  return { cut: out, notes };
}
