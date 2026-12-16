// Director Harness V3 / Agent B — trajectory and timing candidates.
// Keeps apart three things a projectile can get wrong: where its image points (anchor `heading`), where it actually
// moves (end − start), and where it should go (the scene target, ctx.targets). Also places the moment of contact
// inside the cut and offers to start smoke/steam and impact effects at that moment instead of before it, and to aim
// a stream effect at the projectile it should hit. Generic: every per-asset number comes from the anchor table.
// Timing follows the renderer: a layer's keys sit at `from` and `to - 1` with 'smooth' easing, t² (3 − 2t)
// (visual-editor/model.mjs valueAt); a slash fx grows as in ComicFxOverlays.tsx SlashWaveOverlay renderBlade.
import { tuple, toTuple, poseAt, pointOn, dirOn, anchorOf, faceOf, mouthOf, emitterOf, ownerOf, deg, DEFAULTS } from '../anchors.mjs';
import { MAX_PER_STRATEGY } from '../contract.mjs';

export const STRATEGY = 'trajectory';
export const SMOKE = /smoke|steam|mist|fog|haze/i;
export const IMPACT_STYLES = new Set(['shockwave', 'burst-ring']);
const HEAD_RADIUS = 0.2;   // × drawn height: radius of a projectile's bright head
const BODY_RADIUS = 0.15;  // × drawn height: target radius when it has no face box
const ATTACHED_PX = 140;
const MIN_SHIFT = 4;        // frames: a smaller retime is not visible   // a stream source this close to a mouth leaves from it
const round = v => Math.round(v * 10) / 10;
const norm180 = a => { const x = ((a + 180) % 360 + 360) % 360 - 180; return Object.is(x, -0) ? 0 : x; };
const angleOf = v => deg(Math.atan2(v.y, v.x));
const len = v => Math.hypot(v.x, v.y);
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });

export const smooth = t => { const u = Math.max(0, Math.min(1, t)); return u * u * (3 - 2 * u); };
/** Pose of a layer tuple at absolute frame f of a cut [from, to). */
export function poseAtFrame(t, f, from, to) {
  if (!t.end) return poseAt(t, 0);
  const span = Math.max(1, to - 1 - from), s = smooth((f - from) / span), a = poseAt(t, 0), b = poseAt(t, 1);
  return { cx: a.cx + (b.cx - a.cx) * s, cy: a.cy + (b.cy - a.cy) * s, h: a.h + (b.h - a.h) * s, rot: a.rot + (b.rot - a.rot) * s, flip: a.flip, opacity: a.opacity + (b.opacity - a.opacity) * s };
}
/** Length of a slash fx blade at frame f (0 before it starts). */
export function bladeLength(fx, f, from, to, full = 2200) {
  const f0 = Math.max(from, fx.from ?? from), f1 = Math.min(to, fx.to ?? to), dur = Math.max(1, (f1 > f0 ? f1 : to) - f0);
  if (f < f0) return 0;
  const bp = Math.max(0, Math.min(1, (f - f0) / dur)), sweep = 1 - (1 - bp) ** 2.6;
  return full * Math.min(1, sweep * 1.45);
}

