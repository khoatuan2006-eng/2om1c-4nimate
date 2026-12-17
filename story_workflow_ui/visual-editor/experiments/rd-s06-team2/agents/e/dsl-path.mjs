// Agent E — execution path A: the same action plan lowered to the director's stage DSL and run through the real DSL
// lowering (pipeline/direction-dsl.mjs expandStagedDirection, which checks fields against dsl-spec / validate.mjs).
// Used for comparison only: it never writes the output timeline. It reports, per plan intent, the DSL field that would
// carry it and whether the DSL accepted it, with the DSL's own error message as evidence.
import { expandStagedDirection } from '../../../../pipeline/direction-dsl.mjs';
import { PROP_KEYS, ACTOR_KEYS } from '../../../../scene-compiler/validate.mjs';
import { ANCHOR_POINTS } from '../../../../pose-anchors.mjs';
import { ATTACH_PIVOTS } from '../../../../scene-compiler/attachment.mjs';

const SLOTS = ['far-left', 'left', 'center-left', 'center', 'center-right', 'right', 'far-right'];
const slotOf = x => SLOTS[Math.max(0, Math.min(SLOTS.length - 1, Math.round((x / 1920) * (SLOTS.length - 1))))];
const slug = s => s.normalize('NFKD').replace(/[^\w]/g, '').toLowerCase() || 'x';

/** Lower the plan (+ the take's casting, read from its tuples) to a staged DSL direction and a casting lock. */
export function lowerToDsl(input, plan, { point = 'mouth' } = {}) {
  const { take, assets } = input, castingLock = { cast: {}, locations: {}, props: {} };
  const bg = take.cuts[0].layers.find(l => assets[l[0]]?.type === 'backgrounds');
  castingLock.locations.set = { asset: assets[bg?.[0] ?? 0].name, assetName: assets[bg?.[0] ?? 0].name };
  const aliasOf = new Map(), blocking = {};
  const idOf = (cut, j) => `${cut.id}|${j}`;
  // one alias per figure of an identity in a cut (clones of one character: owner1, owner2 on the same casting asset)
  for (const cut of take.cuts) {
    const seen = {};
    cut.layers.forEach((l, j) => {
      const c = plan.cast[l[0]]; if (!c) return;
      seen[c.who] = (seen[c.who] ?? 0) + 1;
      const alias = `${slug(c.who)}${seen[c.who]}`;
      if (!castingLock.cast[alias]) { castingLock.cast[alias] = { asset: c.who, posePalette: [c.pose], facePalette: [c.face] }; blocking[alias] = slotOf(l[1]); }
      aliasOf.set(idOf(cut, j), alias);
    });
  }
  for (const p of Object.values(plan.props)) castingLock.props[`p${p.id}`] = { asset: p.name, assetName: p.name };
  const beats = plan.cuts.map((pc, i) => {
    const cut = take.cuts[i], act = {}, props = [], on = [];
    cut.layers.forEach((l, j) => {
      const c = plan.cast[l[0]]; if (!c) return;
      const alias = aliasOf.get(idOf(cut, j));
      act[alias] = { pose: c.pose, face: c.face };
      if (pc.required[c.who] && !on.includes(alias)) on.push(alias);
    });
    for (const em of pc.emit) {
      const emitters = cut.layers.map((l, j) => [l, j]).filter(([l]) => plan.cast[l[0]]?.who === em.who).map(([, j]) => aliasOf.get(idOf(cut, j)));
      const streams = cut.layers.filter(l => plan.props[l[0]]?.element === em.element && plan.props[l[0]]?.shape !== 'ball');
      streams.forEach((l, k) => emitters[k] && props.push({ id: `s${k}`, prop: `p${l[0]}`, attach: { who: emitters[k], point } }));
    }
    for (const l of cut.layers) if (plan.props[l[0]]?.shape === 'ball') props.push({ id: `b${l[0]}`, prop: `p${l[0]}`, at: slotOf(l[1]) });
    const dslCut = { shot: cut.layers.some(l => plan.cast[l[0]] && l[3] >= 1300) ? 'close' : 'medium', ...(on.length ? { on: on.length === 1 ? on[0] : on.slice(0, 2) } : {}), ...(Object.keys(act).length ? { act } : {}), ...(props.length ? { props } : {}) };
    return { ref: pc.cutId, cuts: [dslCut] };
  });
  return { direction: { version: 1, scene: 'S06', stage: { location: 'set', blocking }, beats }, castingLock };
}

