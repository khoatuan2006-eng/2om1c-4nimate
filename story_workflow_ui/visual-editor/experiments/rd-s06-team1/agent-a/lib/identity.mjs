// Agent A: identity linking (the core component of the hypothesis).
//   (a) structural role binding per cut: camp of each character instance from the flow of the action (origin camp emits
//       the travelling object, destination camp receives it), number of actors the narration states, facing;
//   (b) tracks: observations of the same instance linked across cuts of the same framing (position, facing, identity
//       compatibility; an asset label is distrusted only when that very asset was proven miscast in this timeline);
//   (c) identity of a track = role votes, the asset label only arbitrates without role evidence;
//   (d) costume of a character = body image anchored by the hard pose needs (open mouth to emit, seal).
// With ablate = true none of this runs: every layer is who its asset label says, in its own cut, nothing persists.
import { cueEventsOf, ROLE_VERBS, overlap, median, W, toScreen } from './model.mjs';

/** Framing key of a cut: the background placement (same background framing = same camera, positions comparable). */
export function framingKey(cut, cat) {
  const bg = (cut.layers ?? []).find(l => cat.get(Number(l[0]))?.kind === 'background');
  if (!bg) return 'none';
  return `${bg[0]}|${Math.round(bg[1] / 60)}|${Math.round(bg[2] / 60)}|${Math.round(bg[3] / 1080 * 8)}`;
}

/** Character observations of a take. */
export function observe(take, cat) {
  const obs = [];
  take.cuts.forEach((cut, ci) => (cut.layers ?? []).forEach((l, li) => {
    const ce = cat.get(Number(l[0]));
    if (ce?.kind !== 'character') return;
    const [aid, cx, cy, h, rot = 0, z = li, flip = 0, op = 1, end] = l;
    obs.push({ key: `${ci}:${li}`, ci, li, cutId: cut.id, from: cut.from, to: cut.to, assetId: Number(aid), label: ce.char, body: ce.body, cx, cy, h, rot, z, flip: flip ? 1 : 0, op, end: end && typeof end === 'object' ? end : null, framing: framingKey(cut, cat) });
  }));
  return obs;
}

/** Flow direction s (+1: action flows to screen-right). Votes: input stream/projectile direction, then camp geometry. */
export function flowDirection(take, cat, story) {
  let v = 0;
  for (const cut of take.cuts) for (const l of cut.layers ?? []) {
    const ce = cat.get(Number(l[0]));
    if (ce?.kind !== 'fx' || ce.element !== story.first?.object?.element || !ce.shape || ce.shape.ambiguous) continue;
    if (ce.form === 'projectile' && l[8] && typeof l[8] === 'object' && Math.abs((l[8].x ?? l[1]) - l[1]) > 5) { v += Math.sign(l[8].x - l[1]) * 2; continue; }
    const flip = l[6] ? 1 : 0, a = ((flip ? 180 - ce.shape.front : ce.shape.front) + (l[4] ?? 0)) * Math.PI / 180;
    if (Math.abs(Math.cos(a)) > 0.3) v += Math.sign(Math.cos(a));
  }
  if (v !== 0) return { s: Math.sign(v), by: 'fx' };
  const xs = { origin: [], dest: [] };
  for (const cut of take.cuts) for (const l of cut.layers ?? []) { const ce = cat.get(Number(l[0])); const k = ce?.kind === 'character' ? story.camp(ce.char) : null; if (k) xs[k].push(l[1]); }
  if (xs.origin.length && xs.dest.length) return { s: Math.sign(median(xs.dest) - median(xs.origin)) || 1, by: 'labels' };
  return { s: 1, by: 'default' };
}

/** Facing sign on screen of a character placement (native facing declared). */
export const facingOf = (flip, nativeFacing = 1) => (flip ? -1 : 1) * nativeFacing;

