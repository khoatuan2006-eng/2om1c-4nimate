// Visual feedback loop: stage↔screen adapter against the renderer's own transform, audit detection, and repair
// properties (fixes the defect, leaves a valid scene alone, deterministic, idempotent). No images, no compile.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screenTransform } from '../../../studio/src/composition/screen-transform.mjs';
import { valueAt } from '../../../studio/src/model.mjs';
import { cameraAt, toScreen, toStage } from './stage-space.mjs';
import { loadSetMarks } from './set-marks.mjs';
import { auditLayers, summarize } from './visual-audit.mjs';
import { applyOverlay, fixActorFloor, fixPropIdentity, fixPropSupport } from './plan-repair.mjs';

const fx = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures-camera.json'), 'utf8'));
const marks = loadSetMarks('tanzaku-tavern.stage');
const sizes = JSON.parse(readFileSync(join(import.meta.dirname, 'prop-sizes.json'), 'utf8'));

test('bộ chuyển toạ độ: sân khấu → màn hình → sân khấu khớp, và khớp phép biến đổi của renderer', () => {
  const { document, cut } = fx, layers = document.layers, actor = layers[cut.actor.layerId];
  for (const frame of [cut.from, Math.floor((cut.from + cut.to) / 2), cut.to - 1]) {
    const cam = cameraAt(document, cut.backgroundLayerId, frame);
    for (const p of [[0, 0], [960, 540], [1920, 1080], [cut.actor.x, cut.actor.y]]) {
      const back = toStage(toScreen(p, cam), cam);
      assert.ok(Math.abs(back[0] - p[0]) < 1e-6 && Math.abs(back[1] - p[1]) < 1e-6, `khứ hồi lệch ở ${p}`);
    }
    // the actor is a child of the background: its centre, rendered by screenTransform, is its stage centre seen
    // through the camera
    const v = valueAt(actor, frame), t = screenTransform(layers, cut.actor.layerId, frame, actor.asset, v);
    // layer boxes are asset-sized at (x, y) and scale about their centre
    const stageCentre = [v.x + actor.asset.width / 2, v.y + actor.asset.height / 2];
    const [sx, sy] = toScreen(stageCentre, cam);
    assert.ok(Math.abs(sx - t.cx) < 0.5 && Math.abs(sy - t.cy) < 0.5, `f${frame}: (${sx}, ${sy}) ≠ renderer (${t.cx}, ${t.cy})`);
    // Stage IR feet = bottom centre of the actor's box in stage space
    assert.ok(Math.abs(stageCentre[1] + actor.asset.height * v.scale / 2 - cut.actor.y) < 1.5, 'chân Stage IR khớp đáy lớp');
  }
});

// --- synthetic frames in stage space (identity camera) ---
const cam = { frame: 10, s: 1, ox: 0, oy: 0 };
const cutOf = (props = []) => ({ beatId: 'b1', cutIndex: 0, from: 0, to: 20, props, bubbles: [] });
const actor = (who, x, y, h, z = 110) => { const w = h * 0.4, box = { x0: x - w / 2, y0: y - h, x1: x + w / 2, y1: y };
  return { id: who, kind: 'actor', who, z, screen: box, full: box, stage: box, fullStage: box, face: { x0: x - 20, y0: y - h, x1: x + 20, y1: y - h + 60 } }; };
const prop = (propId, asset, x, y, h, w, z = 92) => { const box = { x0: x - w / 2, y0: y - h, x1: x + w / 2, y1: y };
  return { id: `p-${propId}`, kind: 'prop', propId, asset, z, screen: box, full: box, stage: box, fullStage: box }; };
const plan = { beats: [{ id: 'b1', cuts: [{ actors: [{ who: 'a', depth: 'mid', yOffset: 0 }], focus: ['a'] }] }] };
const SAKE = 'import/custom_sake_set', TABLE = 'supplemental-e3d715354f2c0bb37ac94d09aaa74cc70ff0079f74282caf0a09286f4db97fdd';

