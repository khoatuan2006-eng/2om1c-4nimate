#!/usr/bin/env node
// Agent B — simultaneous constraint solver over all cuts of a take3 timeline.
//   node visual-editor/experiments/rd-s06-team1/agent-b/solve.mjs --source C3|E2 --in <timeline.json> --out <timeline.json> [--ablate]
// Joint mode: roles/costumes per track (votes pooled over cuts), one battle axis for the scene, one fireball trajectory
// in camera-invariant units (gap to the target in face heights) across every cut, continuity terms across cut boundaries,
// and a pattern search that accepts a move only when the energy of the WHOLE scene drops.
// --ablate: the same constraints and moves, but every cut is solved alone (no tracks, per-cut axis, per-cut trajectory,
// no boundary terms).
// Deterministic, offline. Never imports or calls the evaluator.
import fs from 'node:fs';
import path from 'node:path';
import { loadSolverInputs } from '../shared/studio.mjs';
import {
  W, H, readDecl, countItems, analyzeAssets, buildEvents, rolesInText, fromTuple, toTuple, poseAt, toScreen, dirToScreen,
  centreFor, facePoints, headPoints, faceH, mouthAt, coverage, inFrameShare, toAsset, alphaAt,
} from './model.mjs';

const HARD = 1000;
const deg = r => r * 180 / Math.PI;
const wrap = a => { while (a > 180) a -= 360; while (a < -180) a += 360; return a; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clone = v => structuredClone(v);

// =============================================================================================================== setup
export async function prepare(source, take) {
  const I = loadSolverInputs(source), decl = readDecl();
  const ids = [...new Set([...I.allowedIds, ...take.cuts.flatMap(c => (c.layers ?? []).map(l => Number(l[0])))])].filter(id => I.assets[id]);
  const A = await analyzeAssets(I.assets, ids, I.mediaDir, decl);
  const EV = buildEvents(decl, I.narration);
  return { I, decl, A, EV, allowed: new Set(I.allowedIds) };
}

function toInternal(take, shots) {
  return shots.map((s, ci) => {
    const c = take.cuts.find(x => x.id === s.id) ?? { id: s.id, layers: [], fx: [] };
    return { id: s.id, from: s.from, to: s.to, intent: c.intent, fx: clone(c.fx ?? []), layers: (c.layers ?? []).map((t, j) => ({ ...fromTuple(t, j), uid: `${ci}:${j}` })), raw: c };
  });
}
function toTake(cuts, review) {
  return {
    review,
    cuts: cuts.map(c => c.reverted ? { ...clone(c.raw), id: c.id, from: c.from, to: c.to } : {
      id: c.id, from: c.from, to: c.to, intent: c.intent, layers: [...c.layers].sort((a, b) => a.z - b.z).map(toTuple), fx: c.fx,
    }),
  };
}

// =============================================================================================================== context
function classify(ctx, L) {
  const i = ctx.A.get(L.aid);
  if (!i) return 'other';
  if (i.kind === 'bg') return 'bg';
  if (i.kind === 'char') return 'char';
  if (i.kind === 'fx') return i.shape === 'stream' ? 'stream' : i.shape === 'ball' ? 'ball' : i.element === 'steam' ? 'burst' : 'fxother';
  return 'other';
}
/** Per-cut event activity, all from narration frames. */
function eventContext(ctx, cuts) {
  const { EV, decl, I } = ctx, meetT = EV.meet?.t ?? Infinity, steamT = EV.steam?.t ?? meetT;
  const cutOf = t => cuts.find(c => t >= c.from && t < c.to);
  for (const c of cuts) {
    const overlap = (a, b) => a < c.to && b > c.from;
    c.ev = { emits: [], fly: false, meetT, steamT, present: [], counts: [], mentioned: [], through: false };
    const cue = I.narration.reduce((best, q) => { const o = Math.min(q.to, c.to) - Math.max(q.from, c.from); return o > (best?.o ?? 0) ? { q, o } : best; }, null)?.q;
    c.ev.cue = cue ?? null;
    c.ev.mentioned = cue ? rolesInText(decl, cue.text) : [];
    for (const e of Object.values(EV)) {
      if (e.missing) continue;
      if (e.type === 'emit') {
        const until = e.until === 'cutEnd' ? (cutOf(e.t)?.to ?? e.t + 1) : e.until === 'steam' ? steamT : (e.cue?.to ?? e.t + 1);
        if (overlap(e.t, until)) c.ev.emits.push({ ...e, from: e.t, until });
      } else if (e.type === 'fly') {
        const start = e.start === 'cueStart' ? e.cue.from : e.t;
        if (overlap(start, meetT + 1)) c.ev.fly = true;
        c.ev.flyStart = start;
      } else if (e.type === 'present') {
        const nextT = Object.values(EV).filter(x => x.type === 'present' && x.cue === e.cue && x.t > e.t).map(x => x.t);
        const until = e.through ? Infinity : Math.min(e.cue.to, ...nextT);
        if (overlap(e.t, until)) c.ev.present.push(e);
        if (e.through && overlap(e.t, Infinity)) c.ev.through = true;
      } else if (e.type === 'count') {
        if (overlap(e.cue.from, e.cue.to)) c.ev.counts.push(e);
      }
    }
    c.ev.isMeetCut = meetT >= c.from && meetT < c.to;
    c.ev.waterWindow = EV.waterJet && !EV.waterJet.missing ? overlap(EV.waterJet.t, meetT + 1) : false;
  }
  return { meetT, steamT, waterT: EV.waterJet?.t ?? meetT, target: EV.fireJet?.toward ?? 'kisame', source: EV.fireJet?.emitter ?? 'naruto' };
}

// =============================================================================================================== axis
/** +1: target role at larger x than the source role. Votes from characters (by asset family) and stream/ball directions. */
function axisVotes(ctx, cut, T) {
  let v = 0;
  const chars = cut.layers.filter(L => L.cls === 'char'), fam = L => ctx.A.get(L.aid).role;
  const xs = r => chars.filter(L => fam(L) === r).map(L => L.x);
  const a = xs(T.source), b = xs(T.target);
  if (a.length && b.length) v += Math.sign(b.reduce((s, x) => s + x, 0) / b.length - a.reduce((s, x) => s + x, 0) / a.length);
  for (const L of cut.layers) {
    const i = ctx.A.get(L.aid);
    if (L.cls === 'stream' && !i.stream.ambiguous) {
      const dx = dirToScreen(i, L, i.stream.axis)[0];
      if (Math.abs(dx) > 0.5) v += (i.element === 'fire' ? 1 : -1) * Math.sign(dx);
    }
    if (L.cls === 'ball' && cut.ev.fly) {
      const hx = dirToScreen(i, L, i.ball.heading)[0], mx = (L.end?.x ?? L.x) - L.x;
      if (Math.abs(hx) > 0.5) v += 0.5 * Math.sign(hx);
      if (Math.abs(mx) > 20) v += 0.5 * Math.sign(mx);
    }
  }
  return v;
}
function solveAxis(ctx, cuts, T, joint) {
  if (joint) { const v = cuts.reduce((s, c) => s + axisVotes(ctx, c, T), 0); const d = v < 0 ? -1 : 1; for (const c of cuts) c.d = d; return { d, votes: v }; }
  for (const c of cuts) { const v = axisVotes(ctx, c, T); c.d = v === 0 ? 0 : Math.sign(v); }
  return { d: 'per-cut' };
}

// =============================================================================================================== roles
function linkTracks(cuts, key) {
  let next = 0;
  for (const [ci, c] of cuts.entries()) {
    const chars = c.layers.filter(L => L.cls === 'char');
    if (ci === 0) { for (const L of chars) L.track = next++; continue; }
    const prev = cuts[ci - 1].layers.filter(L => L.cls === 'char'), pairs = [];
    for (const a of prev) for (const b of chars) if (key(a) === key(b)) pairs.push({ a, b, cost: Math.abs((a.end?.x ?? a.x) - b.x) / W });
    pairs.sort((p, q) => p.cost - q.cost);
    const usedA = new Set(), usedB = new Set();
    for (const p of pairs) if (p.cost < 0.3 && !usedA.has(p.a) && !usedB.has(p.b)) { p.b.track = p.a.track; usedA.add(p.a); usedB.add(p.b); }
    for (const L of chars) if (!usedB.has(L)) L.track = next++;
  }
}
function roleVotes(ctx, cut, T) {
  const chars = cut.layers.filter(L => L.cls === 'char'), fam = L => ctx.A.get(L.aid).role, d = cut.d, votes = new Map();
  for (const L of chars) votes.set(L, { [fam(L)]: 1 });
  if (!d || !chars.length) return votes;
  const add = (L, r, n) => { const v = votes.get(L); v[r] = (v[r] ?? 0) + n; };
  const sorted = [...chars].sort((p, q) => d * (q.x - p.x)); // most target-side first
  const ext = sorted[0], gap = sorted.length > 1 ? d * (ext.x - sorted[1].x) : d * (ext.x - W / 2);
  const present = r => chars.some(L => fam(L) === r);
  const expected = r => cut.ev.mentioned.includes(r) || cut.ev.present.some(e => e.who === r) || cut.ev.emits.some(e => e.emitter === r);
  // (b) the narration needs the target here, none is drawn, and the isolated target-side figure belongs to a role the
  //     narration of this cut does not ask for
  if (!present(T.target) && expected(T.target) && fam(ext) !== T.target && !expected(fam(ext)) && gap > 0.12 * W) add(ext, T.target, 2);
  // (c) more figures of a role than the narration counts: the excess on the target side
  for (const e of cut.ev.counts) {
    const of = sorted.filter(L => fam(L) === e.who);
    if (of.length > e.count && !present(T.target)) for (const L of of.slice(0, of.length - e.count)) add(L, T.target, 2);
  }
  // (d) an emitter the narration names is missing: the figure on that role's side
  for (const e of cut.ev.emits) {
    if (present(e.emitter)) continue;
    const side = e.emitter === T.target ? sorted : [...sorted].reverse(), cand = side.find(L => fam(L) !== e.emitter);
    if (cand) add(cand, e.emitter, 3);
  }
  return votes;
}
function solveRoles(ctx, cuts, T, joint, report) {
  const fam = L => ctx.A.get(L.aid).role;
  if (joint) linkTracks(cuts, fam); else for (const c of cuts) for (const L of c.layers) if (L.cls === 'char') L.track = `${c.id}:${L.uid}`;
  const sum = new Map();
  for (const c of cuts) for (const [L, v] of roleVotes(ctx, c, T)) { const s = sum.get(L.track) ?? {}; for (const [k, n] of Object.entries(v)) s[k] = (s[k] ?? 0) + n; sum.set(L.track, s); }
  for (const c of cuts) for (const L of c.layers) if (L.cls === 'char') {
    const s = sum.get(L.track), best = Object.entries(s).sort((a, b) => b[1] - a[1] || (a[0] === fam(L) ? -1 : 1))[0][0];
    L.role = best;
    if (best !== fam(L)) report.changes.push(`${c.id}: layer ${L.uid} asset ${L.aid} (${fam(L)}) đóng vai ${best} (phiếu ${JSON.stringify(s)})`);
  }
  if (joint) linkTracks(cuts, L => L.role); // re-link by role for costume / continuity
}

// =============================================================================================================== assets
function emitterLayers(ctx, cut) {
  const out = new Map();
  for (const e of cut.ev.emits) {
    const cands = cut.layers.filter(L => L.cls === 'char' && L.role === e.emitter);
    const streams = cut.layers.filter(L => L.cls === 'stream' && ctx.A.get(L.aid).element === e.element);
    // nearest to existing stream sources first, then by order
    const score = L => { const m = mouthAt(ctx.A.get(L.aid), L); return Math.min(1e6, ...streams.map(S => { const i = ctx.A.get(S.aid); return Math.hypot(...[0, 1].map(k => toScreen(i, S, i.stream.src)[k] - m[k])); })); };
    const pick = [...cands].sort((a, b) => score(a) - score(b)).slice(0, e.count);
    for (const L of pick) out.set(L, e);
  }
  return out;
}
function assetCost(ctx, cut, L, aid, emitting) {
  const i = ctx.A.get(aid), cur = ctx.A.get(L.aid);
  let c = 0;
  if (emitting && !i.pose.has('mouthOpen')) c += 100;
  for (const e of cut.ev.present) if (e.who === L.role && e.pose) for (const p of e.pose) if (!i.pose.has(p)) c += 1;
  if (cur.role !== L.role) { for (const p of cur.pose) if (!i.pose.has(p)) c += 0.5; } // keep the input pose intent
  if (aid !== L.aid) c += 3;
  return c;
}
function solveAssets(ctx, cuts, joint, report) {
  const cands = role => [...ctx.allowed].filter(id => ctx.A.get(id)?.kind === 'char' && ctx.A.get(id).role === role).sort((a, b) => a - b);
  const em = new Map(cuts.map(c => [c, emitterLayers(ctx, c)]));
  const apply = (c, L, aid, why) => { if (aid !== L.aid) { report.changes.push(`${c.id}: asset ${L.aid} → ${aid} (${why})`); L.aid = aid; } };
  if (joint) {
    const tracks = new Map();
    for (const c of cuts) for (const L of c.layers) if (L.cls === 'char' && L.role) { if (!tracks.has(L.track)) tracks.set(L.track, []); tracks.get(L.track).push([c, L]); }
    for (const items of tracks.values()) {
      const role = items[0][1].role, all = cands(role), clusters = [...new Set(all.map(id => ctx.A.get(id).costume))];
      let best = null;
      for (const cl of clusters) {
        const ids = all.filter(id => ctx.A.get(id).costume === cl);
        let tot = 0; const pick = [];
        for (const [c, L] of items) { const e = em.get(c).has(L); const b = ids.map(id => [id, assetCost(ctx, c, L, id, e)]).sort((x, y) => x[1] - y[1] || x[0] - y[0])[0]; tot += b[1]; pick.push(b[0]); }
        if (!best || tot < best.tot) best = { tot, pick, cl };
      }
      if (best) items.forEach(([c, L], k) => apply(c, L, best.pick[k], `vai ${role}, trang phục ${best.cl} giữ suốt track`));
    }
  } else {
    for (const c of cuts) for (const L of c.layers) if (L.cls === 'char' && L.role) {
      const e = em.get(c).has(L), b = cands(L.role).map(id => [id, assetCost(ctx, c, L, id, e)]).sort((x, y) => x[1] - y[1] || x[0] - y[0])[0];
      if (b) apply(c, L, b[0], `vai ${L.role} (theo cut)`);
    }
  }
}

// =============================================================================================================== fx retime
function fxClass(fx) {
  if ((fx.kind === 'particles' && /smoke/.test(fx.preset ?? '')) || (fx.kind === 'foreground' && /mist/.test(fx.preset ?? ''))) return 'steam';
  if (fx.kind === 'slashWave' && /shockwave|burst-ring/.test(fx.style ?? '')) return 'collision';
  if (fx.kind === 'slashWave' && (fx.style ?? 'diagonal-slash') === 'diagonal-slash' && fx.color === 'cyan') return 'waterProxy';
  return null;
}
/** A cyan aura standing away from every character is a water-path proxy, not a chakra aura around someone. */
function isPathAura(ctx, c, fx) {
  if (fx.kind !== 'aura' || fx.preset !== 'cyan') return false;
  return !charsOf(c).some(L => { const i = ctx.A.get(L.aid); return Math.abs((fx.x ?? 960) - L.x) < 0.5 * L.h * i.w / i.h + 0.25 * (fx.height ?? 400); });
}
const fxKey = fx => `${fx.kind}|${fx.style ?? fx.preset ?? ''}|${fx.color ?? ''}`;
function retimeFx(ctx, cuts, T, report) {
  const allowedFrom = { steam: T.meetT, collision: T.meetT, waterProxy: T.waterT };
  for (const [ci, c] of cuts.entries()) {
    const keep = [];
    for (const fx of c.fx) {
      const k = fxClass(fx) ?? (isPathAura(ctx, c, fx) ? 'waterProxy' : null), af = k ? allowedFrom[k] : -Infinity, f0 = Math.max(c.from, fx.from ?? c.from);
      if (f0 >= af) { keep.push(fx); continue; }
      if (af < c.to) { keep.push({ ...fx, from: af }); report.retimed.push(`${c.id}: ${fxKey(fx)} bắt đầu ${f0} → ${af}`); continue; }
      const dst = cuts.slice(ci + 1).find(x => x.to > af);
      if (!dst) { keep.push(fx); continue; }
      if (dst.fx.some(x => fxKey(x) === fxKey(fx))) report.retimed.push(`${c.id}: ${fxKey(fx)} trước mốc ${af} → gộp vào cùng loại đã có ở ${dst.id}`);
      else { const { from, to, ...rest } = fx; void from; void to; dst.fx.push({ ...rest, ...(af > dst.from ? { from: af } : {}) }); report.retimed.push(`${c.id}: ${fxKey(fx)} trước mốc ${af} → dời sang ${dst.id}`); }
    }
    c.fx = keep;
  }
  // steam asset layers wholly before the meeting move to the meeting cut
  for (const [ci, c] of cuts.entries()) {
    if (c.to > T.meetT) continue;
    const st = c.layers.filter(L => L.cls === 'burst');
    if (!st.length) continue;
    const dst = cuts.slice(ci + 1).find(x => x.to > T.meetT);
    for (const L of st) {
      c.layers.splice(c.layers.indexOf(L), 1);
      if (dst && !dst.layers.some(x => x.aid === L.aid)) { dst.layers.push({ ...L, uid: `${L.uid}>${dst.id}`, z: 99 }); report.retimed.push(`${c.id}: hơi nước asset ${L.aid} trước va chạm → dời sang ${dst.id}`); }
      else report.retimed.push(`${c.id}: hơi nước asset ${L.aid} trước va chạm → gộp vào lớp cùng loại ở ${dst?.id}`);
    }
  }
}

// =============================================================================================================== required
function insertRequired(ctx, cuts, T, report) {
  const allowedStreams = el => [...ctx.allowed].filter(id => { const i = ctx.A.get(id); return i?.kind === 'fx' && i.shape === 'stream' && i.element === el; });
  for (const [ci, c] of cuts.entries()) {
    for (const e of c.ev.emits) {
      const emitters = c.layers.filter(L => L.cls === 'char' && L.role === e.emitter);
      const streams = c.layers.filter(L => L.cls === 'stream' && ctx.A.get(L.aid).element === e.element);
      if (emitters.length < e.count) report.unsolved.push(`${c.id}: lời dẫn cần ${e.count} ${e.emitter} phát ${e.element}, cut chỉ có ${emitters.length}`);
      const need = Math.min(e.count, emitters.length) - streams.length;
      if (need <= 0) continue;
      const ids = allowedStreams(e.element);
      if (!ids.length) {
        // inexpressible with images: use the Studio cyan slash from the mouth (placed in project()).
        if (e.element === 'water' && !c.fx.some(f => fxClass(f) === 'waterProxy')) { c.fx.push({ kind: 'slashWave', style: 'diagonal-slash', color: 'cyan', x: 0, y: 540, angle: 180 }); report.changes.push(`${c.id}: thêm dải cyan Studio làm dòng nước (không có asset nước)`); }
        report.inexpressible.push(`${c.id}: ${e.element} phát từ miệng ${e.emitter}: nguồn ${ctxSource(ctx)} không có asset ${e.element}; dùng dải cyan Studio bắt đầu ở miệng (không dừng được ở điểm va chạm)`);
        continue;
      }
      const near = cuts.flatMap((x, k) => x.layers.filter(L => L.cls === 'stream' && ctx.A.get(L.aid).element === e.element).map(L => [Math.abs(k - ci), L])).sort((a, b) => a[0] - b[0])[0]?.[1];
      for (let k = 0; k < need; k++) {
        const base = near ? clone(near) : { aid: ids[0], x: 960, y: 540, h: 300, r: 0, z: 50, flip: 0, o: 1 };
        delete base.end; base.uid = `${ci}:+${e.element}${k}`; base.cls = 'stream'; base.inserted = true;
        c.layers.push(base); report.changes.push(`${c.id}: thêm luồng ${e.element} (asset ${base.aid}) cho người phát thiếu luồng`);
      }
    }
    // the ball must be on screen while the water rushes to meet it, up to the meeting
    const needBall = c.ev.fly && c.to > T.waterT && c.from <= T.meetT;
    if (needBall && !c.layers.some(L => L.cls === 'ball' && ctx.A.get(L.aid).element === 'fire')) {
      const near = cuts.flatMap((x, k) => x.layers.filter(L => L.cls === 'ball' && ctx.A.get(L.aid).element === 'fire').map(L => [Math.abs(k - ci) + (k > ci ? 0.5 : 0), L, x])).sort((a, b) => a[0] - b[0])[0];
      if (near) { const b = clone(near[1]); delete b.end; b.uid = `${ci}:+ball`; b.inserted = true; c.layers.push(b); report.changes.push(`${c.id}: thêm lại cầu lửa (lời dẫn: nước lao tới nghênh đón cầu lửa, cầu lửa phải còn thấy đến va chạm)`); }
    }
  }
}
let SOURCE = '';
const ctxSource = () => SOURCE;

// =============================================================================================================== projections
function charsOf(c) { return c.layers.filter(L => L.cls === 'char'); }
function findRole(c, role) { return charsOf(c).filter(L => L.role === role).sort((a, b) => b.h - a.h)[0] ?? null; }
function endPose(L) { return L.end ? { ...L, ...L.end } : L; }
function setEnd(L, e) { L.end = { x: e.x ?? L.x, y: e.y ?? L.y, h: e.h ?? L.h, r: e.r ?? L.r, o: e.o ?? L.o }; }

/** Rotation+flip so that asset direction a points to screen direction v, choosing the variant nearest to r0. */
function aimRotation(a, v, r0, allowFlip) {
  const opts = [];
  for (const f of allowFlip ? [0, 1] : [0]) { const lx = a[0] * (f ? -1 : 1); opts.push({ flip: f, r: wrap(deg(Math.atan2(v[1], v[0]) - Math.atan2(a[1], lx))) }); }
  return opts.sort((p, q) => Math.abs(wrap(p.r - r0)) - Math.abs(wrap(q.r - r0)) || Math.abs(p.r) - Math.abs(q.r))[0];
}

function faceToward(ctx, c, T) {
  if (!c.d) return;
  for (const L of charsOf(c)) {
    const i = ctx.A.get(L.aid); if (!i.facing) continue;
    const want = L.role === T.target ? -c.d : L.role === T.source ? c.d : 0; if (!want) continue;
    const now = i.facing * (L.flip ? -1 : 1);
    if (now !== want) { L.flip = L.flip ? 0 : 1; c.notes.push(`lật ${L.aid} cho hướng cử chỉ về phía đối thủ`); }
  }
}

/** Stream ↔ emitter assignment (each emitter at most perEmitterMax), min total source↔mouth distance. */
function assignStreams(ctx, c) {
  const pairs = [];
  for (const e of c.ev.emits) {
    const em = [...emitterLayers(ctx, c)].filter(([, ev]) => ev === e).map(([L]) => L);
    const st = c.layers.filter(L => L.cls === 'stream' && ctx.A.get(L.aid).element === e.element);
    const dist = (S, L) => { const i = ctx.A.get(S.aid), j = ctx.A.get(L.aid); const s = toScreen(i, S, i.stream.src), m = mouthAt(j, L); return Math.hypot(s[0] - m[0], s[1] - m[1]); };
    // brute force permutations (small)
    let best = null;
    const rec = (k, used, acc, list) => {
      if (k === st.length) { if (!best || acc < best.acc) best = { acc, list: [...list] }; return; }
      rec(k + 1, used, acc + 5000, [...list, null]); // stream left unassigned
      for (const L of em) if ((used.get(L) ?? 0) < (e.perEmitterMax ?? 1)) { const u = new Map(used); u.set(L, (u.get(L) ?? 0) + 1); rec(k + 1, u, acc + dist(st[k], L), [...list, L]); }
    };
    rec(0, new Map(), 0, []);
    st.forEach((S, k) => { S.emitter = best?.list[k] ?? null; S.event = e; if (S.emitter) pairs.push([S, S.emitter, e]); });
  }
  return pairs;
}

/** Water length (screen px in this cut's camera) at frame t. */
function waterLen(sched, c, t) {
  const fH = sched.fHByCut?.get(c) ?? null;
  if (!fH || sched.gMeet == null) return null;
  const L = sched.gMeet * fH, u = clamp((t - sched.waterT) / Math.max(1, sched.meetT - sched.waterT), 0, 1);
  return L * (0.62 + 0.38 * u);
}

function attachStreams(ctx, c, sched) {
  const pairs = assignStreams(ctx, c);
  for (const [S, E] of pairs) {
    const si = ctx.A.get(S.aid), ei = ctx.A.get(E.aid), ev = S.event;
    S.h0 ??= Math.max(S.orig?.h ?? S.h, S.orig?.end?.h ?? 0);
    const keys = [[S, E, c.from], [null, endPose(E), c.to - 1]];
    const poses = [];
    for (const [, EP, f] of keys) {
      const m = mouthAt(ei, EP);
      let v = [c.d || 1, 0];
      if (ev.toward === 'fireball' || ev.element === 'water') {
        const ball = c.layers.find(L => L.cls === 'ball');
        if (ball) { const bi = ctx.A.get(ball.aid), bp = poseAt(ball, c, f), fr = toScreen(bi, bp, bi.ball.front); v = [fr[0] - m[0], fr[1] - m[1]]; }
        else v = [-(c.d || 1), 0];
      } else {
        const tgt = findRole(c, ev.toward);
        if (tgt) { const tp = poseAt(tgt, c, f), tm = mouthAt(ctx.A.get(tgt.aid), tp); v = [tm[0] - m[0], tm[1] - m[1]]; }
      }
      // keep the jet near horizontal (tilt ≤ 20°) and add the solver's tilt variable
      let ang = Math.atan2(v[1], v[0]); const base = v[0] >= 0 ? 0 : Math.PI;
      let dlt = wrap(deg(ang - base)); dlt = clamp(dlt, -20, 20) + (S.tilt ?? 0); ang = base + dlt * Math.PI / 180;
      const dir = [Math.cos(ang), Math.sin(ang)];
      let srcPt = si.stream.src, axis = si.stream.axis;
      if (si.stream.ambiguous) {
        const alt = { src: si.stream.tip, axis: [-axis[0], -axis[1]] };
        const r0 = S.orig?.r ?? S.r, a1 = aimRotation(axis, dir, r0, true), a2 = aimRotation(alt.axis, dir, r0, true);
        if (Math.abs(wrap(a2.r - r0)) < Math.abs(wrap(a1.r - r0))) { srcPt = alt.src; axis = alt.axis; }
      }
      const aim = aimRotation(axis, dir, S.orig?.r ?? S.r, true);
      let h = S.h0;
      if (ev.element === 'water') { const Lp = waterLen(sched, c, f); if (Lp) h = Lp * si.h / si.stream.len; }
      else h = S.h0 * (S.scale ?? 1);
      const P = { x: 0, y: 0, h, r: aim.r, flip: aim.flip };
      const headPt = srcPt === si.stream.src ? si.stream.tip : si.stream.src;
      // a wide stream (a band, not a jet) is anchored on its source edge off-centre, so the band leaves the mouth without
      // covering the emitter's face and can be drawn above the emitter
      let anchor = srcPt, off = 0;
      if (si.stream.thick > 0.6 * si.stream.len) {
        // offset limited to 0.2 of the band's thickness so the mouth stays on the band's source edge near its centre line;
        // joint mode: one offset shared by every cut of this stream (sched.forceOff), chosen over all cuts at once
        const perp = [-axis[1], axis[0]], forced = sched?.forceOff?.get(S.aid);
        const opts = forced != null ? [forced] : poses.length ? [S.anchorOff ?? 0] : [0, 0.1, -0.1, 0.2, -0.2];
        let bestCov = Infinity;
        for (const o of opts) {
          const a = [srcPt[0] + perp[0] * o * si.stream.thick, srcPt[1] + perp[1] * o * si.stream.thick];
          const [x, y] = centreFor(si, P, a, m), cov = coverage(si, { ...P, x, y }, facePoints(ei, EP));
          if (cov < bestCov - 0.02) { bestCov = cov; off = o; anchor = a; }
          if (cov < 0.08 && forced == null) break;
        }
        S.anchorOff = off; S.faceCov = Math.max(poses.length ? S.faceCov ?? 0 : 0, bestCov);
      }
      S.anchorAsset = anchor;
      const [x, y] = centreFor(si, P, anchor, m);
      poses.push({ x, y, h, r: aim.r, flip: aim.flip, headAsset: headPt });
    }
    S.headAsset = poses[0].headAsset;
    Object.assign(S, { x: poses[0].x, y: poses[0].y, h: poses[0].h, r: poses[0].r, flip: poses[0].flip });
    setEnd(S, { x: poses[1].x, y: poses[1].y, h: poses[1].h, r: poses[0].flip === poses[1].flip ? poses[1].r : poses[0].r });
  }
  return pairs;
}

/** Ball trajectory in face-height units of the target (gap), solved over all cuts (joint) or per cut (ablate). */
function solveBall(ctx, cuts, T, joint, sched) {
  const kfs = [];
  const inWindow = c => c.ev.fly || (c.from <= T.meetT + 1 && c.to > (cuts.find(x => x.ev.fly)?.from ?? Infinity));
  for (const c of cuts) {
    const B = c.layers.find(L => L.cls === 'ball' && ctx.A.get(L.aid).element === 'fire');
    if (!B || !inWindow(c) || !c.d) continue;
    const K = findRole(c, T.target), bi = ctx.A.get(B.aid);
    const BO = { ...B, ...B.orig, end: B.orig?.end ?? null };
    for (const [k, f] of [[0, c.from], [1, c.to - 1]]) {
      const bp = k ? endPose(BO) : BO, fr = toScreen(bi, bp, bi.ball.front);
      if (K) { const kp = k ? endPose(K) : K, ki = ctx.A.get(K.aid), m = mouthAt(ki, kp), fh = faceH(ki, kp); kfs.push({ c, B, K, k, f, ref: true, m, fh, g0: c.d * (m[0] - fr[0]) / fh, y0: fr[1] }); }
      else kfs.push({ c, B, k, f, ref: false, p0: c.d * fr[0], y0: fr[1] });
    }
  }
  sched.fHByCut = new Map(kfs.filter(q => q.ref).map(q => [q.c, q.fh]));
  const meetCut = cuts.find(c => c.ev.isMeetCut);
  const mk = meetCut ? findRole(meetCut, T.target) : null;
  if (mk) sched.fHByCut.set(meetCut, faceH(ctx.A.get(mk.aid), mk));
  for (const c of cuts) if (!sched.fHByCut.has(c)) { const K = findRole(c, T.target); if (K && c.ev.waterWindow) sched.fHByCut.set(c, faceH(ctx.A.get(K.aid), K)); }
  // water length at the meeting (input stream length, or a fraction of the free space for the Studio proxy)
  const refK = kfs.filter(q => q.ref);
  const gFirst = refK.length ? refK[0].g0 : null;
  let Lin = null;
  for (const c of cuts) if (c.ev.waterWindow) for (const S of c.layers.filter(L => L.cls === 'stream' && ctx.A.get(L.aid).element === 'water')) { const si = ctx.A.get(S.aid); Lin = Math.max(Lin ?? 0, si.stream.len * Math.max(S.orig?.h ?? S.h, S.orig?.end?.h ?? 0) / si.h); }
  const fHm = meetCut ? sched.fHByCut.get(meetCut) : null;
  if (fHm) {
    const mm = mk ? mouthAt(ctx.A.get(mk.aid), mk) : [W / 2, H / 2], edge = (meetCut.d || 1) > 0 ? mm[0] : W - mm[0];
    if (Lin) sched.gMeet = Lin / fHm;
    else sched.gMeet = clamp(joint && gFirst ? 0.55 * gFirst : 0.45 * edge / fHm, 0.3 * edge / fHm, 0.7 * edge / fHm);
  }
  sched.waterT = T.waterT; sched.meetT = T.meetT;
  if (!kfs.length) return [];
  // --- optimisation over g (ref) and p (px) values
  const n = kfs.length, x = kfs.map(q => q.ref ? q.g0 : q.p0), vg = 0.03, vp = 4;
  const lb = kfs.map(q => {
    if (!q.ref) return -Infinity;
    let b = 1.5;
    const Lp = q.f <= T.meetT ? waterLen(sched, q.c, q.f) : null;
    if (Lp != null && q.f >= T.waterT) b = Math.max(b, Lp / q.fh);
    if (q.f >= T.meetT && sched.gMeet != null) b = Math.max(b, sched.gMeet);
    return b;
  });
  // the whole ball stays in frame: front at least one ball length from the frame edge behind it
  const ub = kfs.map(q => { const len = 0.95 * (q.k ? (q.B.orig?.end?.h ?? q.B.orig?.h ?? q.B.h) : (q.B.orig?.h ?? q.B.h)); return q.ref ? (q.c.d > 0 ? (q.m[0] - 30 - len) : (W - 30 - len - q.m[0])) / q.fh : Infinity; });
  const target = kfs.map(q => (q.ref && sched.gMeet != null && q.f >= T.meetT) ? sched.gMeet : (q.ref && sched.gMeet != null && q.c.ev.isMeetCut) ? sched.gMeet + vg * Math.max(0, T.meetT - q.f) : null);
  const grad = v => {
    const g = new Array(n).fill(0);
    for (let i = 0; i < n; i++) { const q = kfs[i], s = q.ref ? 1 : 1 / 100; g[i] += 2 * 0.05 * (v[i] - (q.ref ? q.g0 : q.p0)) * s * s; if (target[i] != null) g[i] += 2 * 50 * (v[i] - target[i]); }
    for (let i = 0; i + 1 < n; i++) {
      const a = kfs[i], b = kfs[i + 1];
      if (a.c === b.c) {
        const dt = Math.max(0, Math.min(b.f, T.meetT) - a.f);   // the ball stops at the meeting
        if (a.ref) { const h = v[i + 1] - v[i] + vg * dt; if (h > 0) { g[i + 1] += 2 * 4 * h; g[i] -= 2 * 4 * h; } }
        else { const h = (v[i] + vp * dt - v[i + 1]) / 100; if (h > 0) { g[i] += 2 * 4 * h / 100; g[i + 1] -= 2 * 4 * h / 100; } }
      } else if (joint && a.ref === b.ref) {
        if (a.ref) { const h = v[i + 1] - v[i]; if (h > 0) { g[i + 1] += 2 * h; g[i] -= 2 * h; } }
        else { const h = (v[i] - v[i + 1]) / 100; if (h > 0) { g[i] += 2 * 2 * h / 100; g[i + 1] -= 2 * 2 * h / 100; } }
      }
    }
    return g;
  };
  for (let it = 0; it < 3000; it++) {
    const g = grad(x), lr = 0.02;
    for (let i = 0; i < n; i++) { const s = kfs[i].ref ? 1 : 100 * 100; x[i] -= lr * g[i] * s; x[i] = clamp(x[i], lb[i], Math.max(lb[i], ub[i])); }
  }
  // write back: front position, y aligned to the target's mouth line, heading along the motion
  const byCut = new Map();
  kfs.forEach((q, i) => { if (!byCut.has(q.c)) byCut.set(q.c, []); byCut.get(q.c).push({ ...q, v: x[i] }); });
  for (const [c, list] of byCut) {
    const B = list[0].B, bi = ctx.A.get(B.aid);
    const fronts = list.map(q => q.ref ? [q.m[0] - c.d * q.v * q.fh, q.m[1]] : [c.d * q.v, q.y0]);
    const vel = [fronts[1][0] - fronts[0][0], fronts[1][1] - fronts[0][1]], vdir = Math.hypot(...vel) > 5 ? vel : [c.d, 0];
    const aim = aimRotation(bi.ball.heading, vdir, B.orig?.r ?? B.r, false);
    const P0 = { ...B, h: B.orig?.h ?? B.h, r: aim.r, flip: 0 }, P1 = { ...B, h: B.orig?.end?.h ?? B.orig?.h ?? B.h, r: aim.r, flip: 0 };
    const c0 = centreFor(bi, P0, bi.ball.front, fronts[0]), c1 = centreFor(bi, P1, bi.ball.front, fronts[1]);
    Object.assign(B, { x: c0[0], y: c0[1], r: aim.r, flip: 0 });
    setEnd(B, { x: c1[0], y: c1[1], h: P1.h, r: aim.r });
  }
  return kfs.map((q, i) => ({ cut: q.c.id, f: q.f, ref: q.ref, in: Math.round((q.ref ? q.g0 : q.p0) * 100) / 100, out: Math.round(x[i] * 100) / 100 }));
}

/** Steam bursts: grow from the meeting point in the meeting cut, stay inside the frame. Collision fx at the meeting point. */
function placeSteam(ctx, c, T, meetPt) {
  for (const L of c.layers.filter(L => L.cls === 'burst')) {
    const i = ctx.A.get(L.aid), aspect = i.w / i.h, hMax = 1.1 * W / aspect;
    const h1 = Math.min(Math.max(L.h, L.end?.h ?? 0), hMax);
    if (c.ev.isMeetCut && meetPt) {
      // a layer is visible for its whole cut: the cloud starts at the meeting point at 60% of its size and grows
      // (smaller would be shrinking the effect away), centred where the two jutsu meet
      Object.assign(L, { x: meetPt[0], y: meetPt[1], h: Math.max(0.6 * Math.max(L.orig?.h ?? L.h, L.orig?.end?.h ?? 0), 0.15 * h1) });
      const wv = h1 * aspect, cx = clamp(meetPt[0], wv / 2 - 0.05 * W, W - wv / 2 + 0.05 * W);
      setEnd(L, { x: cx, y: clamp(meetPt[1] + 0.2 * h1, h1 * 0.3, H), h: h1 });
    } else if (c.from >= T.meetT) {
      const fit = P => { const h = Math.min(P.h, hMax), wv = h * aspect; return { x: clamp(P.x, wv / 2 - 0.05 * W, W - wv / 2 + 0.05 * W), h }; };
      Object.assign(L, fit(L)); if (L.end) setEnd(L, fit(endPose(L)));
    }
  }
  if (meetPt) for (const fx of c.fx) if (fxClass(fx) === 'collision' && c.ev.isMeetCut) { fx.x = Math.round(meetPt[0]); fx.y = Math.round(meetPt[1]); fx.from = Math.max(fx.from ?? c.from, T.meetT); }
}

/** Studio cyan proxy for a water jet (no water image asset): slash starts at the mouth, path auras on the mouth line. */
function placeWaterProxy(ctx, c, T, meetPt) {
  if (!c.ev.emits.some(e => e.element === 'water')) return;
  const K = findRole(c, T.target); if (!K) return;
  const m = mouthAt(ctx.A.get(K.aid), K), flow = -(c.d || 1);
  const t0 = Math.max(c.from, T.waterT), t1 = Math.min(c.to, Math.max(t0 + 2, T.meetT));
  // the slash sweeps 2200 px whatever its length should be: keep it a short pulse at the mouth when the water starts
  for (const fx of c.fx) {
    if (fxClass(fx) === 'waterProxy') { fx.angle = flow < 0 ? 180 : 0; fx.x = Math.round(m[0] + flow * 1100); fx.y = Math.round(m[1]); fx.from = t0; fx.to = Math.min(c.to, t0 + Math.max(8, Math.round(0.3 * (c.to - t0)))); }
  }
  const kx = K.x, end = meetPt ? meetPt[0] : m[0] + flow * 600;
  const path = c.fx.filter(fx => fx.kind === 'aura' && fx.preset === 'cyan' && Math.abs((fx.x ?? 960) - kx) > 0.25 * K.h * ctx.A.get(K.aid).w / ctx.A.get(K.aid).h + 60);
  // path auras light up one after another from the mouth to the meeting point (the water's head travelling)
  path.forEach((fx, k) => { const u = (k + 1) / (path.length + 1); fx.x = Math.round(m[0] + (end - m[0]) * u); fx.y = Math.round(m[1] + 0.55 * (fx.height ?? 400) - 32); fx.from = Math.round(t0 + (t1 - t0) * k / Math.max(1, path.length)); });
}

/** z order: streams right above their emitter (or right below when above would cover the emitter's face), ball above
 * water, steam in the meeting cut below ball/water. */
function orderZ(ctx, c) {
  const list = [...c.layers].sort((a, b) => a.z - b.z || c.layers.indexOf(a) - c.layers.indexOf(b));
  const move = (L, idx) => { list.splice(list.indexOf(L), 1); list.splice(clamp(idx, 0, list.length), 0, L); };
  for (const S of c.layers.filter(L => L.cls === 'stream' && L.emitter)) {
    const E = S.emitter, ei = ctx.A.get(E.aid), si = ctx.A.get(S.aid);
    // above its own emitter unless that would cover the emitter's face (wide strips): then right below it
    const cov = Math.max(coverage(si, S, facePoints(ei, E)), coverage(si, endPose(S), facePoints(ei, endPose(E))));
    const below = cov > 0.25;
    if (S.zTop && !below) move(S, list.length);
    else move(S, list.indexOf(E) + (below ? 0 : 1));
    if (!below && list.indexOf(S) < list.indexOf(E)) move(S, list.indexOf(E) + 1);
  }
  for (const B of c.layers.filter(L => L.cls === 'ball')) {
    const top = Math.max(-1, ...c.layers.filter(L => L.cls === 'stream' && ctx.A.get(L.aid).element === 'water').map(L => list.indexOf(L)));
    if (list.indexOf(B) < top) move(B, top + 1);
  }
  if (c.ev.isMeetCut) for (const St of c.layers.filter(L => L.cls === 'burst')) {
    const lo = Math.min(Infinity, ...c.layers.filter(L => L.cls === 'ball' || (L.cls === 'stream' && ctx.A.get(L.aid).element === 'water')).map(L => list.indexOf(L)));
    if (Number.isFinite(lo)) move(St, lo);
  }
  const bgs = list.filter(L => L.cls === 'bg');
  for (const b of bgs) { list.splice(list.indexOf(b), 1); list.unshift(b); }
  list.forEach((L, k) => { L.z = k; });
}

function project(ctx, cuts, T, joint, sched) {
  for (const c of cuts) { c.notes = []; faceToward(ctx, c, T); }
  for (const c of cuts) attachStreams(ctx, c, sched);          // first pass (water length unknown yet)
  sched.ball = solveBall(ctx, cuts, T, joint, sched);
  for (const c of cuts) attachStreams(ctx, c, sched);          // water length now from the schedule
  if (joint) {
    // one anchor offset per wide stream asset, minimising the worst face coverage over all its cuts
    sched.forceOff = new Map();
    const wide = [...new Set(cuts.flatMap(c => c.layers.filter(L => L.cls === 'stream' && L.emitter).map(L => L.aid)))]
      .filter(aid => { const st = ctx.A.get(aid).stream; return st.thick > 0.6 * st.len; });
    for (const aid of wide) {
      let best = null;
      for (const o of [0, 0.1, -0.1, 0.2, -0.2]) {
        sched.forceOff.set(aid, o);
        let worst = 0;
        for (const c of cuts) { attachStreams(ctx, c, sched); for (const L of c.layers) if (L.aid === aid && L.cls === 'stream') worst = Math.max(worst, L.faceCov ?? 0); }
        if (!best || worst < best.worst - 0.02) best = { o, worst };
      }
      sched.forceOff.set(aid, best.o);
    }
    for (const c of cuts) attachStreams(ctx, c, sched);
  }
  for (const c of cuts) {
    // the ball flies along the water's centre line where both are on screen
    const B = c.layers.find(L => L.cls === 'ball'), S = c.layers.find(L => L.cls === 'stream' && L.emitter && ctx.A.get(L.aid).element === 'water');
    if (B && S && S.headAsset) {
      const bi = ctx.A.get(B.aid), si = ctx.A.get(S.aid);
      for (const k of [0, 1]) {
        const bp = k ? endPose(B) : B, sp = k ? endPose(S) : S, dy = toScreen(si, sp, S.headAsset)[1] - toScreen(bi, bp, bi.ball.front)[1];
        if (k) { if (!B.end) setEnd(B, {}); B.end.y += dy; } else B.y += dy;
      }
    }
  }
  for (const c of cuts) {
    let meetPt = null;
    if (c.ev.isMeetCut) {
      const K = findRole(c, T.target), fH = sched.fHByCut.get(c);
      const B = c.layers.find(L => L.cls === 'ball');
      if (B) meetPt = toScreen(ctx.A.get(B.aid), poseAt(B, c, T.meetT), ctx.A.get(B.aid).ball.front);
      else if (K && fH && sched.gMeet != null) { const m = mouthAt(ctx.A.get(K.aid), K); meetPt = [m[0] - (c.d || 1) * sched.gMeet * fH, m[1]]; }
    }
    let proxyEnd = null;
    if (c.ev.waterWindow) { const K = findRole(c, T.target), fH = sched.fHByCut.get(c); if (K && fH && sched.gMeet != null) { const m = mouthAt(ctx.A.get(K.aid), K); proxyEnd = [m[0] - (c.d || 1) * sched.gMeet * fH, m[1]]; } }
    placeSteam(ctx, c, T, meetPt);
    placeWaterProxy(ctx, c, T, meetPt ?? proxyEnd);
    orderZ(ctx, c);
  }
}

// =============================================================================================================== energy
function samplesOf(c) { const s = new Set([c.from, Math.floor((c.from + c.to) / 2), c.to - 1]); for (let f = c.from; f < c.to; f += 12) s.add(f); return [...s].sort((a, b) => a - b); }
/** Energy of one cut: list of {hard, w, what}. */
export function cutTerms(ctx, c, T) {
  const out = [], add = (hard, w, what) => { if (w > 1e-9) out.push({ hard, w, what }); };
  const chars = charsOf(c), fxs = c.layers.filter(L => L.cls === 'stream' || L.cls === 'ball' || L.cls === 'burst');
  // actor / pose
  for (const L of chars) if (L.role && ctx.A.get(L.aid).role !== L.role) add(true, HARD, `${c.id}: asset ${L.aid} không phải ${L.role}`);
  for (const S of c.layers.filter(L => L.cls === 'stream' && L.emitter)) if (!ctx.A.get(S.emitter.aid).pose.has('mouthOpen')) add(true, HARD / 2, `${c.id}: người phát ${S.emitter.aid} không mở miệng`);
  for (const e of c.ev.emits) {
    const st = c.layers.filter(L => L.cls === 'stream' && ctx.A.get(L.aid).element === e.element), em = new Set(st.map(S => S.emitter).filter(Boolean));
    const possible = Math.min(e.count, charsOf(c).filter(L => L.role === e.emitter).length);
    if (st.length && em.size < Math.min(possible, st.length)) add(true, HARD, `${c.id}: ${st.length} luồng ${e.element} nhưng ${em.size} người phát`);
  }
  // time rules: steam / collision before the meeting
  for (const fx of c.fx) { const k = fxClass(fx); if ((k === 'steam' || k === 'collision') && Math.max(c.from, fx.from ?? c.from) < T.meetT) add(true, HARD / 2, `${c.id}: ${fxKey(fx)} trước va chạm`); }
  for (const L of c.layers.filter(L => L.cls === 'burst')) if (c.from < T.meetT && !c.ev.isMeetCut) add(true, HARD / 2, `${c.id}: hơi nước trước va chạm`);
  for (const f of samplesOf(c)) {
    const P = new Map(c.layers.map(L => [L, poseAt(L, c, f)]));
    // stream source on its emitter's mouth, direction to the target side
    for (const S of c.layers.filter(L => L.cls === 'stream' && L.emitter)) {
      const si = ctx.A.get(S.aid), ei = ctx.A.get(S.emitter.aid), sp = P.get(S), ep = P.get(S.emitter);
      const srcs = S.anchorAsset ? [S.anchorAsset] : si.stream.ambiguous ? [si.stream.src, si.stream.tip] : [si.stream.src];
      const m = mouthAt(ei, ep), fh = faceH(ei, ep);
      const dd = Math.min(...srcs.map(s => { const p = toScreen(si, sp, s); return Math.hypot(p[0] - m[0], p[1] - m[1]) / fh; }));
      if (dd > 0.5) add(true, HARD * Math.min(3, dd), `${c.id}@${f}: nguồn ${si.element} cách miệng ${dd.toFixed(2)} lần mặt`);
      if (!si.stream.ambiguous && c.d) { const ax = dirToScreen(si, sp, si.stream.axis)[0] * (si.element === 'fire' ? 1 : -1) * c.d; if (ax < 0.5) add(true, HARD, `${c.id}@${f}: luồng ${si.element} sai hướng`); }
      // path behind / over another head
      for (const K of chars) {
        if (K === S.emitter) continue;
        const ki = ctx.A.get(K.aid), hp = headPoints(ki, P.get(K), 5), cov = coverage(si, sp, hp);
        if (cov > 0.05 && K.z > S.z) add(true, HARD * cov * 2, `${c.id}@${f}: luồng ${S.aid} chui sau đầu ${K.aid}`);
      }
      const spts = (si.samples ?? []).filter((_, k) => k % 2 === 0).map(s => toScreen(si, sp, s));
      const over = chars.filter(K => K !== S.emitter && K.z > S.z);
      if (over.length && spts.length) {
        let hid = 0; for (const p of spts) if (over.some(K => alphaAt(ctx.A.get(K.aid), toAsset(ctx.A.get(K.aid), P.get(K), p)) >= 128)) hid++;
        hid /= spts.length;
        if (hid > 0.5) add(true, HARD * (hid - 0.5) * 2 + HARD / 4, `${c.id}@${f}: luồng ${S.aid} bị nhân vật khác che ${hid.toFixed(2)}`);
        else if (hid > 0.15) add(false, 30 * hid, `${c.id}@${f}: luồng ${S.aid} bị che một phần`);
      }
      const inf = inFrameShare(si, sp);
      if (inf < 0.35) add(true, HARD * (0.35 - inf) * 3, `${c.id}@${f}: luồng gần như ngoài khung (${inf.toFixed(2)})`);
      else if (inf < 0.75) add(false, 20 * (0.75 - inf), `${c.id}@${f}: luồng lệch khung`);
      for (const S2 of c.layers.filter(L => L.cls === 'stream' && L !== S && L.uid > S.uid)) {
        const i2 = ctx.A.get(S2.aid), pts = (si.samples ?? []).filter((_, k) => k % 3 === 0).map(s => toScreen(si, sp, s)), ov = coverage(i2, P.get(S2), pts);
        if (ov > 0.1) add(false, 30 * ov, `${c.id}@${f}: hai luồng chồng nhau ${ov.toFixed(2)}`);
      }
    }
    // a water jet that is only a stub does not read as a jet (soft)
    if (f === c.to - 1) for (const S of c.layers.filter(L => L.cls === 'stream' && L.emitter && ctx.A.get(L.aid).element === 'water')) {
      const si = ctx.A.get(S.aid), Lp = si.stream.len * P.get(S).h / si.h;
      if (Lp < 0.2 * W) add(false, 30 * (0.2 * W - Lp) / (0.2 * W), `${c.id}: dòng nước ngắn ${Math.round(Lp)} px`);
    }
    // faces covered by layers above (fx and other characters)
    const mist = c.ev.through && f >= T.steamT;
    for (const K of chars) {
      const ki = ctx.A.get(K.aid), kp = P.get(K), fp = facePoints(ki, kp, 5);
      const mx = mouthAt(ki, kp);
      if (!mist && (mx[0] < 0 || mx[0] > W || mx[1] < 0 || mx[1] > H)) add(true, HARD / 2, `${c.id}@${f}: mặt ${K.aid} ngoài khung`);
      if (!mist && f === c.from) { const S0 = ki.samples ?? []; let inn = 0; for (const s0 of S0) { const X = toScreen(ki, kp, s0)[0]; if (X >= 0 && X <= W) inn++; } const sh = S0.length ? inn / S0.length : 1; if (sh < 0.9) add(false, 40 * (0.9 - sh), `${c.id}: ${K.aid} bị cắt mép khung (${sh.toFixed(2)})`); }
      for (const Q of c.layers) {
        if (Q === K || Q.z <= K.z || Q.cls === 'bg') continue;
        if (Q.cls === 'burst' && (f >= T.steamT || mist)) continue;          // narrated: steam covers the slope
        const qi = ctx.A.get(Q.aid); if (!qi?.mask) continue;
        let cov = coverage(qi, P.get(Q), fp) * Math.min(1, P.get(Q).o / 0.6);
        if (Q.emitter === K) cov = Math.max(0, cov - 0.2);                   // own jet leaving the mouth
        if (cov > 0.25) add(true, HARD * (cov - 0.25) * 4 + HARD / 4, `${c.id}@${f}: mặt ${K.aid} bị ${Q.aid} che ${cov.toFixed(2)}`);
        else if (cov > 0.02) add(false, 30 * cov, `${c.id}@${f}: mặt ${K.aid} bị che nhẹ`);
      }
    }
    // required fx visible in frame; ball/steam containment
    for (const Q of fxs) {
      if (Q.cls === 'stream') continue;
      const qi = ctx.A.get(Q.aid), inf = inFrameShare(qi, P.get(Q));
      if (Q.cls === 'ball' && c.ev.fly && inf < 0.3) add(true, HARD * (0.3 - inf) * 3, `${c.id}@${f}: cầu lửa ngoài khung`);
      if (Q.cls === 'burst' && inf < 0.75) add(false, 60 * (0.75 - inf), `${c.id}@${f}: hơi nước tràn khung ${inf.toFixed(2)}`);
    }
    // ball heading along its motion, toward the target, never past the water head before the meeting
    for (const B of c.layers.filter(L => L.cls === 'ball' && c.ev.fly)) {
      const bi = ctx.A.get(B.aid), hd = dirToScreen(bi, P.get(B), bi.ball.heading);
      if (c.d && hd[0] * c.d < 0.5) add(true, HARD, `${c.id}@${f}: đầu cầu lửa không chỉ về phía mục tiêu`);
      const vx = (B.end?.x ?? B.x) - B.x;
      if (c.d && f === c.from && c.from < T.meetT && vx * c.d < 10) add(true, HARD / 2, `${c.id}: cầu lửa đứng yên/lùi trước va chạm (${vx.toFixed(0)} px)`);
      if (f < T.meetT) for (const S of c.layers.filter(L => L.cls === 'stream' && ctx.A.get(L.aid).element === 'water')) {
        const fr = toScreen(bi, P.get(B), bi.ball.front), si = ctx.A.get(S.aid), sp = P.get(S);
        const ends = [si.stream.src, si.stream.tip].map(s => toScreen(si, sp, s)), head = ends.sort((a, b) => c.d * (a[0] - b[0]))[0];
        if (c.d && c.d * (fr[0] - head[0]) > 40) add(true, HARD / 2, `${c.id}@${f}: cầu lửa xuyên qua đầu dòng nước trước va chạm`);
      }
    }
  }
  return out;
}
function boundaryTerms(ctx, a, b) {
  const out = [];
  const cam = c => c.layers.find(L => L.cls === 'bg');
  const ca = cam(a), cb = cam(b);
  const same = ca && cb && Math.abs((ca.end?.h ?? ca.h) / cb.h - 1) < 0.06 && Math.abs((ca.end?.x ?? ca.x) - cb.x) < 60;
  for (const La of charsOf(a)) for (const Lb of charsOf(b)) {
    if (La.track == null || La.track !== Lb.track) continue;
    const pa = endPose(La);
    if (!same || Math.abs(pa.h / Lb.h - 1) > 0.2) continue;
    const dx = Math.abs(pa.x - Lb.x) / W, dy = Math.abs(pa.y - Lb.y) / H;
    if (dx + dy > 0.01) out.push({ hard: false, w: 40 * (dx + dy), what: `${a.id}|${b.id}: track ${La.track} nhảy ${Math.round(pa.x - Lb.x)} px` });
    const fa = ctx.A.get(La.aid).facing * (pa.flip ? -1 : 1), fb = ctx.A.get(Lb.aid).facing * (Lb.flip ? -1 : 1);
    if (fa && fb && fa !== fb) out.push({ hard: false, w: 10, what: `${a.id}|${b.id}: track ${La.track} quay ngược` });
  }
  const Ba = a.layers.find(L => L.cls === 'ball'), Bb = b.layers.find(L => L.cls === 'ball');
  if (Ba && Bb && a.ev.fly && b.ev.fly && a.to <= b.from + 1) {
    const va = (Ba.end?.x ?? Ba.x) - Ba.x, vb = (Bb.end?.x ?? Bb.x) - Bb.x;
    if (Math.abs(va) > 10 && Math.abs(vb) > 10 && Math.sign(va) !== Math.sign(vb)) out.push({ hard: true, w: HARD, what: `${a.id}|${b.id}: cầu lửa đổi chiều bay` });
  }
  return out;
}
function keepTerm(c) {
  let s = 0;
  for (const L of charsOf(c)) s += (Math.abs(L.dx ?? 0) / W + Math.abs(L.dy ?? 0) / H) * 3;
  for (const S of c.layers.filter(L => L.cls === 'stream')) s += Math.abs((S.scale ?? 1) - 1) * 2 + Math.abs(S.tilt ?? 0) / 60;
  return s;
}
export function energy(ctx, cuts, T, joint, subset = null) {
  let E = 0, hard = 0;
  const idx = subset ?? cuts.map((_, i) => i);
  for (const i of idx) { const t = cutTerms(ctx, cuts[i], T); for (const x of t) { E += x.w; if (x.hard) hard++; } E += keepTerm(cuts[i]); }
  if (joint) for (let i = 0; i + 1 < cuts.length; i++) for (const x of boundaryTerms(ctx, cuts[i], cuts[i + 1])) { E += x.w; if (x.hard) hard++; }
  return { E, hard };
}

// =============================================================================================================== search
function shiftChar(L, dx, dy) { L.x += dx; L.y += dy; if (L.end) { L.end.x += dx; L.end.y += dy; } L.dx = (L.dx ?? 0) + dx; L.dy = (L.dy ?? 0) + dy; }

function search(ctx, cuts, T, joint, sched, report) {
  for (const c of cuts) for (const L of c.layers) L.orig ??= { x: L.x, y: L.y, h: L.h, r: L.r, flip: L.flip, end: L.end ? { ...L.end } : null };
  const run = () => project(ctx, cuts, T, joint, sched);
  run();
  let best = energy(ctx, cuts, T, joint);
  report.energyStart = Math.round(best.E);
  if (process.env.AGB_DEBUG) for (const c of cuts) for (const t of cutTerms(ctx, c, T)) if (t.w > 5) console.error('start', t.hard ? 'H' : 's', t.w.toFixed(1), t.what);
  const active = () => {
    const act = new Set();
    cuts.forEach((c, i) => { if (cutTerms(ctx, c, T).some(t => t.w > 1)) { act.add(i); if (joint) { if (i > 0) act.add(i - 1); if (i + 1 < cuts.length) act.add(i + 1); } } });
    return [...act].sort((a, b) => a - b);
  };
  let evals = 0;
  // In ablate mode a cut is optimised against its own energy only; in joint mode every move is judged on the whole scene.
  const scoreOf = i => joint ? energy(ctx, cuts, T, true).E : energy(ctx, cuts, T, false, [i]).E;
  for (const step of [160, 80, 40, 20]) {
    for (let pass = 0; pass < 2; pass++) {
      let improved = false;
      for (const i of active()) {
        const c = cuts[i];
        const vars = [];
        for (const L of charsOf(c)) for (const [dx, dy] of [[step, 0], [-step, 0], [0, step], [0, -step]]) vars.push({ L, kind: 'shift', dx, dy });
        if (joint) for (const L of charsOf(c)) for (const dx of [step, -step]) vars.push({ L, kind: 'track', track: L.track, dx });
        for (const S of c.layers.filter(L => L.cls === 'stream' && ctx.A.get(L.aid).element === 'fire')) {
          for (const ds of [0.1, -0.1]) vars.push({ L: S, kind: 'scale', v: ds * step / 80 });
          for (const dt of [5, -5]) vars.push({ L: S, kind: 'tilt', v: dt * step / 80 });
          if (step === 160) vars.push({ L: S, kind: 'z' });
        }
        let cur = scoreOf(i);
        for (const v of vars) {
          const snap = cuts.map(cc => cc.layers.map(L => ({ ...L, end: L.end ? { ...L.end } : undefined })));
          const snapFx = cuts.map(cc => clone(cc.fx));
          if (v.kind === 'shift') {
            const P = poseAt(v.L, c, c.from), m = mouthAt(ctx.A.get(v.L.aid), P);
            if (Math.abs((v.L.dx ?? 0) + v.dx) > 420 || Math.abs((v.L.dy ?? 0) + v.dy) > 300 || m[0] + v.dx < 60 || m[0] + v.dx > W - 60 || m[1] + v.dy < 60 || m[1] + v.dy > H - 60) continue;
            shiftChar(v.L, v.dx, v.dy);
          } else if (v.kind === 'track') {
            const all = cuts.flatMap(cc => charsOf(cc).filter(L => L.track === v.track).map(L => [cc, L]));
            if (all.some(([cc, L]) => { const m = mouthAt(ctx.A.get(L.aid), poseAt(L, cc, cc.from)); return Math.abs((L.dx ?? 0) + v.dx) > 420 || m[0] + v.dx < 60 || m[0] + v.dx > W - 60; })) continue;
            for (const [, L] of all) shiftChar(L, v.dx, 0);
          } else if (v.kind === 'scale') { const s = (v.L.scale ?? 1) + v.v; if (s < 0.65 || s > 1.25) continue; v.L.scale = s; }
          else if (v.kind === 'tilt') { const t = (v.L.tilt ?? 0) + v.v; if (Math.abs(t) > 20) continue; v.L.tilt = t; }
          else if (v.kind === 'z') v.L.zTop = !v.L.zTop;
          run(); evals++;
          const nxt = scoreOf(i);
          if (nxt < cur - 1e-6) { if (process.env.AGB_DEBUG) console.error(`accept ${c.id} ${v.kind} ${v.L?.aid ?? ''} ${v.dx ?? v.v ?? ''} ${v.dy ?? ''} ${cur.toFixed(2)} -> ${nxt.toFixed(2)}`); improved = true; cur = nxt; }
          else { cuts.forEach((cc, k) => { const byUid = new Map(snap[k].map(s => [s.uid, s])); for (const L of cc.layers) { const s = byUid.get(L.uid); if (s) { for (const key of Object.keys(L)) if (!(key in s) || s[key] === undefined) delete L[key]; Object.assign(L, s); if (!s.end) delete L.end; } } cc.fx = snapFx[k]; }); run(); }
        }
      }
      if (!improved) break;
    }
  }
  best = energy(ctx, cuts, T, joint);
  report.energyEnd = Math.round(best.E); report.searchEvals = evals;
}

// =============================================================================================================== solve
export async function solve(source, take, { ablate = false, prepared = null } = {}) {
  SOURCE = source;
  const ctx = prepared ?? await prepare(source, take);
  const joint = !ablate;
  const report = { mode: joint ? 'joint' : 'ablate-per-cut', changes: [], retimed: [], unsolved: [], inexpressible: [], reverted: [] };
  const cuts = toInternal(take, ctx.I.shots);
  for (const c of cuts) for (const L of c.layers) L.cls = classify(ctx, L);
  const input = clone(cuts);
  const T = eventContext(ctx, cuts);
  eventContext(ctx, input);
  for (const L of input.flatMap(c => c.layers)) L.cls = classify(ctx, L);
  report.events = Object.fromEntries(Object.entries(ctx.EV).map(([k, e]) => [k, e.missing ? 'missing' : e.t]));
  report.axis = solveAxis(ctx, cuts, T, joint);
  solveRoles(ctx, cuts, T, joint, report);
  solveAssets(ctx, cuts, joint, report);
  retimeFx(ctx, cuts, T, report);
  insertRequired(ctx, cuts, T, report);
  for (const c of cuts) for (const L of c.layers) L.cls ??= classify(ctx, L);
  const sched = {};
  search(ctx, cuts, T, joint, sched, report);
  report.ballSchedule = sched.ball; report.gMeet = sched.gMeet;
  // fallback: keep the input cut where the solver's own hard count got worse
  for (const c of input) { c.d = cuts.find(x => x.id === c.id).d; for (const L of c.layers) { const o = cuts.find(x => x.id === c.id).layers.find(x => x.uid === L.uid); L.role = o?.role ?? ctx.A.get(L.aid)?.role; L.track = o?.track; } }
  for (const [i, c] of cuts.entries()) {
    const after = cutTerms(ctx, c, T).filter(t => t.hard), before = cutTerms(ctx, input[i], T).filter(t => t.hard);
    if (after.length > before.length) { c.reverted = true; report.reverted.push({ cut: c.id, before: before.length, after: after.length, reasons: [...new Set(after.map(t => t.what.replace(/@\d+/, '')))].slice(0, 5) }); }
    else if (after.length) report.unsolved.push(`${c.id}: còn ${after.length} vi phạm cứng (mô hình solver): ${[...new Set(after.map(t => t.what.replace(/@\d+/, '')))].slice(0, 3).join('; ')}`);
  }
  report.notes = [...new Set(cuts.flatMap(c => (c.notes ?? []).map(n => `${c.id}: ${n}`)))];
  report.residual = cuts.flatMap(c => cutTerms(ctx, c, T).filter(t => t.w > 0.5).map(t => `${t.hard ? 'H' : 's'} ${t.w.toFixed(1)} ${t.what}`)).slice(0, 60);
  if (joint) report.residualBoundary = cuts.slice(0, -1).flatMap((c, i) => boundaryTerms(ctx, c, cuts[i + 1]).map(t => `${t.hard ? 'H' : 's'} ${t.w.toFixed(1)} ${t.what}`));
  report.moved = cuts.flatMap(c => charsOf(c).filter(L => L.dx || L.dy).map(L => `${c.id}: ${L.aid} dời (${Math.round(L.dx ?? 0)}, ${Math.round(L.dy ?? 0)})`));
  const review = `Agent B (${report.mode}): giải ràng buộc ${joint ? 'đồng thời trên 14 cut' : 'riêng từng cut'} từ lời dẫn + asset thật.`;
  return { take: toTake(cuts, review), report, manualItems: countItems(ctx.decl) };
}

// =============================================================================================================== CLI
const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i < 0 ? null : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const t0 = performance.now(), cpu0 = process.cpuUsage();
  const source = opt('source'), inP = opt('in'), outP = opt('out');
  if (!['C3', 'E2'].includes(source) || typeof inP !== 'string' || typeof outP !== 'string') { console.error('usage: solve.mjs --source C3|E2 --in <timeline.json> --out <timeline.json> [--ablate]'); process.exit(2); }
  const take = JSON.parse(fs.readFileSync(inP, 'utf8').replace(/^\uFEFF/, ''));
  const { take: out, report, manualItems } = await solve(source, take, { ablate: !!opt('ablate') });
  fs.mkdirSync(path.dirname(path.resolve(outP)), { recursive: true });
  fs.writeFileSync(outP, JSON.stringify(out, null, 1));
  const cpu = process.cpuUsage(cpu0);
  const metrics = {
    source, mode: report.mode, wallMs: Math.round(performance.now() - t0), cpuMs: Math.round((cpu.user + cpu.system) / 1000),
    peakRssMB: Math.round(process.resourceUsage().maxRSS / 1024), newCaptures: 0, cacheHits: 0, manualDeclarationItems: manualItems,
    unsolvedCuts: report.unsolved.length + report.reverted.length, unsolved: report.unsolved, reverted: report.reverted, inexpressible: report.inexpressible, report,
  };
  fs.writeFileSync(`${outP}.metrics.json`, JSON.stringify(metrics, null, 1));
  console.log(`${source} ${report.mode}: ${out.cuts.length} cut → ${outP} | wall ${metrics.wallMs} ms, cpu ${metrics.cpuMs} ms, RSS ${metrics.peakRssMB} MB | thay đổi ${report.changes.length}, dời FX ${report.retimed.length}, chưa giải ${report.unsolved.length}, giữ gốc ${report.reverted.length}, không diễn đạt được ${report.inexpressible.length} | năng lượng ${report.energyStart} → ${report.energyEnd}`);
}
