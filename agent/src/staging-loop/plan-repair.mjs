// Bounded geometric repair of a composed scene plan, driven by visual-audit findings.
// It never edits the director's JSON or the locks: it emits an overlay (field changes on a copy of the composed plan,
// each with its reason and the finding that asked for it). The baseline is the plan without the overlay, so the overlay
// is the on/off switch. Location data comes from set marks, prop sizes from prop-sizes.json; nothing here names a scene,
// a character or a location. Camera, timing, dialogue, poses and identities are never touched.
import { depthGeometry } from '../../../studio/src/scene-compiler/placement.mjs';
import { DEFAULT_STAGE, FRONT_PROP_Z } from '../../../studio/src/scene-compiler/constants.mjs';
import { inPolygon, personHeightAt, polyBox } from './set-marks.mjs';
import { frameLayers, layerRoles } from './visual-audit.mjs';

export const REPAIR = Object.freeze({ floorMargin: 18, approachGap: 0.5, rescaleAbove: 0.03 });
const SEVERITY_WEIGHT = { error: 3, warning: 1 };

// ---------- overlay ----------
const getAt = (o, path) => path.reduce((v, k) => v?.[k], o);
export function applyOverlay(plan, overlay) {
  const out = structuredClone(plan), removes = [];
  for (const op of overlay.ops) {
    if (op.op === 'remove') { removes.push(op); continue; }
    const parent = getAt(out, op.path.slice(0, -1));
    if (!parent) throw new Error(`overlay path missing: ${op.path.join('.')}`);
    if (op.value === undefined) delete parent[op.path.at(-1)]; else parent[op.path.at(-1)] = op.value;
  }
  // removals last, highest index first, so the paths of the other operations stay valid
  removes.sort((a, b) => b.path.at(-1) - a.path.at(-1));
  for (const op of removes) getAt(out, op.path.slice(0, -1)).splice(op.path.at(-1), 1);
  return out;
}
const mergeOps = (...lists) => {
  const byPath = new Map();
  for (const op of lists.flat()) byPath.set(`${op.op}:${op.path.join('.')}`, op);
  return [...byPath.values()];
};

// ---------- geometry of the compiler's depth model (read from the compiler, not copied) ----------
function stageModel(groundY) {
  const S = { ...DEFAULT_STAGE, groundY };
  const rise = S.groundY - depthGeometry(S, 1, 1, 0).y;
  return {
    S, rise,
    depthOfY: (y, yOffset = 0) => Math.max(0, Math.min(1, (S.groundY + yOffset - y) / rise)),
    scaleAt: d => depthGeometry(S, d, 100000, 0).h / 100000,
  };
}
const perspective = (marks, y) => personHeightAt(marks, y) / marks.depth.refHeight;
const floorBand = marks => {
  const b = polyBox(marks.floor.polygon);
  return { yMin: marks.floor.backEdgeY + REPAIR.floorMargin, yMax: b.y1 - 4 };
};
const standable = (marks, x, y) => inPolygon([x, y], marks.floor.polygon) && !(marks.noStand ?? []).some(n => inPolygon([x, y], n.polygon));

function planActorPath(plan, beatId, cutIndex, who) {
  const bi = plan.beats.findIndex(b => b.id === beatId), ai = plan.beats[bi]?.cuts?.[cutIndex]?.actors?.findIndex(a => a.who === who);
  return ai >= 0 ? ['beats', bi, 'cuts', cutIndex, 'actors', ai] : null;
}
/** The plan entry that places a prop in this cut: the latest entry at or before it with the same key. */
function governingPropPath(plan, beatId, cutIndex, propId) {
  const flat = [];
  plan.beats.forEach((b, bi) => (b.cuts ?? []).forEach((c, ci) => flat.push({ b, bi, c, ci })));
  const at = flat.findIndex(f => f.b.id === beatId && f.ci === cutIndex);
  for (let i = at; i >= 0; i--) {
    const props = flat[i].c.props ?? [];
    const pi = props.findIndex(p => (p.id ?? `${p.prop}:${p.item ?? 0}`) === propId);
    if (pi >= 0) return ['beats', flat[i].bi, 'cuts', flat[i].ci, 'props', pi];
  }
  return null;
}