test('bộ đo: chân trên vùng ghế của nền → V02; đứng trên sàn → không lỗi', () => {
  const bad = auditLayers({ frameInfo: { cut: cutOf(), cam, layers: [actor('a', 700, 840, 439)] }, marks, sizes, plan });
  assert.deepEqual(bad.findings.map(f => f.code), ['V02']);
  const good = auditLayers({ frameInfo: { cut: cutOf(), cam, layers: [actor('a', 700, 904, 439)] }, marks, sizes, plan });
  assert.deepEqual(good.findings, []);
  assert.ok(good.unassessed.includes('V10'), 'V10 không bao giờ được coi là đạt');
});

test('bộ đo: bình sake đặt dưới sàn, cao 280 px → V02 + V03; trên mặt bàn, cỡ thật → không lỗi', () => {
  const table = prop('diceTable', TABLE, 1200, 960, 260, 390, 95);
  const bad = auditLayers({ frameInfo: { cut: cutOf(), cam, layers: [table, prop('sakeCup', SAKE, 900, 960, 280, 355)] }, marks, sizes, plan });
  assert.deepEqual(bad.findings.map(f => f.code).sort(), ['V02', 'V03']);
  const good = auditLayers({ frameInfo: { cut: cutOf(), cam, layers: [table, prop('sakeCup', SAKE, 1200, 804, 91, 116, 96)] }, marks, sizes, plan });
  assert.deepEqual(good.findings, []);
});

test('bộ đo: hai bản của cùng một vật → C10', () => {
  const layers = [prop('diceTable', TABLE, 320, 960, 260, 390, 95), prop(`${TABLE}:0`, TABLE, 1200, 960, 260, 390, 95)];
  const r = auditLayers({ frameInfo: { cut: cutOf(), cam, layers }, marks, sizes, plan });
  assert.deepEqual(r.findings.map(f => f.code), ['C10']);
});

const stageIR = (y, h, framing = 'full') => ({ cuts: [{ beatId: 'b1', cutIndex: 0, from: 0, to: 20, groundY: 960, props: [], bubbles: [],
  actors: [{ who: 'a', x: 700, y, h, depth: 'mid', framing }] }] });

test('sửa chân: người cỡ mid đưa xuống sàn giữ nguyên cỡ; tất định; đã đúng thì không đổi (idempotent)', () => {
  const ops = fixActorFloor({ plan, stageIR: stageIR(840, 439), marks });
  assert.deepEqual(ops.map(o => [o.path.at(-1), o.value]), [['yOffset', 64]]);
  assert.deepEqual(fixActorFloor({ plan, stageIR: stageIR(840, 439), marks }), ops, 'tất định');
  const fixed = applyOverlay(plan, { ops });
  assert.equal(fixed.beats[0].cuts[0].actors[0].yOffset, 64);
  assert.equal(plan.beats[0].cuts[0].actors[0].yOffset, 0, 'plan gốc không bị sửa');
  assert.deepEqual(fixActorFloor({ plan: fixed, stageIR: stageIR(904, 439), marks }), [], 'đã đứng trên sàn: không đổi');
  assert.deepEqual(fixActorFloor({ plan, stageIR: stageIR(960, 535), marks }), [], 'cảnh hợp lệ không bị phá');
});

test('sửa chân: người xa không có chỗ trên sàn ở độ sâu cũ → lên sàn, cỡ theo phối cảnh', () => {
  const far = { beats: [{ id: 'b1', cuts: [{ actors: [{ who: 'a', depth: 'far', yOffset: 0 }] }] }] };
  const ops = fixActorFloor({ plan: far, stageIR: stageIR(720, 250), marks });
  const set = Object.fromEntries(ops.map(o => [o.path.at(-1), o.value]));
  assert.equal(set.yOffset, 890 - 720);
  assert.ok(set.height > 250 / 0.62, 'cao hơn vì đứng gần hơn');
});

