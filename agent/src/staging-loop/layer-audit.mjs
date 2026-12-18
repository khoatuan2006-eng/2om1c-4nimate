// Bước 3: sau khi dựng, đo lỗi trên từng lớp (người, đạo cụ, bóng thoại) bằng hình học trên các dấu của nền.
// Mỗi phép đo có mã, nhãn tiếng Việt, số đo và ngưỡng, để biết lớp nào sai và sai bao nhiêu.
// Hộp người/đạo cụ là hộp ảnh cắt (chưa theo đường viền alpha), nên "che" và "chồng" là ước lượng theo hộp.
import {
  inPolygon, distToPolygon, polyBox, overlapArea, boxArea, arrBox, personHeightAt, tableById,
  layerBox, faceBoxOfLayer, facingOf,
} from './set-marks.mjs';

export const CHECK_LABELS = Object.freeze({
  FEET_OFF_FLOOR: 'chân không nằm trên sàn',
  FEET_ON_TABLE: 'chân đặt lên bàn',
  ON_NO_STAND: 'đứng trên ghế/quầy phía sau',
  BEHIND_BG_TABLE: 'đứng sau bàn của nền nên bị vẽ đè lên bàn',
  SCALE_DEPTH: 'cỡ người không khớp độ sâu',
  OCCLUDER: 'chồng lên ghế bọc da phía trước',
  FRAME_EDGE: 'ra ngoài mép khung',
  SUBTITLE: 'chân hoặc mặt nằm dưới dải phụ đề',
  COVERED_BY_PROP: 'đạo cụ che thân',
  ACTOR_OVERLAP: 'hai người chồng lên nhau',
  BUBBLE_ON_FACE: 'bóng thoại đè lên mặt',
  PROP_SUPPORT: 'đạo cụ không nằm trên chỗ đỡ đúng',
  PROP_SCALE: 'cỡ đạo cụ không khớp người cùng độ sâu',
  CONTACT: 'hai người không đủ gần để chạm',
  NEAR: 'không ở gần như truyện kể',
  APART: 'chưa tách xa như truyện kể',
  BESIDE_TABLE: 'không ở cạnh bàn',
  FACES: 'không quay mặt về người kia',
  NEAR_PROP: 'đạo cụ không ở gần người dùng nó',
  PROP_HIDDEN: 'đạo cụ bị người đứng trước che gần hết',
});

// Trọng số khi bộ chấm điểm dùng lại các phép đo này làm chi phí.
export const CHECK_WEIGHTS = Object.freeze({
  FEET_OFF_FLOOR: 100, FEET_ON_TABLE: 100, ON_NO_STAND: 100, BEHIND_BG_TABLE: 60, OCCLUDER: 60, FRAME_EDGE: 60,
  SUBTITLE: 60, COVERED_BY_PROP: 40, ACTOR_OVERLAP: 40, BUBBLE_ON_FACE: 40, PROP_SUPPORT: 100,
  SCALE_DEPTH: 15, PROP_SCALE: 15, CONTACT: 40, NEAR: 30, APART: 30, BESIDE_TABLE: 30, FACES: 20, NEAR_PROP: 20, PROP_HIDDEN: 30,
});

const r2 = v => Math.round(v * 100) / 100;
const check = (code, ok, value, limit, excess = 0, extra = {}) => ({ code, label: CHECK_LABELS[code], ok, value, limit, excess: ok ? 0 : excess, ...extra });