// ---------- fixes: each returns overlay operations ----------

/** C10: a cut entry that names the catalog asset of a stage alias, without the alias id, is that same object. */
export function fixPropIdentity(plan) {
  const aliasOf = new Map(), ops = [];
  for (const b of plan.beats) for (const c of b.cuts ?? []) for (const p of c.props ?? []) if (p.id && !aliasOf.has(p.prop)) aliasOf.set(p.prop, p.id);
  plan.beats.forEach((b, bi) => (b.cuts ?? []).forEach((c, ci) => (c.props ?? []).forEach((p, pi) => {
    const alias = !p.id && aliasOf.get(p.prop);
    if (!alias) return;
    const base = ['beats', bi, 'cuts', ci, 'props'], own = (c.props ?? []).findIndex(q => q.id === alias);
    if (own >= 0) {
      // the same cut defines the alias and repositions it: one object, at the repositioned place
      for (const k of ['at', 'y', 'enter', 'exit']) if (p[k] !== undefined) ops.push({ op: 'set', path: [...base, own, k], value: p[k], from: c.props[own][k], code: 'C10', reason: `cùng một vật "${alias}": đạo diễn dời nó tới ${p.at}` });
      ops.push({ op: 'remove', path: [...base, pi], from: p, code: 'C10', reason: `gộp vào "${alias}" (không xoá vật: đây là bản sao của cùng một vật)` });
    } else {
      ops.push({ op: 'set', path: [...base, pi, 'id'], value: alias, from: undefined, code: 'C10', reason: `tham chiếu tới vật dàn cảnh "${alias}", không phải vật mới` });
    }
  })));
  return ops;
}

/** V01/V02 actors: feet onto the floor, at the depth whose perspective matches their size; resize only when the floor
 * cannot hold that depth. Same rule for every cut, so continuity of size and position between cuts is kept. */
export function fixActorFloor({ plan, stageIR, marks }) {
  const ops = [], { yMin, yMax } = floorBand(marks), hz = marks.depth.horizonY, refY = marks.depth.refY;
  for (const cut of stageIR.cuts) {
    const M = stageModel(cut.groundY ?? DEFAULT_STAGE.groundY);
    for (const a of cut.actors) {
      if (a.framing && a.framing !== 'full') continue;
      if (standable(marks, a.x, a.y)) continue;
      const path = planActorPath(plan, cut.beatId, cut.cutIndex, a.who);
      if (!path) continue;
      const entry = getAt(plan, path), yOffset = entry.yOffset ?? 0;
      const d = M.depthOfY(a.y, yOffset), scale = M.scaleAt(d), H0 = a.h / scale;
      let y = hz + (a.h / H0) * (refY - hz), h = a.h;
      if (!(y >= yMin && y <= yMax && standable(marks, a.x, y))) {
        y = Math.max(yMin, Math.min(yMax, y));
        h = H0 * perspective(marks, y);
      }
      const why = `chân (${a.x}, ${a.y}) ngoài sàn đứng được → y ${Math.round(y)} (phối cảnh của nền: cao ${Math.round(h)} px ở đó)`;
      ops.push({ op: 'set', path: [...path, 'yOffset'], value: Math.round(yOffset + y - a.y), from: entry.yOffset, code: 'V02', reason: why });
      if (Math.abs(h / a.h - 1) > REPAIR.rescaleAbove) ops.push({ op: 'set', path: [...path, 'height'], value: Math.round(h / scale), from: entry.height, code: 'V02', reason: `${why}; sàn không có chỗ cho độ sâu cũ nên cỡ theo độ sâu mới` });
    }
  }
  return ops;
}

