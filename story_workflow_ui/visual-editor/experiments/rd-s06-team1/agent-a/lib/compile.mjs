// Agent A: compile the story events onto the Studio timeline (take3), keeping the input staging (camera, places,
// sizes) and changing relations: who is drawn (identity + pose + costume), facing, which mouth each stream leaves,
// where the travelling object is at each frame, when the collision and its steam happen, layer order around faces.
import { W, H, clamp, r1, median, toScreen, centreFor, orient, faceH, faceBox, layerBox, boxOverlap, maskCover, windowInCut, overlap, cueEventsOf, ROLE_VERBS } from './model.mjs';
import { resolveIdentity, costumeAnchors, chooseAsset, canonicalPlacement, facingOf, flowDirection } from './identity.mjs';

const deg = r => r * 180 / Math.PI;
const lerp = (a, b, u) => a + (b - a) * u;
const lerpP = (A, B, u) => [lerp(A[0], B[0], u), lerp(A[1], B[1], u)];
const fxOf = (cat, l) => { const c = cat.get(Number(l[0])); return c?.kind === 'fx' ? c : null; };
const pickFx = (cat, allowed, element, form) => allowed.map(id => cat.get(id)).find(c => c?.kind === 'fx' && c.element === element && c.form === form) ?? null;
const piecewise = (knots, t) => {
  const k = knots.filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1])).sort((a, b) => a[0] - b[0]);
  if (!k.length) return 0;
  if (t <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++) if (t <= k[i][0]) { const u = (t - k[i - 1][0]) / Math.max(1e-6, k[i][0] - k[i - 1][0]); return lerp(k[i - 1][1], k[i][1], u); }
  return k[k.length - 1][1];
};
const mouthAt = (ce, pl) => toScreen(ce.asset, pl, ...ce.mouth);

/**
 * Solve one take. Returns { take, report }.
 * ctx: { cat, allowedIds, events, story, nativeFacing, narration }
 */
