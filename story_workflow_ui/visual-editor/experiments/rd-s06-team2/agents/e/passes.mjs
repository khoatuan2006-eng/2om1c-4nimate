// Agent E — the plan's passes, executed as Studio operations (path B). Order: identity, emission, travel, fx timing.
import * as S from './studio.mjs';
import * as X from './execute.mjs';
import { faceCoverage } from '../../../s06-evaluation/geometry.mjs';

const DEG = Math.PI / 180;
const unit = v => { const l = Math.hypot(v[0], v[1]); return l > 1e-9 ? [v[0] / l, v[1] / l] : [1, 0]; };
const charOf = (ctx, l) => ctx.plan.cast[l[0]];
const propOf = (ctx, l) => ctx.plan.props[l[0]];

/** Asset for identity `who` that best fits the look the plan asks for in this cut (tags from the translation file). */
export function pickAsset(ctx, who, look, prefer = null) {
  const cands = Object.values(ctx.plan.cast).filter(c => c.who === who);
  const score = c => (look.face ?? []).filter(t => c.faceTags.includes(t)).length * 2 + (look.pose ?? []).filter(t => c.poseTags.includes(t)).length
    + (prefer && c.pose === prefer.pose ? 0.5 : 0) + (prefer && c.face === prefer.face ? 0.25 : 0);
  return cands.sort((a, b) => score(b) - score(a) || a.id - b.id)[0] ?? null;
}
function lookFor(ctx, pc, who) {
  const L = ctx.lexicon.PHASE_LOOK;
  if (pc.emit.some(e => e.who === who)) return L.emit;
  if (pc.required[who] && pc.look.face) return { face: [pc.look.face], pose: pc.look.face === 'shout' ? L.prepare.pose : L.idle.pose };
  if (pc.required[who] && pc.dominant === 'prepare') return L.prepare;
  return L.idle;
}
/** Expected screen side (+1 right, -1 left, 0 unknown) of identity `who`: where projectiles aimed at it travel. */
function expectedSide(ctx, take, who) {
  let sum = 0;
  take.cuts.forEach((cut, i) => {
    const pc = ctx.plan.cuts[i];
    if (pc.target?.kind !== 'character' || pc.target.who !== who) return;
    for (const l of cut.layers) if (propOf(ctx, l)?.shape === 'ball' && l[8]) sum += Math.sign((l[8].x ?? l[1]) - l[1]);
  });
  for (const cut of take.cuts) for (const l of cut.layers) if (charOf(ctx, l)?.who === who) sum += Math.sign(l[1] - 960) * 2;
  return Math.sign(sum);
}