/** V02/V03 props: an object that belongs on a table goes onto the nearest table prop's top; real size from prop-sizes. */
export function fixPropSupport({ plan, stageIR, marks, sizes, roles }) {
  const ops = [];
  for (const cut of stageIR.cuts) {
    const tables = cut.props.filter(p => !p.held && sizes.byAsset[roles.assetOfPropId(p.id)]?.surface);
    const items = cut.props.filter(p => !p.held && sizes.byAsset[roles.assetOfPropId(p.id)]);
    const onTable = new Map();
    for (const p of items) {
      const spec = sizes.byAsset[roles.assetOfPropId(p.id)];
      if (spec.support === 'table') {
        if (!tables.length) continue; // nothing to stand on: reported, not invented
        const t = tables.reduce((best, q) => Math.abs(q.x - p.x) < Math.abs(best.x - p.x) ? q : best);
        onTable.set(t.id, [...(onTable.get(t.id) ?? []), p]);
      } else if (spec.support === 'floor') {
        const want = Math.round(spec.ratio * personHeightAt(marks, p.y));
        if (Math.abs(p.h / want - 1) > 0.35) {
          const path = governingPropPath(plan, cut.beatId, cut.cutIndex, p.id);
          if (path) ops.push({ op: 'set', path: [...path, 'height'], value: want, from: getAt(plan, path).height, code: 'V03', reason: `${spec.label}: cỡ thật ${want} px ở độ sâu này` });
        }
      }
    }
    for (const [tid, list] of onTable) {
      const t = tables.find(q => q.id === tid), surf = sizes.byAsset[roles.assetOfPropId(t.id)].surface;
      const w = t.w ?? t.h, x0 = t.x + (surf.xFrac[0] - 0.5) * w, x1 = t.x + (surf.xFrac[1] - 0.5) * w, y = Math.round(t.y - surf.fromBottom * t.h);
      list.sort((a, b) => a.x - b.x).forEach((p, i) => {
        const spec = sizes.byAsset[roles.assetOfPropId(p.id)], path = governingPropPath(plan, cut.beatId, cut.cutIndex, p.id);
        if (!path) return;
        const height = Math.round(spec.ratio * personHeightAt(marks, t.y)), entry = getAt(plan, path);
        // the whole object stands on the top, not its centre on the edge
        const half = ((p.w ?? p.h) * height / p.h) / 2, lo = x0 + half, hi = Math.max(lo, x1 - half);
        const at = Math.round(list.length === 1 ? Math.max(lo, Math.min(hi, p.x)) : lo + (hi - lo) * (list.length === 1 ? 0.5 : i / (list.length - 1)));
        const why = `${spec.label} đặt lên mặt "${tid}" (mặt bàn y ${y}), cỡ thật ${height} px`;
        ops.push({ op: 'set', path: [...path, 'at'], value: at, from: entry.at, code: 'V02', reason: why });
        ops.push({ op: 'set', path: [...path, 'y'], value: y, from: entry.y, code: 'V02', reason: why });
        ops.push({ op: 'set', path: [...path, 'height'], value: height, from: entry.height, code: 'V03', reason: why });
        ops.push({ op: 'set', path: [...path, 'z'], value: (t.z ?? 95) + 1, from: entry.z, code: 'V02', reason: 'vẽ trên mặt bàn, không sau bàn' });
      });
    }
  }
  return ops;
}

/** V06: a floor prop standing nearer than an actor it overlaps is drawn in front (FRONT_PROP_Z, the plan's set-dressing
 * convention); the actor stays where the story put them. */
export function fixDepthOrder({ plan, findings }) {
  const ops = [];
  for (const f of findings.filter(f => f.code === 'V06' && f.observed?.zProp !== undefined)) {
    const [propId] = f.subjects, [beatId, cutNo] = f.cut.split('.');
    const path = governingPropPath(plan, beatId, Number(cutNo) - 1, propId);
    if (!path) continue;
    const entry = getAt(plan, path), z = Math.max(entry.z ?? f.observed.zProp, FRONT_PROP_Z + (f.observed.zProp ?? 0));
    if ((entry.z ?? 0) >= FRONT_PROP_Z) continue;
    ops.push({ op: 'set', path: [...path, 'z'], value: z, from: entry.z, code: 'V06', reason: `${propId} đứng gần hơn ${f.subjects[1]} nên vẽ phía trước` });
  }
  return ops;
}

