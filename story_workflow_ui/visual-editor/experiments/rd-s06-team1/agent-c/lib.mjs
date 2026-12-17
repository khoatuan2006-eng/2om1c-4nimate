// Agent C (RD S06 Team 1): anchor-first action planner. Pure functions (no I/O) so they can be unit-tested.
// Idea: pin the visible target event (where/when the counter-attack meets the projectile) from the narration, then plan
// BACKWARD to the sources (emitter mouths, trajectories, emission times) and FORWARD to the reaction (flash, shock, steam).
// Nothing here knows cut ids, character names, coordinates or frames of S06: everything comes from the narration text,
// the asset table (names + pixels, analysed in solve.mjs), the input timeline and declarations.json.

export const W = 1920, H = 1080;
const r1 = v => Math.round(v * 10) / 10;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = p => p * p * (3 - 2 * p);
const norm = s => String(s ?? '').normalize('NFC').toLowerCase();

// ---------------------------------------------------------------- declarations accounting
export function countDeclarations(decl) {
  const lex = decl.lexicon ?? {};
  let n = Object.keys(decl.roleAliases ?? {}).length + Object.keys(decl.poseTags ?? {}).length
    + Object.keys(decl.poseWords ?? {}).length + (decl.fxKinds ?? []).length;
  for (const v of Object.values(lex)) n += Array.isArray(v) ? v.length : Object.keys(v).length;
  return n;
}

// ---------------------------------------------------------------- asset classification (names)
export function classifyAsset(asset, decl) {
  const name = String(asset?.name ?? '');
  const fields = name.split('·').map(s => s.trim());
  if (asset?.type === 'backgrounds') return { type: 'background' };
  if (asset?.type === 'characters') {
    const raw = fields[0];
    const role = decl.roleAliases?.[raw] ?? raw;
    const poseField = fields[fields.length - 1] ?? '';
    const tags = [];
    for (const [k, t] of Object.entries(decl.poseTags ?? {})) if (poseField.includes(k)) tags.push(t);
    return { type: 'character', role, costume: fields.length > 2 ? fields[1] : null, tags };
  }
  const n = norm(name);
  for (const fk of decl.fxKinds ?? []) {
    if (new RegExp(fk.pattern, 'i').test(n)) {
      const m = n.match(/xoay\s*(-?\d+)\s*°/);
      return { type: 'fx', kind: fk.kind, element: fk.element, rotHint: m ? Number(m[1]) : 0 };
    }
  }
  return { type: 'prop' };
}

// ---------------------------------------------------------------- narration → events
function splitUnits(text, re) {
  const out = []; let start = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || re.test(text[i])) {
      if (i > start) { const t = text.slice(start, i); if (t.trim()) out.push({ start, end: i, text: t }); }
      start = i + 1;
    }
  }
  return out;
}
const hasAny = (s, list) => (list ?? []).some(w => s.includes(norm(w)));
const firstIdx = (s, list) => { let b = -1; for (const w of list ?? []) { const i = s.indexOf(norm(w)); if (i >= 0 && (b < 0 || i < b)) b = i; } return b; };