function projectiles(cut, anchors) {
  return (cut.layers ?? []).map((l, i) => ({ i, t: tuple(l), a: anchorOf(anchors, tuple(l).asset) })).filter(x => x.a?.kind === 'projectile' && x.a.heading && x.t.opacity > 0.05);
}
/** Character of the scene-target identity to hit: the nearest one ahead of the motion when it moves, else the nearest. */
export function targetOf(cut, anchors, identity, from, motion = null) {
  if (!identity) return null;
  let best = null, ahead = null;
  (cut.layers ?? []).forEach((l, i) => {
    const t = tuple(l), a = anchorOf(anchors, t.asset);
    if (a?.character !== identity || t.opacity <= 0.05) return;
    const face = faceOf(t, anchors, 0), p = face ? { x: face.x, y: face.y } : mouthOf(t, anchors, 0) ?? { x: t.cx, y: t.cy };
    const r = face ? face.w / 2 : BODY_RADIUS * t.h, d = len(sub(p, { x: from.x, y: from.y }));
    const cand = { i, t, p, r, d };
    if (!best || d < best.d) best = cand;
    if (motion && len(motion) > 0 && ((p.x - from.x) * motion.x + (p.y - from.y) * motion.y) / (d * len(motion) || 1) > 0.5 && (!ahead || d < ahead.d)) ahead = cand;
  });
  return ahead ?? best;
}
const headPoint = (a, pose) => (a.head ? pointOn(pose, a.head) : { x: pose.cx, y: pose.cy });
function rotFor(t, a, want) { return round(norm180(angleOf(want) - angleOf(dirOn({ ...t, rot: 0 }, a.heading)))); }

/** First frame in [from, to) where the projectile head touches the target, or null. */
export function contactFrame(t, a, target, from, to) {
  if (!target) return null;
  const r = HEAD_RADIUS * t.h + target.r;
  for (let f = from; f < to; f++) { const p = poseAtFrame(t, f, from, to); if (len(sub(headPoint(a, p), target.p)) <= r) return f; }
  return null;
}
/** First frame a stream fx reaches the projectile (blade tip past it, projectile within the blade's band), or null. */
export function streamHitFrame(fx, anchors, proj, from, to) {
  const spec = anchors?.fx?.[`${fx.kind}:${fx.style}`]; if (spec?.kind !== 'emitter') return null;
  const e = emitterOf(fx, anchors, 0);
  for (let f = from; f < to; f++) {
    const p = poseAtFrame(proj.t, f, from, to), c = { x: p.cx, y: p.cy }, v = sub(c, e.source), along = v.x * e.dir.x + v.y * e.dir.y, across = Math.abs(-v.x * e.dir.y + v.y * e.dir.x);
    const r = HEAD_RADIUS * p.h * 2; // whole fireball, not only its head
    if (across <= spec.thickness / 2 + r && along > -r && bladeLength(fx, f, from, to, spec.length) >= along - r) return f;
  }
  return null;
}

/** Everything the strategy measures in one cut; also used by tests and reports. */
export function analyse(cut, ctx) {
  const { anchors, targets = {}, ref } = ctx, from = ref.from, to = ref.to, out = [];
  for (const pr of projectiles(cut, anchors)) {
    const p0 = poseAt(pr.t, 0), start = { x: p0.cx, y: p0.cy };
    const mv = pr.t.end ? sub({ x: pr.t.end.x ?? pr.t.cx, y: pr.t.end.y ?? pr.t.cy }, start) : { x: 0, y: 0 };
    const tg = targetOf(cut, anchors, targets[pr.t.asset], start, len(mv) >= DEFAULTS.minMotionPx ? mv : null);
    const moving = len(mv) >= DEFAULTS.minMotionPx, head0 = dirOn(p0, pr.a.heading);
    const toTarget = tg ? sub(tg.p, start) : null;
    out.push({ ...pr, start, mv, moving, tg, headDeg: round(angleOf(head0)), motionDeg: moving ? round(angleOf(mv)) : null, targetDeg: toTarget ? round(angleOf(toTarget)) : null,
      movesAway: Boolean(moving && toTarget && mv.x * toTarget.x + mv.y * toTarget.y < 0), contact: contactFrame(pr.t, pr.a, tg, from, to) });
  }
  return out;
}