/** Identity: every identity the plan requires in a cut is on screen; a surplus figure is recast along its track. */
export function identityPass(ctx, take) {
  const log = ctx.log;
  for (let i = 0; i < take.cuts.length; i++) {
    const pc = ctx.plan.cuts[i], cut = take.cuts[i];
    const count = who => cut.layers.filter(l => charOf(ctx, l)?.who === who).length;
    for (const [who, need] of Object.entries(pc.required)) {
      if (count(who) >= need) continue;
      const emitters = new Set(pc.emit.map(e => e.who));
      const surplus = cut.layers.map((l, j) => ({ l, j, c: charOf(ctx, l) })).filter(x => x.c && x.c.who !== who && count(x.c.who) > (pc.required[x.c.who] ?? 0) && !(emitters.has(x.c.who) && count(x.c.who) <= (pc.emit.find(e => e.who === x.c.who)?.count ?? 0)));
      if (!surplus.length) { log.push(`${cut.id}: cần ${need}× ${who} nhưng không có người thừa để đổi (không thêm layer)`); ctx.unsolved.add(cut.id); continue; }
      const side = expectedSide(ctx, take, who);
      const pick = side ? surplus.sort((a, b) => side * (b.l[1] - a.l[1]) || a.j - b.j)[0]
        : surplus.sort((a, b) => Math.abs(b.l[1] - 960) - Math.abs(a.l[1] - 960) || a.j - b.j)[0];
      // the track: same identity, same facing, near the same x in contiguous cuts, while that identity is in surplus there
      const track = [{ i, j: pick.j }];
      for (const dirn of [-1, 1]) {
        let prev = pick.l, k = i + dirn;
        while (k >= 0 && k < take.cuts.length) {
          const ck = take.cuts[k], pk = ctx.plan.cuts[k];
          const cnt = w => ck.layers.filter(l => charOf(ctx, l)?.who === w).length;
          if (cnt(who) >= Math.max(1, pk.required[who] ?? 0)) break;
          const nxt = ck.layers.map((l, j) => ({ l, j })).find(({ l }) => charOf(ctx, l)?.who === pick.c.who && (l[6] ? 1 : 0) === (prev[6] ? 1 : 0) && Math.abs(l[1] - prev[1]) < 320);
          if (!nxt || cnt(pick.c.who) <= (pk.required[pick.c.who] ?? 0)) break;
          track.push({ i: k, j: nxt.j }); prev = nxt.l; k += dirn;
        }
      }
      for (const t of track.sort((a, b) => a.i - b.i)) {
        const tc = take.cuts[t.i], old = charOf(ctx, tc.layers[t.j]);
        const a = pickAsset(ctx, who, lookFor(ctx, ctx.plan.cuts[t.i], who), old);
        if (!a) { log.push(`${tc.id}: không có asset cho ${who}`); continue; }
        take = X.studioEdit(ctx, take, t.i, t.j, lid => [{ op: 'replace-asset', layerId: lid, asset: 'recast' }], { recast: S.selectionOf(ctx.assets, a.id) });
        log.push(`${tc.id}: layer ${t.j} ${old.who}(${old.id}) → ${who}(${a.id} ${a.pose}+${a.face}) [replace-asset; vết từ ${cut.id}, lý do: cần ${who}]`);
        ctx.changed.add(tc.id);
      }
    }
  }
  return take;
}

/** Direction the emission should take, as a function of (mouth, elements) at a frame. */
function wantDir(ctx, take, i, pc0, emitterWho, pj, emTarget) {
  const cut = take.cuts[i], pc = emTarget ? { ...pc0, target: emTarget } : pc0;
  return (mouth, els) => {
    const mine = els.filter(e => e.cutId === cut.id);
    if (pc.target?.kind === 'projectile') {
      const t = mine.find(e => e.role === 'projectile' && e.element === pc.target.element && e.index !== pj);
      if (t) return unit([t.center[0] - mouth[0], t.center[1] - mouth[1]]);
    }
    if (pc.target?.kind === 'character' && pc.target.who !== emitterWho) {
      const t = mine.find(e => e.role === 'character' && charOf(ctx, cut.layers[e.index])?.who === pc.target.who && e.face);
      if (t) { const fc = t.faceCorners.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]); return unit([fc[0] - mouth[0], fc[1] - mouth[1]]); }
    }
    const others = mine.filter(e => e.role === 'character' && e.face && charOf(ctx, cut.layers[e.index])?.who !== emitterWho);
    if (others.length) {
      const c = others.map(e => e.faceCorners.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0])).reduce((s, p) => [s[0] + p[0] / others.length, s[1] + p[1] / others.length], [0, 0]);
      // aim at the chest height of the others rather than their face
      return unit([c[0] - mouth[0], c[1] + 0.15 * others[0].screenH - mouth[1]]);
    }
    const P = cut.layers[pj], fl = ctx.flows.get(P[0]);
    return X.dirToScreenPub(X.stateOf(P), fl.dir);
  };
}