/** (a) Structural role binding of the observations of one cut. Returns Map obsKey -> {char, rule}. */
export function bindRoles(cut, cutObs, take, cat, story, events, s, nativeFacing) {
  const out = new Map();
  if (!cutObs.length) return out;
  const ev = cueEventsOf(events, cut).filter(e => ROLE_VERBS.has(e.verb));
  const need = { origin: new Map(), dest: new Map() };
  const add = (who, n) => { const k = story.camp(who); if (!k) return; const m = need[k]; m.set(who, Math.max(m.get(who) ?? 0, n ?? 0)); };
  for (const e of ev) { if (e.actor) add(e.actor.char, e.actor.count ?? 1); if (e.target?.char) add(e.target.char, 1); }
  const charsOf = k => [...need[k].keys()];
  const count = k => [...need[k].values()].reduce((a, b) => a + b, 0);
  const one = k => charsOf(k).length === 1 ? charsOf(k)[0] : null;
  const sorted = [...cutObs].sort((a, b) => a.cx * s - b.cx * s);
  // reference point: the travelling object (or the stream) of the flow element as drawn in the input cut
  const ref = (cut.layers ?? []).map(l => ({ l, ce: cat.get(Number(l[0])) })).filter(x => x.ce?.kind === 'fx' && x.ce.element === story.first?.object?.element && (x.ce.form === 'projectile' || x.ce.form === 'stream'));
  const proj = ref.find(x => x.ce.form === 'projectile') ?? ref[0];
  const set = (o, k, rule) => { const c = one(k); if (c) out.set(o.key, { char: c, rule }); };
  if (proj) {
    const R = proj.ce.form === 'stream' ? proj.l[1] + s * 0.25 * (proj.l[3] * proj.ce.asset.width / proj.ce.asset.height) : proj.l[1];
    for (const o of sorted) set(o, (o.cx - R) * s < 0 ? 'origin' : 'dest', 'side-of-object');
    return out;
  }
  const kO = count('origin'), kD = count('dest');
  const faces = o => facingOf(o.flip, nativeFacing);
  if (kO && kD && sorted.length === kO + kD) { sorted.forEach((o, i) => set(o, i < kO ? 'origin' : 'dest', 'count-split')); return out; }
  if (kO && sorted.length === kO && sorted.every(o => faces(o) === s)) { sorted.forEach(o => set(o, 'origin', 'count-origin')); return out; }
  if (kD && sorted.length === kD && sorted.every(o => faces(o) === -s)) { sorted.forEach(o => set(o, 'dest', 'count-dest')); return out; }
  return out;
}