function actorChecks(a, frame, marks) {
  const out = [], feet = [a.x, a.y], body = layerBox(a), area = boxArea(body);
  const dFloor = distToPolygon(feet, marks.floor.polygon);
  out.push(check('FEET_OFF_FLOOR', dFloor === 0, Math.round(dFloor), 0, dFloor / 50));
  const onTable = marks.tables.find(t => inPolygon(feet, t.footprint) || inPolygon(feet, t.top));
  out.push(check('FEET_ON_TABLE', !onTable, onTable?.id ?? null, null, 1));
  const ns = (marks.noStand ?? []).find(n => inPolygon(feet, n.polygon));
  out.push(check('ON_NO_STAND', !ns, ns?.id ?? null, null, 1));
  let behind = null;
  for (const t of marks.tables.filter(t => t.drawnIn === 'background')) {
    const tb = polyBox(t.top), ox0 = Math.max(body.x0, tb.x0), ox1 = Math.min(body.x1, tb.x1);
    if (onTable || ox1 <= ox0 || a.y < tb.y0) continue;
    // phía sau = chân cao hơn (y nhỏ hơn) cạnh trước của chân bàn tại chỗ hai hộp gặp nhau
    if (a.y >= frontEdgeY(t, (ox0 + ox1) / 2) - 4) continue;
    const ov = overlapArea(body, { ...tb, y1: t.frontY }) / area;
    if (ov > 0.02 && (!behind || ov > behind.ov)) behind = { id: t.id, ov };
  }
  out.push(check('BEHIND_BG_TABLE', !behind, behind ? `${behind.id} ${r2(behind.ov)}` : 0, 0.02, behind?.ov * 5));
  const want = personHeightAt(marks, a.y) * (a.heightScale ?? 1), ratio = a.h / want;
  out.push(check('SCALE_DEPTH', Math.abs(ratio - 1) <= 0.12, r2(ratio), '1±0.12', Math.abs(ratio - 1) * 3));
  let occ = 0, occId = null;
  for (const o of marks.occluders ?? []) { const v = overlapArea(body, arrBox(o.box)) / area; if (v > occ) { occ = v; occId = o.id; } }
  out.push(check('OCCLUDER', occ <= 0.05, occId ? `${occId} ${r2(occ)}` : 0, 0.05, occ * 5));
  const [sx0, sy0, sx1, sy1] = marks.frameLimits.safe;
  const outside = Math.max(0, sx0 - body.x0) + Math.max(0, body.x1 - sx1) + Math.max(0, sy0 - body.y0) + Math.max(0, body.y1 - sy1);
  out.push(check('FRAME_EDGE', outside === 0, Math.round(outside), 0, outside / 50));
  const band = marks.frameLimits.subtitleBand, face = faceBoxOfLayer(a);
  const underSub = a.y > band[1] - 4 || (face && overlapArea(face, arrBox(band)) > 0);
  out.push(check('SUBTITLE', !underSub, Math.round(a.y), `< ${band[1] - 4}`, (a.y - band[1] + 4) / 30 + 0.5));
  let cover = 0;
  for (const p of frame.layers.filter(l => l.kind === 'prop' && drawnAfter(l, a))) cover += overlapArea(layerBox(p), body);
  cover /= area;
  out.push(check('COVERED_BY_PROP', cover <= 0.06, r2(cover), 0.06, cover * 5));
  let worst = null;
  for (const b of frame.layers.filter(l => l.kind === 'actor' && l.id !== a.id)) {
    const bb = layerBox(b), v = overlapArea(body, bb) / Math.min(area, boxArea(bb));
    const allowed = isContactPair(frame, a.id, b.id) ? 0.55 : 0.25;
    if (!worst || v - allowed > worst.v - worst.allowed) worst = { id: b.id, v, allowed };
  }
  const ovOk = !worst || worst.v <= worst.allowed;
  out.push(check('ACTOR_OVERLAP', ovOk, worst ? `${worst.id} ${r2(worst.v)}` : 0, worst?.allowed ?? 0.25, worst ? (worst.v - worst.allowed) * 4 : 0));
  const onFace = face ? (frame.bubbles ?? []).reduce((s, b) => s + overlapArea(b.box, face), 0) / boxArea(face) : 0;
  out.push(check('BUBBLE_ON_FACE', onFace === 0, r2(onFace), 0, onFace * 3));
  return out;
}

/** y của cạnh trước chân bàn (nối hai chân gần người xem nhất) tại hoành độ x. */
export function frontEdgeY(table, x) {
  const [p, q] = [...table.footprint].sort((u, v) => v[1] - u[1]).slice(0, 2).sort((u, v) => u[0] - v[0]);
  const t = Math.max(0, Math.min(1, (x - p[0]) / (q[0] - p[0])));
  return p[1] + t * (q[1] - p[1]);
}

const drawnAfter = (p, a) => (p.z ?? p.y) > (a.z ?? a.y);
const isContactPair = (frame, x, y) => (frame.relations ?? []).some(r => r.type === 'contact' && [r.a, r.b].includes(x) && [r.a, r.b].includes(y));

function supportY(p, marks) {
  if (p.support?.startsWith('table:')) { const t = tableById(marks, p.support.slice(6)); return (polyBox(t.footprint).y0 + t.frontY) / 2; }
  return p.y;
}

function propChecks(p, frame, marks) {
  const out = [], base = [p.x, p.y];
  let ok = true, value = p.support ?? 'floor';
  if (p.support?.startsWith('table:')) ok = inPolygon(base, tableById(marks, p.support.slice(6)).top);
  else ok = inPolygon(base, marks.floor.polygon) && !marks.tables.some(t => inPolygon(base, t.footprint) || inPolygon(base, t.top));
  out.push(check('PROP_SUPPORT', ok, value, null, 1));
  const k = marks.propScale?.[p.scaleKey];
  if (k) {
    const want = personHeightAt(marks, supportY(p, marks)) * k, ratio = p.h / want;
    out.push(check('PROP_SCALE', Math.abs(ratio - 1) <= 0.35, r2(ratio), '1±0.35', Math.abs(ratio - 1)));
  }
  const pb = layerBox(p);
  let hidden = 0;
  for (const a of frame.layers.filter(l => l.kind === 'actor' && drawnAfter(l, p))) hidden += overlapArea(layerBox(a), pb);
  hidden = Math.min(1, hidden / boxArea(pb));
  out.push(check('PROP_HIDDEN', hidden <= 0.5, r2(hidden), 0.5, (hidden - 0.5) * 4));
  const [sx0, , sx1] = marks.frameLimits.safe, b = pb;
  const outside = Math.max(0, sx0 - b.x0) + Math.max(0, b.x1 - sx1);
  out.push(check('FRAME_EDGE', outside === 0, Math.round(outside), 0, outside / 50));
  return out;
}