/** Emission: each emitted element starts at its emitter's mouth and flows toward the plan's target. */
export function emissionPass(ctx, take, { declared = false } = {}) {
  const log = ctx.log;
  for (let i = 0; i < take.cuts.length; i++) {
    const pc = ctx.plan.cuts[i];
    for (const em of pc.emit) {
      const cut = take.cuts[i];
      const emitters = cut.layers.map((l, j) => ({ l, j })).filter(x => charOf(ctx, x.l)?.who === em.who);
      const projs = cut.layers.map((l, j) => ({ l, j, p: propOf(ctx, l) })).filter(x => x.p?.element === em.element && x.p.shape !== 'ball' && x.p.shape !== 'sea' && x.p.shape !== 'shield');
      if (em.continued && (!emitters.length || !projs.length)) continue;
      if (!emitters.length || !projs.length) { log.push(`${cut.id}: phát ${em.element} từ ${em.who}: ${!emitters.length ? 'không có người phát' : 'không có asset ' + em.element + ' dạng luồng (được phép) trong cut'}`); ctx.unsolved.add(cut.id); continue; }
      // pair projectiles with emitters (min total start distance; all permutations, n <= 3)
      const n = Math.min(em.count, emitters.length, projs.length);
      const els0 = X.readFrame(ctx, take, cut.from).filter(e => e.cutId === cut.id);
      const mouthOf = j => els0.find(e => e.index === j)?.mouth ?? [emitters[0].l[1], emitters[0].l[2]];
      const centreOf = j => els0.find(e => e.index === j)?.center ?? [0, 0];
      let best = null;
      const perm = (arr, k) => k === 0 ? [[]] : arr.flatMap((x, idx) => perm([...arr.slice(0, idx), ...arr.slice(idx + 1)], k - 1).map(r => [x, ...r]));
      for (const es of perm(emitters, n)) for (const ps of perm(projs, n)) {
        const cost = es.reduce((s, e, k) => s + Math.hypot(...[0, 1].map(q => mouthOf(e.j)[q] - centreOf(ps[k].j)[q])), 0);
        if (!best || cost < best.cost) best = { cost, pairs: es.map((e, k) => ({ e, p: ps[k] })) };
      }
      for (const { e, p } of best.pairs) take = aimOne(ctx, take, i, p.j, e.j, wantDir(ctx, take, i, pc, em.who, p.j, em.target), declared);
    }
  }
  return take;
}

function aimOne(ctx, take, i, pj, cj, dirFn, declared) {
  const cut = take.cuts[i], log = ctx.log, P = cut.layers[pj], asset = ctx.assets[P[0]];
  // round 1: a stream with no motion in a cut where the emission goes on gets a small extension along its flow (tail kept
  // at the mouth) so the direction of the flow reads; never a shrink
  const grow = !P[8] && ctx.plan.cuts[i].emit.some(e => e.continued) ? 1.15 : 1;
  const keyed = Boolean(P[8] || cut.layers[cj][8] || grow > 1);
  const frames = keyed ? [cut.from, cut.to - 1] : [cut.from];
  const check = t => frames.map(f => X.emissionCheck(ctx, t, i, pj, cj, dirFn, f));
  const worst = cs => cs.reduce((m, c) => (X.emissionBad(c) > X.emissionBad(m) || (X.emissionBad(c) === X.emissionBad(m) && (c?.tail ?? 99) > (m?.tail ?? 99)) ? c : m), cs[0]);
  const before = check(take);
  const cost = cs => cs.reduce((s, c) => s + X.emissionCostOf(c), 0);
  if (!declared && grow === 1 && before.every(c => c && !X.emissionBad(c))) { log.push(`${cut.id}: luồng layer ${pj} từ layer ${cj} đã đạt (khoảng cách ${before.map(c => c.tail.toFixed(2)).join('/')} mặt) — không sửa`); return take; }
  const flow0 = ctx.flows.get(P[0]);
  const flow = declared ? ctx.declaredFlows.get(P[0]) : flow0;
  const els = Object.fromEntries(frames.map(f => [f, declared ? null : X.readFrame(ctx, take, f)]));
  const mouthAt = f => {
    if (declared) { const C = cut.layers[cj]; return X.declaredMouthOf(ctx.assets[C[0]], X.stateOf(C, f === cut.to - 1)); }
    return els[f].find(e => e.cutId === cut.id && e.index === cj).mouth;
  };
  const offsets = declared ? [0] : [0, -8, 8, -15, 15, -22, 22];
  let bestT = null, bestC = null;
  for (const off of offsets) {
    const states = frames.map(f => {
      const m = mouthAt(f), w = dirFn(m, declared ? X.readFrame(ctx, take, f) : els[f]);
      const d = [w[0] * Math.cos(off * DEG) - w[1] * Math.sin(off * DEG), w[0] * Math.sin(off * DEG) + w[1] * Math.cos(off * DEG)];
      const h = X.stateOf(P, f === cut.to - 1).h * (f === cut.to - 1 && f !== cut.from ? grow : 1);
      return X.aimState(asset, flow, h, m, d, X.stateOf(P, f === cut.to - 1));
    });
    let cand;
    try { cand = X.setTuple(ctx, take, i, pj, states[0], keyed ? (states[1] ?? states[0]) : null); }
    catch (err) { log.push(`${cut.id}: Studio từ chối: ${err.message}`); continue; }
    if (declared) { bestT = cand; break; }
    const cs = check(cand);
    if (!bestC || cost(cs) < cost(bestC)) { bestT = cand; bestC = cs; }
    if (cs.every(c => c && !X.emissionBad(c))) break;
  }
  if (!bestT) return take;
  if (!declared && cost(bestC) >= cost(before)) { ctx.rollbacks.push(`${cut.id}/L${pj}`); log.push(`${cut.id}: rollback luồng layer ${pj} (không tốt hơn: ${cost(before).toFixed(1)} → ${cost(bestC).toFixed(1)})`); return take; }
  const w = declared ? null : worst(bestC);
  log.push(`${cut.id}: luồng layer ${pj} → miệng layer ${cj}${declared ? ' (neo khai báo head, không kiểm)' : `: khoảng cách ${worst(before)?.tail?.toFixed(2)} → ${w.tail.toFixed(2)} mặt, che mặt khác ${w.other.toFixed(2)}, lệch hướng ${(w.heading / DEG).toFixed(0)}°`}`);
  ctx.changed.add(cut.id);
  return bestT;
}

