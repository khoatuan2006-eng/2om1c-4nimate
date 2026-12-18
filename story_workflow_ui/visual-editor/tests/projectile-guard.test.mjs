// [C13] thrown objects start in front of the thrower, face the throw and land on the opponent.
// The cases below are written as a director would block them; each says what the frame shows and whether the
// guard should speak. Medium shot, no lockedStage: a figure is 750px tall, half its body ~120px wide.
import test from 'node:test';
import assert from 'node:assert/strict';
import { projectileChecks, projectileFlight, ruleChecks } from '../pipeline/rule-guards.mjs';

const flatOf = plan => plan.beats.flatMap(beat => (beat.cuts ?? []).map((cut, i) => ({ beat, cut, label: `${beat.id}[${i + 1}]` })));
const run = (cuts, extra = {}) => {
  const plan = { location: 'forest', ...extra, beats: [{ id: 'b1', quote: 'Naruto ném phi tiêu.', cuts }] };
  return projectileChecks(plan, flatOf(plan));
};
const N = { who: 'naruto', at: 560, look: 'right' }, S = { who: 'sasuke', at: 1360, look: 'left' };
const shuriken = (at, motion, more = {}) => ({ id: 'fx1', prop: 'shuriken', at, y: 620, height: 120, motion, ...more });
const right = (more = {}) => ({ type: 'throw-right', spin: 720, arcHeight: 0, frames: 14, ...more });
const left = (more = {}) => ({ type: 'throw-left', spin: -720, arcHeight: 0, frames: 14, ...more });

test('flight follows the compiler: default distance 720, toX wins, arc takes its side from toX, path uses its ends', () => {
  const strip = f => f && (({ yAt, ...rest }) => rest)(f);
  assert.deepEqual(strip(projectileFlight({ prop: 's', at: 700, motion: 'throw-right' })), { startX: 700, impactX: 1420, dir: 1, y: undefined, impactY: undefined });
  assert.equal(projectileFlight({ prop: 's', at: 700, motion: 'throw-left' }).impactX, -20);
  assert.equal(projectileFlight(shuriken(700, right({ toX: 1300 }))).impactX, 1300);
  assert.equal(projectileFlight(shuriken('left', right({ distance: 500 }))).impactX, 1060);
  assert.equal(projectileFlight(shuriken(1200, { type: 'arc', toX: 400 })).dir, -1);
  assert.equal(projectileFlight(shuriken(700, right({ toX: 1300, toY: 500 }))).impactY, 500);
  const path = { id: 'p', prop: 'fireball', path: [{ x: 700, y: 600, at: 0 }, { x: 1350, y: 620, at: 12 }] };
  assert.deepEqual(strip(projectileFlight(path)), { startX: 700, impactX: 1350, dir: 1, y: 600, impactY: 620 });
  assert.equal(Math.round(projectileFlight(path).yAt(1025)), 610, 'height along a path is interpolated');
  const lob = projectileFlight(shuriken(700, right({ toX: 1300, arcHeight: 200 })));
  assert.equal(Math.round(lob.yAt(1000)), 420, 'the compiler parabola peaks arcHeight above the line at mid-flight');
  assert.equal(projectileFlight({ prop: 's', at: 700, motion: 'throw-right' }).yAt(1000), undefined, 'no y authored: height unknown');
  assert.equal(projectileFlight({ prop: 'leaf', at: 700, motion: 'float' }), null, 'float/spin do not fly');
  assert.equal(projectileFlight({ prop: 'fireball', attach: { who: 'naruto', point: 'hand' } }), null, 'attached props never fly');
  assert.equal(projectileFlight({ prop: 'p', path: [{ x: 700, y: 600, at: 0 }, { x: 760, y: 500, at: 8 }] }), null, 'a short hop is not a throw');
});