function aimHead(cut, info, changes) {
  const layers = structuredClone(cut.layers);
  for (const x of info) {
    const want = x.tg ? sub(x.tg.p, x.start) : x.moving ? x.mv : null;
    if (!want) continue;
    const rot = rotFor(x.t, x.a, want);
    if (Math.abs(norm180(rot - x.t.rot)) < 1 && (!x.t.end || Math.abs(norm180((x.t.end.r ?? x.t.rot) - rot)) < 1)) continue;
    const n = { ...x.t, rot }; if (n.end) n.end = { ...n.end, r: rot };
    layers[x.i] = toTuple(n);
    const turn = Math.abs(norm180(rot - x.t.rot));
    changes.push({ layer: x.i, kind: 'heading', from: x.t.rot, to: rot, turnDeg: round(turn), why: x.tg ? `mục tiêu layer ${x.tg.i}` : 'hướng chuyển động' });
  }
  return { ...cut, layers };
}

function fixPath(cut, info, changes, limits, from) {
  const layers = structuredClone(cut.layers);
  for (const x of info) {
    if (!x.moving || !x.tg) continue;
    const dist = len(x.mv), dirT = { x: (x.tg.p.x - x.start.x) / (x.tg.d || 1), y: (x.tg.p.y - x.start.y) / (x.tg.d || 1) };
    let dir = { x: x.mv.x / dist, y: x.mv.y / dist }, travel = dist, why = [];
    if (x.movesAway) {
      // room left before the head (aimed at the target) touches it
      const aimedT = { ...x.t, rot: rotFor(x.t, x.a, dirT) }, ho = sub(headPoint(x.a, poseAt(aimedT, 0)), x.start);
      const room = x.tg.d - (HEAD_RADIUS * x.t.h + x.tg.r) - (ho.x * dirT.x + ho.y * dirT.y);
      if (x.contact === from || room <= DEFAULTS.minMotionPx) { limits.push(`layer ${x.i}: đã sát/chạm mục tiêu từ đầu cut, không đổi hướng bay vào người`); continue; }
      dir = dirT; why.push('đổi hướng bay về phía mục tiêu, giữ quãng đường');
    }
    // overshoot: the head must stop where it touches the target, not pass through it
    const along = (x.tg.p.x - x.start.x) * dir.x + (x.tg.p.y - x.start.y) * dir.y, across = Math.abs(-(x.tg.p.x - x.start.x) * dir.y + (x.tg.p.y - x.start.y) * dir.x);
    const rot = rotFor(x.t, x.a, dir), aimed = { ...x.t, rot }, headOff = sub(headPoint(x.a, poseAt(aimed, 0)), x.start);
    const gap = HEAD_RADIUS * Math.max(x.t.h, x.t.end?.h ?? x.t.h) + x.tg.r, headAlong = headOff.x * dir.x + headOff.y * dir.y;
    const stopAt = along - gap - headAlong;
    if (across < gap * 1.5 && travel > stopAt && stopAt > DEFAULTS.minMotionPx) { travel = stopAt; why.push(`dừng ở điểm chạm thay vì bay quá ${round(dist - stopAt)}px`); }
    if (!why.length) continue;
    const n = { ...aimed, end: { ...(x.t.end ?? {}), x: round(x.start.x + dir.x * travel), y: round(x.start.y + dir.y * travel), r: rot } };
    layers[x.i] = toTuple(n);
    changes.push({ layer: x.i, kind: 'path', from: [x.t.end?.x, x.t.end?.y], to: [n.end.x, n.end.y], rot, why: why.join('; ') });
  }
  return { ...cut, layers };
}

