// C: turn audit failures into feedback the director model can act on, and try fixed patches on copies of a take.
// A feedback item is { cutId, frame, rule, expected, observed, delta, owner, allowedOps, text }; text follows the style
// of the C3 review instructions (scratch/C3-E2-handoff/C3-instructions.txt): which cut, which layer, what to change.
// Patches are deterministic edits of the take JSON; every attempt is rolled back when timing breaks, a new fail appears
// or an edit lands outside its scope. Nothing here calls a model.
import { compileFrameIR } from '../../canvas-renderer/frame-ir.mjs';
import { buildScene } from './adapter.mjs';
import { checkTimeline, cutFrames } from './contract.mjs';
import { RULES } from './criteria.mjs';

const r1 = v => Math.round(v * 10) / 10;
const beatOf = id => id.split('.')[0];
const L = { asset: 0, cx: 1, cy: 2, h: 3, rot: 4, z: 5, flip: 6, op: 7, end: 8 };

/** Feedback items for failed findings. Rules a fixed patch cannot repair keep allowedOps [] and owner 'director'. */
export function toFeedback(findings, take) {
  const items = [];
  for (const f of findings.filter(x => x.status === 'fail')) {
    const cut = take.cuts.find(c => c.id === f.cutId), ev = f.evidence ?? {};
    const lay = i => (i == null || !cut?.layers[i] ? null : `layer ${i} (asset ${cut.layers[i][0]})`);
    const base = { cutId: f.cutId, frame: f.frame, rule: f.rule, observed: f.observed };
    if (f.rule === 'S1' && ev.delta && !ev.wrongEmitter) {
      items.push({ ...base, expected: `đầu phát trùng miệng nhân vật tại (${ev.mouth.join(', ')})`, delta: { translate: ev.delta }, owner: lay(ev.layer), layer: ev.layer, allowedOps: ['translate'],
        text: `${f.cutId}: dời ${lay(ev.layer)} ${ev.delta[0]} px ngang, ${ev.delta[1]} px dọc để đầu phát nằm ở miệng.` });
    } else if (f.rule === 'D1' && ev.motion && Math.hypot(...ev.motion) >= 30) {
      items.push({ ...base, expected: `bay về phía ${ev.expectedSide > 0 ? 'phải' : 'trái'}`, delta: { swapKeys: true }, owner: lay(ev.layer), layer: ev.layer, allowedOps: ['swapKeys'],
        text: `${f.cutId}: đảo điểm đầu và điểm cuối của ${lay(ev.layer)} để nó bay về phía đối thủ.` });
    } else if (f.rule === 'D1' && ev.front) {
      items.push({ ...base, expected: `hình hướng về phía ${ev.expectedSide > 0 ? 'phải' : 'trái'}`, delta: { mirror: true }, owner: lay(ev.layer), layer: ev.layer, allowedOps: ['mirror'],
        text: `${f.cutId}: lật ngang ${lay(ev.layer)} (đổi dấu góc xoay) để đầu hướng về đối thủ.` });
    } else if (f.rule === 'D2' && ev.front && ev.motion) {
      const [fx, fy] = ev.front, [mx, my] = ev.motion;
      const deg = r1(Math.atan2(fx * my - fy * mx, fx * mx + fy * my) * 180 / Math.PI);
      items.push({ ...base, expected: 'đầu sáng chỉ theo hướng bay', delta: { rotate: deg }, owner: lay(ev.layer), layer: ev.layer, allowedOps: ['rotate'],
        text: `${f.cutId}: xoay ${lay(ev.layer)} thêm ${deg}° để đầu chỉ theo hướng bay.` });
    } else if (f.rule === 'F1' && ev.occluder != null && ev.face != null) {
      items.push({ ...base, expected: `mặt bị che dưới ${Math.round(ev.limit * 100)}%`, delta: { zBelow: ev.face }, owner: lay(ev.occluder), layer: ev.occluder, allowedOps: ['reorderZ'],
        text: `${f.cutId}: đưa ${lay(ev.occluder)} xuống sau ${lay(ev.face)} để không che mặt.` });
    } else if (f.rule === 'F2' && ev.delta) {
      items.push({ ...base, expected: 'mặt nằm trong khung (trừ cắt trán cận cảnh)', delta: { translate: ev.delta }, owner: lay(ev.layer), layer: ev.layer, allowedOps: ['translate'],
        text: `${f.cutId}: dời ${lay(ev.layer)} ${ev.delta[0]} px ngang, ${ev.delta[1]} px dọc để mặt vào khung.` });
    } else if (f.rule === 'M1') {
      items.push({ ...base, expected: 'không có sương/khói trước va chạm', delta: { removeMist: true }, owner: `cut ${f.cutId} fx`, layer: null, allowedOps: ['removeMist'],
        text: `${f.cutId}: bỏ khói/sương ở cut này, sương chỉ đến sau khi lửa chạm nước.` });
    } else {
      items.push({ ...base, expected: RULES[f.rule]?.name ?? f.rule, delta: null, owner: 'director', layer: ev.layer ?? null, allowedOps: [],
        text: `${f.cutId}: ${f.observed}. Cần đạo diễn dựng lại, không vá cố định được.` });
    }
  }
  return items;
}