// [name, cuts, plan extras, expected findings (regexes, in order; [] = the guard stays silent)]
const CASES = [
  // clean throws a director would approve
  ['Naruto ném phi tiêu sang phải, trúng Sasuke', [{ actors: [N, S], props: [shuriken(700, right({ toX: 1360 }))] }], {}, []],
  ['Sasuke ném ngược lại sang trái, trúng Naruto', [{ actors: [N, S], props: [shuriken(1220, left({ toX: 560 }))] }], {}, []],
  ['kunai ném vòng cầu (arc) trúng đối thủ', [{ actors: [N, S], props: [shuriken(700, { type: 'arc', toX: 1340, arcHeight: 220, frames: 18 })] }], {}, []],
  ['cầu lửa bay theo path tới đối thủ', [{ actors: [N, S], props: [{ id: 'fire', prop: 'fireball', height: 300, path: [{ x: 720, y: 640, at: 0 }, { x: 1350, y: 660, at: 14 }] }] }], {}, []],
  ['hai người đứng xa (far-left ↔ far-right), ném đủ xa', [{ actors: [{ ...N, at: 'far-left' }, { ...S, at: 'far-right' }], props: [shuriken(460, right({ distance: 1140 }))] }], {}, []],
  ['điểm chạm sát mép thân (hụt 160px tâm) vẫn đọc là trúng', [{ actors: [N, S], props: [shuriken(700, right({ toX: 1200 }))] }], {}, []],
  ['kunai trúng rồi nảy văng (bounce)', [{ actors: [N, S], props: [shuriken(700, right({ toX: 1360, bounce: true }))] }], {}, []],
  ['ba phi tiêu một loạt, cùng trúng', [{ actors: [N, S], props: [620, 680, 740].map((y, i) => ({ ...shuriken(700, right({ toX: 1340 + 20 * i })), id: `s${i}`, y })) }], {}, []],
  ['người ném đang lao tới (dash) rồi ném', [{ actors: [{ ...N, at: 400, motion: 'dash-right' }, S], props: [shuriken(520, right({ toX: 1360 }))] }], {}, []],
  ['mưa kunai từ ngoài khung trên cao rơi xuống trúng Sasuke', [{ actors: [N, S], props: [{ id: 'rain', prop: 'kunai', height: 120, path: [{ x: 200, y: -100, at: 0 }, { x: 1360, y: 700, at: 16 }] }] }], {}, []],
  ['ném một mình, đích ở ngoài khung', [{ actors: [N], props: [shuriken(700, right({ distance: 1400 }))] }], {}, []],
  ['đồng đội đứng sau lưng, ném ra ngoài khung về phía kẻ thù chưa lộ diện', [{ actors: [{ who: 'sakura', at: 320, look: 'right' }, N], props: [shuriken(700, right({ distance: 1400 }))] }], {}, []],
  ['dân làng ở hậu cảnh xa đứng giữa đường bay không bị tính', [{ actors: [N, { who: 'villager', at: 1000, depth: 'far' }, S], props: [shuriken(700, right({ toX: 1360 }))] }], {}, []],
  ['Sasuke né bằng cú nhảy vọt khỏi khung, phi tiêu bay tới chỗ cũ', [{ actors: [N, { ...S, motion: 'leap-out-right' }], props: [shuriken(700, right({ toX: 1360 }))] }], {}, []],
  ['Sasuke lướt sang trái, phi tiêu đuổi theo chỗ dừng', [{ actors: [N, { ...S, motion: 'dash-left' }], props: [shuriken(700, right({ toX: 1140 }))] }], {}, []],
  ['đấu chiêu: cầu lửa và thủy độn va nhau giữa sân', [{ actors: [N, S], props: [{ id: 'fire', prop: 'fireball', at: 720, y: 640, height: 300, motion: right({ toX: 960 }) }, { id: 'water', prop: 'waterBlast', at: 1200, y: 640, height: 300, motion: left({ toX: 980 }) }] }], {}, []],
  ['cảnh rộng (wide): thân hẹp hơn, xuất phát cách 100px không đè', [{ shot: 'wide', actors: [N, S], props: [shuriken(660, right({ toX: 1360 }))] }], {}, []],
  ['lockedStage: nhân vật 652px, xuất phát cách 110px không đè', [{ shot: 'close', actors: [N, S], props: [shuriken(670, right({ toX: 1360 }))] }], { lockedStage: true }, []],
  ['người ném quay mặt theo faceTo về đối thủ', [{ actors: [{ who: 'naruto', at: 560, faceTo: 'sasuke' }, { who: 'sasuke', at: 1360, faceTo: 'naruto' }], props: [shuriken(700, right({ toX: 1360 }))] }], {}, []],
  ['cut solo hồi ức không xóa người đang đứng ở bối cảnh', [{ actors: [N, S] }, { solo: true, actors: [{ who: 'naruto', at: 'center' }] }, { actors: [{ who: 'naruto', at: 'keep' }], props: [shuriken(700, right({ toX: 1360 }))] }], { persistStage: true }, []],
  ['bối cảnh khác: đối thủ ở rừng không có mặt ở làng', [{ actors: [N, S] }, { location: 'village', actors: [{ who: 'naruto', at: 560 }], props: [shuriken(700, right({ distance: 300 }))] }], {}, []],

  // defects a director would send back
  ['phi tiêu mọc từ giữa thân người ném', [{ actors: [N, S], props: [shuriken(600, right({ toX: 1360 }))] }], {}, [/xuất phát ở x=600 đè lên người naruto .*≈ 720/]],
  ['cận cảnh (close, không khóa sân khấu): thân to 900px, cách 130px vẫn đè', [{ shot: 'close', actors: [N, S], props: [shuriken(690, right({ toX: 1360 }))] }], {}, [/đè lên người naruto/]],
  ['đứng xa mà để distance mặc định 720 → rơi hụt', [{ actors: [{ ...N, at: 'far-left' }, { ...S, at: 'far-right' }], props: [shuriken(460, right())] }], {}, [/rơi hụt trước sasuke ~420px.*"distance": 1140 hoặc "toX": 1600/]],
  ['ném quá đà, bay xuyên qua đối thủ', [{ actors: [N, S], props: [shuriken(700, right({ distance: 1100 }))] }], {}, [/bay xuyên qua sasuke thêm ~440px/]],
  ['Sakura đứng chắn giữa đường bay', [{ actors: [N, { who: 'sakura', at: 1100, look: 'left' }, S], props: [shuriken(700, right({ toX: 1360 }))] }], {}, [/xuyên qua sakura/]],
  ['quay lưng về phía mình ném (look trái, ném phải)', [{ actors: [{ ...N, look: 'left' }, S], props: [shuriken(700, right({ toX: 1360 }))] }], {}, [/naruto ném "fx1" về phía phải nhưng đang quay mặt sang trái/]],
  ['nhìn đối thủ bên trái mà ném sang phải ra ngoài khung', [{ actors: [{ who: 'sasuke', at: 320 }, { who: 'naruto', at: 1100, faceTo: 'sasuke' }], props: [shuriken(1240, right())] }], {}, [/quay mặt sang trái \(faceTo sasuke\)/]],
  ['ném vào khoảng trống trong khung, đối thủ ở sau lưng', [{ actors: [{ who: 'sasuke', at: 320 }, { who: 'naruto', at: 1100 }], props: [shuriken(1240, right({ distance: 300 }))] }], {}, [/rơi vào khoảng trống ở x=1540 .*sasuke x=320/]],
  ['phi tiêu bay qua đầu đối thủ (toY quá cao)', [{ actors: [N, S], props: [shuriken(700, right({ toX: 1360, toY: 100 }))] }], {}, [/bay qua đầu sasuke \(điểm chạm y=100, đỉnh đầu ~210\)/]],
  ['chỉ một quả cầu lửa, không có chiêu đối lại → rơi giữa sân', [{ actors: [N, S], props: [{ id: 'fire', prop: 'fireball', at: 720, y: 640, height: 300, motion: right({ toX: 960 }) }] }], {}, [/"fire" rơi hụt trước sasuke ~400px/]],
  ['một phi tiêu trong loạt ném hụt', [{ actors: [N, S], props: [{ ...shuriken(700, right({ toX: 1360 })), id: 's0' }, { ...shuriken(700, right({ distance: 300 })), id: 's1' }] }], {}, [/"s1" rơi hụt/]],
  ['ném vòng cầu cao qua đầu Sakura trúng Sasuke phía sau', [{ actors: [N, { who: 'sakura', at: 960, look: 'left' }, S], props: [shuriken(700, right({ toX: 1360, toY: 620, arcHeight: 480 }))] }], {}, []],
  ['ném thẳng (arc thấp) vào Sakura đứng giữa', [{ actors: [N, { who: 'sakura', at: 960, look: 'left' }, S], props: [shuriken(700, right({ toX: 1360, toY: 620, arcHeight: 60 }))] }], {}, [/xuyên qua sakura/]],
  ['đối thủ đứng từ cut trước (persistStage), cut ném chỉ ghi người ném', [{ actors: [N, S] }, { actors: [{ who: 'naruto', at: 'keep' }], props: [shuriken(720, right({ distance: 200 }))] }], { persistStage: true }, [/^b1\[2\]: .*rơi hụt trước sasuke/]],
  ['tên bắn từ ngoài khung bay vượt xa người đầu tiên trên đường bay', [{ actors: [N, S], props: [{ id: 'arrow', prop: 'arrow', height: 80, path: [{ x: -100, y: 600, at: 0 }, { x: 1900, y: 600, at: 18 }] }] }], {}, [/"arrow" bay xuyên qua naruto/]],
];

