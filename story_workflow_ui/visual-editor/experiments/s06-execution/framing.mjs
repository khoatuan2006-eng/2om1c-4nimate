// Team Cloud 1 / C — framing for direct-layout timelines.
// Staggers mouth heights when two streams leave at the same level, keeps effects from covering the faces of
// characters who did not emit them, and keeps faces inside the frame and above the subtitle band.
// Moves are vertical only, so who stands left/right (the roles) never changes; a move is applied to the start and
// end of a layer alike, so the motion the director wrote is kept; layers that the director put partly outside the
// frame on purpose (entering, leaving, ghosted) are not touched. Face boxes come from the anchor table; a
// character without one is UNKNOWN. Effect coverage uses the effect image's own alpha when a mask is supplied.
import { tuple, toTuple, poseAt, anchorOf, isCharacter, faceOf, emitterOf, ownerOf, assignOwners, rad, DEFAULTS as ANCHOR_DEFAULTS } from './anchors.mjs';

export const FRAMING_DEFAULTS = Object.freeze({
  width: 1920, height: 1080,
  safeTop: 0,              // px: face box must start below this
  subtitleTop: 930,        // px: subtitle band (burned-in captions) starts here; a face must end above it
  minStreamGapFactor: 0.35, // two stream starts must differ in y by at least this × the smaller stream height
  occludedFraction: 0.15,  // a face counts as covered from this fraction on
  closeUpHeight: 1100,
  samples: 9,
});

const round = v => Math.round(v * 10) / 10;

/** Does layer tuple t cover canvas point p at time `at`? Uses the asset alpha mask when given. */
export function layerCovers(t, at, p, assets, masks) {
  const a = assets[t.asset]; if (!a) return false;
  const pose = poseAt(t, at), s = pose.h / a.height, r = rad(pose.rot);
  const dx = p.x - pose.cx, dy = p.y - pose.cy;
  let lx = dx * Math.cos(-r) - dy * Math.sin(-r), ly = dx * Math.sin(-r) + dy * Math.cos(-r);
  if (pose.flip) lx = -lx;
  const u = lx / s + a.width / 2, v = ly / s + a.height / 2;
  if (u < 0 || v < 0 || u >= a.width || v >= a.height) return false;
  const m = masks?.[t.asset];
  if (!m) return true;
  const mx = Math.min(m.w - 1, Math.floor(u / a.width * m.w)), my = Math.min(m.h - 1, Math.floor(v / a.height * m.h));
  return m.alpha[my * m.w + mx] > 96;
}
function fxCovers(fx, p, anchors) {
  const spec = anchors?.fx?.[`${fx.kind}:${fx.style}`]; if (!spec?.length) return false;
  const e = emitterOf(fx, anchors, 0), vx = p.x - e.source.x, vy = p.y - e.source.y;
  const along = vx * e.dir.x + vy * e.dir.y, across = Math.abs(-vx * e.dir.y + vy * e.dir.x);
  return along >= 0 && along <= spec.length && across <= spec.thickness / 2;
}
function coverage(face, test, n) {
  let hit = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (test({ x: face.x - face.w / 2 + face.w * (i + 0.5) / n, y: face.y - face.h / 2 + face.h * (j + 0.5) / n })) hit++;
  return hit / (n * n);
}
const isBackground = (t, assets) => t.asset === 0 || assets[t.asset]?.type === 'backgrounds';

/** A layer the director placed partly outside the frame or ghosted on purpose: framing leaves it alone. */
export function intentionallyOut(t, assets, opts = FRAMING_DEFAULTS) {
  if (t.opacity < 0.3 || (t.end && (t.end.o ?? t.opacity) < 0.3)) return true;
  for (const at of t.end ? [0, 1] : [0]) { const p = poseAt(t, at); if (p.cx < 0 || p.cx > opts.width || p.cy - p.h / 2 > opts.height) return true; }
  return false;
}

function parts(cut, anchors, assets) {
  const items = (cut.layers ?? []).map((l, i) => ({ i, t: tuple(l) }));
  const chars = items.filter(x => isCharacter(anchors, assets, x.t.asset));
  const effects = items.filter(x => !isCharacter(anchors, assets, x.t.asset) && !isBackground(x.t, assets) && x.t.opacity > 0.05);
  const streams = items.filter(x => anchorOf(anchors, x.t.asset)?.kind === 'emitter');
  return { items, chars, effects, streams };
}
const ATTACHED = { ...ANCHOR_DEFAULTS, ownerMaxDistance: 140 }; // a stream this close to a mouth leaves from it
function streamOwner(cut, s, anchors, assets) {
  const e = emitterOf(cut.layers[s.i], anchors, 0);
  return { e, owner: assignOwners(cut, anchors, assets, 0, ATTACHED).get(s.i) ?? null };
}

