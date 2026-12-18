import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lessonKey, readLessons, recordGuardRound, recordHumanDefects, renderLessonsSection, topLessons } from '../memory/lessons.mjs';
import { stagingChecks, cameraJumpChecks } from '../pipeline/rule-guards.mjs';
import { probeDocument } from '../pipeline/layout-probe.mjs';
import { sceneLocations } from '../pipeline/stage4-direct.mjs';

const tmpPaths = () => { const root = mkdtempSync(join(tmpdir(), 'lessons-')); const seriesDir = join(root, 's'), scenesDir = join(seriesDir, 'ep01', 'scenes'); mkdirSync(scenesDir, { recursive: true }); return { seriesDir, scenesDir }; };

test('M−: a guard error that disappears on the next run becomes a lesson; human revise defects too', () => {
  const paths = tmpPaths();
  assert.deepEqual(recordGuardRound(paths, { episode: 'ep01', sceneId: 'S01', errors: ['beat b1[0]: tsunade đứng x=330 ngoài walkableX [420, 1500] của "quán"', 'beat b2[0]: SFX "ninja-run" bị cấm'] }), []);
  const fixed = recordGuardRound(paths, { episode: 'ep01', sceneId: 'S01', errors: ['beat b2[0]: SFX "ninja-run" bị cấm'] });
  assert.equal(fixed.length, 1);
  assert.match(fixed[0].message, /walkableX/);
  recordHumanDefects(paths, { episode: 'ep01', sceneId: 'S01', defects: [{ cutId: 'b1.1', ruleId: 'C11', observed: 'đứng đè nhau', fixHint: 'giãn ra 160px' }] });
  const all = readLessons(paths);
  assert.equal(all.length, 2);
  assert.equal(topLessons(all)[0].source, 'human', 'human corrections rank first');
  assert.match(renderLessonsSection(all).join('\n'), /người duyệt \[C11\].*giãn ra/);
  assert.equal(lessonKey('beat b1[0]: x=330 ngoài [420, 1500]'), lessonKey('beat b9[2]: x=12 ngoài [420, 1500]'));
});