/** V07 approach: the director's step-in toward the person faced must end close to them. Moves the mover's mark for that
 * cut (later cuts that keep their place follow); left/right order is kept. */
export async function fixApproach({ plan, built, relationsFor, findings, mediaDirectory, roles }) {
  const ops = [];
  for (const f of findings.filter(f => f.code === 'V07')) {
    const [beatId, cutNo] = f.cut.split('.'), cutIndex = Number(cutNo) - 1;
    const r = relationsFor(beatId).find(r => r.type === 'approach' && r.cutIndex === cutIndex && r.a === f.subjects[0] && r.b === f.subjects[1]);
    if (!r) continue;
    const cut = built.stageIR.cuts.find(c => c.beatId === beatId && c.cutIndex === cutIndex);
    const a = cut.actors.find(x => x.who === r.a), b = cut.actors.find(x => x.who === r.b);
    const end = await frameLayers({ document: built.document, stageIR: built.stageIR, plan, frame: cut.to - 1, mediaDirectory, roles });
    const la = end.layers.find(l => l.who === r.a), lb = end.layers.find(l => l.who === r.b);
    if (!a || !b || !la || !lb) continue;
    const endX = (la.stage.x0 + la.stage.x1) / 2, partnerX = (lb.stage.x0 + lb.stage.x1) / 2, shift = endX - a.x;
    const hm = ((la.stage.y1 - la.stage.y0) + (lb.stage.y1 - lb.stage.y0)) / 2, side = Math.sign(endX - partnerX) || -1;
    const targetEnd = partnerX + side * REPAIR.approachGap * hm, path = planActorPath(plan, beatId, cutIndex, r.a);
    if (!path) continue;
    const entry = getAt(plan, path), motion = typeof entry.motion === 'string' ? { type: entry.motion } : { ...entry.motion };
    const travel = targetEnd - a.x, stepDir = a.x < 960 ? 1 : a.x > 960 ? -1 : 0;
    if (motion.type === 'step-in' && Math.sign(travel) === stepDir) {
      // the director's own step-in, walked far enough to arrive: the actor starts where the last cut left them (no jump
      // across the cut) and is seen crossing the floor; walking pace ~18 px/frame, at most half the cut
      const distance = Math.round(Math.abs(travel)), frames = Math.max(18, Math.min(Math.floor((cut.to - cut.from) / 2), Math.round(distance / 18)));
      ops.push({ op: 'set', path: [...path, 'motion'], value: { ...motion, distance, frames }, from: entry.motion, code: 'V07',
        reason: `${r.source}: step-in đi ${distance} px trong ${frames} khung để tới cách ${r.b} ${REPAIR.approachGap} lần chiều cao (trước: ${f.observed.gap})` });
    } else {
      ops.push({ op: 'set', path: [...path, 'at'], value: Math.round(targetEnd - shift), from: entry.at, code: 'V07',
        reason: `${r.source}: ${r.a} tiến tới cách ${r.b} ${REPAIR.approachGap} lần chiều cao ở cuối cut (trước: ${f.observed.gap})` });
    }
  }
  return ops;
}

/** V08: a floor prop drawn over a character's head or torso slides sideways, the shortest way, until it clears them,
 * staying on standable floor and off everyone else's upper body. */
