// Team Cloud 1 / B — anchors for direct-layout timelines (layer tuples [asset,cx,cy,h,rot,z,flip,opacity,end?]).
// Puts each emitted effect's real start point on its owner's mouth, taking pose, scale, rotation and flip into
// account, and aims projectiles/emitters along their motion or at a target. All per-asset numbers come from an
// anchor table (data/anchors-*.json); an asset or effect without an entry is reported UNKNOWN and left alone.
// Geometry follows the Studio renderer (CreatedScene.tsx): point p relative to the image centre is mirrored by
// flip first, then rotated by rot (degrees, clockwise on screen), then translated to (cx, cy).

export const DEFAULTS = Object.freeze({
  ownerMaxDistance: 600,   // px: a mouth farther than this from an emitter's start cannot own it
  tolerancePx: 24,         // px: source within this of the mouth counts as attached
  headingToleranceDeg: 20,
  minMotionPx: 20,         // px: below this a layer is treated as still
});

export const deg = r => r * 180 / Math.PI;
export const rad = d => d * Math.PI / 180;
const norm180 = a => { let x = ((a + 180) % 360 + 360) % 360 - 180; return Object.is(x, -0) ? 0 : x; };
const round = (v, k = 1) => Math.round(v * 10 ** k) / 10 ** k;
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function tuple(l) {
  const [asset, cx, cy, h, rot = 0, z = 0, flip = 0, opacity = 1, end] = l;
  return { asset: Number(asset), cx, cy, h, rot, z, flip: flip ? 1 : 0, opacity, end: end && typeof end === 'object' ? end : null };
}
export function toTuple(t) {
  const out = [t.asset, round(t.cx), round(t.cy), round(t.h), round(t.rot), t.z, t.flip, t.opacity];
  if (t.end) out.push(Object.fromEntries(Object.entries(t.end).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v])));
  return out;
}
/** Layer pose at the start (t=0) or end (t=1) of its cut; the renderer eases between the two. */
export function poseAt(t, at = 0) {
  if (at === 0 || !t.end) return { cx: t.cx, cy: t.cy, h: t.h, rot: t.rot, flip: t.flip, opacity: t.opacity };
  const e = t.end;
  return { cx: e.x ?? t.cx, cy: e.y ?? t.cy, h: e.h ?? t.h, rot: e.r ?? t.rot, flip: t.flip, opacity: e.o ?? t.opacity };
}
/** Offset [ox,oy] (units of drawn height, unflipped image) → canvas point. */
export function pointOn(pose, [ox, oy], unit = pose.h) {
  const x = ox * unit * (pose.flip ? -1 : 1), y = oy * unit, r = rad(pose.rot);
  return { x: pose.cx + x * Math.cos(r) - y * Math.sin(r), y: pose.cy + x * Math.sin(r) + y * Math.cos(r) };
}
export function dirOn(pose, [dx, dy]) {
  const x = dx * (pose.flip ? -1 : 1), y = dy, r = rad(pose.rot), l = Math.hypot(x, y) || 1;
  return { x: (x * Math.cos(r) - y * Math.sin(r)) / l, y: (x * Math.sin(r) + y * Math.cos(r)) / l };
}
const angleOf = v => deg(Math.atan2(v.y, v.x));
export function anchorOf(anchors, assetId) { return anchors?.assets?.[String(assetId)] ?? null; }
export function isCharacter(anchors, assets, id) { return Boolean(anchorOf(anchors, id)?.character) || assets?.[id]?.type === 'characters'; }

export function mouthOf(t, anchors, at = 0) {
  const a = anchorOf(anchors, t.asset);
  if (!a?.mouth) return null;
  return pointOn(poseAt(t, at), a.mouth);
}
export function faceOf(t, anchors, at = 0) {
  const a = anchorOf(anchors, t.asset);
  if (!a?.face) return null;
  const p = poseAt(t, at), c = pointOn(p, [a.face[0], a.face[1]]);
  return { x: c.x, y: c.y, w: a.face[2] * p.h, h: a.face[3] * p.h };
}