/** Travel: a ball flies toward the plan's target with its bright head first (rotation from the alpha-mask axis). */
export function travelPass(ctx, take, { declared = false } = {}) {
  const log = ctx.log;
  for (let i = 0; i < take.cuts.length; i++) {
    const pc = ctx.plan.cuts[i], cut = take.cuts[i];
    if (pc.target?.kind !== 'character' && !(pc.target?.who)) continue;
    const who = pc.target.who;
    for (const [pj, P] of cut.layers.entries()) {
      const pp = propOf(ctx, P); if (pp?.shape !== 'ball') continue;
      const asset = ctx.assets[P[0]], flow = ctx.flows.get(P[0]);
      if (flow.ambiguous) continue;
      const els = X.readFrame(ctx, take, cut.from).filter(e => e.cutId === cut.id);
      const T = els.find(e => e.role === 'character' && charOf(ctx, cut.layers[e.index])?.who === who && e.face);
      const st = X.stateOf(P), en = P[8] ? X.stateOf(P, true) : null;
      const tgt = T ? T.faceCorners.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]) : [expectedSideX(ctx, take, who), st.cy];
      const want = unit([tgt[0] - st.cx, tgt[1] - st.cy]);
      const front = X.dirToScreenPub(st, flow.dir);
      const motion = en ? [en.cx - st.cx, en.cy - st.cy] : [0, 0], mlen = Math.hypot(...motion);
      const headingErr = Math.acos(Math.max(-1, Math.min(1, front[0] * want[0] + front[1] * want[1])));
      const away = mlen > 5 && motion[0] * want[0] + motion[1] * want[1] < 0;
      if (ctx.debug) ctx.log.push(`dbg ${cut.id} L${pj} want ${want.map(v=>v.toFixed(2))} front ${front.map(v=>v.toFixed(2))} err ${(headingErr/DEG).toFixed(0)} away ${away} mlen ${mlen.toFixed(0)} T ${!!T}`);
      if (!declared && headingErr <= X.LIMITS.heading && !away && mlen > 5) continue;
      // rotation so that the front points along `want`, keeping flip
      const nd = [flow.dir[0] * (st.flip ? -1 : 1), flow.dir[1]];
      let r = (Math.atan2(want[1], want[0]) - Math.atan2(nd[1], nd[0])) / DEG; r = Math.round((((r + 540) % 360) - 180) * 10) / 10;
      const dist = Math.hypot(tgt[0] - st.cx, tgt[1] - st.cy);
      let len = mlen > 5 ? mlen : Math.min(0.15 * dist, 140);
      let cand = null, shift = 0;
      // shorter flight first, then start further back along the flight line, until the ball stays off the target's face
      const tries = [[len, 0], [len / 2, 0], [len / 4, 0], [len / 2, 60], [len / 2, 120], [len / 2, 180], [len / 2, 240]];
      for (const [L1, back] of tries) {
        const sx = Math.round(st.cx - want[0] * back), sy = Math.round(st.cy - want[1] * back);
        const s1 = { ...st, cx: sx, cy: sy, rot: r }, e1 = { ...(en ?? st), rot: r, cx: Math.round(sx + want[0] * L1), cy: Math.round(sy + want[1] * L1) };
        try { cand = X.setTuple(ctx, take, i, pj, s1, e1); } catch (err) { log.push(`${cut.id}: Studio từ chối: ${err.message}`); cand = null; break; }
        len = L1; shift = back;
        if (declared || !T) break;
        const ok = [cut.from, cut.to - 1].every(f => { const ee = X.readFrame(ctx, cand, f).filter(e => e.cutId === cut.id); return faceCoverage(ee.find(e => e.index === T.index), ee.find(e => e.index === pj), ctx.masks.get(P[0])) <= X.LIMITS.otherFace; });
        if (ok) break;
        cand = null;
      }
      if (!cand) { ctx.rollbacks.push(`${cut.id}/L${pj}`); log.push(`${cut.id}: rollback cầu ${pj}: mọi phương án che mặt ${who}`); }
      if (!cand) continue;
      take = cand; ctx.changed.add(cut.id);
      log.push(`${cut.id}: cầu ${pj} hướng về ${who}${T ? '' : ' (ngoài khung, theo phía dự kiến)'}: lệch ${(headingErr / DEG).toFixed(0)}° → 0°, ${away ? 'đảo chiều bay' : mlen > 5 ? 'giữ quãng bay' : 'thêm quãng bay'} ${Math.round(len)} px${shift ? ', lùi điểm đầu ' + shift + ' px' : ''}`);
    }
  }
  return take;
}
function expectedSideX(ctx, take, who) { const s = expectedSide(ctx, take, who); return s > 0 ? 1920 : s < 0 ? 0 : 960; }