export function fixPropClear({ plan, stageIR, audit, marks, originalPlan = plan }) {
  const ops = [], done = new Set();
  for (const f of uniqueFindings(audit).filter(f => f.code === 'V08')) {
    const [propId, who] = f.subjects, [beatId, cutNo] = f.cut.split('.'), cutIndex = Number(cutNo) - 1;
    const path = governingPropPath(plan, beatId, cutIndex, propId);
    if (!path || done.has(path.join('.'))) continue;
    // the plan's author put this object in front of people on purpose (set dressing, FRONT_PROP_Z): leave it
    const authored = governingPropPath(originalPlan, beatId, cutIndex, propId);
    if (authored && (getAt(originalPlan, authored).z ?? 0) >= FRONT_PROP_Z) continue;
    const g = audit.perFrame.find(p => p.frame === f.frame)?.geometry, cam = g?.camera;
    const irp = stageIR.cuts.find(c => c.beatId === beatId && c.cutIndex === cutIndex)?.props.find(p => p.id === propId);
    const pr = g?.props.find(p => p.id === propId), ac = g?.actors.find(a => a.who === who);
    if (!cam || !irp || !pr || !ac) continue;
    const st = b => ({ x0: (b.x0 - cam.ox) / cam.s, x1: (b.x1 - cam.ox) / cam.s, y0: (b.y0 - cam.oy) / cam.s, y1: (b.y1 - cam.oy) / cam.s });
    const upper = b => ({ ...b, y1: b.y0 + 0.6 * (b.y1 - b.y0) });
    const P = st(pr.screen), A = upper(st(ac.screen)), half = (P.x1 - P.x0) / 2, cx = (P.x0 + P.x1) / 2, gap = 12;
    const others = g.actors.filter(a => a.who !== who).map(a => upper(st(a.screen)));
    const options = [A.x0 - gap - half, A.x1 + gap + half].map(nx => Math.round(irp.x + nx - cx))
      .filter(x => standable(marks, x, irp.y) && !others.some(o => x - half < o.x1 && x + half > o.x0 && P.y0 < o.y1))
      .sort((a, b) => Math.abs(a - irp.x) - Math.abs(b - irp.x));
    if (!options.length) continue;
    done.add(path.join('.'));
    ops.push({ op: 'set', path: [...path, 'at'], value: options[0], from: getAt(plan, path).at, code: 'V08',
      reason: `${propId} che thân ${who} (${f.observed.body}); dời ngang ${options[0] - irp.x} px, vẫn trên sàn` });
  }
  return ops;
}

/** V04: a bubble over a face is sent to the other side of its speaker with the plan's own `speech.side` hint, away from
 * the covered face. Text, speaker and timing stay; the compiler still places the bubble. */
export function fixBubbleSide({ plan, stageIR, audit, roles }) {
  const ops = [];
  for (const f of uniqueFindings(audit).filter(f => f.code === 'V04')) {
    const [covered, bubbleId] = f.subjects, [beatId, cutNo] = f.cut.split('.'), cutIndex = Number(cutNo) - 1;
    const cut = stageIR.cuts.find(c => c.beatId === beatId && c.cutIndex === cutIndex), bubble = cut?.bubbles.find(b => b.id === bubbleId);
    const geo = audit.perFrame.find(p => p.frame === f.frame)?.geometry, face = geo?.actors.find(a => a.who === covered)?.face;
    const bi = plan.beats.findIndex(b => b.id === beatId), speech = plan.beats[bi]?.cuts?.[cutIndex]?.speech;
    if (!bubble || !face || !speech || Array.isArray(speech)) continue;
    const bubbleCx = bubble.left + bubble.width / 2, faceCx = (face.x0 + face.x1) / 2;
    const side = faceCx < bubbleCx ? 'right' : 'left';
    if (speech.side === side) continue;
    ops.push({ op: 'set', path: ['beats', bi, 'cuts', cutIndex, 'speech', 'side'], value: side, from: speech.side, code: 'V04',
      reason: `bóng thoại đè mặt ${covered} (${f.observed.faceCovered}) ở f${f.frame}: đặt bóng về phía ${side === 'right' ? 'phải' : 'trái'} của người nói` });
  }
  return mergeOps(ops);
}

