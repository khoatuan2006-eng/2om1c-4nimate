// Bước 2: chấm điểm chỗ đứng theo ràng buộc của truyện thay cho vị trí slot cố định.
// Mỗi beat có danh sách quan hệ đọc từ câu truyện (chạm, gần, tách, cạnh bàn, quay mặt, đạo cụ gần người dùng).
// Chi phí = các phép đo của bước 3 (layer-audit) có trọng số + vài điều mềm (giữ chỗ cũ khi truyện không bảo đi,
// giữ thứ tự trái/phải, khung cân, đạo cụ không chồng nhau). Tìm theo lưới, lần lượt từng lớp, vài vòng. Thuần, tất định.
import { inPolygon, polyBox, personHeightAt, tableById, layerBox, overlapArea, boxArea } from './set-marks.mjs';
import { auditFrame, auditCost } from './layer-audit.mjs';

const actorCandidates = marks => {
  const fb = polyBox(marks.floor.polygon), maxY = marks.frameLimits.subtitleBand[1] - 6, out = [];
  for (let y = marks.floor.backEdgeY + 5; y <= maxY; y += 5) for (let x = fb.x0; x <= fb.x1; x += 10) if (inPolygon([x, y], marks.floor.polygon)) out.push({ x, y });
  return out;
};
const propCandidates = (marks, support) => {
  if (support?.startsWith('table:')) {
    const t = tableById(marks, support.slice(6)), b = polyBox(t.top), out = [];
    for (let y = Math.ceil(b.y0); y <= b.y1; y += 6) for (let x = Math.ceil(b.x0); x <= b.x1; x += 8) if (inPolygon([x, y], t.top)) out.push({ x, y });
    return out;
  }
  return actorCandidates(marks);
};

function propHeight(marks, spec, y) {
  const k = marks.propScale?.[spec.scaleKey] ?? 0.2;
  if (spec.support?.startsWith('table:')) { const t = tableById(marks, spec.support.slice(6)); return personHeightAt(marks, (polyBox(t.footprint).y0 + t.frontY) / 2) * k; }
  return personHeightAt(marks, y) * k;
}

/** Dựng các lớp của khung từ vị trí; hướng nhìn của người theo quan hệ (quay về người mình nói/chạm), không có thì về phía người khác. */
export function buildFrame({ marks, pos, cast, props, sprites, relations = [] }) {
  const layers = [];
  for (const [id, c] of Object.entries(cast)) {
    const p = pos[id], h = Math.round(personHeightAt(marks, p.y) * (c.heightScale ?? 1));
    layers.push({ id, kind: 'actor', x: p.x, y: p.y, h, flip: false, sprite: sprites[c.sprite], heightScale: c.heightScale ?? 1 });
  }
  for (const [id, s] of Object.entries(props)) {
    const p = pos[id];
    layers.push({ id, kind: 'prop', x: p.x, y: p.y, h: Math.round(propHeight(marks, s, p.y)), flip: false, sprite: sprites[s.sprite], support: s.support, scaleKey: s.scaleKey });
  }
  const by = new Map(layers.map(l => [l.id, l]));
  for (const a of layers.filter(l => l.kind === 'actor')) {
    const rel = relations.find(r => (r.type === 'faces' || r.type === 'contact') && r.a === a.id) ?? relations.find(r => r.type === 'contact' && r.b === a.id);
    const target = rel ? by.get(rel.a === a.id ? rel.b : rel.a) : null;
    const others = layers.filter(l => l.kind === 'actor' && l.id !== a.id);
    const tx = target ? target.x : others.reduce((s, o) => s + o.x, 0) / Math.max(1, others.length);
    const want = Math.sign(tx - a.x) || 1, natural = a.sprite.facing === 'left' ? -1 : 1;
    a.flip = want !== natural;
  }
  return { layers, relations };
}