for (const [name, cuts, extra, expected] of CASES) {
  test(`C13 · ${name}`, () => {
    const found = run(cuts, extra);
    assert.equal(found.length, expected.length, `${expected.length ? 'cần' : 'không được có'} cảnh báo:\n${found.join('\n')}`);
    expected.forEach((re, i) => assert.match(found[i], re));
    for (const f of found) assert.match(f, /^b1\[\d\]: \[C13\] /);
  });
}

test('without persistStage an opponent placed in an earlier cut is not on screen; one who left is gone', () => {
  const cuts = [{ actors: [N, S] }, { actors: [{ who: 'naruto', at: 'keep' }], props: [shuriken(720, right({ distance: 200 }))] }];
  assert.deepEqual(run(cuts), []);
  const gone = [{ actors: [N, S], leave: ['sasuke'] }, { actors: [{ who: 'naruto', at: 'keep' }], props: [shuriken(720, right({ distance: 200 }))] }];
  assert.deepEqual(run(gone, { persistStage: true }), []);
});

test('ruleChecks reports [C13] with the registry severity (warning)', () => {
  const plan = { location: 'forest', beats: [{ id: 'b1', quote: 'Naruto ném phi tiêu.', cuts: [{ actors: [N, S], props: [shuriken(600, right({ distance: 300 }))] }] }] };
  const r = ruleChecks(plan, flatOf(plan));
  assert.equal(r.errors.filter(e => e.includes('[C13]')).length, 0);
  assert.equal(r.warnings.filter(e => e.includes('[C13]')).length, 2, 'start on the body and falling short are two findings');
});
