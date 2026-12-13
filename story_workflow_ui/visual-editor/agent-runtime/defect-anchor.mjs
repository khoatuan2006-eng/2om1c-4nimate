// Chặng 5 → 4: a reviewer defect is about one cut. Anchor it to that cut of the direction (and to the frame the
// reviewer saw), fix the common classes in code before paying for a repair, and on the next round check each
// defect again on the same cut: fixed, still there, or new.
//
//   cutId "b3.2" = beat b3, cuts[1]; "b3" = a beat without cuts (or its only cut). "b3.2·thoại" is a sub-frame of b3.2.

const RULE_RE = /^[A-GW]\d{1,2}/;
export const ruleCode = ruleId => String(ruleId ?? '').match(RULE_RE)?.[0] ?? String(ruleId ?? '').slice(0, 2);
export const rootCutId = cutId => String(cutId ?? '').split('·')[0].trim();
export const defectKey = d => `${rootCutId(d.cutId)}|${ruleCode(d.ruleId)}`;

/** {ref, cutIndex} for a cut label; cutIndex is null for a beat-level label. */
export function parseCutId(cutId) {
  const id = rootCutId(cutId), m = /^(.+)\.(\d+)$/.exec(id);
  return m ? { ref: m[1], cutIndex: Number(m[2]) - 1 } : { ref: id, cutIndex: null };
}

/** The direction node a cut label names (a cut, or a beat without cuts), or null. */
export function findCut(direction, cutId) {
  const { ref, cutIndex } = parseCutId(cutId);
  const beat = (direction?.beats ?? []).find(b => b.ref === ref || b.id === ref);
  if (!beat) return null;
  const cuts = Array.isArray(beat.cuts) && beat.cuts.length ? beat.cuts : null;
  if (cutIndex === null) return cuts ? (cuts.length === 1 ? { beat, cut: cuts[0], cutIndex: 0 } : null) : { beat, cut: beat, cutIndex: null };
  if (!cuts) return cutIndex === 0 ? { beat, cut: beat, cutIndex: null } : null;
  return cuts[cutIndex] ? { beat, cut: cuts[cutIndex], cutIndex } : null;
}

/** Performers of a cut, both DSL forms: actors:[{who,…}] (L0) and act:{who:{…}} (L1). */
function performers(cut) {
  if (Array.isArray(cut?.actors)) return cut.actors.filter(a => a?.who).map(a => [a.who, a]);
  if (cut?.act && typeof cut.act === 'object') return Object.entries(cut.act).filter(([, a]) => a && typeof a === 'object');
  return [];
}

const speakerOf = (beat, cut) => (typeof cut?.speech === 'object' && cut.speech?.who) || (typeof beat?.speech === 'object' && beat.speech?.who) || null;

/** What the director planned in that cut, compact enough for a repair prompt. */
export function cutSnapshot(beat, cut) {
  const pick = (o, keys) => Object.fromEntries(keys.filter(k => o?.[k] !== undefined).map(k => [k, o[k]]));
  return {
    ...pick(cut, ['shot', 'angle', 'camera', 'focus', 'solo']),
    ...(speakerOf(beat, cut) ? { speaker: speakerOf(beat, cut) } : {}),
    actors: performers(cut).map(([who, a]) => ({ who, ...pick(a, ['at', 'pose', 'face', 'look', 'faceTo', 'motion']) })),
  };
}

/**
 * Adds to each defect: `cutId` normalised to the root cut, `at: {ref, cutIndex}`, `cut` (snapshot of the planned cut),
 * `image` (the board frame of that cut) — or `anchored: false` when the label names no cut of the direction.
 */
export function anchorDefects(defects, { direction, cutImages = [] } = {}) {
  const imageOf = new Map();
  for (const c of cutImages ?? []) if (c?.cutId && c.file && !imageOf.has(c.cutId)) imageOf.set(c.cutId, c.file);
  return (defects ?? []).map(d => {
    const cutId = rootCutId(d.cutId);
    const hit = findCut(direction, cutId);
    if (!hit) return { ...d, cutId, anchored: false };
    const { ref, cutIndex } = parseCutId(cutId);
    return { ...d, cutId, anchored: true, at: { ref, cutIndex: hit.cutIndex ?? (cutIndex ?? null) }, cut: cutSnapshot(hit.beat, hit.cut), ...(imageOf.has(cutId) ? { image: imageOf.get(cutId) } : {}) };
  });
}