const isMist = fx => (fx.kind === 'particles' && fx.preset === 'smoke' && (fx.opacity ?? 1) >= 0.5) || (fx.kind === 'foreground' && /mist/.test(fx.preset ?? ''));

function editLayer(l, op, d, take, cut) {
  const n = [...l]; const end = n[L.end] ? { ...n[L.end] } : null;
  if (op === 'translate') { n[L.cx] += d.translate[0]; n[L.cy] += d.translate[1]; if (end) { end.x += d.translate[0]; end.y += d.translate[1]; } }
  else if (op === 'rotate') { n[L.rot] = r1((n[L.rot] ?? 0) + d.rotate); if (end) end.r = r1((end.r ?? 0) + d.rotate); }
  else if (op === 'mirror') { n[L.flip] = n[L.flip] ? 0 : 1; n[L.rot] = -(n[L.rot] ?? 0); if (end) end.r = -(end.r ?? 0); }
  else if (op === 'swapKeys' && end) { const s = { x: n[L.cx], y: n[L.cy], h: n[L.h], r: n[L.rot] ?? 0, o: n[L.op] ?? 1 }; n[L.cx] = end.x; n[L.cy] = end.y; n[L.h] = end.h; n[L.rot] = end.r; n[L.op] = end.o; Object.assign(end, s); }
  else if (op === 'reorderZ') { const face = cut.layers[d.zBelow]; n[L.z] = (face[L.z] ?? d.zBelow) - 0.5; }
  if (end) n[L.end] = end;
  return n;
}

/**
 * Apply one item. scope 'cut' edits the owner layer of that cut only; scope 'beat' applies the same operation to every
 * layer of the same asset in every cut of the beat (and removes mist from the whole beat for M1).
 * Returns { take, edits:[{cutId, layer, op}] } or null when the item has no fixed patch.
 */
export function applyItem(take, item, scope = 'cut') {
  const op = item.allowedOps[0];
  if (!op) return null;
  const t = structuredClone(take), edits = [];
  const src = t.cuts.find(c => c.id === item.cutId);
  const targets = scope === 'beat' ? t.cuts.filter(c => beatOf(c.id) === beatOf(item.cutId)) : [src];
  const asset = item.layer != null ? src.layers[item.layer][L.asset] : null;
  for (const c of targets) {
    if (op === 'removeMist') {
      const before = c.fx.length; c.fx = c.fx.filter(fx => !isMist(fx));
      const steam = c.layers.map((l, i) => [l, i]).filter(([l]) => [103].includes(l[L.asset]));
      for (const [, i] of steam.reverse()) { c.layers.splice(i, 1); edits.push({ cutId: c.id, layer: i, op: 'removeSteamLayer' }); }
      if (c.fx.length !== before) edits.push({ cutId: c.id, layer: null, op });
      continue;
    }
    c.layers.forEach((l, i) => {
      const own = c === src ? i === item.layer : l[L.asset] === asset;
      if (!own) return;
      if (op === 'reorderZ' && c !== src) return; // the face layer index only holds in the cut that was measured
      c.layers[i] = editLayer(l, op, item.delta, t, c); edits.push({ cutId: c.id, layer: i, op });
    });
  }
  return { take: t, edits };
}