function relationChecks(frame) {
  const by = new Map(frame.layers.map(l => [l.id, l])), out = [];
  for (const r of frame.relations ?? []) {
    const a = by.get(r.a), b = by.get(r.b ?? r.prop);
    if (r.type === 'contact' && a && b) {
      const hm = (a.h + b.h) / 2, gap = Math.abs(a.x - b.x) / hm, dy = Math.abs(a.y - b.y);
      const [lo, hi] = r.gap ?? [0.28, 0.45];
      const facing = facingOf(a) === Math.sign(b.x - a.x) && facingOf(b) === Math.sign(a.x - b.x);
      const ok = gap >= lo && gap <= hi && dy <= (r.maxDy ?? 25) && facing;
      out.push({ ...check('CONTACT', ok, `${r2(gap)}h, lệch sâu ${Math.round(dy)}px${facing ? '' : ', không quay vào nhau'}`, `${lo}–${hi}h`,
        Math.max(0, lo - gap, gap - hi) * 4 + Math.max(0, dy - (r.maxDy ?? 25)) / 25 + (facing ? 0 : 1)), layers: [r.a, r.b] });
    } else if ((r.type === 'near' || r.type === 'apart') && a && b) {
      const d = Math.abs(a.x - b.x) / ((a.h + b.h) / 2);
      const [lo, hi] = r.type === 'near' ? (r.dist ?? [0.4, 1.2]) : [r.min ?? 1, Infinity];
      const ok = d >= lo && d <= hi;
      out.push({ ...check(r.type === 'near' ? 'NEAR' : 'APART', ok, `${r2(d)}h`, r.type === 'near' ? `${lo}–${hi}h` : `≥ ${lo}h`, Math.max(0, lo - d, d - hi) * 2), layers: [r.a, r.b] });
    } else if (r.type === 'faces' && a && b) {
      const ok = facingOf(a) === Math.sign(b.x - a.x);
      out.push({ ...check('FACES', ok, ok ? 'có' : 'không', 'có', 1), layers: [r.a, r.b] });
    } else if (r.type === 'besideTable' && a) {
      // cạnh bàn: chân gần chân bàn, và người không che quá nửa mặt bàn (bàn phải còn nhìn thấy thì mới kể được "về bàn")
      const t = tableById(frame.marks, r.table), g = distToPolygon([a.x, a.y], t.footprint), tb = polyBox(t.top);
      const hides = a.y > t.frontY - 40 ? overlapArea(layerBox(a), tb) / boxArea(tb) : 0, maxHide = r.maxHide ?? 0.35;
      const ok = g <= (r.maxGap ?? 70) && !inPolygon([a.x, a.y], t.footprint) && hides <= maxHide;
      out.push({ ...check('BESIDE_TABLE', ok, `${Math.round(g)}px tới ${r.table}, che ${r2(hides)} mặt bàn`, `≤ ${r.maxGap ?? 70}px, che ≤ ${maxHide}`,
        Math.max(0, g - (r.maxGap ?? 70)) / 60 + Math.max(0, hides - maxHide) * 4), layers: [r.a] });
    } else if (r.type === 'nearProp' && a && b) {
      const d = Math.hypot(a.x - b.x, a.y - b.y) / a.h, max = r.max ?? 0.7;
      out.push({ ...check('NEAR_PROP', d <= max, `${r2(d)}h`, `≤ ${max}h`, Math.max(0, d - max) * 2), layers: [r.a, r.prop] });
    }
  }
  return out;
}

/**
 * @param frame { layers:[{id, kind:'actor'|'prop', x, y, h, flip, sprite:{w,h,face,facing}, heightScale?, support?, scaleKey?, z?}],
 *                bubbles:[{id, speaker, box}], relations:[…] }
 * @returns { layers:[{id, kind, checks}], relations:[…], errors, byCode }
 */
export function auditFrame(frame, marks) {
  const f = { ...frame, marks };
  const layers = frame.layers.map(l => ({ id: l.id, kind: l.kind, checks: l.kind === 'actor' ? actorChecks(l, f, marks) : propChecks(l, f, marks) }));
  const relations = relationChecks(f);
  const failed = [...layers.flatMap(l => l.checks.filter(c => !c.ok).map(c => ({ ...c, layer: l.id }))), ...relations.filter(c => !c.ok)];
  const byCode = {};
  for (const c of failed) byCode[c.code] = (byCode[c.code] ?? 0) + 1;
  return { layers, relations, errors: failed.length, failed, byCode };
}

/** Chi phí của một khung theo các phép đo (dùng cho bộ chấm điểm). */
export function auditCost(audit) {
  return audit.failed.reduce((s, c) => s + (CHECK_WEIGHTS[c.code] ?? 20) * (1 + (Number.isFinite(c.excess) ? c.excess : 1)), 0);
}