/** Next round: every defect sent to a repair is looked at again on the same cut (and rule). */
export function recheckDefects(previous = [], current = []) {
  const now = new Set(current.map(defectKey)), before = new Set(previous.map(defectKey));
  return {
    fixed: previous.filter(d => !now.has(defectKey(d))),
    persisted: previous.filter(d => now.has(defectKey(d))),
    added: current.filter(d => !before.has(defectKey(d))),
  };
}

const FACING_RE = /quay lưng|quay ra ngoài|quay mặt đi|nhìn sai hướng|sai hướng nhìn|không nhìn (về|vào|sang)|nhìn ra ngoài|hướng nhìn|ngoảnh/i;
const JUMP_RE = /nhảy|đổi chỗ|dời chỗ|vị trí khác|không được neo|không neo|trôi|lệch chỗ/i;
const VANISH_RE = /biến mất|lúc hiện lúc ẩn|mất tích|không thấy .* (đâu|nữa)/i;
const MOVES = /step-in|dash|run|slide-in|walk|leap|drop-in/;

/**
 * Common reviewer defect classes fixed in code before any repair call (free, story unchanged):
 *  - C12 facing (someone in a dialogue looks away): drop the fixed `look`, face the speaker (the speaker faces the listener);
 *  - C2 jump (people look moved after a cut): pin everyone in that cut who already stood on the set with at:"keep";
 *  - C1 vanish (someone pops out on the same set): drop `solo` from that cut.
 * Returns { direction, fixed: [{cutId, ruleId, how}], remaining: defects that still need the director }.
 * The input direction is never mutated.
 */
export function fixReviewDefects(direction, defects = []) {
  const next = structuredClone(direction ?? {});
  const fixed = [], remaining = [];
  const seenBefore = cutNode => {
    const seen = new Set();
    for (const b of next.beats ?? []) for (const c of (Array.isArray(b.cuts) && b.cuts.length ? b.cuts : [b])) {
      if (c === cutNode) return seen;
      for (const [who] of performers(c)) seen.add(who);
    }
    return seen;
  };
  for (const d of defects) {
    const hit = findCut(next, d.cutId);
    const code = ruleCode(d.ruleId), text = `${d.observed ?? ''} ${d.fixHint ?? ''}`;
    let how = null;
    if (hit && (code === 'C12' || FACING_RE.test(text))) {
      const people = performers(hit.cut), speaker = speakerOf(hit.beat, hit.cut);
      const changes = [];
      for (const [who, a] of people) {
        if (a.motion && MOVES.test(String(a.motion?.type ?? a.motion))) continue;
        const target = speaker && speaker !== who ? speaker : people.find(([w]) => w !== who)?.[0];
        if (!target || a.faceTo === target) continue;
        if (a.look === undefined && a.faceTo !== undefined) continue;
        delete a.look; a.faceTo = target; changes.push(`${who}→${target}`);
      }
      if (changes.length) how = `faceTo ${changes.join(', ')}`;
    } else if (hit && (code === 'C2' || (code.startsWith('C') && JUMP_RE.test(text))) && Array.isArray(hit.cut.actors)) {
      const before = seenBefore(hit.cut), pinned = [];
      for (const a of hit.cut.actors) {
        if (!a?.who || !before.has(a.who) || a.at === 'keep' || a.at === undefined || a.motion || a.path || a.enter) continue;
        a.at = 'keep'; pinned.push(a.who);
      }
      if (pinned.length) how = `at:"keep" ${pinned.join(', ')}`;
    } else if (hit && (code === 'C1' || VANISH_RE.test(text)) && hit.cut.solo && !hit.cut.location) {
      delete hit.cut.solo; how = 'bỏ solo';
    }
    if (how) fixed.push({ cutId: rootCutId(d.cutId), ruleId: d.ruleId, how });
    else remaining.push(d);
  }
  return { direction: next, fixed, remaining };
}
