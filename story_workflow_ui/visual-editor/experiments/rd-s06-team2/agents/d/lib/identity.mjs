// Identity reconciliation (same in the main run and the ablation): a character "slot" is the same on-screen instance
// across consecutive cuts (same flip, near x, similar size, opaque). When the narration needs character W in a cut and
// W is missing there, the slot that holds W elsewhere (or, failing that, a free instance nearest W's usual side) is
// switched to W for its whole run, with the W asset whose pose words best match the replaced asset. No names, cut ids or
// coordinates are hardcoded: identities come from geometry.classify() over the asset table.
import { classify } from '../../../../s06-evaluation/geometry.mjs';

export const SLOT = Object.freeze({ dx: 300, dh: 0.35, linkOpacity: 0.5, presentOpacity: 0.15 });

export function instances(take, assets) {
  return take.cuts.map((c, ci) => (c.layers ?? []).map((l, j) => ({ l, j, ci }))
    .filter(x => classify(assets[x.l[0]]).role === 'character')
    .map(({ l, j, ci }) => ({ ci, j, aid: Number(l[0]), who: classify(assets[l[0]]).who, cx: l[1], cy: l[2], h: l[3], flip: l[6] ? 1 : 0, op: l[7] ?? 1 })));
}

/** Chains of linked instances across consecutive cuts: [[inst, ...], ...]. */
export function slots(inst) {
  const next = new Map(), prev = new Set();
  for (let ci = 0; ci + 1 < inst.length; ci++) {
    const pairs = [];
    for (const a of inst[ci]) for (const b of inst[ci + 1]) {
      if (a.op < SLOT.linkOpacity || b.op < SLOT.linkOpacity || a.flip !== b.flip) continue;
      const dx = Math.abs(a.cx - b.cx), dh = Math.abs(b.h / a.h - 1);
      if (dx <= SLOT.dx && dh <= SLOT.dh) pairs.push([dx + 300 * dh, a, b]);
    }
    pairs.sort((p, q) => p[0] - q[0]);
    const usedA = new Set(), usedB = new Set();
    for (const [, a, b] of pairs) if (!usedA.has(a) && !usedB.has(b)) { usedA.add(a); usedB.add(b); next.set(a, b); prev.add(b); }
  }
  const out = [];
  for (const row of inst) for (const a of row) if (!prev.has(a)) { const ch = [a]; let x = a; while (next.has(x)) { x = next.get(x); ch.push(x); } out.push(ch); }
  return out;
}

const poseTokens = a => { const seg = String(a?.name ?? '').split('·').map(s => s.trim()); return new Set((seg.at(-1) ?? '').split('+').map(s => s.trim()).filter(Boolean)); };
const jaccard = (A, B) => { const i = [...A].filter(x => B.has(x)).length; return i / Math.max(1, new Set([...A, ...B]).size); };

/** Best asset of identity W to replace asset `fromId` (pose words), preferring one already used for W nearby. */
export function pickAsset(W, fromId, assets, allowedIds, usedNear = []) {
  const cands = allowedIds.filter(id => classify(assets[id]).role === 'character' && classify(assets[id]).who === W);
  if (!cands.length) return null;
  const P = poseTokens(assets[fromId]);
  return cands.map(id => ({ id, s: jaccard(P, poseTokens(assets[id])) + (usedNear.includes(id) ? 0.01 : 0) }))
    .sort((a, b) => b.s - a.s || a.id - b.id)[0].id;
}

/** Count of identity W needed in a cut by the requirements (presence = 1, emitter = count). */
const need = (rc, W) => Math.max(rc.present.includes(W) ? 1 : 0, ...rc.emit.filter(e => e.who === W).map(e => e.count ?? 1));

/**
 * Returns { take, edits: [{cutId, layer, from, to, why}], log, unsolved: [cutId] }.
 */
export function reconcileIdentity(take, req, assets, allowedIds) {
  const out = structuredClone(take), log = [], edits = [], unsolved = [];
  let inst = instances(out, assets);
  const sl = slots(inst);
  const slotOf = new Map(); sl.forEach((ch, k) => ch.forEach(x => slotOf.set(x, k)));
  const visibleWho = (ci, W) => inst[ci].filter(x => x.who === W && x.op >= SLOT.presentOpacity).length;
  for (const [ci, cut] of out.cuts.entries()) {
    const rc = req.cuts[cut.id]; if (!rc) continue;
    for (const W of new Set([...rc.present, ...rc.emit.map(e => e.who)])) {
      if (visibleWho(ci, W) >= Math.min(1, need(rc, W))) continue;
      // free instances: converting them keeps every other requirement of their cut
      const free = x => { const r = req.cuts[out.cuts[x.ci].id]; return x.who !== W && visibleWho(x.ci, x.who) - 1 >= need(r, x.who); };
      let chosen = inst[ci].filter(x => x.op >= SLOT.linkOpacity && free(x) && sl[slotOf.get(x)].some(y => y.who === W));
      let why = 'slot giữ ' + W + ' ở cut khác';
      if (!chosen.length) {
        const xs = inst.flat().filter(x => x.who === W && x.op >= SLOT.linkOpacity).map(x => x.cx);
        const cands = inst[ci].filter(x => x.op >= SLOT.linkOpacity && free(x));
        if (xs.length && cands.length) { const mx = xs.reduce((a, b) => a + b, 0) / xs.length; chosen = [cands.sort((a, b) => Math.abs(a.cx - mx) - Math.abs(b.cx - mx))[0]]; why = `gần vị trí thường của ${W} (x≈${Math.round(mx)})`; }
      }
      if (!chosen.length) { unsolved.push(cut.id); log.push(`${cut.id}: cần ${W} nhưng không có instance nào đổi được`); continue; }
      const x0 = chosen[0], run = sl[slotOf.get(x0)];
      const usedW = run.filter(y => y.who === W).map(y => y.aid);
      for (const x of run) {
        if (x.who === W || !free(x)) continue;
        const nid = pickAsset(W, x.aid, assets, allowedIds, usedW);
        if (nid == null) continue;
        const c = out.cuts[x.ci];
        edits.push({ cutId: c.id, layer: x.j, from: x.aid, to: nid, why });
        log.push(`${c.id} layer ${x.j}: asset ${x.aid} (${x.who}) → ${nid} (${W}); ${why}`);
        c.layers[x.j][0] = nid;
      }
      inst = instances(out, assets);
      // refresh the slot map on the new instance objects (positions unchanged, so slots are the same chains)
      const sl2 = slots(inst); sl.length = 0; sl.push(...sl2); slotOf.clear(); sl.forEach((ch, k) => ch.forEach(y => slotOf.set(y, k)));
    }
  }
  return { take: out, edits, log, unsolved };
}
