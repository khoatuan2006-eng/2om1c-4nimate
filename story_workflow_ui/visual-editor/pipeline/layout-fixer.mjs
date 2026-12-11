// Deterministic layout fixer for the group-C staging rules (STYLE-HANDBOOK C1–C9), applied to a director JSON
// before any LLM repair. Every fix is mechanical and reversible by the caller (keep only if guard findings drop).
//
// Hard invariant: never hide anyone. A fix may move the camera's attention (focus under lockedStage), restore
// a consistent size, or put a table in front, but it never removes an actor, adds `solo`, adds `leave`, or
// introduces opacity/blur/dim/hidden. `assertNeverHides(before, after)` checks this and every result is verified.
//
//   C1  solo cut hides cast already on stage → focus on the speaker(s) + lockedStage (camera-only focus)
//   C3  same actor/prop changes size in one location → restore the first size seen there
//   C3  shot size changes on an unlocked stage → lockedStage: true (camera zooms, background stays)
//   C5  large prop with float/spin motion → motion removed
//   C7  table/counter beside an actor behind it → z = FRONT_PROP_Z (front layer, actor behind)
//   C9  reactionCorner for someone already visible → reactionCorner removed (the actor stays in frame)
// Not fixed (needs a creative choice): C2 shot variety, C4 attach point, C6/C8 (frames only).

export const FRONT_PROP_Z = 500;
const TABLE_RE = /bàn|quầy|table|desk|counter|桌|柜台|台/i;
const HIDING_KEYS = ['opacity', 'blur', 'dim', 'hidden', 'ghost', 'fade', 'alpha'];
const motionType = m => (typeof m === 'string' ? m : m?.type);
const xOf = at => (typeof at === 'number' ? at : Number.NaN);

/** Cuts of a direction in screen order, each with its beat, a guard-style label and its effective location. */
export function directionCuts(direction) {
  const out = [];
  for (const beat of direction?.beats ?? []) {
    const cuts = Array.isArray(beat.cuts) && beat.cuts.length ? beat.cuts : [beat];
    cuts.forEach((cut, i) => {
      const loc = cut.location ?? beat.location ?? direction.location;
      out.push({ beat, cut, label: cuts === beat.cuts ? `beat ${beat.ref}[${i + 1}]` : `beat ${beat.ref}`, loc: typeof loc === 'string' ? loc : loc?.asset ?? JSON.stringify(loc ?? null) });
    });
  }
  return out;
}

const whoOf = cut => (cut.actors ?? []).map(a => a?.who).filter(Boolean);
const leaveOf = cut => [].concat(cut.leave ?? []);

/** Throws if `after` hides anyone `before` showed. */
export function assertNeverHides(before, after) {
  const a = directionCuts(before), b = directionCuts(after);
  if (a.length !== b.length) throw Error('layout-fixer: số cut thay đổi');
  a.forEach((x, i) => {
    const y = b[i];
    const lost = whoOf(x.cut).filter(w => !whoOf(y.cut).includes(w));
    if (lost.length) throw Error(`layout-fixer: ${x.label} làm mất ${lost.join(', ')}`);
    if (!x.cut.solo && y.cut.solo) throw Error(`layout-fixer: ${x.label} thêm solo`);
    if (leaveOf(y.cut).some(w => !leaveOf(x.cut).includes(w))) throw Error(`layout-fixer: ${x.label} thêm leave`);
    for (const actor of y.cut.actors ?? []) {
      const prev = (x.cut.actors ?? []).find(p => p.who === actor.who) ?? {};
      for (const k of HIDING_KEYS) if (actor[k] !== undefined && actor[k] !== prev[k]) throw Error(`layout-fixer: ${x.label} đặt ${k} cho ${actor.who}`);
    }
  });
}