/** (b)+(c) Tracks and identities. Returns { idOf: Map obsKey->char, trackOf: Map obsKey->trackId, tracks, miscast }. */
export function resolveIdentity(take, cat, story, events, s, nativeFacing, { ablate = false } = {}) {
  const obs = observe(take, cat);
  const idOf = new Map(), trackOf = new Map(), roleOf = new Map();
  if (ablate) { for (const o of obs) { idOf.set(o.key, o.label); trackOf.set(o.key, `obs:${o.key}`); } return { obs, idOf, trackOf, roleOf, tracks: [], miscast: [] }; }
  for (const [ci, cut] of take.cuts.entries()) for (const [k, v] of bindRoles(cut, obs.filter(o => o.ci === ci), take, cat, story, events, s, nativeFacing)) roleOf.set(k, v);
  const miscast = new Set(obs.filter(o => roleOf.get(o.key) && roleOf.get(o.key).char !== o.label).map(o => o.assetId));
  const eff = o => roleOf.get(o.key)?.char ?? (miscast.has(o.assetId) ? null : o.label);   // null = label distrusted
  const tracks = [];
  for (const [ci] of take.cuts.entries()) {
    const here = obs.filter(o => o.ci === ci);
    const pairs = [];
    for (const o of here) for (const T of tracks) {
      if (T.framing !== o.framing || ci - T.lastCi > 3 || T.lastCi === ci) continue;
      const a = eff(o), b = T.id;
      if (a && b && a !== b) continue;
      const d = Math.abs(o.cx - T.cx) / Math.max(o.h, T.h) + 0.15 * Math.abs(o.cy - T.cy) / Math.max(o.h, T.h) + (o.flip !== T.flip ? 0.35 : 0) + 0.05 * (ci - T.lastCi - 1);
      if (d <= 0.6) pairs.push({ o, T, d });
    }
    pairs.sort((p, q) => p.d - q.d || p.o.li - q.o.li);
    const usedO = new Set(), usedT = new Set();
    for (const p of pairs) {
      if (usedO.has(p.o.key) || usedT.has(p.T)) continue;
      usedO.add(p.o.key); usedT.add(p.T);
      Object.assign(p.T, { cx: p.o.cx, cy: p.o.cy, h: p.o.h, flip: p.o.flip, lastCi: ci }); p.T.members.push(p.o);
      if (!p.T.id && eff(p.o)) p.T.id = eff(p.o);
    }
    for (const o of here) if (!usedO.has(o.key)) tracks.push({ tid: `T${tracks.length}`, framing: o.framing, cx: o.cx, cy: o.cy, h: o.h, flip: o.flip, lastCi: ci, id: eff(o), members: [o] });
  }
  for (const T of tracks) {
    const votes = new Map(), labels = new Map();
    for (const o of T.members) { const r = roleOf.get(o.key); if (r) votes.set(r.char, (votes.get(r.char) ?? 0) + 1); labels.set(o.label, (labels.get(o.label) ?? 0) + 1); }
    const pick = m => [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0]?.[0];
    T.id = votes.size ? pick(votes) : pick(labels);
    T.by = votes.size ? 'roles' : 'labels';
    for (const o of T.members) { idOf.set(o.key, T.id); trackOf.set(o.key, T.tid); }
  }
  return { obs, idOf, trackOf, roleOf, tracks, miscast: [...miscast] };
}

/** (d) Costume anchor: the body image that satisfies most of a character's pose needs across the take. */
export function costumeAnchors(cat, needsByChar, inputBodiesByChar, allowedIds) {
  const anchor = new Map();
  for (const [ch, needs] of needsByChar) {
    const cands = allowedIds.map(id => cat.get(id)).filter(c => c?.kind === 'character' && c.char === ch);
    const bodies = [...new Set(cands.map(c => c.body))];
    const score = b => needs.reduce((n, req) => n + (cands.some(c => c.body === b && req.every(t => c.tags.has(t))) ? 1 : 0), 0);
    const freq = b => (inputBodiesByChar.get(ch) ?? []).filter(x => x === b).length;
    bodies.sort((a, b) => score(b) - score(a) || freq(b) - freq(a) || a.localeCompare(b));
    if (bodies.length) anchor.set(ch, bodies[0]);
  }
  return anchor;
}

/** Choose the asset showing character ch with required tags (hard), preferred tags, the costume anchor and the input asset. */
export function chooseAsset(cat, allowedIds, ch, { hard = [], pref = [], body = null, inputId = null }) {
  const cands = allowedIds.map(id => cat.get(id)).filter(c => c?.kind === 'character' && c.char === ch);
  if (!cands.length) return null;
  const sc = c => (hard.every(t => c.tags.has(t)) ? 100 : 0) + (body && c.body === body ? 10 : 0) + pref.filter(t => c.tags.has(t)).length * 3 + (c.id === inputId ? 1 : 0);
  return [...cands].sort((a, b) => sc(b) - sc(a) || a.id - b.id)[0];
}

/** Canonical placement of each track inside its framing (median of its observations): one instance, one place. */
export function canonicalPlacement(tracks) {
  const pos = new Map();
  for (const T of tracks) pos.set(T.tid, { cx: median(T.members.map(o => o.cx)), cy: median(T.members.map(o => o.cy)), h: median(T.members.map(o => o.h)) });
  return pos;
}
export { overlap, W, toScreen };