// ---------- the loop ----------
export function scoreAudit(audit) {
  const unique = uniqueFindings(audit);
  return { weighted: unique.reduce((s, f) => s + (SEVERITY_WEIGHT[f.severity] ?? 1), 0), errors: unique.filter(f => f.severity === 'error').length, unique: unique.length };
}
export function uniqueFindings(audit) {
  const m = new Map();
  for (const f of audit.perFrame.flatMap(p => p.findings)) { const k = findingKey(f); if (!m.has(k)) m.set(k, f); }
  return [...m.values()];
}
export const findingKey = f => `${f.cut}|${f.code}|${[...f.subjects].map(String).sort().join('+')}`;

const FIX_FOR = {
  C10: 'propIdentity', V01: 'actorFloor', V02: ['actorFloor', 'propSupport'], V03: 'propSupport', V06: 'depthOrder', V07: 'approach', V04: 'bubbleSide', V08: 'propClear',
};
const NOT_AUTOMATIC = {
  V05: 'chưa có cách sửa tự động an toàn',
  V09: 'khung camera thuộc đạo diễn; không đổi camera',
  V10: 'hành động truyện: cần đạo diễn hoặc tài nguyên (tư thế), không sửa bằng hình học',
};

const repairableCode = code => Boolean(FIX_FOR[code]);

/** Same defect under another name: a duplicated prop merged into its alias keeps its asset; bubbles are named per cut. */
export function defectKey(f, assetOf) {
  const subject = s => /-speech-\d+$/.test(s) ? 'bubble' : assetOf(String(s)) ?? String(s);
  return `${f.cut}|${f.code}|${[...f.subjects].map(subject).sort().join('+')}`;
}
/** Errors in `after` that `before` did not have (same cut, code and subjects; props compared by asset). */
export function newErrors(before, after, assetOf) {
  const had = new Set(uniqueFindings(before).map(f => defectKey(f, assetOf)));
  return uniqueFindings(after).filter(f => f.severity === 'error' && !had.has(defectKey(f, assetOf)));
}
const assetOfPlan = (plan, cast) => {
  const roles = layerRoles({ stageIR: { cuts: [] }, plan });
  return id => cast.has(id) ? id : roles.assetOfPropId(id);
};

/**
 * Rounds: audit → classify → propose fixes → apply to a copy → compile and re-audit the same frames → keep or roll back.
 * A round is kept when the weighted score drops and every error it introduces is of a kind a fix exists for (the next
 * round repairs it). The result is judged against the baseline: if errors new against the baseline remain, the latest
 * kept state without any is returned instead, and the remaining ones are logged.
 * @param auditPlan async ({plan, out, marks, relationsFor}) => {built, audit}: same frames, same thresholds.
 */