function aimStreams(cut, ctx, changes, limits) {
  const { anchors, ref } = ctx, fx = structuredClone(cut.fx ?? []), prs = projectiles(cut, anchors);
  if (!prs.length) return { ...cut, fx };
  fx.forEach((f, k) => {
    const spec = anchors?.fx?.[`${f.kind}:${f.style}`]; if (spec?.kind !== 'emitter') return;
    if (prs.some(p => streamHitFrame(f, anchors, p, ref.from, ref.to) !== null)) return;
    const e = emitterOf(f, anchors, 0);
    // aim only a stream that already leaves a mouth; a loose source is the source strategy's job
    const owner = ownerOf(e.source, cut, anchors, ctx.assets, 0, { ...DEFAULTS, ownerMaxDistance: ATTACHED_PX });
    if (!owner?.mouth) { limits.push(`fx ${k}: điểm gốc vệt chưa gắn miệng người phát, không ngắm (để phương án source xử lý trước)`); return; }
    // the nearest projectile, at the middle of the fx
    const fm = Math.floor((Math.max(ref.from, f.from ?? ref.from) + Math.min(ref.to, f.to ?? ref.to)) / 2);
    const pr = prs.map(p => ({ p, pose: poseAtFrame(p.t, fm, ref.from, ref.to) })).sort((a, b) => len(sub({ x: a.pose.cx, y: a.pose.cy }, e.source)) - len(sub({ x: b.pose.cx, y: b.pose.cy }, e.source)))[0];
    const want = sub({ x: pr.pose.cx, y: pr.pose.cy }, e.source);
    if (len(want) > spec.length) { limits.push(`fx ${k}: projectile ngoài tầm vệt (${round(len(want))}px > ${spec.length}px), không ngắm`); return; }
    const base = angleOf(dirOn({ cx: 0, cy: 0, h: 1, rot: 0, flip: 0 }, spec.points)), angle = round(norm180(angleOf(want) - base));
    const c = pointOn({ cx: 0, cy: 0, h: 1, rot: angle, flip: 0 }, spec.source, 1); // offset of the source from the centre at the new angle
    const n = { ...f, angle, x: round(e.source.x - c.x), y: round(e.source.y - c.y) };
    fx[k] = n;
    changes.push({ fx: k, kind: 'stream-aim', from: [f.x, f.y, f.angle], to: [n.x, n.y, n.angle], why: `vệt trượt qua projectile layer ${pr.p.i}; giữ điểm gốc, xoay về phía nó` });
  });
  return { ...cut, fx };
}

/** Earliest contact in the cut: projectile on target, or a stream on a projectile. */
export function collisionFrame(cut, ctx) {
  const { anchors, ref } = ctx, hits = [];
  for (const x of analyse(cut, ctx)) if (x.contact !== null) hits.push({ f: x.contact, what: `layer ${x.i} chạm mục tiêu layer ${x.tg.i}` });
  const prs = projectiles(cut, anchors);
  (cut.fx ?? []).forEach((f, k) => { for (const p of prs) { const h = streamHitFrame(f, anchors, p, ref.from, ref.to); if (h !== null) hits.push({ f: h, what: `fx ${k} chạm layer ${p.i}` }); } });
  hits.sort((a, b) => a.f - b.f);
  return hits[0] ?? null;
}

function retime(cut, ctx, changes, limits) {
  const { ref } = ctx, fx = structuredClone(cut.fx ?? []);
  const late = fx.map((f, k) => ({ f, k })).filter(({ f }) => (SMOKE.test(f.preset ?? '') || IMPACT_STYLES.has(f.style) || f.kind === 'flash') && f.kind !== 'mood');
  if (!late.length) return { ...cut, fx };
  const hit = collisionFrame({ ...cut, fx }, ctx);
  if (!hit) {
    const smoke = late.filter(({ f }) => SMOKE.test(f.preset ?? ''));
    if (smoke.length) limits.push(`Không có va chạm trong cut này; ${smoke.length} hiệu ứng khói giữ nguyên (va chạm có thể ở cut khác).`);
    return { ...cut, fx };
  }
  for (const { f, k } of late) {
    const f0 = Math.max(ref.from, f.from ?? ref.from);
    if (f0 > hit.f - MIN_SHIFT) continue;
    const isSmoke = SMOKE.test(f.preset ?? '');
    if (!isSmoke && !(IMPACT_STYLES.has(f.style) || (f.kind === 'flash' && f.color === 'white'))) continue; // a gold power flash may belong to the launch
    const n = { ...f, from: hit.f };
    if (f.to !== undefined) { const span = Math.max(1, Math.min(ref.to, f.to) - f0); n.to = Math.min(ref.to, hit.f + span); }
    if (n.to !== undefined && n.to <= n.from) delete n.to;
    fx[k] = n;
    changes.push({ fx: k, kind: 'timing', from: f0, to: hit.f, why: `${isSmoke ? 'khói/sương' : 'hiệu ứng va chạm'} bắt đầu lúc chạm (${hit.what}) thay vì ${hit.f - f0} frame trước đó` });
  }
  return { ...cut, fx };
}