/** Emitter description of a layer or fx object: where it starts and which way it travels, or null. */
export function emitterOf(item, anchors, at = 0) {
  if (Array.isArray(item)) {
    const t = tuple(item), a = anchorOf(anchors, t.asset);
    if (a?.kind !== 'emitter') return null;
    const p = poseAt(t, at);
    return { type: 'layer', source: pointOn(p, a.source), dir: dirOn(p, a.points) };
  }
  const spec = anchors?.fx?.[`${item.kind}:${item.style}`];
  if (spec?.kind !== 'emitter') return null;
  const p = { cx: item.x ?? 960, cy: item.y ?? 540, h: 1, rot: item.angle ?? -22, flip: 0 };
  return { type: 'fx', source: pointOn(p, spec.source, 1), dir: dirOn(p, spec.points) };
}

function characters(cut, anchors, assets) {
  return (cut.layers ?? []).map((l, i) => ({ i, t: tuple(l) }))
    .filter(({ t }) => isCharacter(anchors, assets, t.asset) && t.opacity > 0.05);
}
/** Nearest character mouth to a point (UNKNOWN when the nearest character has no mouth anchor). */
export function ownerOf(point, cut, anchors, assets, at = 0, opts = DEFAULTS) {
  let best = null;
  for (const c of characters(cut, anchors, assets)) {
    const m = mouthOf(c.t, anchors, at);
    if (!m) { const p = poseAt(c.t, at); const d = Math.hypot(p.cx - point.x, p.cy - point.y); if (!best || d < best.d) best = { i: c.i, t: c.t, mouth: null, d }; continue; }
    const d = dist(m, point);
    if (!best || d < best.d) best = { i: c.i, t: c.t, mouth: m, d };
  }
  if (!best || best.d > opts.ownerMaxDistance) return null;
  return best;
}
/**
 * One owner per stream: layer emitters in a cut take the nearest free mouth first (closest pair first), so two
 * streams that start near each other do not snap onto the same mouth. Returns Map(layerIndex → owner|null).
 */
export function assignOwners(cut, anchors, assets, at = 0, opts = DEFAULTS) {
  const ems = (cut.layers ?? []).map((l, i) => ({ i, e: emitterOf(l, anchors, at) })).filter(x => x.e);
  const mouths = characters(cut, anchors, assets).map(c => ({ ...c, mouth: mouthOf(c.t, anchors, at) })).filter(c => c.mouth);
  const pairs = [];
  for (const e of ems) for (const m of mouths) { const d = dist(e.e.source, m.mouth); if (d <= opts.ownerMaxDistance) pairs.push({ e: e.i, m, d }); }
  pairs.sort((a, b) => a.d - b.d);
  const out = new Map(), used = new Set();
  for (const p of pairs) if (!out.has(p.e) && !used.has(p.m.i)) { out.set(p.e, { i: p.m.i, t: p.m.t, mouth: p.m.mouth, d: p.d }); used.add(p.m.i); }
  for (const e of ems) if (!out.has(e.i)) out.set(e.i, ownerOf(e.e.source, cut, anchors, assets, at, opts));
  return out;
}

/**
 * Who each projectile asset is aimed at across the scene: the character identity that lies ahead of its motion
 * most often. A cut where the projectile is pushed back still faces that identity. Returns {assetId: identity}.
 */
export function sceneTargets(timeline, anchors, assets, opts = DEFAULTS) {
  const votes = {};
  for (const cut of timeline.cuts) (cut.layers ?? []).forEach(l => {
    const t = tuple(l), a = anchorOf(anchors, t.asset);
    if (a?.kind !== 'projectile' || !t.end) return;
    const mv = { x: (t.end.x ?? t.cx) - t.cx, y: (t.end.y ?? t.cy) - t.cy }, len = Math.hypot(mv.x, mv.y);
    if (len < opts.minMotionPx) return;
    for (const c of characters(cut, anchors, assets)) {
      const who = anchorOf(anchors, c.t.asset)?.character; if (!who) continue;
      const v = { x: c.t.cx - t.cx, y: (mouthOf(c.t, anchors, 0)?.y ?? c.t.cy) - t.cy }, cos = (v.x * mv.x + v.y * mv.y) / (Math.hypot(v.x, v.y) * len || 1);
      if (cos > Math.SQRT1_2) { votes[t.asset] ??= {}; votes[t.asset][who] = (votes[t.asset][who] ?? 0) + 1; }
    }
  });
  return Object.fromEntries(Object.entries(votes).map(([k, v]) => [k, Object.entries(v).sort((a, b) => b[1] - a[1])[0][0]]));
}