/** Check one cut. Rows {cutId, at, rule, status, observed}. */
export function assessCut(cut, anchors, assets, masks, opts = FRAMING_DEFAULTS) {
  const rows = [], { chars, effects, streams } = parts(cut, anchors, assets);
  const push = r => rows.push({ cutId: cut.id, ...r });
  // stream levels
  for (let a = 0; a < streams.length; a++) for (let b = a + 1; b < streams.length; b++) {
    const A = emitterOf(cut.layers[streams[a].i], anchors, 0), B = emitterOf(cut.layers[streams[b].i], anchors, 0);
    const need = opts.minStreamGapFactor * Math.min(streams[a].t.h, streams[b].t.h), gap = Math.abs(A.source.y - B.source.y);
    push({ at: 0, rule: 'framing.stream_levels', status: gap >= need ? 'pass' : 'fail', observed: `luồng layer ${streams[a].i} và ${streams[b].i} xuất phát lệch ${round(gap)}px theo chiều dọc, cần ≥ ${round(need)}px` });
  }
  // faces
  const anyEnd = (cut.layers ?? []).some(l => tuple(l).end);
  for (const c of chars) {
    if (c.t.opacity <= 0.05) continue;
    for (const at of anyEnd ? [0, 1] : [0]) { // the end frame too when anything in the cut moves
      const face = faceOf(c.t, anchors, at);
      if (!face) { push({ at, rule: 'framing.face', status: 'UNKNOWN', observed: `layer ${c.i} (asset ${c.t.asset}) không có khung mặt trong bảng neo` }); continue; }
      const covers = [];
      for (const e of effects) {
        if (e.t.z <= c.t.z) continue;
        const st = streams.find(s => s.i === e.i);
        if (st && streamOwner(cut, st, anchors, assets).owner?.i === c.i) continue; // own breath
        const f = coverage(face, p => layerCovers(e.t, at, p, assets, masks), opts.samples);
        if (f >= opts.occludedFraction) covers.push(`layer ${e.i} (asset ${e.t.asset}) che ${Math.round(f * 100)}%`);
      }
      (cut.fx ?? []).forEach((fx, k) => {
        const spec = anchors?.fx?.[`${fx.kind}:${fx.style}`]; if (!spec) return;
        const o = ownerOf(emitterOf(fx, anchors, 0).source, cut, anchors, assets, 0, ATTACHED);
        if (o?.i === c.i) return;
        const f = coverage(face, p => fxCovers(fx, p, anchors), opts.samples);
        if (f >= opts.occludedFraction) covers.push(`fx ${k} ${fx.style} che ${Math.round(f * 100)}%`);
      });
      if (!intentionallyOut(c.t, assets, opts) || covers.length)
        push({ at, rule: 'framing.face_occluded', status: covers.length ? 'fail' : 'pass', observed: covers.length ? `mặt layer ${c.i} (asset ${c.t.asset}): ${covers.join('; ')}` : `mặt layer ${c.i} không bị hiệu ứng che` });
      if (!intentionallyOut(c.t, assets, opts)) {
        const top = face.y - face.h / 2, bottom = face.y + face.h / 2;
        const bad = top < opts.safeTop ? `mặt vượt mép trên ${round(opts.safeTop - top)}px` : bottom > opts.subtitleTop ? `mặt lấn vùng phụ đề ${round(bottom - opts.subtitleTop)}px` : null;
        push({ at, rule: 'framing.face_safe_area', status: bad ? 'fail' : 'pass', observed: bad ? `layer ${c.i} (asset ${c.t.asset}): ${bad}` : `mặt layer ${c.i} trong vùng an toàn (y ${round(top)}–${round(bottom)})` });
      }
    }
  }
  const visible = chars.filter(c => c.t.opacity > 0.3);
  if (visible.length) push({ at: 0, rule: 'framing.shot_size', status: visible.some(c => c.t.h >= opts.closeUpHeight) ? 'pass' : 'info',
    observed: `cao nhất ${Math.max(...visible.map(c => c.t.h))}px (cận ≥ ${opts.closeUpHeight})` });
  return rows;
}

/** Character left→right order at the start of each cut, by identity: the roles framing must keep. */
export function roleOrder(cut, anchors, assets) {
  return parts(cut, anchors, assets).chars.filter(c => c.t.opacity > 0.05).sort((a, b) => a.t.cx - b.t.cx).map(c => `${anchorOf(anchors, c.t.asset)?.character ?? c.t.asset}@${c.i}`).join(' | ');
}

function shiftY(t, dy) { const n = { ...t, cy: t.cy + dy }; if (t.end) n.end = { ...t.end, y: (t.end.y ?? t.cy) + dy }; return n; }