export function fixLayout(direction, { persistStage } = {}) {
  const doc = structuredClone(direction);
  const fixed = [];
  const note = (rule, label, change) => fixed.push({ rule, label, change });
  const persist = persistStage ?? doc.persistStage;
  const onStage = new Map(), actorSize = new Map(), propSize = new Map(), shotsAt = new Map();

  for (const { cut, label, loc } of directionCuts(doc)) {
    if (!onStage.has(loc)) onStage.set(loc, new Set());
    const stage = onStage.get(loc), who = whoOf(cut);

    // C1: a solo that hides people already standing here → keep everyone, focus the camera on this cut's actors
    if (cut.solo && who.length && persist) {
      const hidden = [...stage].filter(w => !who.includes(w));
      if (hidden.length) {
        delete cut.solo;
        if (cut.focus === undefined && cut.focusRack === undefined) cut.focus = who.length === 1 ? who[0] : who;
        doc.lockedStage = true;
        note('C1', label, `bỏ solo (giữ ${hidden.join(', ')} trên sân khấu), focus ${who.join(', ')} bằng máy quay`);
      }
    }
    if (!cut.solo) for (const w of who) stage.add(w);

    // C9: reactionCorner for someone already in the main frame
    if (cut.reactionCorner?.who) {
      const rc = cut.reactionCorner.who;
      if (who.includes(rc) || (persist && !cut.solo && stage.has(rc))) { delete cut.reactionCorner; note('C9', label, `bỏ reactionCorner thừa của ${rc} (đã có trong khung)`); }
    }
    for (const w of leaveOf(cut)) stage.delete(w);

    for (const p of cut.props ?? []) {
      const m = motionType(p.motion);
      // C5: large things stand still
      if ((p.height ?? 0) >= 600 && (m === 'float' || m === 'spin')) { delete p.motion; note('C5', label, `bỏ motion ${m} của đạo cụ lớn "${p.id ?? p.prop}"`); }
      // C7: table beside an actor must be the front layer
      if (!p.attach && TABLE_RE.test(`${p.id ?? ''} ${p.prop ?? ''} ${p.item ?? ''}`) && (p.z ?? 0) < FRONT_PROP_Z && Number.isFinite(xOf(p.at))
        && (cut.actors ?? []).some(a => Number.isFinite(xOf(a.at)) && Math.abs(xOf(a.at) - xOf(p.at)) < 360)) {
        note('C7', label, `"${p.id ?? p.prop}" z ${p.z ?? 0}→${FRONT_PROP_Z}`); p.z = FRONT_PROP_Z;
      }
      // C3: a prop keeps one size in one location (unless the cut uses a special angle)
      if (!cut.angle && p.id && p.height !== undefined) {
        const k = `${loc}|${p.id}`, seen = propSize.get(k);
        if (seen === undefined) propSize.set(k, p.height);
        else if (Math.abs(seen - p.height) / seen > 0.08) { note('C3', label, `"${p.id}" cỡ ${p.height}→${seen} như lần đầu trong bối cảnh`); p.height = seen; }
      }
    }

    if (!cut.solo) {
      // C3: an actor keeps one size/depth in one location
      for (const a of cut.actors ?? []) {
        if (!a?.who) continue;
        const k = `${loc}|${a.who}`, now = { height: a.height, scale: a.scale, depth: a.depth }, seen = actorSize.get(k);
        if (!seen) { actorSize.set(k, now); continue; }
        const same = ['height', 'scale', 'depth'].every(f => (seen[f] ?? null) === (now[f] ?? null));
        if (!same) {
          for (const f of ['height', 'scale', 'depth']) { if (seen[f] === undefined) delete a[f]; else a[f] = seen[f]; }
          note('C3', label, `"${a.who}" giữ cỡ/độ sâu như lần đầu trong bối cảnh`);
        }
      }
      if (who.length) { if (!shotsAt.has(loc)) shotsAt.set(loc, new Set()); shotsAt.get(loc).add(cut.angle ?? cut.shot ?? 'medium'); }
    }
  }
  // C3: shot size changes in a location → the camera zooms, the stage stays put
  if (doc.lockedStage !== true && [...shotsAt.values()].some(s => s.size > 1)) { doc.lockedStage = true; note('C3', 'scene', 'bật lockedStage: đổi cỡ cảnh bằng máy quay, nền và nhân vật giữ nguyên'); }

  assertNeverHides(direction, doc);
  return { direction: doc, fixed };
}

/** Group-C findings in a guard message list (errors or warnings). */
export const groupCFindings = messages => (messages ?? []).filter(m => /\[C[1-9]\]/.test(String(m)));

/** Keep a layout fix only if it removes group-C findings without adding guard errors. */
export function layoutFixHelps(before, after) {
  const c = g => groupCFindings([...(g.errors ?? []), ...(g.warnings ?? [])]).length;
  return after.errors.length <= before.errors.length && c(after) < c(before);
}