function targetFor(fromPoint, cut, anchors, assets, ownerIndex, at = 0, identity = null) {
  // nearest other party: a character of another identity, or a projectile layer; `identity` narrows it to one character
  const ownerChar = ownerIndex == null ? null : anchorOf(anchors, tuple(cut.layers[ownerIndex]).asset)?.character;
  let best = null;
  (cut.layers ?? []).forEach((l, i) => {
    if (i === ownerIndex) return;
    const t = tuple(l), a = anchorOf(anchors, t.asset);
    if (t.opacity <= 0.05) return;
    let p = null;
    if (a?.character && a.character !== ownerChar && (!identity || a.character === identity)) p = mouthOf(t, anchors, at) ?? { x: poseAt(t, at).cx, y: poseAt(t, at).cy };
    else if (a?.kind === 'projectile' && ownerIndex != null) p = { x: poseAt(t, at).cx, y: poseAt(t, at).cy };
    if (!p) return;
    const d = dist(p, fromPoint);
    if (!best || d < best.d) best = { i, p, d };
  });
  return best;
}

/**
 * Measure every emitter (layer or fx) and projectile in one cut.
 * Returns rows {cutId, item, index, at, rule, observed, status, ...}; status pass | fail | UNKNOWN.
 */
export function measureCut(cut, anchors, assets, opts = DEFAULTS, targets = {}) {
  const rows = [], owners = [0, 1].map(at => assignOwners(cut, anchors, assets, at, opts));
  const push = r => rows.push({ cutId: cut.id, ...r });
  (cut.layers ?? []).forEach((l, i) => {
    const t = tuple(l), a = anchorOf(anchors, t.asset);
    if (!a && !isCharacter(anchors, assets, t.asset) && t.asset !== 0 && assets?.[t.asset]?.type !== 'backgrounds')
      push({ item: `layer ${i} asset ${t.asset}`, index: i, at: 0, rule: 'anchor.known', status: 'UNKNOWN', observed: `asset ${t.asset} không có neo trong bảng` });
    for (const at of t.end ? [0, 1] : [0]) {
      if (a?.kind === 'emitter') measureEmitter(l, `layer ${i} asset ${t.asset}`, i, at, owners[at].get(i));
      if (a?.kind === 'projectile') {
        const p = poseAt(t, at), head = dirOn(p, a.heading);
        let want = null, why = '';
        const mv = t.end ? { x: (t.end.x ?? t.cx) - t.cx, y: (t.end.y ?? t.cy) - t.cy } : null;
        const identity = targets[t.asset] ?? null;
        const tg = identity ? targetFor({ x: p.cx, y: p.cy }, cut, anchors, assets, null, at, identity) : null;
        if (tg) { want = { x: tg.p.x - p.cx, y: tg.p.y - p.cy }; why = `mục tiêu layer ${tg.i}`; }
        else if (mv && Math.hypot(mv.x, mv.y) >= opts.minMotionPx) { want = mv; why = 'hướng bay (end − start)'; }
        if (!want) { push({ item: `layer ${i} asset ${t.asset}`, index: i, at, rule: 'anchor.heading', status: 'UNKNOWN', observed: 'không có mục tiêu của cảnh trong cut và không chuyển động' }); continue; }
        const err = Math.abs(norm180(angleOf(head) - angleOf(want)));
        push({ item: `layer ${i} asset ${t.asset}`, index: i, at, rule: 'anchor.heading', status: err <= opts.headingToleranceDeg ? 'pass' : 'fail',
          observed: `đầu sáng hướng ${round(angleOf(head))}°, cần ${round(angleOf(want))}° theo ${why}, lệch ${round(err)}°`, errorDeg: round(err) });
      }
    }
  });
  (cut.fx ?? []).forEach((fx, k) => {
    if (fx.kind === 'slashWave' && !anchors?.fx?.[`${fx.kind}:${fx.style}`])
      push({ item: `fx ${k} ${fx.kind}:${fx.style}`, index: k, at: 0, rule: 'anchor.known', status: 'UNKNOWN', observed: `${fx.kind}:${fx.style} không có điểm gốc trong bảng` });
    else if (anchors?.fx?.[`${fx.kind}:${fx.style}`]) measureEmitter(fx, `fx ${k} ${fx.kind}:${fx.style}`, k, 0);
  });
  return rows;

  function measureEmitter(item, label, index, at, assigned) {
    const e = emitterOf(item, anchors, at);
    const owner = assigned !== undefined ? assigned : ownerOf(e.source, cut, anchors, assets, at, opts);
    if (!owner) { push({ item: label, index, at, rule: 'anchor.mouth', status: 'UNKNOWN', observed: `không có nhân vật nào trong ${opts.ownerMaxDistance}px quanh điểm gốc (${round(e.source.x, 0)},${round(e.source.y, 0)})` }); return; }
    if (!owner.mouth) { push({ item: label, index, at, rule: 'anchor.mouth', status: 'UNKNOWN', observed: `chủ thể layer ${owner.i} (asset ${owner.t.asset}) không có neo miệng` }); return; }
    const err = owner.d;
    push({ item: label, index, at, rule: 'anchor.mouth', status: err <= opts.tolerancePx ? 'pass' : 'fail', owner: owner.i, errorPx: round(err),
      observed: `điểm gốc (${round(e.source.x, 0)},${round(e.source.y, 0)}) cách miệng layer ${owner.i} (${round(owner.mouth.x, 0)},${round(owner.mouth.y, 0)}) ${round(err)}px` });
    const oa = anchorOf(anchors, owner.t.asset);
    if (oa && oa.mouthOpen === false) push({ item: label, index, at, rule: 'anchor.pose', status: 'fail', owner: owner.i, observed: `chủ thể dùng tư thế "${oa.pose}" không há miệng` });
  }
}

