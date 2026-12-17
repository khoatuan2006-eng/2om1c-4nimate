// Core component of Agent F: casting reconciliation. For every cut, compare who the narration says is there (mentions,
// stated counts, emitters of the streams on screen) with whose image stands in each place, using the scene ledger's
// stage sides. A wrong image is recast to the right character, keeping the place (cx, cy, h, z, opacity, keyframe).
import { fold } from './lexicon.mjs';
import { countAt, poseTokens } from './ledger.mjs';

const sideOf = x => Math.sign(x - 960) || 1;
const MOUTH_TAGS = /shout|yell|scream|roar|open mouth/;

/** Is the face of this asset mouth-open (can emit)? From name tokens via the repo translations. */
export const mouthOpen = (asset, tr) => poseTokens(asset).some(t => MOUTH_TAGS.test((tr.get(t)?.tags ?? []).join(',')));

/**
 * Pick the pose (asset id) for entity in a cut.
 * ctx: { pool: [ids of entity], assets, tr, clauseText (folded), emits (bool), prevPose, replacedId }
 */
export function choosePose({ pool, assets, tr, clauseText, emits, prevPose, replacedId }) {
  const repTok = new Set(poseTokens(assets[replacedId]));
  let best = null;
  for (const id of pool) {
    const toks = poseTokens(assets[id]);
    let s = 0;
    if (emits && mouthOpen(assets[id], tr)) s += 3;
    for (const t of toks) for (const w of tr.get(t)?.vi ?? []) { const head = w.split(/\s+/)[0]; if (head.length >= 3 && new RegExp(`(?<![a-z])${head}(?![a-z])`).test(clauseText)) { s += 2; break; } }
    if (id === prevPose) s += 1.5;
    s += toks.filter(t => repTok.has(t)).length;
    if (!best || s > best.s || (s === best.s && id < best.id)) best = { id, s };
  }
  return best?.id ?? null;
}

/** Native facing of an asset (+1 right, -1 left) from the semantic registry meta, default right. */
const nativeFacing = (asset, facingMeta) => {
  const pre = String(asset?.name ?? '').split('·').map(s => s.trim());
  for (let i = pre.length; i > 0; i--) { const k = pre.slice(0, i).join(' · '); const m = facingMeta[k]; if (m?.defaultFacing) return m.defaultFacing === 'left' ? -1 : 1; }
  return 1;
};

/**
 * Recast pass over a whole take. Returns { take, edits: [{cutId, index, from, to, rule, why}] }.
 * L: ledger; streamsOf(cut) -> [{element}] stream layers on screen (role projectile/stream) for emitter requirements.
 */
