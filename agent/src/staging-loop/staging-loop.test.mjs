// Vòng "dựng, nhìn, sửa" bản thử trên nền quán rượu và EP08-S01: dấu nền đọc được, phép đo từng lớp bắt đúng các lỗi
// thấy trên bản dựng thật, bộ chấm điểm đưa mọi beat về 0 lỗi đo được mà vẫn giữ quan hệ của truyện.
// Ảnh cắt chỉ cần kích thước và hộp mặt, nên test không cần ảnh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadSetMarks, inPolygon, personHeightAt, faceBoxOfLayer, facingOf } from './set-marks.mjs';
import { auditFrame, frontEdgeY } from './layer-audit.mjs';
import { buildFrame, solveScene } from './stage-solver.mjs';
import { somPrompt } from './som-prompt.mjs';

const marks = loadSetMarks('tanzaku-tavern');
const scene = JSON.parse(readFileSync(join(import.meta.dirname, 'ep08-s01.staging.json'), 'utf8'));
const sprites = {
  tsunade: { w: 186, h: 450, face: [0.35, 0.11, 0.71, 0.27], facing: 'right' },
  narutoCoat: { w: 180, h: 441, face: [0.31, 0.1, 0.72, 0.28], facing: 'left' },
  tavernKeeper: { w: 144, h: 255, face: [0.52, 0.1, 0.76, 0.26], facing: 'left' },
  sakeBottle: { w: 153, h: 282 }, sakeCup: { w: 96, h: 72 }, rainCape: { w: 258, h: 309 },
};
const beforePos = Object.fromEntries(Object.entries(scene.before.layers).map(([id, l]) => [id, { x: l.x, y: l.y }]));
const beforeFrame = beat => {
  const f = buildFrame({ marks, pos: beforePos, cast: scene.cast, props: scene.props, sprites, relations: beat.relations });
  for (const l of f.layers) l.h = scene.before.layers[l.id].h;
  return f;
};
const failedOf = (audit, layer) => audit.failed.filter(f => (f.layer ?? f.layers?.join('+')) === layer).map(f => f.code);

test('dấu nền: sàn, bàn, vật che đọc được; mô hình độ sâu khớp mốc của bản cũ', () => {
  assert.equal(marks.reviewed, false, 'dấu chưa được người duyệt');
  assert.ok(inPolygon([960, 920], marks.floor.polygon));
  assert.ok(!inPolygon([960, 820], marks.floor.polygon), 'trên mép sau của sàn là ghế/quầy');
  assert.equal(Math.round(personHeightAt(marks, marks.depth.refY)), marks.depth.refHeight);
  assert.ok(personHeightAt(marks, 955) > personHeightAt(marks, 880), 'gần máy hơn thì cao hơn');
  const tL = marks.tables.find(t => t.id === 'tableL');
  assert.equal(frontEdgeY(tL, 220), 945); assert.equal(frontEdgeY(tL, 493), 915);
});

test('phép đo từng lớp bắt đúng các lỗi thấy trên bản dựng thật (vị trí đo từ khung toàn cảnh)', () => {
  const b1 = scene.beats.find(b => b.id === 'b1'), a = auditFrame(beforeFrame(b1), marks);
  assert.deepEqual(failedOf(a, 'tavernKeeper').slice(0, 2), ['FEET_OFF_FLOOR', 'ON_NO_STAND'], 'ông chủ đứng trên ghế dài phía sau');
  assert.ok(failedOf(a, 'narutoCoat').includes('BEHIND_BG_TABLE'), 'Naruto đứng sau bàn phải nên bị vẽ đè lên bàn');
  assert.ok(failedOf(a, 'sakeBottle').includes('PROP_SUPPORT'), 'bình sake đứng dưới sàn, không trên bàn');
  assert.ok(failedOf(a, 'sakeBottle').includes('PROP_SCALE'), 'bình sake cao gần nửa người');
  const b2 = scene.beats.find(b => b.id === 'b2'), a2 = auditFrame(beforeFrame(b2), marks);
  assert.ok(a2.failed.some(f => f.code === 'CONTACT'), 'túm cổ áo mà hai người đứng cách xa');
});

test('bộ chấm điểm: mọi beat về 0 lỗi đo được, giữ quan hệ của truyện, đạo cụ không tự đi giữa các beat', () => {
  const beats = scene.beats.map(b => ({ ...b, order: scene.order }));
  const solved = solveScene({ marks, beats, cast: scene.cast, props: scene.props, sprites, init: beforePos });
  for (const s of solved) assert.equal(s.audit.errors, 0, `${s.beat}: ${JSON.stringify(s.audit.failed)}`);
  const pos = Object.fromEntries(solved.map(s => [s.beat, s.pos]));
  const h = id => solved[1].frame.layers.find(l => l.id === id).h;
  const gap = Math.abs(pos.b2.tsunade.x - pos.b2.narutoCoat.x) / ((h('tsunade') + h('narutoCoat')) / 2);
  assert.ok(gap >= 0.28 && gap <= 0.45, `b2 sát nhau để túm cổ áo (${gap.toFixed(2)}h)`);
  const t2 = solved[1].frame.layers.find(l => l.id === 'tsunade'), n2 = solved[1].frame.layers.find(l => l.id === 'narutoCoat');
  assert.equal(facingOf(t2), Math.sign(n2.x - t2.x)); assert.equal(facingOf(n2), Math.sign(t2.x - n2.x));
  assert.ok(pos.b5.tsunade.x < pos.b2.tsunade.x - 200, 'b5 Tsunade quay về bàn bên trái');
  for (const id of ['sakeBottle', 'sakeCup1', 'sakeCup2', 'rainCape']) for (const b of ['b2', 'b5', 'b8']) assert.deepEqual(pos[b][id], pos.b1[id], `${id} nằm yên ở ${b}`);
  assert.ok(pos.b1.tsunade.x < pos.b1.narutoCoat.x, 'giữ thứ tự trái/phải của bản cũ');
});

test('khung đánh số cho model: câu hỏi chỉ về câu truyện, hộp mặt lật theo hướng nhìn', () => {
  const p = somPrompt({ beat: { id: 'b2', quote: 'Tsunade túm cổ áo Naruto' }, legend: ['1 = tsunade', '2 = narutoCoat'] });
  assert.match(p, /Tsunade túm cổ áo Naruto/); assert.match(p, /Không chấm lỗi kỹ thuật/); assert.match(p, /"storyFit"/);
  const l = { x: 500, y: 900, h: 450, flip: false, sprite: sprites.tsunade }, f = faceBoxOfLayer(l), g = faceBoxOfLayer({ ...l, flip: true });
  assert.ok(Math.abs((f.x0 + f.x1) / 2 - 500 - (500 - (g.x0 + g.x1) / 2)) < 1e-9);
});