/**
 * FX timing: collision (shockwave) and steam/smoke Studio effects placed in a cut that ends before the narrated contact
 * are moved to the first cut of the contact window. There is NO Studio authoring operation for scene effects, so this is
 * a declared direct edit of scene.effects (logged as op 'fx-move').
 */
export function fxTimingPass(ctx, take) {
  const kindOf = fx => fx.kind === 'slashWave' && fx.style === 'shockwave' ? 'collision' : (fx.kind === 'particles' && /smoke|steam|mist/.test(fx.preset ?? '')) || (fx.kind === 'foreground' && /mist|smoke|fog/.test(fx.preset ?? '')) ? 'steam' : null;
  const out = structuredClone(take);
  for (let i = 0; i < out.cuts.length; i++) {
    const cut = out.cuts[i], pc = ctx.plan.cuts[i];
    const keep = [];
    for (const fx of cut.fx ?? []) {
      const k = kindOf(fx), limit = k === 'collision' ? pc.contactFrom : k === 'steam' ? pc.steamFrom : -Infinity;
      if (k && cut.to <= limit && Number.isFinite(limit)) {
        const dest = out.cuts.find(c => c.from >= limit);
        if (dest) { const { from, to, ...rest } = fx; dest.fx = [...(dest.fx ?? []), rest]; ctx.log.push(`${cut.id}: fx-move ${fx.kind}/${fx.style ?? fx.preset} → ${dest.id} (lời dẫn: va chạm/hơi nước từ frame ${limit}; không có thao tác Studio cho scene.effects)`); ctx.commandLog.push({ cutId: cut.id, commands: [{ op: 'fx-move', to: dest.id, fx: rest, studioOp: null }] }); ctx.changed.add(cut.id); ctx.changed.add(dest.id); continue; }
      }
      keep.push(fx);
    }
    cut.fx = keep;
  }
  return out;
}