function softCost({ marks, frame, beat, prev, order }) {
  let c = 0;
  const moves = new Set(beat.moves ?? []);
  for (const l of frame.layers) {
    const p = prev?.[l.id];
    if (!p) continue;
    const d = Math.abs(l.x - p.x) + Math.abs(l.y - p.y);
    c += (moves.has(l.id) ? 2 : 15) * d / 100;
  }
  const by = new Map(frame.layers.map(l => [l.id, l]));
  if (order) for (let i = 1; i < order.length; i++) { const a = by.get(order[i - 1]), b = by.get(order[i]); if (a && b && a.x > b.x) c += 25; }
  const actors = frame.layers.filter(l => l.kind === 'actor');
  const mean = actors.reduce((s, a) => s + a.x, 0) / Math.max(1, actors.length);
  c += Math.abs(mean - 960) / 200 * 5;
  const ps = frame.layers.filter(l => l.kind === 'prop');
  for (const p of ps.filter(p => p.support?.startsWith('table:'))) {
    // đồ trên bàn: ưu tiên giữa mặt bàn, không nằm sát mép
    const t = tableById(marks, p.support.slice(6)), cx = t.top.reduce((s, q) => s + q[0], 0) / t.top.length, cy = t.top.reduce((s, q) => s + q[1], 0) / t.top.length;
    c += 3 * Math.hypot(p.x - cx, p.y - cy) / 100;
  }
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    const a = layerBox(ps[i]), b = layerBox(ps[j]), v = overlapArea(a, b) / Math.min(boxArea(a), boxArea(b));
    if (v > 0.1) c += 20 * v;
  }
  return c;
}

/**
 * @param beat { id, relations, moves?, order? }
 * @param prev vị trí beat trước {id:{x,y}} hoặc null
 * @param init vị trí khởi đầu khi không có prev
 * @returns { pos, frame, audit, cost, rounds }
 */
export function solveBeat({ marks, beat, cast, props, sprites, prev = null, init = null, rounds = 4 }) {
  const relations = beat.relations ?? [];
  const actorCands = actorCandidates(marks);
  const pos = {};
  for (const id of [...Object.keys(cast), ...Object.keys(props)]) pos[id] = { ...(prev?.[id] ?? init?.[id]) };
  const evalCost = p => {
    const frame = buildFrame({ marks, pos: p, cast, props, sprites, relations });
    const audit = auditFrame(frame, marks);
    return { frame, audit, cost: auditCost(audit) + softCost({ marks, frame, beat, prev, order: beat.order }) };
  };
  let best = evalCost(pos), r = 0;
  for (; r < rounds; r++) {
    let changed = false;
    // đạo cụ đã đặt ở beat trước nằm yên, trừ khi truyện của beat này bảo nó đi
    const free = Object.keys(pos).filter(id => cast[id] || !prev || (beat.moves ?? []).includes(id));
    for (const id of free) {
      const cands = cast[id] ? actorCands : propCandidates(marks, props[id].support);
      let localBest = null;
      for (const c of cands) {
        const trial = { ...pos, [id]: c };
        const e = evalCost(trial);
        if (!localBest || e.cost < localBest.e.cost - 1e-9) localBest = { c, e };
      }
      if (localBest && localBest.e.cost < best.cost - 1e-9) { pos[id] = localBest.c; best = localBest.e; changed = true; }
    }
    if (!changed) break;
  }
  return { pos, frame: best.frame, audit: best.audit, cost: Math.round(best.cost * 10) / 10, rounds: r + 1 };
}

/** Giải cả cảnh theo thứ tự beat; beat sau bắt đầu từ chỗ beat trước. */
export function solveScene({ marks, beats, cast, props, sprites, init }) {
  const out = [];
  let prev = null;
  for (const beat of beats) {
    const res = solveBeat({ marks, beat, cast, props, sprites, prev, init: prev ? null : init });
    out.push({ beat: beat.id, ...res });
    prev = res.pos;
  }
  return out;
}
