// Agent C (continuity): checks across cut boundaries, used after compose and when a single candidate is graded against
// the original neighbours. Reads only the timeline geometry and the verified asset table (never intent).
//  C1 side: a character seen alone on both sides of a boundary jumps to the other half of the frame (180° rule)
//  C2 gaze: a character seen alone on both sides turns to face the other way
//  C3 motion: a flying FX of the same element and shape seen on both sides reverses its horizontal motion
//  C4 FX state: such an FX jumps back against its own motion by more than C.fxJumpBackPx while the framing is kept
// Findings: { cutId (later cut), frame (its first frame), rule, status, observed, evidence:{ boundary:[a,b] }, tier:5 }.
import { buildScene } from './adapter.mjs';
import { frameElements } from './geometry.mjs';
import { visibilityAt, meetsVisibility } from './visibility-v2.mjs';
import { whoOf, NATIVE_FACING } from './assets-verified.mjs';
import { VIS } from './criteria-v2.mjs';

export const C = Object.freeze({ sideJumpPx: 0.35 * 1920, motionMinPx: 6, fxJumpBackPx: 400, framingKeptPx: 150 });
const r1 = v => Math.round(v);

function snapshot(at, vis, f) {
  const els = at(f), v = vis(f);
  const chars = els.filter(e => e.role === 'character' && e.opacity >= 0.5 && (v.get(e.layerId)?.frameShare ?? 0) >= VIS.slivers)
    .map(e => ({ who: whoOf(e.assetId, e.asset).who, x: e.center[0], h: e.screenH, facing: (NATIVE_FACING[e.assetId] ?? 0) * Math.sign(e.matrix[0] || 1), layer: e.index, asset: e.assetId }));
  const fx = els.filter(e => e.role === 'projectile' && e.shape !== 'sea' && meetsVisibility(v.get(e.layerId)).ok).map(e => ({ key: `${e.element}-${e.shape}`, x: e.center[0], layerId: e.layerId, layer: e.index, asset: e.assetId }));
  return { chars, fx };
}

/** Continuity findings for every boundary of a take (or only `onlyBoundaries`, a Set of later cut ids). */
export function continuityFindings(take, ctx, { onlyBoundaries = null } = {}) {
  const { template, assets, masks, axes, cuts } = ctx;
  const { scene, layerMeta } = buildScene(take, { template, assets, tag: 'C' });
  const memo = new Map(), vm = new Map();
  const at = f => { if (!memo.has(f)) memo.set(f, frameElements(scene, layerMeta, assets, f, axes)); return memo.get(f); };
  const vis = f => { if (!vm.has(f)) vm.set(f, visibilityAt(at(f), masks)); return vm.get(f); };
  const out = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i], b = cuts[i + 1];
    if (onlyBoundaries && !onlyBoundaries.has(b.id)) continue;
    const fa = a.to - 1, fb = b.from, A = snapshot(at, vis, fa), B = snapshot(at, vis, fb);
    const push = (rule, status, observed, ev = {}) => out.push({ cutId: b.id, frame: fb, rule, status, observed, evidence: { kind: 'geometry', boundary: [a.id, b.id], frames: [fa, fb], ...ev }, tier: 5 });
    // C1 / C2 on characters seen once on each side
    const whos = new Set([...A.chars, ...B.chars].map(c => c.who).filter(w => w !== 'other'));
    let c1 = [], c2 = [];
    for (const w of whos) {
      const ca = A.chars.filter(c => c.who === w), cb = B.chars.filter(c => c.who === w);
      if (ca.length !== 1 || cb.length !== 1) continue;
      const [p, q] = [ca[0], cb[0]];
      if (Math.sign(p.x - 960) !== Math.sign(q.x - 960) && Math.abs(q.x - p.x) > C.sideJumpPx) c1.push(`${w} nhảy từ x ${r1(p.x)} sang x ${r1(q.x)}`);
      if (p.facing && q.facing && p.facing !== q.facing) c2.push(`${w} quay mặt ngược lại (layer ${p.layer} → ${q.layer})`);
    }
    push('C1', c1.length ? 'fail' : 'pass', c1.length ? `qua ranh ${a.id}|${b.id}: ${c1.join('; ')}` : 'giữ phía nhân vật');
    push('C2', c2.length ? 'fail' : 'pass', c2.length ? `qua ranh ${a.id}|${b.id}: ${c2.join('; ')}` : 'giữ hướng nhìn');
    // C3 / C4 on flying FX seen on both sides
    const keys = new Set(A.fx.map(x => x.key).filter(k => B.fx.some(y => y.key === k)));
    let c3 = [], c4 = [];
    // framing is kept only when some character seen once on each side stays put (≤150 px) at the same size (±20%)
    const framingKept = [...whos].some(w => { const ca = A.chars.filter(c => c.who === w), cb = B.chars.filter(c => c.who === w); return ca.length === 1 && cb.length === 1 && Math.abs(ca[0].x - cb[0].x) <= C.framingKeptPx && ca[0].h / cb[0].h >= 0.8 && ca[0].h / cb[0].h <= 1.25; });
    for (const k of keys) {
      const pa = A.fx.find(x => x.key === k), pb = B.fx.find(x => x.key === k);
      const xAt = (f, layerId) => at(f).find(e => e.layerId === layerId)?.center[0];
      const va = pa.x - (xAt(Math.max(a.from, fa - 3), pa.layerId) ?? pa.x), vb = (xAt(Math.min(b.to - 1, fb + 3), pb.layerId) ?? pb.x) - pb.x;
      if (Math.abs(va) >= C.motionMinPx && Math.abs(vb) >= C.motionMinPx && Math.sign(va) !== Math.sign(vb)) c3.push(`${k} bay ${va > 0 ? 'phải' : 'trái'} ở cuối ${a.id} rồi ${vb > 0 ? 'phải' : 'trái'} ở đầu ${b.id}`);
      const dir = Math.sign(va) || Math.sign(vb);
      if (dir && framingKept && (pb.x - pa.x) * dir < -C.fxJumpBackPx) c4.push(`${k} lùi ${r1(Math.abs(pb.x - pa.x))}px ngược hướng bay khi khung hình giữ nguyên (x ${r1(pa.x)} → ${r1(pb.x)})`);
    }
    push('C3', c3.length ? 'fail' : 'pass', c3.length ? c3.join('; ') : 'giữ hướng bay');
    push('C4', c4.length ? 'fail' : 'pass', c4.length ? c4.join('; ') : 'trạng thái FX liền mạch');
  }
  return out;
}