/** Up to three candidates: head aimed; path toward the target and stopped at contact (with head along it);
 *  then stream aim + smoke/impact at the contact frame, built on the best geometry above. */
export function generate(ctx) {
  const { cut } = ctx, out = [], hashes = new Set([JSON.stringify([cut.layers, cut.fx ?? []])]);
  const push = (id, c, changes, assumptions, limitations) => {
    const key = JSON.stringify([c.layers, c.fx ?? []]);
    if (!changes.length || hashes.has(key) || out.length >= MAX_PER_STRATEGY) return;
    hashes.add(key); out.push({ id, cut: c, assumptions, limitations, changes });
  };
  const info = analyse(cut, ctx), limits = [];
  for (const x of info) {
    if (!x.tg && !x.moving) limits.push(`layer ${x.i}: không có mục tiêu của cảnh trong cut và không chuyển động, giữ hướng gốc`);
    // the target identity is voted over the scene; people of that identity on both sides make it ambiguous
    const who = ctx.targets?.[x.t.asset], sides = new Set((cut.layers ?? []).map(tuple).filter(t => anchorOf(ctx.anchors, t.asset)?.character === who && t.opacity > 0.05).map(t => Math.sign(t.cx - x.start.x)));
    if (who && sides.has(1) && sides.has(-1)) limits.push(`layer ${x.i}: có "${who}" ở cả hai phía projectile, mục tiêu có thể chọn nhầm`);
  }
  const ch1 = [], c1 = aimHead(cut, info, ch1);
  for (const c of ch1) if (c.turnDeg > 120) limits.push(`layer ${c.layer}: quay ${c.turnDeg}° so với bản gốc; mục tiêu "${ctx.targets?.[tuple(cut.layers[c.layer]).asset]}" lấy theo cả cảnh, cần xem lại nếu đạo diễn đã nhắm người khác`);
  push('trajectory-01', c1, ch1, ['Chỉ xoay hình: đầu sáng của projectile hướng về mục tiêu của cảnh (không có mục tiêu thì theo hướng bay).', 'Không đổi vị trí, thời lượng hay hiệu ứng khác.'], [...limits]);
  const ch2 = [], c2 = fixPath(cut, info, ch2, limits, ctx.ref.from);
  if (ch2.length) { const ch2b = []; const c2b = aimHead(c2, analyse(c2, ctx), ch2b); push('trajectory-02', c2b, [...ch2, ...ch2b], ['Sửa đường bay: bay về phía mục tiêu và dừng ở điểm chạm; đầu sáng theo đường bay.', 'Điểm xuất phát, thời lượng cut và easing giữ nguyên.'], [...limits]); }
  const geo = out.at(-1)?.cut ?? cut, ch3 = [], lim3 = [...limits];
  const c3 = retime(aimStreams(geo, ctx, ch3, lim3), ctx, ch3, lim3);
  const prior = out.at(-1)?.changes ?? [];
  push('trajectory-03', c3, [...prior, ...ch3], ['Thời điểm: khói/sương và hiệu ứng va chạm bắt đầu đúng frame chạm; vệt phun được ngắm vào projectile nếu đang trượt.', ...(prior.length ? ['Dựng trên hình học của phương án trước.'] : [])], lim3);
  if (!out.length && limits.length) return [];
  return out;
}