function elementOf(s, lex) {
  let t = s; for (const w of lex.notWater ?? []) t = t.split(norm(w)).join(' ');
  const f = firstIdx(t, lex.fire), w = firstIdx(t, lex.water);
  if (f < 0 && w < 0) return null;
  if (f < 0) return 'water'; if (w < 0) return 'fire';
  return f < w ? 'fire' : 'water';
}
function rolesIn(s, roles) {
  const out = [];
  for (const r of roles) { const keys = [norm(r), norm(r).split(/\s+/).pop()]; let best = -1; for (const k of keys) { const i = s.indexOf(k); if (i >= 0 && (best < 0 || i < best)) best = i; } if (best >= 0) out.push({ role: r, at: best }); }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * Events from narration cues. Each event: {type, frame, cue, role?, count?, element?, target?, tag?}.
 * frame = cue.from + (cue.to-cue.from) * (clause start offset / text length).
 */
export function parseNarration(cues, roles, decl) {
  const lex = decl.lexicon ?? {}, events = [];
  cues.forEach((cue, ci) => {
    const text = String(cue.text ?? '').normalize('NFC'), low = norm(text), L = Math.max(1, text.length);
    const frameAt = off => Math.round(cue.from + (cue.to - cue.from) * off / L);
    const sentences = splitUnits(text, /[.;!?]/);
    const speaker = cue.speakerName ? rolesIn(norm(cue.speakerName), roles)[0]?.role ?? null : null;
    for (const sen of sentences) {
      const sl = norm(sen.text);
      const clauses = splitUnits(sen.text, /[,:"“”]/).map(c => ({ ...c, start: c.start + sen.start, end: c.end + sen.start }));
      for (const cl of clauses) {
        const cll = norm(cl.text);
        const actor = rolesIn(cll, roles)[0]?.role ?? rolesIn(sl, roles)[0]?.role ?? speaker;
        if (hasAny(cll, lex.emit)) {
          const element = elementOf(cll, lex) ?? elementOf(sl, lex);
          let count = 1;
          const nums = Object.entries(lex.numbers ?? {});
          for (const g of lex.groupNouns ?? []) for (const [w, n] of nums) if (new RegExp(`(^|\\s)${norm(w)}\\s+${norm(g)}`).test(cll)) count = Math.max(count, n);
          events.push({ type: 'emit', element, role: actor, count, frame: frameAt(cl.start), cue: ci });
        }
        const pi = firstIdx(cll, lex.projectile);
        if (pi >= 0 && rolesIn(cll.slice(pi), roles).length) {
          const tgt = rolesIn(cll.slice(pi), roles)[0].role;
          events.push({ type: 'projectile', element: elementOf(sl, lex), target: tgt, frame: frameAt(cl.start), cue: ci });
        }
        if (hasAny(cll, lex.contact)) events.push({ type: 'contact', frame: frameAt(cl.start), cue: ci });
        if (hasAny(cll, lex.reactionNoun) && hasAny(cll, lex.reactionVerb)) events.push({ type: 'reaction', frame: frameAt(cl.start), cue: ci });
        if (hasAny(cll, lex.prepare)) events.push({ type: 'prepare', role: actor, frame: frameAt(cl.start), cue: ci });
        for (const [w, tag] of Object.entries(decl.poseWords ?? {})) if (cll.includes(norm(w))) events.push({ type: 'pose', tag, role: actor, frame: frameAt(cl.start), cue: ci });
      }
    }
  });
  return events.sort((a, b) => a.frame - b.frame);
}

/** Story plan: who emits what, when; the anchor (contact) snapped to a cut boundary. */
export function storyPlan(events, cuts, { ablate = false, minTravel = 15 } = {}) {
  const cutAt = f => cuts.find(c => f >= c.from && f < c.to) ?? (f >= cuts[cuts.length - 1].to ? cuts[cuts.length - 1] : cuts[0]);
  const fireEmit = events.find(e => e.type === 'emit' && e.element === 'fire');
  const proj = events.find(e => e.type === 'projectile' && (!fireEmit || e.frame >= fireEmit.frame));
  const waterEmit = events.find(e => e.type === 'emit' && e.element === 'water' && (!fireEmit || e.frame > fireEmit.frame));
  const plan = { fireEmit, proj, waterEmit, emitCount: fireEmit?.count ?? 1, emitterRole: fireEmit?.role ?? null,
    targetRole: proj?.target ?? waterEmit?.role ?? null, notes: [] };
  if (fireEmit) { const c = cutAt(fireEmit.frame); plan.emitCut = c.id; plan.tL = c.to; }
  if (waterEmit) { const c = cutAt(waterEmit.frame); plan.te = c.from; plan.waterCutFirst = c.id; }
  const contact = events.find(e => e.type === 'contact' && (plan.te == null || e.frame >= plan.te));
  plan.contactNarr = contact?.frame ?? null;
  if (contact && plan.te != null) {
    const cue = contact.cue, cueEnd = Math.max(...events.filter(e => e.cue === cue).map(e => e.frame), contact.frame) + 1e9;
    const bounds = cuts.slice(1).map(c => c.from).filter(b => b >= plan.te + minTravel && b <= cueEnd);
    if (bounds.length) plan.tc = bounds.reduce((a, b) => Math.abs(b - contact.frame) < Math.abs(a - contact.frame) ? b : a);
  }
  if (plan.tc == null) plan.notes.push('không chốt được mốc tiếp xúc (thiếu sự kiện nước hoặc tiếp xúc)');
  plan.reaction = events.find(e => e.type === 'reaction' && plan.tc != null && e.frame >= plan.te) ?? null;
  plan.ablate = ablate;
  // phases per cut
  plan.phase = {};
  for (const c of cuts) {
    let ph = 'pre';
    if (plan.emitCut && c.id === plan.emitCut) ph = 'emit';
    else if (plan.tL != null && c.from >= plan.tL) {
      ph = 'flight';
      if (plan.te != null && c.from >= plan.te) ph = 'water';
      if (plan.tc != null && c.from === plan.tc) ph = 'contact';
      else if (plan.tc != null && c.from > plan.tc) ph = 'post';
      else if (plan.tc == null && plan.te != null && c.from >= plan.te) ph = 'water';
    }
    plan.phase[c.id] = ph;
  }
  // a water phase without anchor: in ablate mode the contact cut is still where narration puts the meeting, but the
  // planner does not use it as a constraint (positions planned forward).
  return plan;
}

// ---------------------------------------------------------------- geometry
export function toScreen(st, info, p) {
  const s = st.h / info.h, fx = st.flip ? -1 : 1;
  const vx = (p[0] - info.w / 2) * s * fx, vy = (p[1] - info.h / 2) * s;
  const a = (st.r ?? 0) * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a);
  return [st.x + vx * c - vy * sn, st.y + vx * sn + vy * c];
}
/** Centre so that native point p lands on target t, given h, r, flip. */
export function centreFor(target, info, p, h, r, flip) {
  const q = toScreen({ x: 0, y: 0, h, r, flip }, info, p);
  return [target[0] - q[0], target[1] - q[1]];
}
export function stateAt(L, f, cut) {
  if (!L.end) return { x: L.x, y: L.y, h: L.h, r: L.r, o: L.o, flip: L.flip };
  const p = smooth(clamp((f - cut.from) / Math.max(1, cut.to - 1 - cut.from), 0, 1));
  const e = L.end, lerp = (a, b) => a + (b - a) * p;
  return { x: lerp(L.x, e.x ?? L.x), y: lerp(L.y, e.y ?? L.y), h: lerp(L.h, e.h ?? L.h), r: lerp(L.r, e.r ?? L.r), o: lerp(L.o, e.o ?? L.o), flip: L.flip };
}
export function charGeom(st, info) {
  const fp = info.face; // native face box [x,y,w,h]
  const s = st.h / info.h;
  const mouth = toScreen(st, info, info.mouth);
  const faceC = toScreen(st, info, [fp[0] + fp[2] / 2, fp[1] + fp[3] / 2]);
  const head = [[fp[0] - 0.35 * fp[2], fp[1] - 0.7 * fp[3]], [fp[0] + 1.35 * fp[2], fp[1] - 0.7 * fp[3]], [fp[0] - 0.35 * fp[2], fp[1] + 1.1 * fp[3]], [fp[0] + 1.35 * fp[2], fp[1] + 1.1 * fp[3]]].map(p => toScreen(st, info, p));
  const xs = head.map(p => p[0]), ys = head.map(p => p[1]);
  return { mouth, faceC, faceH: fp[3] * s, faceW: fp[2] * s, headBox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
}
export function segHitsBox(a, b, box) {
  // Liang–Barsky
  let t0 = 0, t1 = 1; const dx = b[0] - a[0], dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy], q = [a[0] - box[0], box[2] - a[0], a[1] - box[1], box[3] - a[1]];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return false; continue; }
    const t = q[i] / p[i];
    if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}
const ang = (v) => Math.atan2(v[1], v[0]) * 180 / Math.PI;
/** Does the jet body (native thickness profile) overlap a screen box? */
export function jetHitsBox(st, ji, box) {
  for (const pr of ji.profile ?? []) {
    const x = ji.tip[0] + (ji.far[0] - ji.tip[0]) * pr.t;
    for (const k of [-1, -0.5, 0, 0.5, 1]) {
      const q = toScreen(st, ji, [x, pr.cy + k * pr.half * 0.85]);
      if (q[0] > box[0] && q[0] < box[2] && q[1] > box[1] && q[1] < box[3]) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------- take <-> working model
export function toWork(take) {
  return (take.cuts ?? []).map(c => ({
    id: c.id, from: c.from, to: c.to, intent: c.intent,
    layers: (c.layers ?? []).map((l, j) => {
      const [aid, x, y, h, r = 0, z = j, flip = 0, o = 1, end] = l;
      return { aid: Number(aid), x, y, h, r, z, flip: flip ? 1 : 0, o, end: end && typeof end === 'object' ? { ...end } : null, src: 'input', uid: `${c.id}#${j}` };
    }),
    fx: structuredClone(c.fx ?? []),
  }));
}
export function fromWork(work, review) {
  return {
    review,
    cuts: work.map(c => ({
      id: c.id, from: c.from, to: c.to, intent: c.intent,
      layers: [...c.layers].sort((a, b) => a.z - b.z).map((L, zi, arr) => {
        const zs = [...new Set(arr.map(x => x.z))].sort((a, b) => a - b), zr = zs.indexOf(L.z) + (zs[0] > 0 ? zs[0] : 0);
        const t = [L.aid, r1(L.x), r1(L.y), r1(L.h), r1(L.r), Number.isInteger(L.z) && zs.every(Number.isInteger) ? L.z : zr, L.flip ? 1 : 0, Math.round(L.o * 1000) / 1000];
        if (L.end) t.push({ x: r1(L.end.x ?? L.x), y: r1(L.end.y ?? L.y), h: r1(L.end.h ?? L.h), r: r1(L.end.r ?? L.r), o: Math.round((L.end.o ?? L.o) * 1000) / 1000 });
        return t;
      }),
      fx: c.fx,
    })),
  };
}

// ---------------------------------------------------------------- the solver core
/**
 * @param work   working cuts (toWork)
 * @param info   Map aid -> analysed asset info {cls, w, h, face, mouth, facing, tip, far, headAngle, front, cloud}
 * @param plan   storyPlan
 * @param allowed Set of allowed asset ids
 */
export function solveWork(work, info, plan, allowed, { ablate = false } = {}) {
  const log = [], unsolved = [];
  const inputSnap = structuredClone(work);
  const I = aid => info.get(aid);
  const isChar = L => I(L.aid)?.cls.type === 'character';
  const roleOf = L => I(L.aid)?.cls.role;
  const kindOf = L => I(L.aid)?.cls.kind;
  const ids = [...allowed].filter(a => info.has(a));
  const firstOfKind = k => ids.find(a => I(a).cls.kind === k);
  const midF = c => Math.floor((c.from + c.to) / 2);
  // overlay attachment decided on the INPUT geometry: aura overlapping a character body = that character's aura;
  // otherwise the nearest projectile within 0.8 of its height; cyan overlays not on a character = water drawn by overlays
  const fxMeta = new Map();
  for (const c of work) for (const fx of c.fx) {
    const m = { attach: null, free: false };
    if (fx.kind === 'aura' && fx.x != null) {
      const hgt = fx.height ?? 750, cx = fx.x, bot = (fx.y ?? 960) + 32, top = bot - 1.1 * hgt;
      const ch = c.layers.find(l => {
        if (I(l.aid)?.cls.type !== 'character') return false;
        const halfW = 0.5 * l.h * I(l.aid).w / I(l.aid).h, ct = l.y - l.h / 2, cb = l.y + l.h / 2;
        const ov = Math.min(bot, cb) - Math.max(top, ct);
        return Math.abs(l.x - cx) < 0.6 * halfW + 0.05 * hgt && ov > 0.4 * Math.min(bot - top, cb - ct);
      });
      const ay = top + 0.55 * hgt; let bd = Infinity;
      for (const l of c.layers) if (I(l.aid)?.cls.kind === 'projectile') { const st = stateAt(l, midF(c), c), d = Math.hypot(st.x - cx, st.y - ay); if (d < 0.8 * st.h && d < bd) { bd = d; m.attach = 'proj'; } }
      if (ch && fx.preset === 'cyan') m.attach = ch.uid; else if (ch && !m.attach) m.attach = ch.uid;
      m.free = fx.preset === 'cyan' && !ch;
    }
    if (fx.kind === 'slashWave' && fx.color === 'cyan' && fx.style !== 'shockwave' && fx.style !== 'burst-ring') m.free = true;
    fxMeta.set(fx, m);
  }
  const zTop = c => Math.max(0, ...c.layers.map(l => l.z));

  // ---- sides: emitter side from where the emitter role stands in the emission cut (fallback: any cut), else left
  const emitterRole = plan.emitterRole, targetRole = plan.targetRole;
  const xsOf = (role, cuts) => cuts.flatMap(c => c.layers.filter(l => isChar(l) && roleOf(l) === role).map(l => l.x));
  let ex = xsOf(emitterRole, work.filter(c => c.id === plan.emitCut));
  if (!ex.length) ex = xsOf(emitterRole, work);
  const sE = ex.length && ex.reduce((a, b) => a + b, 0) / ex.length > W / 2 ? 1 : -1; // -1: emitters on the left
  const sT = -sE;
  const sideOf = x => (x > W / 2 ? 1 : -1);
  log.push(`phe: người phát (${emitterRole}) ở ${sE < 0 ? 'trái' : 'phải'}, đích (${targetRole}) ở ${sT < 0 ? 'trái' : 'phải'}`);

  // ---- pose wishes for the target per cut (from narration pose words whose actor is the target)
  const wishes = c => (plan.events ?? []).filter(e => e.type === 'pose' && e.role === targetRole && e.frame >= c.from && e.frame < c.to).map(e => e.tag);
  const pickAsset = (role, want, keepTags) => {
    let best = null, bs = -1;
    for (const a of ids) {
      const cl = I(a).cls; if (cl.type !== 'character' || cl.role !== role) continue;
      const s = 2 * want.filter(t => cl.tags.includes(t)).length + keepTags.filter(t => cl.tags.includes(t)).length;
      if (s > bs) { bs = s; best = a; }
    }
    return best;
  };

  // ---- 1. casting repair (auxiliary step): wrong person on the target side
  for (const c of work) {
    const ph = plan.phase[c.id];
    const chars = c.layers.filter(isChar);
    const emitters = chars.filter(l => roleOf(l) === emitterRole);
    const hasTarget = chars.some(l => roleOf(l) === targetRole);
    const needTarget = ['flight', 'water', 'contact'].includes(ph) || wishes(c).length > 0;
    const overflow = emitters.length > plan.emitCount;
    if (!targetRole || !(overflow || (needTarget && !hasTarget))) continue;
    for (const L of emitters.filter(l => sideOf(l.x) === sT)) {
      let want = wishes(c);
      if (ph === 'water' || ph === 'contact') want = ['shout', 'seal', ...want];
      if (!want.length) want = ['stand', 'serious'];
      const a = pickAsset(targetRole, want, I(L.aid).cls.tags);
      if (a != null) { log.push(`${c.id}: đổi người asset ${L.aid} (${emitterRole}) → ${a} (${targetRole})`); L.aid = a; L.src = 'recast'; }
    }
  }
  // emitters and target must be able to open their mouth when they emit
  for (const c of work) {
    const ph = plan.phase[c.id];
    for (const L of c.layers.filter(isChar)) {
      const role = roleOf(L), tags = I(L.aid).cls.tags;
      const mustShout = (ph === 'emit' && role === emitterRole) || ((ph === 'water' || ph === 'contact') && role === targetRole);
      if (mustShout && !tags.includes('shout')) {
        const a = pickAsset(role, ['shout', 'seal'], tags);
        if (a != null && a !== L.aid) { log.push(`${c.id}: ${role} cần mở miệng để phát: asset ${L.aid} → ${a}`); L.aid = a; }
      }
    }
  }
  // ---- 2. facing: emitters face the target side, the target faces the emitters, others face the centre
  for (const c of work) for (const L of c.layers.filter(isChar)) {
    const f0 = I(L.aid).facing; if (!f0) continue;
    const role = roleOf(L);
    const want = role === emitterRole ? sT : role === targetRole ? sE : (L.x > W / 2 ? -1 : 1);
    const now = f0 * (L.flip ? -1 : 1);
    if (now !== want) { L.flip = L.flip ? 0 : 1; L.r = -L.r; if (L.end) L.end.r = -(L.end.r ?? 0); log.push(`${c.id}: quay mặt asset ${L.aid} về phía ${want > 0 ? 'phải' : 'trái'}`); }
  }

  // ---- 3. two-shot layout (auxiliary): consistent slots for every pre-contact cut showing both camps
  const isTwo = c => { const ch = c.layers.filter(isChar); return ch.some(l => roleOf(l) === emitterRole) && ch.some(l => roleOf(l) === targetRole); };
  const preContact = c => !['contact', 'post'].includes(plan.phase[c.id]);
  const twoCuts = work.filter(c => isTwo(c) && preContact(c));
  const xFront = sE < 0 ? 0.21 * W : 0.79 * W, xRear = sE < 0 ? 0.07 * W : 0.93 * W, xTarget = sE < 0 ? 0.88 * W : 0.12 * W;
  let stagger = null; // {dyRel, hRel}
  const emitCutW = work.find(c => c.id === plan.emitCut);
  const orderEmitters = c => c.layers.filter(l => isChar(l) && roleOf(l) === emitterRole).sort((a, b) => sT * (b.x - a.x)); // front first
  if (twoCuts.length) {
    for (const c of twoCuts) {
      const em = orderEmitters(c);
      const tg = c.layers.filter(l => isChar(l) && roleOf(l) === targetRole);
      const front = em[0];
      const place = (L, x, y, h) => { const dx = x - L.x, dy = y - L.y, k = h / L.h; if (L.end) { L.end.x = (L.end.x ?? L.x) + dx; L.end.y = (L.end.y ?? L.y) + dy; L.end.h = (L.end.h ?? L.h) * k; } L.x = x; L.y = y; L.h = h; };
      em.forEach((L, i) => {
        if (i === 0) place(L, xFront, L.y, L.h);
        else if (i === 1) place(L, xRear, front.y + (L.h - front.h) / 2, L.h);
        else place(L, xRear + sE * 0.08 * W * (i - 1), L.y, L.h);
      });
      tg.forEach((L, i) => place(L, xTarget + sE * 0.1 * W * i, L.y, L.h));
    }
    // same stage for target-only shots at a similar scale (pre-contact and contact): the target keeps its slot
    const refT = twoCuts.flatMap(c => c.layers.filter(l => isChar(l) && roleOf(l) === targetRole))[0];
    if (refT) for (const c of work) {
      if (isTwo(c) || ['post'].includes(plan.phase[c.id]) || c.layers.some(l => isChar(l) && roleOf(l) === emitterRole)) continue;
      for (const L of c.layers.filter(l => isChar(l) && roleOf(l) === targetRole)) {
        if (Math.abs(L.h / refT.h - 1) > 0.25 || Math.abs(L.x - xTarget) < 2) continue;
        const dx = xTarget - L.x; L.x = xTarget; if (L.end) L.end.x = (L.end.x ?? L.x) + dx;
        log.push(`${c.id}: đặt ${targetRole} cùng vị trí sân khấu với two-shot (x ${Math.round(xTarget)})`);
      }
    }
    log.push(`bố cục two-shot nhất quán cho ${twoCuts.length} cut`);
  }

  // ---- helpers for FX layers
  const removeLayers = (c, pred, why) => { const n = c.layers.length; c.layers = c.layers.filter(l => !pred(l)); if (c.layers.length < n && why) log.push(`${c.id}: ${why} (${n - c.layers.length} lớp)`); };
  const targetOf = c => c.layers.filter(l => isChar(l) && roleOf(l) === targetRole).sort((a, b) => sE * (a.x - b.x))[0] ?? null; // most exposed target
  const tGeom = (c, f) => { const T = targetOf(c); if (!T) return null; const st = stateAt(T, f, c), g = charGeom(st, I(T.aid)); g.unit = 0.1125 * st.h; return g; };
  const contactPoint = (c) => {
    const g = tGeom(c, c.from); if (!g) return null;
    const D = clamp(3.3 * g.unit, 0.22 * W, 0.40 * W);
    return [clamp(g.mouth[0] + sE * D, 0.18 * W, 0.82 * W), clamp(g.mouth[1], 0.2 * H, 0.8 * H)];
  };

  // ---- 4. emission (jets): one jet per emitter mouth, converging at the launch point of the projectile
  const jetId = (() => { const inJ = emitCutW?.layers.find(l => kindOf(l) === 'jet'); return inJ ? inJ.aid : firstOfKind('jet'); })();
  let launch = null; // per-camera launch point for two-shot cuts
  if (emitCutW && jetId != null) {
    const c = emitCutW;
    let em = orderEmitters(c);
    if (em.length < plan.emitCount && em.length) {
      const F = em[0];
      for (let k = em.length; k < plan.emitCount; k++) { const cp = structuredClone(F); delete cp.uid; cp.x = F.x + sE * 0.17 * W * k; cp.z = F.z + k; cp.src = 'added'; c.layers.push(cp); log.push(`${c.id}: thêm người phát thứ ${k + 1} (lời dẫn cần ${plan.emitCount})`); }
      em = orderEmitters(c);
    }
    em = em.slice(0, plan.emitCount);
    removeLayers(c, l => kindOf(l) === 'jet', 'thay luồng lửa đầu vào bằng luồng lửa lập kế hoạch từ miệng');
    const ji = I(jetId), tipV = [ji.far[0] - ji.tip[0], ji.far[1] - ji.tip[1]], natLen = Math.hypot(...tipV), natAng = ang(tipV);
    const jetFor = (mouth, Lp) => {
      const v = [Lp[0] - mouth[0], Lp[1] - mouth[1]], len = Math.hypot(...v) * 1.06, a = ang(v);
      const flip = Math.abs(a - natAng) > 90 && Math.abs(a - natAng) < 270 ? 1 : 0; // mirror instead of upside-down
      const r = flip ? a - (180 - natAng) : a - natAng, h = ji.h * len / natLen;
      const [x, y] = centreFor(mouth, ji, ji.tip, h, r, flip);
      return { x, y, h, r, flip };
    };
    const front = em[0], rear = em.slice(1);
    const base = rear.map(L => ({ y: L.y, h: L.h, z: L.z }));
    // staging candidates for the emitters behind the front one: none, then closer to camera (lower, larger) or farther
    // (higher, smaller), smallest move first; launch point height also searched. First fully clear option wins.
    const stagings = [{ dy: 0, k: 1 }];
    for (let i = 1; i <= 12; i++) { stagings.push({ dy: 0.05 * i, k: 1 + 0.01 * i }); stagings.push({ dy: -0.05 * i, k: 1 - 0.01 * i }); }
    let chosen = null;
    for (const sg of stagings) {
      rear.forEach((L, i) => { L.h = base[i].h * sg.k; L.y = base[i].y + sg.dy * front.h + (L.h - base[i].h) / 2; });
      const geoms = em.map(L => charGeom(stateAt(L, c.to - 1, c), I(L.aid)));
      const fH = geoms[0].faceH;
      const reach = Math.max(4.5 * fH, 0.2 * W);
      const baseL = [clamp(geoms[0].mouth[0] + sT * reach, 0.08 * W, 0.92 * W), geoms.reduce((a, g) => a + g.mouth[1], 0) / geoms.length];
      for (let kk = 0; kk <= 8 && !chosen; kk++) for (const sgn of kk ? [1, -1] : [1]) {
        const Lp = [baseL[0], clamp(baseL[1] + sgn * kk * 0.5 * fH, 0.12 * H, 0.88 * H)];
        const ok = geoms.every((g, i) => geoms.every((o, j) => i === j || !jetHitsBox(jetFor(g.mouth, Lp), ji, o.headBox)));
        if (ok) { chosen = { sg, Lp, geoms, fH }; break; }
      }
      if (chosen) break;
    }
    if (!chosen) {
      rear.forEach((L, i) => { L.h = base[i].h; L.y = base[i].y; });
      const geoms = em.map(L => charGeom(stateAt(L, c.to - 1, c), I(L.aid))), fH = geoms[0].faceH;
      chosen = { sg: { dy: 0, k: 1 }, Lp: [clamp(geoms[0].mouth[0] + sT * Math.max(4.5 * fH, 0.2 * W), 0.08 * W, 0.92 * W), geoms[0].mouth[1]], geoms, fH };
      unsolved.push({ cut: c.id, reason: 'không tìm được cách đặt để thân luồng lửa không chạm đầu người phát kia' });
    }
    const { sg, Lp, geoms, fH } = chosen;
    rear.forEach(L => { L.z = sg.dy > 0 ? Math.max(L.z, front.z + 1) : Math.min(L.z, front.z - 0.5); });
    if (sg.dy !== 0) {
      log.push(`${c.id}: người phát phía sau ${sg.dy > 0 ? 'gần máy hơn (thấp, lớn hơn)' : 'xa máy hơn (cao, nhỏ hơn)'} ${Math.round(Math.abs(sg.dy) * 100)}% chiều cao để thân luồng lửa không che mặt người phía trước`);
      if (isTwo(c)) for (const o of twoCuts) if (o !== c) {
        const em2 = orderEmitters(o); if (em2.length < 2) continue; const F2 = em2[0];
        for (const L of em2.slice(1)) {
          const h0 = L.h, y0 = L.y; L.h = h0 * sg.k; L.y = y0 + sg.dy * F2.h + (L.h - h0) / 2;
          if (L.end) { L.end.h = (L.end.h ?? h0) * sg.k; L.end.y = (L.end.y ?? y0) + (L.y - y0); }
          L.z = sg.dy > 0 ? Math.max(L.z, F2.z + 1) : Math.min(L.z, F2.z - 0.5);
        }
      }
    }
    const z0 = zTop(c) + 1;
    geoms.forEach((g, i) => {
      const j = jetFor(g.mouth, Lp), h0 = 0.45 * j.h, [x0, y0] = centreFor(g.mouth, ji, ji.tip, h0, j.r, j.flip);
      c.layers.push({ aid: jetId, x: x0, y: y0, h: h0, r: j.r, z: z0 + i, flip: j.flip, o: 1, end: { x: j.x, y: j.y, h: j.h, r: j.r, o: 1 }, src: 'plan' });
    });
    launch = { cut: c.id, p: Lp, faceH: fH };
    log.push(`${c.id}: ${geoms.length} luồng lửa, mỗi luồng neo mũi ở miệng riêng, hội tụ tại điểm phóng (${Math.round(Lp[0])},${Math.round(Lp[1])})`);
  } else if (!emitCutW) unsolved.push({ cut: '-', reason: 'không tìm thấy sự kiện phát lửa trong lời dẫn' });

  // ---- 5. projectile (fireball): distance to the anchor decreases monotonically to 0 at tc (backward plan)
  const projCuts = work.filter(c => ['flight', 'water', 'contact'].includes(plan.phase[c.id]));
  const projId = (() => { for (const c of projCuts) { const l = c.layers.find(x => kindOf(x) === 'projectile'); if (l) return l.aid; } return firstOfKind('projectile'); })();
  const pi = projId != null ? I(projId) : null;
  const tc = plan.tc, tL = plan.tL;
  const anchorEnd = tc != null ? tc - 1 : null;
  const kinds = c => { const ch = c.layers.filter(isChar); const t = ch.some(l => roleOf(l) === targetRole), e = ch.some(l => roleOf(l) === emitterRole); return t && e ? 'two' : t ? 'target' : e ? 'emitter' : 'fx'; };
  const projPlaced = new Map(); // cutId -> {start:[x,y], end:[x,y], h}
  if (pi && projCuts.length && tL != null) {
    const inputProj = new Map(projCuts.map(c => [c.id, c.layers.filter(l => kindOf(l) === 'projectile')]));
    const sizeFor = c => { const T = targetOf(c); if (T) return clamp(0.3 * T.h, 180, 520); const ip = inputProj.get(c.id); if (ip?.length) return clamp(ip.reduce((a, l) => a + l.h, 0) / ip.length, 180, 520); return 300; };
    // gap in target face units, G(f). Anchor: G linear in time, 0 at anchorEnd; G0 from launch geometry or from first entrance.
    const tv = projCuts.filter(c => ['two', 'target'].includes(kinds(c)));
    let G0 = null, gStart = tL, gEnd = anchorEnd ?? (projCuts[projCuts.length - 1].to - 1);
    const firstTV = tv[0];
    if (firstTV) {
      const P = contactPoint(firstTV), g = tGeom(firstTV, firstTV.from), hF = sizeFor(firstTV), front = pi.front * hF;
      if (kinds(firstTV) === 'two' && launch) {
        // launch point of the same two-shot camera
        G0 = Math.max(1, (Math.abs(P[0] - launch.p[0]) - front) / g.unit);
        gStart = tL;
      } else {
        const enter = (sE < 0 ? 0 : W) - sE * 0.25 * hF;
        const Gvis = Math.max(0.5, (Math.abs(P[0] - enter) - front) / g.unit);
        G0 = Gvis * (gEnd - tL) / Math.max(1, gEnd - firstTV.from); gStart = tL;
      }
    }
    const v0 = 0.02; // nominal forward speed (face units / frame) for the ablation
    const G = f => {
      if (G0 == null) return 0;
      if (!ablate && tc != null) return Math.max(0, G0 * (gEnd - f) / Math.max(1, gEnd - gStart));
      return G0 - v0 * (f - gStart); // forward: knows nothing about where/when it should meet the water
    };
    // fx-only runs: track across the frame
    const runs = []; let cur = null;
    for (const c of projCuts) { if (kinds(c) === 'fx' || kinds(c) === 'emitter') { if (!cur) { cur = []; runs.push(cur); } cur.push(c); } else cur = null; }
    const runOf = c => runs.find(r => r.includes(c));
    for (const c of projCuts) {
      const ip = inputProj.get(c.id) ?? [];
      const zProj = ip.length ? Math.max(...ip.map(l => l.z)) : zTop(c) + 2;
      const hF = sizeFor(c), front = pi.front * hF;
      let S, E, hS = hF, hE = hF;
      const k = kinds(c);
      if (k === 'two' || k === 'target') {
        const P = contactPoint(c), g = tGeom(c, c.from);
        const pos = f => {
          let gap = G(f);
          if (ablate) gap = Math.max(gap, -(Math.abs(P[0] - g.mouth[0]) / g.unit - 1.6)); // stops at the target, never meets on time
          let y = P[1];
          if (k === 'two' && launch && G0) y = P[1] + (launch.p[1] - P[1]) * clamp(gap / G0, 0, 1);
          return [P[0] + sE * (gap * g.unit + front), y];
        };
        S = pos(c.from); E = pos(c.to - 1);
        if (plan.phase[c.id] === 'contact' && !ablate) { S = pos(tc); E = S.slice(); hE = 0.6 * hF; }
        // keep it at least partly visible when the input showed one
        const vis = p => p[0] + hF * 0.5 > 0 && p[0] - hF * 0.5 < W;
        if (!vis(S) && !vis(E)) {
          if (!ip.length) { log.push(`${c.id}: cầu lửa còn ngoài khung (xa đích), không vẽ`); continue; }
          const ent = (sE < 0 ? 0 : W) - sE * 0.3 * hF;
          S = [ent, S[1]]; E = [ent - sE * 0.04 * W, E[1]]; log.push(`${c.id}: cầu lửa đầu vào nhìn thấy được nhưng quỹ đạo kế hoạch còn ngoài khung: giữ ở mép khung (tiến vào)`);
        }
      } else {
        const run = runOf(c), r0 = run[0].from, r1_ = run[run.length - 1].to - 1;
        const y = ip.length ? ip.reduce((a, l) => a + l.y, 0) / ip.length : 0.47 * H;
        const xa = (sE < 0 ? 0.1 : 0.9) * W, xb = (sE < 0 ? 0.9 : 0.1) * W;
        const at = f => [xa + (xb - xa) * (f - r0) / Math.max(1, r1_ - r0), y];
        S = at(c.from); E = at(c.to - 1);
      }
      removeLayers(c, l => kindOf(l) === 'projectile');
      let dir = [E[0] - S[0], E[1] - S[1]];
      if (Math.hypot(...dir) < 1) dir = [sT, 0];
      const heading = ang(dir), r = heading - pi.headAngle;
      // Studio interpolates rotation too: keep the same rotation (heading constant within a cut)
      const oE = plan.phase[c.id] === 'contact' && !ablate ? 0.7 : 1; // consumed by the water at the anchor
      c.layers.push({ aid: projId, x: S[0], y: S[1], h: hS, r, z: zProj, flip: 0, o: 1, end: { x: E[0], y: E[1], h: hE, r, o: oE }, src: 'plan' });
      projPlaced.set(c.id, { S, E, h: hF, k });
    }
    log.push(`cầu lửa: ${projPlaced.size} cut, khoảng cách tới điểm gặp ${ablate ? 'giảm xuôi với tốc độ danh nghĩa (không có mốc đích)' : `giảm đơn điệu về 0 tại frame ${tc}`}`);
  } else unsolved.push({ cut: '-', reason: 'không có cầu lửa hoặc thiếu mốc phóng' });

  // overlays follow the layer they were attached to (input geometry decides attachment)
  for (const c of work) {
    const ic = inputSnap.find(x => x.id === c.id), mid = midF(c);
    c.fx.forEach((fx, k) => {
      const m = fxMeta.get(fx); if (!m?.attach || m.free) return;
      let a, b;
      if (m.attach === 'proj') { a = ic.layers.filter(l => I(l.aid)?.cls.kind === 'projectile')[0]; b = c.layers.find(l => l.src === 'plan' && kindOf(l) === 'projectile'); }
      else { a = ic.layers.find(l => l.uid === m.attach); b = c.layers.find(l => l.uid === m.attach); }
      if (!a || !b) return;
      const sa = stateAt(a, mid, ic), sb = stateAt(b, mid, c), kk = sb.h / sa.h;
      if (Math.hypot(sb.x - sa.x, sb.y - sa.y) < 2 && Math.abs(kk - 1) < 0.01) return;
      fx.x = r1(fx.x + (sb.x - sa.x)); fx.y = r1((fx.y ?? 960) + (sb.y - sa.y)); if (fx.height) fx.height = r1(fx.height * kk);
      log.push(`${c.id}: aura ${fx.preset} đi theo lớp asset ${b.aid}`);
    });
  }

  // ---- 6. water from the counter-emitter's mouth (E2: stream asset chain + water ball head; C3: timed aura chain)
  const streamId = firstOfKind('stream'), ballId = firstOfKind('ball');
  const waterCuts = work.filter(c => ['water', 'contact'].includes(plan.phase[c.id]));
  const isCyanFree = (c, fx) => !!fxMeta.get(fx)?.free;
  // water drawn before the narrated emission time: moved to the emission cut (te comes from narration, not the anchor)
  if (plan.te != null) for (const c of work) if (c.to <= plan.te) {
    const n = c.fx.length; c.fx = c.fx.filter(fx => !isCyanFree(c, fx));
    if (c.fx.length < n) log.push(`${c.id}: dời ${n - c.fx.length} FX nước cyan (trước thời điểm phát nước trong lời dẫn) sang cut phát nước`);
    removeLayers(c, l => ['stream', 'ball'].includes(kindOf(l)), 'dời lớp nước vẽ trước khi phát nước');
  }
  for (const c of waterCuts) {
    const T = targetOf(c);
    if (!T) { unsolved.push({ cut: c.id, reason: 'không có người phát nước trong khung: không neo được nguồn nước' }); continue; }
    const g = tGeom(c, c.from);
    const edgeX = sE < 0 ? g.headBox[0] : g.headBox[2];
    const lip = [edgeX + sE * 0.1 * g.faceW, g.mouth[1]]; // water leaves at mouth height, just outside the head silhouette
    let head;
    if (!ablate && tc != null) head = contactPoint(c);
    else head = [lip[0] + sE * 0.55 * Math.abs((sE < 0 ? 0 : W) - lip[0]), lip[1]]; // forward: nominal reach
    const Lw = Math.abs(head[0] - lip[0]);
    const isContact = plan.phase[c.id] === 'contact';
    const growing = !isContact || ablate; // in the contact cut the stream is already there (continuous)
    const inStream = c.layers.filter(l => kindOf(l) === 'stream');
    c.fx = c.fx.filter(fx => !isCyanFree(c, fx));
    removeLayers(c, l => ['stream', 'ball'].includes(kindOf(l)));
    if (streamId != null) {
      const si = I(streamId), hint = Math.abs(si.cls.rotHint || 0), rot = hint ? (sE < 0 ? -hint : hint) : 0, swap = Math.abs(Math.round(rot / 90)) % 2 === 1; // image top points along the flow
      const thickFromH = hh => swap ? hh * si.w / si.h : hh;          // vertical extent on screen
      const lenFromH = hh => swap ? hh : hh * si.w / si.h;             // horizontal extent on screen
      const unitT = 0.1125 * T.h; // thickness from the emitter's scale, same in every water cut
      let hs = clamp(2.6 * unitT, 110, 300); hs = swap ? hs * si.h / si.w : hs;
      // segments taper from the mouth (thin) to the head (full); each tail starts where the previous one ends
      const n = Math.max(2, Math.ceil(Lw / (0.75 * lenFromH(hs))));
      const sizes = Array.from({ length: n }, (_, i) => hs * (0.45 + 0.55 * i / (n - 1)));
      const total = sizes.reduce((a, b) => a + lenFromH(b), 0), squeeze = Lw / total;
      const z0 = (T.z ?? 3) + 1;
      let acc = 0;
      sizes.forEach((hh, i) => {
        const len = lenFromH(hh), xe = lip[0] + sE * (acc + len / 2) * squeeze * 1, he = hh; acc += len;
        const h0 = 0.25 * hh, x0 = lip[0] + sE * (lenFromH(h0) / 2 + (acc - len) * 0.25 * squeeze);
        c.layers.push({ aid: streamId, x: growing ? x0 : xe, y: lip[1], h: growing ? h0 : he, r: rot, z: z0, flip: 0, o: 1, end: { x: xe, y: lip[1], h: he, r: rot, o: 1 }, src: 'plan' });
      });
      void thickFromH;
      if (ballId != null) {
        const bi = I(ballId), hb = clamp(0.85 * thickFromH(hs), 110, 360), wb = hb * bi.w / bi.h;
        const be = [head[0] - sE * 0.35 * wb, head[1]];
        const hb0 = 0.4 * hb, bs = [lip[0] + sE * 0.55 * hb0 * bi.w / bi.h, lip[1]];
        c.layers.push({ aid: ballId, x: growing ? bs[0] : be[0], y: growing ? bs[1] : be[1], h: growing ? hb0 : hb, r: 0, z: z0 + 1, flip: 0, o: 1, end: { x: be[0], y: be[1], h: hb, r: 0, o: 1 }, src: 'plan' });
      }
      log.push(`${c.id}: dòng nước ${sizes.length} đoạn từ môi người phát tới ${!ablate && tc != null ? 'điểm gặp' : 'tầm danh nghĩa'} (${Math.round(Lw)} px)${growing ? ', dài dần theo thời gian' : ''}`);
    } else {
      // Studio-only nearest feasible: cyan aura columns appearing one after another along the path (timed by the plan)
      const Ha = clamp(2.6 * g.faceH, 220, 520), wa = 0.76 * Ha, gap = 0.33 * wa;
      const first = 0.5 * wa + 0.25 * g.faceW;
      const n = Math.max(1, Math.floor((Lw - first) / gap) + 1);
      const FADE = 6; // Studio fades every aura out over the last 6 frames of its window (auraEnvelope): arrive before it
      const tEnd = !ablate && tc != null ? tc - 1 - FADE : c.to - 1 - FADE;
      const vNom = 9; // px/frame forward speed for the ablation
      for (let i = 0; i < n; i++) {
        const d = Math.min(Lw, first + i * gap), x = lip[0] + sE * d;
        let from = c.from;
        if (growing) from = !ablate && tc != null ? Math.round(c.from + (tEnd - c.from) * d / Lw) : Math.round(c.from + d / vNom);
        if (from >= c.to - FADE - 1) continue;
        c.fx.push({ kind: 'aura', preset: 'cyan', x: r1(x), y: r1(head[1] + 0.55 * Ha - 32), height: r1(Ha), intensity: 0.9, from, to: c.to });
      }
      c.fx.push({ kind: 'lines', preset: 'speed-horiz', from: c.from, to: c.to });
      log.push(`${c.id}: (không có asset nước) chuỗi aura cyan ${n} cột từ môi tới ${!ablate && tc != null ? 'điểm gặp, hiện dần đúng thời gian tới' : 'tầm danh nghĩa'}`);
      unsolved.push({ cut: c.id, reason: 'không diễn đạt được dòng nước liền từ miệng bằng FX Studio (aura chỉ là cột dọc, slashWave luôn dài 2200 px): dùng chuỗi aura hiện dần (gần nhất)', partial: true });
    }
  }

  // ---- 7. reaction: forward from the anchor (flash, shockwave at P*, steam), never before tc
  const steamId = firstOfKind('steam');
  const isReactionFx = fx => (fx.kind === 'particles' && fx.preset === 'smoke') || (fx.kind === 'foreground' && /mist|fog|smoke/.test(fx.preset ?? '')) || (fx.kind === 'slashWave' && (fx.style === 'shockwave' || fx.style === 'burst-ring'));
  if (!ablate && tc != null) {
    for (const c of work) if (c.to <= tc) {
      const react = c.fx.filter(isReactionFx), rf = react.map(fx => fx.from ?? c.from);
      const n = c.fx.length;
      c.fx = c.fx.filter(fx => !isReactionFx(fx) && !(fx.kind === 'flash' && rf.some(f => Math.abs((fx.from ?? c.from) - f) <= 3)));
      if (c.fx.length < n) log.push(`${c.id}: dời ${n - c.fx.length} FX phản ứng (khói/sương/sóng xung kích) xuất hiện trước tiếp xúc sang sau frame ${tc}`);
      removeLayers(c, l => kindOf(l) === 'steam', `dời hơi nước xuất hiện trước tiếp xúc`);
    }
    const cc = work.find(c => c.from === tc);
    if (cc) {
      const P = contactPoint(cc) ?? [W / 2, H / 2];
      const has = (k, st) => cc.fx.some(fx => fx.kind === k && (!st || fx.style === st));
      for (const fx of cc.fx) if (fx.kind === 'slashWave' && (fx.style === 'shockwave' || fx.style === 'burst-ring')) { fx.x = r1(P[0]); fx.y = r1(P[1]); fx.from = tc; fx.to = Math.min(cc.to, tc + 30); }
      if (!has('slashWave', 'shockwave') && !has('slashWave', 'burst-ring')) cc.fx.push({ kind: 'slashWave', style: 'shockwave', color: 'cyan', x: r1(P[0]), y: r1(P[1]), angle: 0, from: tc, to: Math.min(cc.to, tc + 30) });
      if (!has('flash')) cc.fx.push({ kind: 'flash', color: 'white', from: tc, to: Math.min(cc.to, tc + 8) });
      if (!cc.fx.some(fx => fx.kind === 'particles' && fx.preset === 'smoke')) cc.fx.push({ kind: 'particles', preset: 'smoke', opacity: 0.85, from: tc + 3, to: cc.to });
      for (const L of cc.layers.filter(isChar)) if (roleOf(L) === targetRole) { L.o = 1; if (L.end) L.end.o = 1; }
      if (steamId != null) {
        const si = I(steamId), g = tGeom(cc, cc.from);
        const limitX = g ? (sE < 0 ? g.headBox[0] - 0.3 * g.faceW : g.headBox[2] + 0.3 * g.faceW) : (sE < 0 ? W : 0);
        const avail = clamp(sE < 0 ? limitX : W - limitX, 300, W), hMax = Math.min(avail * si.h / si.w, 0.9 * H);
        const cloud = si.cloud; // native anchor of the cloud
        const place = hh => {
          const ww = hh * si.w / si.h;
          const edge = sE < 0 ? Math.min(limitX, P[0] + 0.5 * ww) : Math.max(limitX, P[0] - 0.5 * ww); // edge toward the target
          const cx = clamp(edge + sE * 0.5 * ww, ww / 2, W - ww / 2);
          const cy = P[1] - (cloud[1] - si.h / 2) * hh / si.h;
          return [cx, clamp(cy, 0.4 * hh, H - 0.4 * hh)];
        };
        const inSteam = cc.layers.filter(l => kindOf(l) === 'steam');
        removeLayers(cc, l => kindOf(l) === 'steam');
        const h0 = 0.3 * hMax, [x0, y0] = place(h0), [x1, y1] = place(hMax);
        cc.layers.push({ aid: steamId, x: x0, y: y0, h: h0, r: 0, z: zTop(cc) + 1, flip: 0, o: inSteam[0]?.o ?? 0.96, end: { x: x1, y: y1, h: hMax, r: 0, o: inSteam[0]?.o ?? 0.96 }, src: 'plan' });
        log.push(`${cc.id}: hơi nước bùng tại điểm gặp từ frame ${tc}, lớn dần, mép phía người đón dừng trước mặt`);
      }
      log.push(`${cc.id}: flash + sóng xung kích tại điểm gặp (${Math.round(P[0])},${Math.round(P[1])}) từ frame ${tc}`);
      // post cuts: steam keeps growing, stays in frame
      let prevH = cc.layers.find(l => kindOf(l) === 'steam')?.end?.h ?? null;
      for (const c of work.filter(x => x.from > tc)) {
        for (const L of c.layers.filter(l => kindOf(l) === 'steam')) {
          const si = I(L.aid), hFit = Math.min(W * si.h / si.w, H);
          const hEnd = clamp(Math.max(L.end?.h ?? L.h, L.h), prevH ?? 0, hFit), hSt = clamp(prevH ?? L.h, 0, hEnd);
          const fit = (x, y, hh) => { const ww = hh * si.w / si.h; return [clamp(x, ww / 2, W - ww / 2), clamp(y, hh / 2, H - hh / 2)]; };
          const [xs, ys] = fit(L.x, L.y, hSt), [xe, ye] = fit(L.end?.x ?? L.x, L.end?.y ?? L.y, hEnd);
          Object.assign(L, { x: xs, y: ys, h: hSt, end: { x: xe, y: ye, h: hEnd, r: L.end?.r ?? L.r, o: L.end?.o ?? L.o } });
          prevH = hEnd;
          log.push(`${c.id}: hơi nước tiếp tục lớn (${Math.round(hSt)}→${Math.round(hEnd)}), giữ trong khung`);
        }
      }
    }
  }

  // ---- 8. overlays attached to moved layers follow them (aura on a character, aura around the fireball)
  // (input positions are compared with planned positions at mid-cut; regenerated FX are skipped)
  return { work, log, unsolved, sides: { sE, sT }, projPlaced };
}