export async function repairLoop({ plan, out, marks, sizes, relationsFor, rounds = 3, auditPlan, baseline, strict = false, skip = [] }) {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const t0 = Date.now(), log = { rounds: [], kept: 0, limits: { rounds }, notAutomatic: NOT_AUTOMATIC };
  const base = baseline ?? { ...(await auditPlan({ plan, out: `${out}/round-0`, marks, relationsFor })), out: `${out}/round-0` };
  const cast = new Set(Object.keys(plan.cast ?? {}));
  let best = base, overlay = { ops: [] }, bestPlan = plan;
  const states = [{ round: 0, best, overlay, plan }];
  log.baseline = scoreAudit(base.audit);
  for (let round = 1; round <= rounds; round++) {
    const findings = uniqueFindings(best.audit), roles = layerRoles({ stageIR: best.built.stageIR, plan: bestPlan });
    const groups = [...new Set(findings.flatMap(f => [FIX_FOR[f.code] ?? []].flat()))].filter(g => !skip.includes(g));
    const ctx = { plan: bestPlan, stageIR: best.built.stageIR, built: best.built, marks, sizes, roles, findings, relationsFor, audit: best.audit, originalPlan: plan, mediaDirectory: `${best.out}/media` };
    const proposals = {};
    if (groups.includes('propIdentity')) proposals.propIdentity = fixPropIdentity(bestPlan);
    // identity changes which prop object a fix addresses, so prop and bubble fixes wait for the next compile; actor
    // fixes do not depend on prop names and run in the same round
    const propsSettled = !proposals.propIdentity?.length;
    if (groups.includes('actorFloor')) proposals.actorFloor = fixActorFloor(ctx);
    if (groups.includes('approach')) proposals.approach = await fixApproach(ctx);
    if (propsSettled) {
      if (groups.includes('propSupport')) proposals.propSupport = fixPropSupport(ctx);
      if (groups.includes('depthOrder')) proposals.depthOrder = fixDepthOrder(ctx);
      if (groups.includes('bubbleSide')) proposals.bubbleSide = fixBubbleSide(ctx);
      if (groups.includes('propClear')) proposals.propClear = fixPropClear(ctx);
    }
    const apply = Object.keys(proposals).filter(k => proposals[k].length);
    if (!apply.length) { log.stop = `vòng ${round}: không nhóm sửa nào còn đề xuất thay đổi`; break; }
    const ops = apply.flatMap(k => proposals[k].map(op => ({ ...op, round, fix: k })));
    const trialOverlay = { ops: mergeOps(overlay.ops, ops) }, trialPlan = applyOverlay(plan, trialOverlay);
    const dir = `${out}/round-${round}`;
    const res = { ...(await auditPlan({ plan: trialPlan, out: dir, marks, relationsFor })), out: dir };
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/audit.json`, JSON.stringify(res.audit, null, 1));
    writeFileSync(`${dir}/plan.json`, JSON.stringify(trialPlan, null, 1));
    writeFileSync(`${dir}/overlay.json`, JSON.stringify(trialOverlay, null, 1));
    writeFileSync(`${dir}/compiled.json`, JSON.stringify({ document: res.built.document, stageIR: res.built.stageIR, source: res.built.source }));
    const before = scoreAudit(best.audit), after = scoreAudit(res.audit);
    const added = newErrors(best.audit, res.audit, assetOfPlan(trialPlan, cast)), unfixable = added.filter(f => !repairableCode(f.code));
    const keep = after.weighted < before.weighted && unfixable.length === 0;
    log.rounds.push({ round, fixes: apply, ops: ops.length, before, after,
      newErrors: added.map(f => ({ cut: f.cut, frame: f.frame, code: f.code, subjects: f.subjects, evidence: f.evidence, fixable: repairableCode(f.code) })),
      decision: keep ? 'giữ' : 'hoàn tác',
      reason: keep ? 'điểm giảm; lỗi mới (nếu có) đều có nhóm sửa cho vòng sau' : after.weighted >= before.weighted ? 'điểm không giảm' : 'sinh lỗi mới không có cách sửa tự động',
      ms: Date.now() - t0 });
    if (!keep) { log.stop = `vòng ${round} bị hoàn tác: ${log.rounds.at(-1).reason}`; break; }
    best = res; overlay = trialOverlay; bestPlan = trialPlan; log.kept = round;
    states.push({ round, best, overlay, plan: bestPlan });
  }
  // final judgement against the baseline. strict: the latest kept state with no error the baseline did not have;
  // otherwise the latest kept state, with its new errors listed for the report.
  let final = states.at(-1);
  log.newAgainstBaseline = newErrors(base.audit, final.best.audit, assetOfPlan(final.plan, cast)).map(f => ({ cut: f.cut, frame: f.frame, code: f.code, subjects: f.subjects, evidence: f.evidence }));
  if (strict) for (let i = states.length - 1; i >= 0; i--) {
    if (!newErrors(base.audit, states[i].best.audit, assetOfPlan(states[i].plan, cast)).length) { final = states[i]; break; }
  }
  log.mode = { strict, skip };
  log.returned = final.round;
  log.overlay = final.overlay;
  log.final = scoreAudit(final.best.audit);
  log.ms = Date.now() - t0;
  return { plan: final.plan, overlay: final.overlay, best: final.best, log };
}