/** Apply the framing moves to one cut. Returns {cut, changes, skipped}. */
export function frameCut(cut, anchors, assets, masks, opts = FRAMING_DEFAULTS) {
  const out = structuredClone(cut), changes = [], skipped = [];
  const T = () => out.layers.map(tuple);
  const moveChar = (ci, dy, why) => {
    const ts = T(), c = ts[ci];
    if (intentionallyOut(c, assets, opts)) { skipped.push({ cutId: cut.id, layer: ci, why: `${why}: layer cố ý ra ngoài khung/mờ` }); return false; }
    // carry streams that leave from this character's mouth
    const carried = ts.map((t, i) => ({ t, i })).filter(x => anchorOf(anchors, x.t.asset)?.kind === 'emitter' && streamOwner(out, { i: x.i, t: x.t }, anchors, assets).owner?.i === ci);
    out.layers[ci] = toTuple(shiftY(c, dy));
    for (const s of carried) out.layers[s.i] = toTuple(shiftY(s.t, dy));
    changes.push({ cutId: cut.id, layer: ci, dy: round(dy), carried: carried.map(s => s.i), why });
    return true;
  };
  // 1. stream levels: spread the two owners apart vertically (upper one up, lower one down)
  {
    const { streams } = parts(out, anchors, assets);
    for (let a = 0; a < streams.length; a++) for (let b = a + 1; b < streams.length; b++) {
      const A = streamOwner(out, streams[a], anchors, assets), B = streamOwner(out, streams[b], anchors, assets);
      if (!A.owner || !B.owner || A.owner.i === B.owner.i) continue;
      const need = opts.minStreamGapFactor * Math.min(streams[a].t.h, streams[b].t.h), gap = Math.abs(A.e.source.y - B.e.source.y);
      if (gap >= need) continue;
      const [up, down] = A.e.source.y < B.e.source.y || (A.e.source.y === B.e.source.y && A.owner.t.cx < B.owner.t.cx) ? [A.owner.i, B.owner.i] : [B.owner.i, A.owner.i];
      const half = (need - gap) / 2;
      moveChar(up, -half, 'framing.stream_levels'); moveChar(down, half, 'framing.stream_levels');
    }
  }
  // 2. safe area: keep faces inside the frame and above the subtitle band
  for (const [ci, c] of T().entries()) {
    if (!isCharacter(anchors, assets, c.asset) || c.opacity <= 0.05) continue;
    let dy = 0;
    for (const at of c.end ? [0, 1] : [0]) {
      const f = faceOf(c, anchors, at); if (!f) continue;
      const top = f.y - f.h / 2, bottom = f.y + f.h / 2;
      if (bottom > opts.subtitleTop) dy = Math.min(dy, opts.subtitleTop - bottom);
      if (top < opts.safeTop) dy = Math.max(dy, opts.safeTop - top);
    }
    if (dy) moveChar(ci, dy, 'framing.face_safe_area');
  }
  // 3. effects that cover a face of a character who did not emit them go behind that character
  {
    const ts = T(), { chars, effects, streams } = parts(out, anchors, assets);
    const order = ts.map((t, i) => ({ i, z: t.z })).sort((a, b) => a.z - b.z || a.i - b.i).map(x => x.i);
    let moved = false;
    for (const e of effects) for (const c of chars) {
      if (e.t.z <= c.t.z || c.t.opacity <= 0.05) continue;
      // only effects the anchor table knows (streams, projectiles); an unknown sheet may be a veil the director meant to cover faces
      if (!['emitter', 'projectile'].includes(anchorOf(anchors, e.t.asset)?.kind)) { skipped.push({ cutId: cut.id, layer: e.i, why: `framing.face_occluded: asset ${e.t.asset} không có neo, không đổi lớp` }); continue; }
      const st = streams.find(s => s.i === e.i);
      if (st && streamOwner(out, st, anchors, assets).owner?.i === c.i) continue;
      const face = faceOf(c.t, anchors, 0); if (!face) continue;
      const f = coverage(face, p => layerCovers(e.t, 0, p, assets, masks), opts.samples);
      if (f < opts.occludedFraction) continue;
      order.splice(order.indexOf(e.i), 1); order.splice(order.indexOf(c.i), 0, e.i);
      changes.push({ cutId: cut.id, layer: e.i, behind: c.i, covered: Math.round(f * 100), why: 'framing.face_occluded' });
      moved = true;
    }
    if (moved) {
      const z0 = Math.min(...ts.map(t => t.z));
      order.forEach((i, k) => { const t = tuple(out.layers[i]); out.layers[i] = toTuple({ ...t, z: z0 + k }); });
    }
  }
  if (roleOrder(out, anchors, assets) !== roleOrder(cut, anchors, assets)) return { cut, changes: [], skipped: [...skipped, { cutId: cut.id, why: 'rollback: thứ tự vai trái/phải đổi' }] };
  return { cut: out, changes, skipped };
}

export function frameTimeline(timeline, anchors, assets, masks, opts = FRAMING_DEFAULTS) {
  const changes = [], skipped = [];
  const cuts = timeline.cuts.map(c => { const r = frameCut(c, anchors, assets, masks, opts); changes.push(...r.changes); skipped.push(...r.skipped); return r.cut; });
  return { timeline: { ...timeline, cuts }, changes, skipped };
}