export function compileTake(input, ctx, { ablate = false } = {}) {
  const { cat, allowedIds, events, story, nativeFacing, masks = new Map() } = ctx;
  const report = { unsolved: [], notes: [], identity: {} };
  const cuts = input.cuts;
  const { s, by: sBy } = flowDirection(input, cat, story);
  report.flow = { s, by: sBy };
  const idr = resolveIdentity(input, cat, story, events, s, nativeFacing, { ablate });
  const { obs, idOf, trackOf, tracks } = idr;
  report.identity = { tracks: tracks.map(T => ({ tid: T.tid, id: T.id, by: T.by, framing: T.framing, members: T.members.map(o => `${o.cutId}#${o.li}:${o.assetId}`) })), miscastAssets: idr.miscast,
    recast: obs.filter(o => idOf.get(o.key) !== o.label).map(o => `${o.cutId}#${o.li}: asset ${o.assetId} (${o.label}) -> ${idOf.get(o.key)}`) };
  const canon = ablate ? new Map() : canonicalPlacement(tracks);

  const ev = v => events.filter(e => e.verb === v);
  const evActor = (v, ch) => events.find(e => e.verb === v && e.actor?.char === ch);
  const jetW = story.windows.find(w => w.key === 'jet'), projW = story.windows.find(w => w.key === 'projectile'), counterW = story.windows.find(w => w.key === 'counter');
  const originChar = story.first?.actor?.char ?? null, emitCount = story.first?.actor?.count ?? 1;
  const counterChar = counterW?.event.actor?.char ?? null;
  // contact is drawn with two smooth keyframes per cut: snap it to the nearest cut boundary (within 25 frames) so that the
  // objects really touch when the collision FX start, instead of easing into each other late in the cut
  const tc = (() => { const b = [...new Set(cuts.flatMap(c => [c.from, c.to]))].reduce((x, y) => Math.abs(y - story.tc) < Math.abs(x - story.tc) ? y : x, Infinity); return Math.abs(b - story.tc) <= 25 ? b : story.tc; })();
  report.contact = { narrated: Math.round(story.tc), drawn: Math.round(tc) };
  const inCut = (w, cut) => w && windowInCut(w, cut);
  const inActionCut = (cut, ch) => cut.from < story.tBurst || roleNamed(cut, ch);
  const roleNamed = (cut, ch) => cueEventsOf(events, cut).some(e => ROLE_VERBS.has(e.verb) && (e.actor?.char === ch || e.target?.char === ch));

  // ---- pose needs per observation and costume anchors ---------------------------------------------------------------
  const actorWindow = (ch, verb) => {
    const own = events.filter(e => e.actor?.char === ch).sort((a, b) => a.t - b.t);
    return own.filter(e => e.verb === verb).map(e => { const nx = own.find(x => x.t > e.t); return { from: e.t, to: nx ? nx.t : e.tEnd + 20 }; });
  };
  const active = (ws, cut) => ws.some(w => overlap(w.from, w.to, cut.from, cut.to) >= 0.4 * (cut.to - cut.from) || (w.from >= cut.from && w.from < cut.to));
  const emittersOf = (cut, ch, n) => obs.filter(o => o.ci === cut.ci && idOf.get(o.key) === ch && (ablate || story.camp(ch))).sort((a, b) => (b.cx - a.cx) * s * (ch === originChar ? 1 : -1)).slice(0, n);
  const needs = new Map(), bodies = new Map();
  const hardOf = new Map(), prefOf = new Map();
  cuts.forEach((cut, ci) => {
    const c = { ...cut, ci };
    const em = new Set();
    if (inCut(jetW, c) && originChar) emittersOf(c, originChar, emitCount).forEach(o => em.add(o.key));
    if (inCut(counterW, c) && counterChar) emittersOf(c, counterChar, counterW.event.actor?.count ?? 1).forEach(o => em.add(o.key));
    for (const o of obs.filter(x => x.ci === ci)) {
      const ch = idOf.get(o.key), hard = [], pref = [];
      if (em.has(o.key)) hard.push('mouthOpen');
      if (active(actorWindow(ch, 'seal'), c)) pref.push('seal');
      if (active(actorWindow(ch, 'address'), c)) pref.push('mouthOpen');
      if (active(actorWindow(ch, 'chakra'), c)) pref.push('serious');
      hardOf.set(o.key, hard); prefOf.set(o.key, pref);
      if (!needs.has(ch)) needs.set(ch, []);
      if (hard.length || pref.includes('seal')) needs.get(ch).push([...hard, ...pref.filter(t => t === 'seal')]);
      if (!bodies.has(ch)) bodies.set(ch, []);
      bodies.get(ch).push(cat.get(o.assetId)?.body);
    }
  });
  const anchors = ablate ? new Map() : costumeAnchors(cat, needs, bodies, allowedIds);

  // ---- placements: canonical per track, spread camps apart when the action has no room -----------------------------
  const basePl = o => { const c = canon.get(trackOf.get(o.key)); return c ? { cx: c.cx, cy: c.cy, h: c.h } : { cx: o.cx, cy: o.cy, h: o.h }; };
  const fireCe = pickFx(cat, allowedIds, story.travel?.object?.element ?? 'fire', 'projectile');
  const projInputH = framing => { const hs = []; cuts.forEach((cut, ci) => { if (framing && obs.length && !cutFraming(ci, framing)) return; for (const l of cut.layers ?? []) { const c = fxOf(cat, l); if (c && c.form === 'projectile' && c.element === fireCe?.element) { hs.push(l[3]); if (l[8]?.h) hs.push(l[8].h); } } }); return hs; };
  const framingOfCut = cuts.map((cut, ci) => { const o = obs.find(x => x.ci === ci); if (o) return o.framing; const bg = (cut.layers ?? []).find(l => cat.get(Number(l[0]))?.kind === 'background'); return bg ? `${bg[0]}|${Math.round(bg[1] / 60)}|${Math.round(bg[2] / 60)}|${Math.round(bg[3] / 1080 * 8)}` : 'none'; });
  function cutFraming(ci, f) { return framingOfCut[ci] === f; }
  const globalFireH = median(projInputH(null)) || 0.3 * H;
  const fireHOf = f => median(projInputH(f)) || globalFireH;
  const fireWOf = f => fireHOf(f) * (fireCe ? fireCe.asset.width / fireCe.asset.height : 1);
  const shift = new Map();                                                   // framing -> {origin:dx, dest:dx}
  const framings = [...new Set(framingOfCut)];
  for (const f of framings) {
    if (ablate) { shift.set(f, { origin: 0, dest: 0 }); continue; }
    const tr = tracks.filter(T => T.framing === f);
    const act = T => T.members.some(o => inActionCut(cuts[o.ci], T.id));
    const O = tr.filter(T => T.id === originChar && act(T)), D = tr.filter(T => story.camp(T.id) === 'dest' && act(T));
    if (!O.length || !D.length) { shift.set(f, { origin: 0, dest: 0 }); continue; }
    const mx = T => { const o = T.members[0], ce = cat.get(o.assetId), c = canon.get(T.tid); return mouthAt(ce, { ...c, rot: 0, flip: o.flip })[0]; };
    const front = Math.max(...O.map(T => mx(T) * s)) * s, back = Math.min(...D.map(T => mx(T) * s)) * s;
    const need = 2 * fireWOf(f) + 0.3 * W, gap = (back - front) * s, lack = need - gap;
    if (lack <= 0) { shift.set(f, { origin: 0, dest: 0 }); continue; }
    const halfW = T => { const ce = cat.get(T.members[0].assetId), c = canon.get(T.tid); return 0.5 * c.h * ce.asset.width / ce.asset.height; };
    const room = (Ts, dir) => Math.min(...Ts.map(T => { const c = canon.get(T.tid), m = halfW(T) + 0.04 * W; return dir * s > 0 ? (W - m - c.cx) * Math.sign(dir) : (c.cx - m) * -Math.sign(dir); }).map(v => Math.max(0, Math.abs(v))));
    const dO = Math.min(lack / 2, room(O, -s)), dD = Math.min(lack - dO, room(D, s));
    const dO2 = Math.min(lack - dD, room(O, -s));
    shift.set(f, { origin: -s * dO2, dest: s * dD });
    report.notes.push(`khung ${f}: dãn hai phe ${r1(dO2 + dD)} px để có chỗ cho đường bay (thiếu ${r1(lack)} px)`);
  }
  const placeOf = (o, cut) => {
    const p = basePl(o), id = idOf.get(o.key), sh = shift.get(o.framing) ?? { origin: 0, dest: 0 };
    const k = story.camp(id);
    if (k && inActionCut(cut, id)) p.cx += k === 'origin' ? sh.origin : sh.dest;
    return p;
  };

  // ---- pose motion of the origin actors (lean back, lunge) ----------------------------------------------------------
  const bounds = [...new Set(cuts.flatMap(c => [c.from, c.to]))];
  const snap = t => { const b = bounds.reduce((x, y) => Math.abs(y - t) < Math.abs(x - t) ? y : x, bounds[0]); return Math.abs(b - t) <= 20 ? b : t; };
  const lean = evActor('leanBack', originChar), lunge = evActor('lunge', originChar);
  const poseKnots = [];
  if (lean && lunge) {
    const tL = snap(lunge.t), tE = story.first?.t ?? tL + 20;
    poseKnots.push([lean.t - 25, 0, 1], [tL, -10, 1.04], [tL + Math.max(10, tE - tL), 6, 1], [(story.travel?.t ?? tE + 60) + 30, 6, 1], [(story.travel?.t ?? tE + 60) + 70, 0, 1]);
  }
  const poseAt = t => ({ rot: piecewise(poseKnots.map(k => [k[0], k[1]]), t), sc: piecewise(poseKnots.map(k => [k[0], k[2]]), t) });

  // ---- path of the travelling object and of the counter stream, per framing ------------------------------------------
  const pathCache = new Map();
  function pathOf(f, ci) {
    const key = ablate ? `${f}@${ci}` : f;
    if (pathCache.has(key)) return pathCache.get(key);
    const pool = obs.filter(o => o.framing === f && (!ablate || o.ci === ci) && inActionCut(cuts[o.ci], idOf.get(o.key)));
    const pickLatest = (ch, before) => { const xs = pool.filter(o => idOf.get(o.key) === ch); const b = xs.filter(o => o.from <= before); return (b.length ? b : xs); };
    const fw = fireWOf(f), fh = fireHOf(f);
    let A = null, B = null, M = null, fhK = 0;
    const origins = pickLatest(originChar, story.travel?.t ?? 0);
    if (origins.length) {
      const byTrack = new Map(); for (const o of origins) byTrack.set(trackOf.get(o.key), o);
      const ms = [...byTrack.values()].map(o => { const ce = cat.get(o.assetId), p = placeOf(o, { ...cuts[o.ci], ci: o.ci }); return { m: mouthAt(ce, { ...p, rot: 0, flip: facingOf(0, nativeFacing) === s ? 0 : 1 }), fh: faceH(ce, p.h) }; });
      const fr = ms.sort((a, b) => (b.m[0] - a.m[0]) * s)[0];
      A = [fr.m[0] + s * (fw + 0.5 * fr.fh), median(ms.map(x => x.m[1]))];
    }
    const dests = pool.filter(o => story.camp(idOf.get(o.key)) === 'dest').sort((a, b) => Math.abs(a.from - tc) - Math.abs(b.from - tc));
    if (dests.length) {
      const o = dests[0], ce = chooseAsset(cat, allowedIds, idOf.get(o.key), { hard: ['mouthOpen'], body: anchors.get(idOf.get(o.key)) }) ?? cat.get(o.assetId), p = placeOf(o, { ...cuts[o.ci], ci: o.ci });
      M = mouthAt(ce, { ...p, rot: 0, flip: facingOf(0, nativeFacing) === -s ? 0 : 1 }); fhK = faceH(ce, p.h);
      B = [M[0] - s * (0.8 * fhK + 0.6 * fw), M[1]];
    }
    const entry = s > 0 ? fw + 0.04 * W : W - fw - 0.04 * W;
    if (!A && !B) { A = [entry, 0.47 * H]; B = [s > 0 ? 0.86 * W : 0.14 * W, 0.47 * H]; }
    else if (!A) A = [s > 0 ? Math.min(entry, B[0] - 0.25 * W) : Math.max(entry, B[0] + 0.25 * W), B[1]];
    else if (!B) B = [s > 0 ? Math.max(0.86 * W, A[0] + 0.3 * W) : Math.min(0.14 * W, A[0] - 0.3 * W), A[1]];
    if ((B[0] - A[0]) * s < 0.15 * W) { report.notes.push(`khung ${f}: khoảng bay quá ngắn, lùi điểm xuất phát`); A = [B[0] - s * 0.15 * W, A[1]]; }
    const out = { A, B, M, fhK, fw, fh };
    pathCache.set(key, out);
    return out;
  }
  const cueEnd = e => e ? e.cue.to : null;
  const tT = story.travel?.t, tE = cueEnd(story.travel);
  // after the contact both objects keep pushing into each other a little until the steam bursts (a clash, not a freeze)
  const uKnots = [[tT, 0], [tT + 0.35 * (tE - tT), 0.45], [tE, 0.55], [counterW?.from, 0.62], [tc, 0.75], [Math.max(tc + 1, story.tBurst), 0.8]];
  const U = t => piecewise(uKnots, t);
  const fireAt = (P, t) => lerpP(P.A, P.B, U(t));

  // ---- compile each cut ---------------------------------------------------------------------------------------------
  const outCuts = [];
  const deferred = [];                                                       // post-collision Studio FX found too early
  cuts.forEach((cut0, ci) => {
    const cut = { ...cut0, ci };
    const f = framingOfCut[ci];
    const layersIn = cut.layers ?? [];
    const bg = layersIn.filter(l => cat.get(Number(l[0]))?.kind === 'background').map(l => [...l]);
    const managed = c => c && ['fire', 'water', 'steam'].includes(c.element) && ['stream', 'projectile', 'ball', 'strip', 'burst'].includes(c.form);
    const passFx = layersIn.filter(l => { const c = fxOf(cat, l); return c && !managed(c); }).map(l => [...l]);
    const unknown = layersIn.filter(l => !cat.get(Number(l[0])));
    if (unknown.length) report.notes.push(`${cut.id}: ${unknown.length} lớp asset ngoài danh mục giữ nguyên`);

    // characters
    const here = obs.filter(o => o.ci === ci);
    const jetOn = inCut(jetW, cut), projOn = inCut(projW, cut), counterOn = inCut(counterW, cut);
    const ems = new Set();
    if (jetOn && originChar) emittersOf(cut, originChar, emitCount).forEach(o => ems.add(o.key));
    let counterEm = counterOn && counterChar ? emittersOf(cut, counterChar, 1)[0] ?? null : null;
    const added = [];
    if (counterOn && counterChar && !counterEm && !ablate) {                // persistence: the emitter stays where it was in this framing
      const T = tracks.find(T => T.framing === f && T.id === counterChar);
      if (T) { const o0 = T.members[T.members.length - 1]; const o = { ...o0, key: `add:${ci}`, ci, li: 99, cutId: cut.id, from: cut.from, to: cut.to, end: null, op: 1 }; idOf.set(o.key, counterChar); trackOf.set(o.key, T.tid); hardOf.set(o.key, ['mouthOpen']); prefOf.set(o.key, []); added.push(o); counterEm = o; report.notes.push(`${cut.id}: thêm lại ${counterChar} (bản thể ${T.tid}) để phát ${counterW.event.object?.element}`); }
    }
    const chars = [...here, ...added].map(o => {
      const id = idOf.get(o.key);
      const ce = chooseAsset(cat, allowedIds, id, { hard: hardOf.get(o.key) ?? [], pref: prefOf.get(o.key) ?? [], body: anchors.get(id), inputId: o.assetId }) ?? cat.get(o.assetId);
      const p = placeOf(o, cut);
      const camp = story.camp(id);
      let flip = o.flip;
      if (camp && roleNamed(cut, id)) flip = facingOf(0, nativeFacing) === (camp === 'origin' ? s : -s) ? 0 : 1;
      const posed = poseKnots.length && id === originChar && events.some(e => ['leanBack', 'lunge'].includes(e.verb) && e.actor?.char === id);
      let pl0, pl1;
      const dEnd = o.end ? { x: (o.end.x ?? o.cx) - o.cx, y: (o.end.y ?? o.cy) - o.cy, h: (o.end.h ?? o.h) - o.h } : { x: 0, y: 0, h: 0 };
      if (posed) {
        const a = poseAt(cut.from), b = poseAt(cut.to - 1), face = flip ? -nativeFacing : nativeFacing;
        pl0 = { cx: p.cx, cy: p.cy, h: p.h * a.sc, rot: a.rot * face, flip };
        pl1 = { cx: p.cx, cy: p.cy, h: p.h * b.sc, rot: b.rot * face, flip };
      } else {
        const keepRot = Math.abs(o.rot) <= 25 ? o.rot : 0;
        pl0 = { cx: p.cx, cy: p.cy, h: p.h, rot: keepRot, flip };
        pl1 = { cx: p.cx + dEnd.x, cy: p.cy + dEnd.y, h: p.h + dEnd.h, rot: o.end?.r != null && Math.abs(o.end.r) <= 25 ? o.end.r : keepRot, flip };
      }
      const emitter = ems.has(o.key) || counterEm?.key === o.key;
      const op = emitter ? Math.max(o.op, 0.9) : o.op, opEnd = emitter ? Math.max(o.end?.o ?? o.op, 0.9) : (o.end?.o ?? o.op);
      return { o, id, ce, pl0, pl1, op, opEnd, z: o.z, emitter };
    });
    // z order: input order, emitters of the flow ordered upstream -> downstream (a stream passes behind the next actor)
    chars.sort((a, b) => a.z - b.z || a.o.li - b.o.li);
    if (jetOn) { const em = chars.filter(c => ems.has(c.o.key)).sort((a, b) => (a.pl0.cx - b.pl0.cx) * s); let k = 0; for (let i = 0; i < chars.length; i++) if (ems.has(chars[i].o.key)) chars[i] = em[k++]; }
    chars.forEach((c, i) => { c.z = 2 + 2 * i; });
    const topZ = 2 + 2 * chars.length;
    const layers = bg.map(l => { l[5] = 0; return l; });
    for (const c of chars) {
      const changed = c.pl1.cx !== c.pl0.cx || c.pl1.cy !== c.pl0.cy || c.pl1.h !== c.pl0.h || c.pl1.rot !== c.pl0.rot || c.opEnd !== c.op;
      const L = [c.ce.id, r1(c.pl0.cx), r1(c.pl0.cy), r1(c.pl0.h), r1(c.pl0.rot), c.z, c.pl0.flip, c.op];
      if (changed) L.push({ x: r1(c.pl1.cx), y: r1(c.pl1.cy), h: r1(c.pl1.h), r: r1(c.pl1.rot), o: c.opEnd });
      c.layer = L; layers.push(L);
    }
    const faces = chars.map(c => ({ c, box: faceBox(c.ce, c.pl0), box1: faceBox(c.ce, c.pl1) }));
    const coversFace = (ce, pl, except) => faces.filter(fc => fc.c !== except && maskCover(ce.asset, masks.get(Number(ce.id)) ?? null, pl, fc.box) > 0.3);
    const fxLayers = [];

    // fire jets: one per emitter mouth, tip on the mouth at both keyframes
    if (jetOn) {
      const jet = pickFx(cat, allowedIds, story.first.object?.element, 'stream');
      const em = chars.filter(c => ems.has(c.o.key));
      if (!jet || !jet.shape) report.unsolved.push({ cut: cut.id, why: 'không có asset luồng phát cho sự kiện phun' });
      else if (!em.length) report.unsolved.push({ cut: cut.id, why: `không có ${originChar} nào để phát luồng (danh tính)` });
      else {
        const inH = layersIn.filter(l => fxOf(cat, l)?.id === jet.id).map(l => l[3]);
        const tgt = chars.find(c => c.id === story.first.target?.char && story.camp(c.id) === 'dest');
        for (const c of em) {
          const fH = faceH(c.ce, c.pl0.h), hFull = Math.max(median(inH) || 0, 3 * fH);
          const m0 = mouthAt(c.ce, c.pl0), m1 = mouthAt(c.ce, c.pl1);
          let theta = s > 0 ? 0 : 180;
          if (tgt) { const tm = mouthAt(tgt.ce, tgt.pl0); theta = deg(Math.atan2(tm[1] - m0[1], tm[0] - m0[0])); const lim = 20; theta = s > 0 ? clamp(theta, -lim, lim) : (theta > 0 ? Math.max(theta, 180 - lim) : Math.min(theta, -180 + lim)); }
          const o = orient(jet.shape.front, theta);
          const c0 = centreFor(jet.asset, { h: 0.7 * hFull, ...o }, ...jet.shape.thin, m0), c1 = centreFor(jet.asset, { h: hFull, ...o }, ...jet.shape.thin, m1);
          fxLayers.push({ L: [jet.id, r1(c0[0]), r1(c0[1]), r1(0.7 * hFull), r1(o.rot), c.z + 1, o.flip, 1, { x: r1(c1[0]), y: r1(c1[1]), h: r1(hFull), r: r1(o.rot), o: 1 }] });
        }
      }
    }
    const P = pathOf(f, ci);
    // travelling object: monotonic path from the emitters to the meeting point
    let fireMid = null, fireBox = null;
    if (projOn) {
      if (!fireCe || !fireCe.shape) report.unsolved.push({ cut: cut.id, why: 'không có asset vật thể bay' });
      else {
        const p0 = fireAt(P, cut.from), p1 = fireAt(P, cut.to - 1);
        const inP = layersIn.filter(l => fxOf(cat, l)?.id === fireCe.id);
        const h0 = P.fh;
        const theta = deg(Math.atan2(P.B[1] - P.A[1], P.B[0] - P.A[0]));
        const o = orient(fireCe.shape.front, theta);
        // the image centre sits behind the head: place the head (thick end) on the path point
        const cA = centreFor(fireCe.asset, { h: h0, ...o }, ...fireCe.shape.thick, p0), cB = centreFor(fireCe.asset, { h: h0, ...o }, ...fireCe.shape.thick, p1);
        const pl = { cx: cA[0], cy: cA[1], h: h0, ...o };
        const hit = coversFace(fireCe, pl, null).concat(coversFace(fireCe, { ...pl, cx: cB[0], cy: cB[1] }, null));
        if (hit.length) report.notes.push(`${cut.id}: cầu lửa chạm mặt ${[...new Set(hit.map(fc => fc.c.id))].join(',')}: đặt sau nhân vật`);
        const z = hit.length ? Math.min(...hit.map(fc => fc.c.z)) - 1 : topZ + 2;
        fxLayers.push({ L: [fireCe.id, r1(cA[0]), r1(cA[1]), r1(h0), r1(o.rot), z, o.flip, 1, { x: r1(cB[0]), y: r1(cB[1]), h: r1(h0), r: r1(o.rot), o: 1 }] });
        fireMid = lerpP(cA, cB, 0.5); fireBox = layerBox(fireCe.asset, pl);
        void inP;
      }
    }
    // counter stream from the counter emitter's mouth to the meeting point (asset when the source has one)
    const studioFx = [];
    if (counterOn) {
      const emc = chars.find(c => c.o.key === counterEm?.key);
      if (!emc) report.unsolved.push({ cut: cut.id, why: `không có ${counterChar} trên hình để phát ${counterW.event.object?.element}` });
      else {
        const M = mouthAt(emc.ce, emc.pl0), fH = faceH(emc.ce, emc.pl0.h);
        const meet = fireAt(P, tc), fw = P.fw;
        const ball = pickFx(cat, allowedIds, counterW.event.object?.element, 'ball'), strip = pickFx(cat, allowedIds, counterW.event.object?.element, 'strip');
        const hb = Math.min(0.8 * P.fh, 3.6 * fH), rB = ball ? 0.5 * hb * ball.asset.width / ball.asset.height : 0.6 * fH;
        let head0 = [M[0] - s * (0.5 * fH + rB), M[1]];
        if (ball) for (let k = 0; k < 12 && maskCover(ball.asset, masks.get(ball.id), { cx: head0[0], cy: head0[1], h: hb, rot: 0, flip: 0 }, faceBox(emc.ce, emc.pl0)) > 0.05; k++) head0 = [head0[0] - s * 0.15 * fH, head0[1]];
        const headM = [meet[0] + s * 0.75 * rB, meet[1]];
        const span = Math.hypot(P.B[0] - P.A[0], P.B[1] - P.A[1]);
        const Wt = t => t <= tc ? lerpP(head0, headM, clamp((t - counterW.from) / Math.max(1, tc - counterW.from), 0, 1)) : [headM[0] - s * (U(t) - U(tc)) * span, headM[1]];
        // a strip asset whose long side stays vertical after the 90° turn of its name cannot form a horizontal stream
        // without covering the emitter's face: it is not used for an emission from the mouth
        if (strip) report.notes.push(`${cut.id}: asset ${strip.id} (dải dọc) không dùng cho dòng phát từ miệng: xoay 90° vẫn là khối dọc che mặt người phát`);
        if (ball) {
          const a = Wt(cut.from), b = Wt(cut.to - 1);
          fxLayers.push({ L: [ball.id, r1(a[0]), r1(a[1]), r1(hb), 0, topZ + 3, 0, 1, { x: r1(b[0]), y: r1(b[1]), h: r1(hb), r: 0, o: 1 }] });
        } else report.notes.push(`${cut.id}: nguồn không có asset ${counterW.event.object?.element}: dòng chỉ diễn đạt bằng hiệu ứng Studio (chuỗi aura cyan + vệt chém) neo ở miệng`);
        // Studio stream: a chain of glows from the mouth to the head, refreshed every 12 frames
        const t0 = Math.max(cut.from, counterW.from), t1 = Math.min(cut.to, counterW.to);
        // Studio stream: cyan aura puffs centred on the stream line; each appears when the head passes it and stays, so the
        // stream grows from the mouth to the head (the capture path does not draw portalGlow, seen in round 2)
        const dTot = Math.hypot(headM[0] - head0[0], headM[1] - head0[1]), nG = clamp(Math.round(dTot / (0.8 * fH)), 3, 12), hA = 1.6 * fH;
        for (let k = 0; k <= nG; k++) {
          const q = lerpP(head0, headM, k / nG), tk = counterW.from + (tc - counterW.from) * k / nG;
          if (tk >= t1) continue;
          studioFx.push({ kind: 'aura', preset: 'cyan', x: r1(q[0]), y: r1(q[1] + 0.55 * hA - 32), height: r1(hA), intensity: 0.9, from: Math.round(Math.max(t0, tk)), to: Math.round(t1) });
        }
        if (counterW.from >= cut.from && counterW.from < cut.to) {
          const d = [headM[0] - M[0], headM[1] - M[1]], L = Math.hypot(...d) || 1, u = [d[0] / L, d[1] / L];
          studioFx.push({ kind: 'slashWave', style: 'diagonal-slash', color: 'cyan', x: r1(M[0] + 1100 * u[0]), y: r1(M[1] + 1100 * u[1]), angle: r1(deg(Math.atan2(u[1], u[0]))), from: Math.round(counterW.from), to: Math.min(cut.to, Math.round(counterW.from) + 16) });
        }
      }
    }
    // steam after the collision: grows from the meeting point, stays inside the frame
    const steam = pickFx(cat, allowedIds, story.burst?.object?.element ?? 'steam', 'burst');
    const steamCuts = cuts.map((c, i) => i).filter(i => cuts[i].from >= Math.max(tc, story.tBurst) || windowInCut({ from: story.tBurst, to: Infinity }, cuts[i]));
    if (steam && steamCuts.includes(ci)) {
      const hF = Math.min(1060, W * steam.asset.height / steam.asset.width - 4), cyF = H - 0.5 * hF + 50;
      const first = ci === steamCuts[0];
      const meet = fireAt(P, tc);
      const a = first ? [clamp(meet[0], 0.3 * W, 0.7 * W), meet[1] + 0.1 * hF] : [W / 2, cyF], h0 = first ? 0.75 * hF : hF;
      fxLayers.push({ L: [steam.id, r1(a[0]), r1(a[1]), r1(h0), 0, topZ + 6, 0, 1, ...(first ? [{ x: W / 2, y: r1(cyF), h: r1(hF), r: 0, o: 1 }] : [])] });
    }
    // ---- Studio overlay FX: keep ambient, retime post-collision FX, regenerate chakra/stream FX from events ----------
    const post = fx => (fx.kind === 'slashWave' && /shockwave|burst-ring/.test(fx.style ?? '')) || (fx.kind === 'particles' && /smoke|mist|steam|fog/.test(fx.preset ?? '')) || fx.kind === 'foreground' || (fx.kind === 'flash' && (fx.color ?? 'white') === 'white') || fx.kind === 'impact';
    const waterish = fx => (fx.kind === 'aura' && fx.preset === 'cyan') || fx.kind === 'portalGlow' || (fx.kind === 'slashWave' && fx.color === 'cyan' && !/shockwave|burst-ring/.test(fx.style ?? ''));
    const kept = [];
    for (const fx0 of cut.fx ?? []) {
      const fx = { ...fx0 };
      if (waterish(fx)) continue;
      if (post(fx)) {
        if (cut.to <= tc) { deferred.push(fx); continue; }
        const f0 = Math.max(fx.from ?? cut.from, cut.from), nf = Math.max(f0, Math.round(tc));
        if (fx.to != null && fx.to <= nf) fx.to = Math.min(cut.to, nf + (fx.to - f0));
        fx.from = nf;
      }
      if (fx.kind === 'aura' && fireMid && /rage|power|fire/.test(fx.preset ?? '')) { fx.x = r1(fireMid[0]); fx.y = r1(fireBox[3] - 0.05 * (fireBox[3] - fireBox[1])); fx.height = r1(1.1 * P.fh); }
      kept.push(fx);
    }
    if (tc >= cut.from && tc < cut.to) {                                       // collision cut
      const meet = fireAt(P, tc), T = Math.round(tc);
      const has = (k, p) => kept.some(x => x.kind === k && (!p || p(x)));
      for (const fx of deferred.splice(0)) if (!has(fx.kind, x => (x.preset ?? x.style ?? x.color) === (fx.preset ?? fx.style ?? fx.color))) kept.push({ ...fx, from: T, to: fx.to != null && fx.from != null ? Math.min(cut.to, T + Math.max(6, fx.to - fx.from)) : cut.to });
      if (!has('flash', x => (x.color ?? 'white') === 'white')) kept.push({ kind: 'flash', color: 'white', from: T, to: Math.min(cut.to, T + 10) });
      if (!has('slashWave', x => /shockwave/.test(x.style ?? ''))) kept.push({ kind: 'slashWave', style: 'shockwave', color: 'cyan', x: r1(meet[0]), y: r1(meet[1]), angle: 0, from: T, to: cut.to });
      else for (const x of kept) if (x.kind === 'slashWave' && /shockwave/.test(x.style ?? '')) { x.x = r1(meet[0]); x.y = r1(meet[1]); }
      if (!has('impact')) kept.push({ kind: 'impact', x: r1(meet[0]), y: r1(meet[1]), color: 'white', from: T, to: Math.min(cut.to, T + 16) });
      if (!has('particles', x => /smoke/.test(x.preset ?? ''))) kept.push({ kind: 'particles', preset: 'smoke', opacity: 0.9, from: Math.min(cut.to - 1, T + 4), to: cut.to });
    }
    if (story.burst && cut.from >= tc) {
      if (!kept.some(x => x.kind === 'particles' && /smoke/.test(x.preset ?? ''))) kept.push({ kind: 'particles', preset: 'smoke', opacity: 1 });
      if (!kept.some(x => x.kind === 'foreground')) kept.push({ kind: 'foreground', preset: 'mist-low' });
    }
    // chakra aura of the counter actor, below the face
    const chak = events.find(e => e.verb === 'chakra');
    if (chak && overlap(chak.t, tc, cut.from, cut.to) > 0) {
      const ints = (cut.fx ?? []).filter(x => x.kind === 'aura' && x.preset === 'cyan').map(x => x.intensity ?? 0.8);
      for (const c of chars.filter(c => c.id === chak.actor?.char)) {
        const fb = faceBox(c.ce, c.pl0), y = Math.min(H + 20, c.pl0.cy + 0.5 * c.pl0.h), hA = clamp((y + 32 - fb[3]) / 1.1, 0.2 * c.pl0.h, 0.75 * c.pl0.h);
        kept.push({ kind: 'aura', preset: 'cyan', x: r1(c.pl0.cx), y: r1(y), height: r1(hA), intensity: ints.length ? Math.max(...ints) : 0.85, from: Math.max(cut.from, Math.round(chak.t)) });
      }
    }
    const fx = [...kept, ...studioFx].map(x => { const y = { ...x }; if (y.from != null && y.from <= cut.from) delete y.from; if (y.to != null && y.to >= cut.to) delete y.to; return y; });
    for (const x of fxLayers) layers.push(x.L);
    for (const l of passFx) layers.push(l);
    const out = { id: cut.id, from: cut.from, to: cut.to, intent: `[agent-a] ${describe(cut, chars, { jetOn, projOn, counterOn, steam: steam && steamCuts.includes(ci) })}`, layers, fx };
    outCuts.push(out);
  });
  if (deferred.length) report.notes.push(`${deferred.length} hiệu ứng hậu va chạm không có cut va chạm để dời tới`);
  return { take: { review: `Agent A (identity + event relations) from input review: ${String(input.review ?? '').slice(0, 120)}`, cuts: outCuts }, report };
}

function describe(cut, chars, on) {
  const who = chars.map(c => `${c.id}(${c.ce.id})`).join(', ');
  const acts = [on.jetOn && 'phun lửa từ miệng', on.projOn && 'cầu lửa bay', on.counterOn && 'nước từ miệng', on.steam && 'hơi nước'].filter(Boolean).join(', ');
  return `${who || 'không nhân vật'}${acts ? `; ${acts}` : ''}`;
}