test('gộp bản sao đạo cụ: một lần đủ, chạy lại không đổi gì; không xoá vật nào khác', () => {
  const p = { beats: [{ id: 'b1', cuts: [
    { props: [{ prop: SAKE, id: 'sakeCup', at: 1160 }, { prop: SAKE, at: 900 }, { prop: 'other', at: 10 }] },
    { props: [{ prop: SAKE, at: 900, exit: 'fade-out' }] }] }] };
  const ops = fixPropIdentity(p), fixed = applyOverlay(p, { ops });
  assert.deepEqual(fixed.beats[0].cuts[0].props, [{ prop: SAKE, id: 'sakeCup', at: 900 }, { prop: 'other', at: 10 }]);
  assert.deepEqual(fixed.beats[0].cuts[1].props, [{ prop: SAKE, at: 900, exit: 'fade-out', id: 'sakeCup' }]);
  assert.deepEqual(fixPropIdentity(fixed), []);
});

test('đặt đồ lên bàn: lên mặt bàn gần nhất, cỡ thật, vẽ trên bàn; không có bàn thì không bịa', () => {
  const p = { beats: [{ id: 'b1', cuts: [{ props: [{ prop: TABLE, id: 'diceTable', at: 1200, y: 960, height: 260, z: 95 }, { prop: SAKE, id: 'sakeCup', at: 900, y: 960, height: 280, z: 92 }] }] }] };
  const ir = { cuts: [{ beatId: 'b1', cutIndex: 0, actors: [], props: [{ id: 'diceTable', x: 1200, y: 960, h: 260, w: 390, z: 95 }, { id: 'sakeCup', x: 900, y: 960, h: 280, w: 355, z: 92 }] }] };
  const roles = { assetOfPropId: id => ({ diceTable: TABLE, sakeCup: SAKE })[id] };
  const set = Object.fromEntries(fixPropSupport({ plan: p, stageIR: ir, marks, sizes, roles }).map(o => [o.path.at(-1), o.value]));
  assert.deepEqual(set, { at: 1141, y: 804, height: 91, z: 96 }, JSON.stringify(set));
  const noTable = { cuts: [{ ...ir.cuts[0], props: [ir.cuts[0].props[1]] }] };
  assert.deepEqual(fixPropSupport({ plan: p, stageIR: noTable, marks, sizes, roles }), []);
});

test('tổng hợp: lỗi kéo dài 3 khung chỉ tính một lỗi riêng', () => {
  const f = { cut: 'b1.1', code: 'V02', subjects: ['a'], severity: 'error', repairable: true };
  const s = summarize([0, 1, 2].map(frame => ({ frame, findings: [{ ...f, frame }], unassessed: ['V10'] })));
  assert.equal(s.instances, 3);
  assert.equal(s.uniqueDefects, 1);
  assert.deepEqual(s.unassessed, ['V10']);
});

// --- the loop itself, with a stand-in compiler: feet at 840 + yOffset, audited by the real rules ---
import { repairLoop } from './plan-repair.mjs';
const loopPlan = () => ({ cast: { a: {} }, beats: [{ id: 'b1', cuts: [{ actors: [{ who: 'a', depth: 'mid', yOffset: 0 }], focus: ['a'] }] }] });
const fakeCompile = (worse = false) => async ({ plan: p }) => {
  const yo = p.beats[0].cuts[0].actors[0].yOffset ?? 0, y = 840 + yo;
  const ir = { cuts: [{ beatId: 'b1', cutIndex: 0, from: 0, to: 20, groundY: 960, props: [], bubbles: [], backgroundLayerId: 'bg', actors: [{ who: 'a', x: 700, y, h: 439, depth: 'mid', framing: 'full' }] }] };
  const layers = [actor('a', 700, y, 439)];
  if (worse && yo) layers.push(actor('b', 760, y, 439)); // a change that makes things worse elsewhere
  const r = auditLayers({ frameInfo: { cut: ir.cuts[0], cam, layers }, marks, sizes, plan: p });
  if (worse && yo) r.findings.push(...[1, 2, 3, 4].map(i => ({ cut: 'b1.1', frame: 10, code: 'V09', severity: 'error', subjects: [`x${i}`], repairable: true })));
  return { built: { stageIR: ir, document: { layers: {} } }, audit: summarize([{ frame: 10, cut: 'b1.1', ...r, geometry: { actors: [] } }]) };
};