/** Run path A and build the intent table. */
export function runDslPath(input, plan) {
  const rows = [], runs = {};
  for (const point of ['mouth', 'head']) {
    const { direction, castingLock } = lowerToDsl(input, plan, { point });
    let r;
    try { r = expandStagedDirection(direction, { castingLock, storyBeats: { scenes: [] }, sceneId: 'S06' }); }
    catch (err) { r = { errors: [`ném lỗi: ${err.message}`], warnings: [], direction: {} }; }
    runs[point] = { errors: r.errors, warnings: (r.warnings ?? []).slice(0, 20), loweredBeats: r.direction?.beats?.length ?? 0, direction };
  }
  const attachErr = runs.mouth.errors.filter(e => /attach\.point/.test(e));
  const emitCuts = plan.cuts.filter(c => c.emit.length).map(c => c.cutId);
  rows.push({ intent: 'điểm phát = miệng người phát', field: 'beats[].cuts[].props[].attach.point', status: attachErr.length ? 'rejected' : 'expressed', evidence: attachErr[0] ?? null, minimalCase: { props: [{ id: 's0', prop: 'p92', attach: { who: 'naruto1', point: 'mouth' } }] }, allowed: ANCHOR_POINTS, cuts: emitCuts });
  rows.push({ intent: 'ĐẦU PHÁT của ảnh (không phải tâm) nằm ở điểm neo', field: 'props[].attach.pivot', status: 'no-field', evidence: `pivot chỉ nhận ${ATTACH_PIVOTS.join('|')} (tâm hoặc đáy ảnh vào điểm neo); dx/dy là toạ độ tay, director phải tự tính`, minimalCase: { attach: { who: 'kisame1', point: 'head', pivot: 'tip' } }, cuts: emitCuts });
  rows.push({ intent: 'hướng bay của cầu lửa (đầu sáng đi trước, về phía mục tiêu)', field: 'props[].rotate', status: PROP_KEYS.includes('rotate') || PROP_KEYS.includes('rotation') ? 'expressed' : 'no-field', evidence: `PROP_KEYS = ${PROP_KEYS.join(',')} (không có rotate/rotation; chỉ flip ngang). ACTOR_KEYS có rotate: ${ACTOR_KEYS.includes('rotate')}`, minimalCase: { props: [{ id: 'b93', prop: 'p93', at: 'center', rotate: -137 }] }, cuts: plan.cuts.filter(c => c.target).map(c => c.cutId) });
  rows.push({ intent: 'luồng phát từ miệng VÀ vươn dài/di chuyển trong cut', field: 'props[].attach + motion/path', status: 'rejected', evidence: 'attachment.mjs validateAttach: "prop có attach không dùng motion" / "không dùng path"', minimalCase: { props: [{ id: 's0', prop: 'p102', attach: { who: 'kisame1', point: 'head' }, motion: 'drift' }] }, cuts: emitCuts });
  const onErr = runs.head.errors.filter(e => /\.on:|\.act/.test(e));
  rows.push({ intent: 'ai hành động trong cut (đúng người)', field: 'beats[].cuts[].on + act', status: onErr.length ? 'rejected' : 'expressed', evidence: onErr[0] ?? 'on/act được expandStagedDirection nhận', cuts: plan.cuts.map(c => c.cutId) });
  rows.push({ intent: 'giữ toạ độ V3 và chỉ sửa tối thiểu', field: 'stage.blocking (slot)', status: 'lossy', evidence: `blocking theo ${SLOTS.length} slot; compiler đặt lại mọi người, camera theo shot — không có thao tác "sửa một layer"` });
  const lean = Object.fromEntries(Object.entries(runs).map(([k, v]) => [k, { errors: v.errors, warnings: v.warnings, loweredBeats: v.loweredBeats }]));
  return { runs: lean, direction: runs.head.direction, intents: rows };
}