test('C11: standing too close or side by side at different depth is flagged; moving actors are not', () => {
  const plan = { location: 'tavern' };
  const cut = actors => ({ beat: { id: 'b1' }, cut: { actors }, label: 'beat b1[0]' });
  const close = stagingChecks(plan, [cut([{ who: 'a', at: 800, depth: 'mid' }, { who: 'b', at: 900, depth: 'mid' }])]);
  assert.match(close.join('\n'), /\[C11\] a và b đứng quá sát \(100px/);
  const depth = stagingChecks(plan, [cut([{ who: 'a', at: 600 }, { who: 'b', at: 900, depth: 'mid' }])]);
  assert.match(depth.join('\n'), /khác độ sâu/);
  assert.deepEqual(stagingChecks(plan, [cut([{ who: 'a', at: 800, depth: 'mid', motion: 'walk-in-left' }, { who: 'b', at: 900, depth: 'mid' }])]), []);
});

test('C2: a same-size medium → medium keeps its frame when the group shifts a little; a shift it cannot hold warns', () => {
  const plan = { lockedStage: true, location: 'tavern' };
  const two = (A, B) => cameraJumpChecks(plan, [{ beat: { id: 'b1' }, cut: { shot: 'medium', actors: A }, label: 'beat b1[0]' }, { beat: { id: 'b2' }, cut: { shot: 'medium', actors: B }, label: 'beat b2[0]' }]);
  const A1 = [{ who: 'a', at: 500 }, { who: 'b', at: 900 }];
  // the camera holds the frame (slides ≤ 120px) and the pair just sits 100px further right
  assert.deepEqual(two(A1, [{ who: 'a', at: 600 }, { who: 'b', at: 1000 }]), []);
  assert.match(two(A1, [{ who: 'a', at: 1300 }, { who: 'b', at: 1700 }]).join('\n'), /\[C2\] camera nhảy ngang ~\d+px .*\(medium → medium\)/);
});

test('layout probe: face covered (box estimate without sprites), face off-frame, group slide; movers ignored', async () => {
  const L = (id, from, to, left, top, extra = {}) => [id, { asset: { type: 'characters', from, to, left, top, width: 300, height: 700 }, base: { z: 0 }, ...extra }];
  const doc = { layers: Object.fromEntries([
    L('S/op-b0c0-a', 0, 30, 700, 300), L('S/op-b0c0-b', 0, 30, 760, 300),
    L('S/op-b0c1-a', 30, 60, 900, 300), L('S/op-b0c1-b', 30, 60, 1300, 300),
    L('S/op-b1c0-a', 60, 90, -150, 300), L('S/op-b1c0-b', 60, 90, 1300, 300, { keys: { x: [{ frame: 60, value: 0 }, { frame: 89, value: 600 }] } }),
  ]) };
  const res = await probeDocument(doc, { beatIds: ['b1', 'b2'] });
  const msgs = res.findings.map(f => f.message).join('\n');
  assert.match(msgs, /beat b1\[0\]: \[L1\] b có thể che/);
  assert.match(msgs, /beat b2\[0\]: \[L2\] mặt a bị cắt khung/);
  assert.doesNotMatch(msgs, /mặt b bị cắt/, 'b is moving in b2[0]');
  assert.equal(res.cuts.length, 3);
});

test('brief location: an undirected scene continues where the previous scene ended, before names in the narration', () => {
  const castingLock = { locations: { tavern: { assetName: 'quán' }, hokage: { assetName: 'tượng' } } };
  assert.deepEqual(sceneLocations({ direction: { location: '<khóa bối cảnh>' }, castingLock, text: 'đòi làm Hokage', previous: 'tavern' }), ['tavern', 'hokage']);
  assert.deepEqual(sceneLocations({ direction: { location: 'hokage' }, castingLock, previous: 'tavern' }), ['hokage']);
});

import { dialogueChecks } from '../pipeline/rule-guards.mjs';
const quote = '"Đi thôi! Đổi sang nơi rộng hơn đi, dù sao hai người cũng là cao thủ!"';
const dl = (cuts, extra = {}) => { const beat = { id: 'b2', quote, cuts, ...extra }; return dialogueChecks({ beats: [beat] }, cuts.map((cut, i) => ({ beat, cut, label: `beat b2[${i}]` }))); };

test('E8: shortened bubbles and text+chunks are flagged; fromQuote and full text pass', () => {
  const short = dl([{ speech: { who: 'a', text: 'Đi thôi!' }, actors: [] }]);
  assert.match(short.errors.join('\n'), /\[E8\] bong bóng thiếu/);
  const both = dl([{ speech: { who: 'a', text: 'Đi thôi! Đổi sang nơi rộng hơn đi,', chunks: ['dù sao hai người cũng là cao thủ!'] }, actors: [] }]);
  assert.match(both.errors.join('\n'), /cả "text" và "chunks"/);
  assert.deepEqual(dl([{ actors: [] }, { actors: [] }], { speech: { who: 'a', fromQuote: true } }).errors, []);
  assert.deepEqual(dl([{ speech: { who: 'a', text: 'Đi thôi! Đổi sang nơi rộng hơn đi,' }, actors: [] }, { speech: { who: 'a', text: 'dù sao hai người cũng là cao thủ!' }, actors: [] }]).errors, []);
});

test('C12: speaker and listener must face each other; faceTo follows positions', () => {
  const two = (la, lb) => [{ speech: { who: 'a', fromQuote: true }, actors: [{ who: 'a', at: 600, ...la }, { who: 'b', at: 1000, ...lb }] }, { speech: { who: 'b', text: quote }, actors: [{ who: 'a', at: 600, ...la }, { who: 'b', at: 1000, ...lb }] }];
  const away = dialogueChecks({ beats: [] }, two({ look: 'left' }, { look: 'left' }).map((cut, i) => ({ beat: { id: 'b1' }, cut, label: `beat b1[${i}]` })));
  assert.match(away.errors.join('\n'), /\[C12\] a đang nói với b \(ở bên phải\) nhưng nhìn sang trái/);
  const ok = dialogueChecks({ beats: [] }, two({ faceTo: 'b' }, { faceTo: 'a' }).map((cut, i) => ({ beat: { id: 'b1' }, cut, label: `beat b1[${i}]` })));
  assert.deepEqual(ok.errors, []);
  const unset = dialogueChecks({ beats: [] }, two({}, {}).map((cut, i) => ({ beat: { id: 'b1' }, cut, label: `beat b1[${i}]` })));
  assert.match(unset.errors.join('\n'), /chưa xác định hướng/);
});

import { overlayFindings, speechBox } from '../pipeline/layout-probe.mjs';
test('L4/L5: a manga inset on a face and a bubble under the inset are reported', () => {
  const doc = { layers: { 'S/op-b0c0-tsunade': { asset: { type: 'characters', from: 0, to: 60, left: 1200, top: 200, width: 300, height: 700 }, base: { z: 0 } } } };
  const f = overlayFindings(doc, [{ kind: 'mangaPanel', side: 'right', who: 'jiraiya', from: 10, to: 50 }, { kind: 'speech', left: 1100, top: 120, width: 500, text: 'Thằng bé phản bội làng', from: 10, to: 40 }], { beatIds: ['b7'] });
  const m = f.map(x => x.message).join('\n');
  assert.match(m, /\[L4\] ô truyện jiraiya \(side right\) che ~\d+% mặt tsunade/);
  assert.match(m, /\[L5\] bong bóng/);
  assert.deepEqual(overlayFindings(doc, [{ kind: 'mangaPanel', side: 'left', who: 'jiraiya', from: 10, to: 50 }]), []);
  assert.ok(speechBox({ left: 0, top: 0, width: 400, text: 'x'.repeat(60) })[3] > 100);
});