/** Edits outside the allowed cuts, fields or ops; and timing changes. */
export function scopeViolations(before, after, allowedCuts, allowedOps) {
  const v = [];
  if (before.cuts.length !== after.cuts.length) v.push('số cut đổi');
  before.cuts.forEach((b, i) => {
    const a = after.cuts[i];
    if (!a || a.id !== b.id || a.from !== b.from || a.to !== b.to) v.push(`${b.id}: đổi id hoặc thời gian`);
    if (a && a.intent !== b.intent) v.push(`${b.id}: đổi intent`);
    const changed = JSON.stringify(a?.layers) !== JSON.stringify(b.layers) || JSON.stringify(a?.fx) !== JSON.stringify(b.fx);
    if (changed && !allowedCuts.includes(b.id)) v.push(`${b.id}: sửa ngoài phạm vi`);
    if (a && JSON.stringify(a.fx) !== JSON.stringify(b.fx) && !allowedOps.includes('removeMist')) v.push(`${b.id}: sửa fx ngoài quyền`);
    if (a && a.layers.length !== b.layers.length && !allowedOps.includes('removeMist')) v.push(`${b.id}: thêm/bớt layer ngoài quyền`);
  });
  if (JSON.stringify(after.review) !== JSON.stringify(before.review)) v.push('đổi review');
  return v;
}

/** Contract frames (from, mid, to-1 of each cut) whose compiled frame differs: the images that need a new capture. */
export function framesToRecapture(before, after, { template, assets }) {
  const a = buildScene(before, { template, assets, tag: 'R' }).scene, b = buildScene(after, { template, assets, tag: 'R' }).scene;
  const out = [];
  for (const c of before.cuts) for (const f of cutFrames(c)) {
    if (JSON.stringify(compileFrameIR(a, f)) !== JSON.stringify(compileFrameIR(b, f))) out.push(f);
  }
  return out;
}

const sevKey = f => `${f.cutId}|${RULES[f.rule]?.category ?? f.rule}`;

/**
 * Feedback loop on a copy: audit, patch every fixable fail one at a time, re-audit, roll back an attempt that breaks
 * timing, adds a fail in a (cut, category) that was not failing, or edits outside its scope. Up to `rounds` passes.
 * focus / focusCategory: only items of these cuts and that rule category are patched (a labelled case patches its own
 * defect, not the baseline's other defects).
 */
export function runLoop(take, { auditFn, template, assets, scope = 'cut', rounds = 3, focus = null, focusCategory = null }) {
  let cur = structuredClone(take), findings = auditFn(cur);
  const start = findings, log = [];
  for (let round = 1; round <= rounds; round++) {
    const items = toFeedback(findings, cur).filter(i => i.allowedOps.length && (!focus || focus.includes(i.cutId)) && (!focusCategory || RULES[i.rule]?.category === focusCategory));
    if (!items.length) break;
    let progressed = false;
    for (const item of items) {
      // items come from the audit at the start of the round; an earlier patch (beat scope) may already have fixed this one
      if (!findings.some(f => f.cutId === item.cutId && f.rule === item.rule && f.status === 'fail')) { log.push({ round, item, result: 'already-fixed' }); continue; }
      const res = applyItem(cur, item, scope);
      if (!res || !res.edits.length) { log.push({ round, item, result: 'no-op' }); continue; }
      const allowedCuts = scope === 'beat' ? cur.cuts.filter(c => beatOf(c.id) === beatOf(item.cutId)).map(c => c.id) : [item.cutId];
      const reasons = [];
      const timing = checkTimeline(res.take, template, assets);
      if (!timing.ok) reasons.push(`thời gian/contract hỏng: ${timing.errors.slice(0, 2).join('; ')}`);
      reasons.push(...scopeViolations(cur, res.take, allowedCuts, item.allowedOps));
      const after = reasons.length ? null : auditFn(res.take);
      if (after) {
        const failing = new Set(findings.filter(f => f.status === 'fail').map(sevKey));
        const fresh = after.filter(f => f.status === 'fail' && !failing.has(sevKey(f)));
        if (fresh.length) reasons.push(`lỗi mới: ${fresh.map(f => `${f.cutId} ${f.rule}`).join(', ')}`);
      }
      if (reasons.length) { log.push({ round, item, result: 'rollback', reasons, edits: res.edits }); continue; }
      const fixed = !after.some(f => f.cutId === item.cutId && f.rule === item.rule && f.status === 'fail');
      log.push({ round, item, result: fixed ? 'fixed' : 'applied-not-fixed', edits: res.edits });
      cur = res.take; findings = after; progressed = true;
    }
    if (!progressed) break;
  }
  const touched = [...new Set(log.filter(x => x.result === 'fixed' || x.result === 'applied-not-fixed').flatMap(x => x.edits.map(e => e.cutId)))];
  return { take: cur, before: start, after: findings, log, cutsTouched: touched, recapture: framesToRecapture(take, cur, { template, assets }) };
}