export function recastTake(take, { L, assets, allowedIds, tr, facingMeta, streamsOf, story }) {
  const out = structuredClone(take), edits = [];
  const pools = {};
  for (const id of allowedIds) { const r = L.identity(id); if (r) (pools[r.entity] ??= []).push(id); }
  const prevPose = {};          // entity -> last asset id used
  let prevRecastSlots = [];     // [{x, side, entity}] recast in the previous cut
  for (const cut of out.cuts) {
    const mentionsIn = L.parse.mentions.filter(m => m.frame >= cut.from && m.frame < cut.to);
    const clauseText = fold(story.narration.filter(n => n.from < cut.to && n.to > cut.from).map(n => {
      // the part of the cue text that falls inside this cut (uniform reading speed)
      const a = Math.max(0, Math.floor((cut.from - n.from) / (n.to - n.from) * n.text.length)), b = Math.min(n.text.length, Math.ceil((cut.to - n.from) / (n.to - n.from) * n.text.length));
      return n.text.slice(a, b);
    }).join(' '));
    const emitsHere = new Set();
    for (const s of streamsOf(cut)) if (L.emitter[s.element]) emitsHere.add(L.emitter[s.element].entity);
    for (const e of L.parse.emits) if (e.frame >= cut.from && e.frame < cut.to) emitsHere.add(e.entity);
    const required = new Set([...mentionsIn.map(m => m.entity), ...emitsHere]);
    const actors = () => cut.layers.map((l, index) => ({ l, index, id: L.identity(l[0]) })).filter(a => a.id);
    const recastSlots = [];
    const recast = (a, entity, rule, why) => {
      const pool = pools[entity] ?? []; if (!pool.length) return false;
      const pose = choosePose({ pool, assets, tr, clauseText, emits: emitsHere.has(entity), prevPose: prevPose[entity], replacedId: a.l[0] });
      if (pose == null) return false;
      const l = [...a.l]; while (l.length < 8) l.push([0, 0, 0, 1000, 0, l.length, 0, 1][l.length]);
      const from = l[0]; l[0] = pose;
      // face the other party: away from the own side
      const want = -sideOf(l[1]), nf = nativeFacing(assets[pose], facingMeta);
      l[6] = nf === want ? 0 : 1;
      cut.layers[a.index] = l;
      edits.push({ cutId: cut.id, index: a.index, from, to: pose, rule, why });
      recastSlots.push({ x: l[1], side: sideOf(l[1]), entity });
      return true;
    };
    // (a) a required party with a stage side is missing: recast the image standing on its side that nobody asked for
    for (const R of required) {
      if (!L.side[R] || actors().some(a => a.id.entity === R)) continue;
      const cands = actors().filter(a => sideOf(a.l[1]) === L.side[R] && (!required.has(a.id.entity) || actors().filter(b => b.id.entity === a.id.entity).length > 1) && a.id.entity !== R);
      cands.sort((p, q) => Math.abs(p.l[1] - (L.meanX[R] ?? p.l[1])) - Math.abs(q.l[1] - (L.meanX[R] ?? q.l[1])) || p.index - q.index);
      if (cands[0]) recast(cands[0], R, 'a-missing', `lời dẫn cần ${R} (${[...required].join(',')}) nhưng chỗ của ${R} là ${cands[0].id.entity}`);
    }
    // (b) more copies of a party than the narration states: the surplus copy standing on another party's side
    for (const X of Object.keys(L.side)) {
      const cnt = countAt(L.parse.mentions, X, cut.to);
      if (cnt == null || !Number.isFinite(cnt)) continue;
      const mine = actors().filter(a => a.id.entity === X);
      if (mine.length <= cnt) continue;
      const wrongSide = mine.filter(a => sideOf(a.l[1]) !== L.side[X]).sort((p, q) => Math.abs(q.l[1] - 960) - Math.abs(p.l[1] - 960));
      let extra = mine.length - cnt;
      for (const a of wrongSide) {
        if (extra <= 0) break;
        const Y = Object.keys(L.side).find(k => k !== X && L.side[k] === sideOf(a.l[1]));
        if (Y && recast(a, Y, 'b-surplus', `${mine.length} bản ${X} > ${cnt} theo lời dẫn; bản thừa đứng ở phía ${Y}`)) extra--;
      }
    }
    // (c) continuity of a recast place: same side, near the place recast in the previous cut, image not needed there
    for (const p of prevRecastSlots) {
      if (actors().some(a => a.id.entity === p.entity)) continue;
      const a = actors().filter(a => sideOf(a.l[1]) === p.side && Math.abs(a.l[1] - p.x) < 0.15 * 1920 && a.id.entity !== p.entity
        && (!required.has(a.id.entity) || actors().filter(b => b.id.entity === a.id.entity).length > 1)).sort((u, v) => Math.abs(u.l[1] - p.x) - Math.abs(v.l[1] - p.x))[0];
      if (a) recast(a, p.entity, 'c-continuity', `giữ người đã recast ở cut trước tại x≈${Math.round(p.x)}`);
    }
    for (const a of actors()) prevPose[a.id.entity] = a.l[0];
    prevRecastSlots = recastSlots;
  }
  return { take: out, edits };
}