/**
 * Move each emitter so its start sits on its owner's mouth (start and end of the cut), and turn projectiles
 * so the bright head faces the target (or, with no target in the cut, leads the motion). Returns {cut, changes, unknown}.
 */
export function alignCut(cut, anchors, assets, opts = DEFAULTS, targets = {}) {
  const out = structuredClone(cut), changes = [], unknown = [], owners = assignOwners(cut, anchors, assets, 0, opts);
  out.layers = (out.layers ?? []).map((l, i) => {
    const t = tuple(l), a = anchorOf(anchors, t.asset);
    if (a?.kind === 'emitter') return toTuple(alignLayerEmitter(t, i));
    if (a?.kind === 'projectile') return toTuple(aimProjectile(t, i, a));
    return l;
  });
  out.fx = (out.fx ?? []).map((fx, k) => anchors?.fx?.[`${fx.kind}:${fx.style}`]?.kind === 'emitter' ? alignFxEmitter(fx, k) : fx);
  return { cut: out, changes, unknown };

  function alignLayerEmitter(t, i) {
    const owner = owners.get(i);
    if (!owner?.mouth) { unknown.push({ cutId: cut.id, item: `layer ${i}`, reason: owner ? 'chủ thể không có neo miệng' : 'không tìm thấy chủ thể' }); return t; }
    const next = { ...t };
    const m0 = owner.mouth;
    // keep the effect's own direction unless a target of another party is in the cut
    const tg = targetFor(m0, cut, anchors, assets, owner.i, 0);
    if (tg) { const a = anchorOf(anchors, t.asset), base = angleOf(dirOn({ ...t, rot: 0 }, a.points)); next.rot = round(norm180(angleOf({ x: tg.p.x - m0.x, y: tg.p.y - m0.y }) - base)); }
    const s0 = emitterOf(toTuple(next), anchors, 0).source;
    next.cx += m0.x - s0.x; next.cy += m0.y - s0.y;
    const ownerMoves = Boolean(owner.t.end);
    if (ownerMoves || next.end) {
      const m1 = mouthOf(owner.t, anchors, 1), endT = { ...next, end: { ...(next.end ?? {}), x: next.end?.x ?? next.cx, y: next.end?.y ?? next.cy } };
      if (tg && next.end?.r === undefined) endT.end.r = next.rot;
      const s1 = emitterOf(toTuple(endT), anchors, 1).source;
      endT.end.x += m1.x - s1.x; endT.end.y += m1.y - s1.y;
      next.end = endT.end;
    }
    changes.push({ cutId: cut.id, item: `layer ${i} asset ${t.asset}`, owner: owner.i, from: [t.cx, t.cy, t.rot], to: [round(next.cx), round(next.cy), next.rot], end: next.end ?? null, beforePx: round(owner.d) });
    return next;
  }
  function aimProjectile(t, i, a) {
    const mv = t.end ? { x: (t.end.x ?? t.cx) - t.cx, y: (t.end.y ?? t.cy) - t.cy } : null;
    // the target decides where the head points (a pushed-back projectile still faces its target); motion is the fallback
    const tg = targets[t.asset] ? targetFor({ x: t.cx, y: t.cy }, cut, anchors, assets, null, 0, targets[t.asset]) : null;
    let want = tg ? { x: tg.p.x - t.cx, y: tg.p.y - t.cy } : null;
    if (!want && mv && Math.hypot(mv.x, mv.y) >= opts.minMotionPx) want = mv;
    if (!want) { unknown.push({ cutId: cut.id, item: `layer ${i}`, reason: 'không có hướng bay hay mục tiêu' }); return t; }
    const base = angleOf(dirOn({ ...t, rot: 0 }, a.heading)), rot = round(norm180(angleOf(want) - base));
    if (Math.abs(norm180(rot - t.rot)) < 0.5) return t;
    const next = { ...t, rot };
    if (next.end) next.end = { ...next.end, r: rot };
    changes.push({ cutId: cut.id, item: `layer ${i} asset ${t.asset}`, from: [t.cx, t.cy, t.rot], to: [t.cx, t.cy, rot], why: tg ? `target layer ${tg.i}` : 'motion' });
    return next;
  }
  function alignFxEmitter(fx, k) {
    const e = emitterOf(fx, anchors, 0), owner = ownerOf(e.source, cut, anchors, assets, 0, opts);
    if (!owner?.mouth) { unknown.push({ cutId: cut.id, item: `fx ${k}`, reason: owner ? 'chủ thể không có neo miệng' : 'không tìm thấy chủ thể' }); return fx; }
    const next = { ...fx };
    const tg = targetFor(owner.mouth, cut, anchors, assets, owner.i, 0);
    if (tg) next.angle = round(angleOf({ x: tg.p.x - owner.mouth.x, y: tg.p.y - owner.mouth.y }));
    const s = emitterOf(next, anchors, 0).source;
    next.x = round((next.x ?? 960) + owner.mouth.x - s.x); next.y = round((next.y ?? 540) + owner.mouth.y - s.y);
    changes.push({ cutId: cut.id, item: `fx ${k} ${fx.kind}:${fx.style}`, owner: owner.i, from: [fx.x, fx.y, fx.angle], to: [next.x, next.y, next.angle], beforePx: round(owner.d) });
    return next;
  }
}

export function alignTimeline(timeline, anchors, assets, opts = DEFAULTS) {
  const changes = [], unknown = [], targets = sceneTargets(timeline, anchors, assets, opts);
  const cuts = timeline.cuts.map(c => { const r = alignCut(c, anchors, assets, opts, targets); changes.push(...r.changes); unknown.push(...r.unknown); return r.cut; });
  return { timeline: { ...timeline, cuts }, changes, unknown, targets };
}