/**
 * Placement gap (px) between one cut in two takes: layers are paired by asset id (k-th occurrence), each layer's four
 * screen corners are compared as an unordered set (a 180° turn of a near-square image counts as the same footprint), at
 * the cut's contract frames. Orientation of the image is judged on the rendered pictures, not here.
 */
export function twinDistance(a, b, cutId, { template, assets }) {
  const sa = buildScene(a, { template, assets, tag: 'W' }), sb = buildScene(b, { template, assets, tag: 'W' });
  const ca = a.cuts.find(c => c.id === cutId), cb = b.cuts.find(c => c.id === cutId);
  const ids = s => { const seen = new Map(); return [...s.layerMeta.entries()].filter(([, m]) => m.cutId === cutId).sort((x, y) => x[1].index - y[1].index)
    .map(([id, m]) => { const k = seen.get(m.assetId) ?? 0; seen.set(m.assetId, k + 1); return [`${m.assetId}#${k}`, id, m.assetId]; }); };
  const ia = ids(sa), ib = new Map(ids(sb).map(([key, id]) => [key, id]));
  if (ia.length !== ib.size || ia.some(([key]) => !ib.has(key))) return { px: null, sameFx: JSON.stringify(ca.fx) === JSON.stringify(cb.fx), note: 'khác tập layer' };
  const corners = (L, as) => [[0, 0], [as.width, 0], [as.width, as.height], [0, as.height]].map(([x, y]) => [L.matrix[0] * x + L.matrix[2] * y + L.matrix[4], L.matrix[1] * x + L.matrix[3] * y + L.matrix[5]]);
  let worst = 0;
  for (const f of cutFrames(ca)) {
    const la = new Map(compileFrameIR(sa.scene, f).layers.map(x => [x.id, x])), lb = new Map(compileFrameIR(sb.scene, f).layers.map(x => [x.id, x]));
    for (const [key, id, assetId] of ia) {
      const A = la.get(id), B = lb.get(ib.get(key)); if (!A || !B) continue;
      const pa = corners(A, assets[assetId]), pb = corners(B, assets[assetId]);
      for (const p of pa) worst = Math.max(worst, Math.min(...pb.map(q => Math.hypot(p[0] - q[0], p[1] - q[1]))));
    }
  }
  return { px: r1(worst), sameFx: JSON.stringify(ca.fx) === JSON.stringify(cb.fx) };
}

/**
 * Feedback study on labelled cases: for each case and scope, run the loop and report whether the target defect was
 * fixed by the audit's own re-check, how far the patched cut ends from its clean twin (an independent check built from
 * the case construction), rollbacks, new fails, cuts touched and contract images to recapture.
 */
export function evaluateFeedback(cases, { auditFn, template, assets, scopes = ['cut', 'beat'], twinTolerancePx = 25, twins = cases }) {
  const byId = new Map(twins.map(c => [c.id, c]));
  const rows = [];
  for (const k of cases) for (const scope of scopes) {
    const res = runLoop(k.take, { auditFn, template, assets, scope, focus: [k.cutId], focusCategory: k.category });
    const cat = k.category;
    const failIn = list => list.some(f => f.cutId === k.cutId && f.status === 'fail' && RULES[f.rule]?.category === cat);
    const twin = k.pair ? byId.get(k.pair) : null;
    const tw = twin ? twinDistance(res.take, twin.take, k.cutId, { template, assets }) : null;
    const failsBefore = new Set(res.before.filter(f => f.status === 'fail').map(sevKey));
    rows.push({
      case: k.id, label: k.label, category: cat, cutId: k.cutId, holdout: k.holdout, scope,
      targetBefore: failIn(res.before), targetAfter: failIn(res.after),
      fixedByAudit: failIn(res.before) && !failIn(res.after),
      twin: k.pair ?? null, twinPx: tw?.px ?? null, twinFx: tw?.sameFx ?? null,
      matchesTwin: tw ? tw.px != null && tw.px <= twinTolerancePx && tw.sameFx : null,
      newFails: res.after.filter(f => f.status === 'fail' && !failsBefore.has(sevKey(f))).map(f => `${f.cutId} ${f.rule}`),
      applied: res.log.filter(x => x.result === 'fixed' || x.result === 'applied-not-fixed').length,
      rollbacks: res.log.filter(x => x.result === 'rollback').map(x => x.reasons.join('; ')),
      directorOnly: toFeedback(res.after, res.take).filter(i => !i.allowedOps.length).length,
      cutsTouched: res.cutsTouched, recapture: res.recapture.length,
    });
  }
  return rows;
}