test('vòng sửa: sửa xong thì dừng, kết quả tất định; plan gốc không đổi', async () => {
  const p = loopPlan(), args = { plan: p, out: join(import.meta.dirname, '.tmp-loop'), marks, sizes, relationsFor: () => [], rounds: 3 };
  const { rmSync } = await import('node:fs');
  try {
    const r1 = await repairLoop({ ...args, auditPlan: fakeCompile() }), r2 = await repairLoop({ ...args, auditPlan: fakeCompile() });
    assert.equal(r1.log.final.errors, 0);
    assert.equal(r1.log.rounds.length, 1, 'vòng 2 không còn gì để sửa');
    assert.deepEqual(r1.overlay, r2.overlay, 'tất định');
    assert.equal(p.beats[0].cuts[0].actors[0].yOffset, 0);
    // rollback: a fix that makes the scene worse is not kept
    const bad = await repairLoop({ ...args, auditPlan: fakeCompile(true) });
    assert.equal(bad.log.rounds[0].decision, 'hoàn tác');
    assert.deepEqual(bad.overlay.ops, []);
    assert.equal(bad.plan, p);
  } finally { rmSync(args.out, { recursive: true, force: true }); }
});

test('bộ đo: đồ đặt trên một vật chưa có mô tả mặt trên → UNASSESSED, không phải lỗi', () => {
  const desk = prop('desk', 'import/unknown_desk', 820, 1100, 300, 1147, 500);
  const r = auditLayers({ frameInfo: { cut: cutOf(), cam, layers: [desk, prop('sake', SAKE, 960, 796, 84, 107, 116)] }, marks, sizes, plan });
  assert.deepEqual(r.findings, []);
  assert.ok(r.unassessed.some(u => u.startsWith('V02:sake')) && r.unassessed.includes('V03:sake'));
});

test('dời đạo cụ che người: không dời vật tác giả cố ý đặt trước người (z ≥ FRONT_PROP_Z)', async () => {
  const { fixPropClear } = await import('./plan-repair.mjs');
  const mk = z => ({ beats: [{ id: 'b1', cuts: [{ props: [{ id: 'desk', prop: TABLE, at: 800, y: 960, z }] }] }] });
  const ir = { cuts: [{ beatId: 'b1', cutIndex: 0, actors: [], props: [{ id: 'desk', x: 800, y: 960, h: 260, w: 390, z: 95 }] }] };
  const audit = { perFrame: [{ frame: 5, findings: [{ cut: 'b1.1', frame: 5, code: 'V08', severity: 'warning', subjects: ['desk', 'a'], observed: { body: 0.4 } }],
    geometry: { camera: { s: 1, ox: 0, oy: 0 }, props: [{ id: 'desk', screen: { x0: 605, y0: 700, x1: 995, y1: 960 } }], actors: [{ who: 'a', screen: { x0: 760, y0: 470, x1: 900, y1: 909 } }] } }] };
  const moved = fixPropClear({ plan: mk(95), stageIR: ir, audit, marks });
  assert.equal(moved.length, 1);
  assert.ok(Math.abs(moved[0].value - 800) > 100);
  assert.deepEqual(fixPropClear({ plan: mk(500), stageIR: ir, audit, marks }), []);
});
