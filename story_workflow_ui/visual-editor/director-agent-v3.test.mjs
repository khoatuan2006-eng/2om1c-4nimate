// Director Agent V3: after its own review passes, the director re-shoots its weakest cuts and keeps the best frame.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { explorationState, newOptionsLog, optionBudget, shuffleLabels, validateChoice, validateOptionsRequest } from './agent-runtime/option-search.mjs';
import { sceneBrief, sceneCutChoose, sceneCutOptions, sceneGuardCheck } from './agent-runtime/scene-tools.mjs';
import { episodeFixture } from './test-episode-fixture.mjs';

test('budget: about one cut in five, between 2 and 4', () => {
  assert.equal(optionBudget(3), 2);
  assert.equal(optionBudget(1), 1);
  assert.equal(optionBudget(12), 3);
  assert.equal(optionBudget(19), 4);
  assert.equal(optionBudget(60), 4);
});

test('options must be 2–3 really different ideas, each a non-empty cut patch', () => {
  const ok = [{ axis: 'depth', idea: 'Phong ở tiền cảnh che nửa khung', patch: { act: { phong: { depth: 'front' } } } }, { axis: 'framing', idea: 'cận mặt Minh khi nghe tin', patch: { shot: 'close', on: 'minh' } }];
  assert.deepEqual(validateOptionsRequest({ cut: 'b1.1', why: 'cut phẳng, hai người đứng ngang nhau như chụp ảnh thẻ', options: ok }), []);
  const same = [ok[0], { ...ok[0], idea: 'cũng tiền cảnh nhưng xa hơn chút', patch: { act: { phong: { depth: 'mid' } } } }];
  assert.match(validateOptionsRequest({ cut: 'b1.1', why: 'cut phẳng, hai người đứng ngang nhau như chụp ảnh thẻ', options: same }).join(), /ít nhất 2 hướng/);
  assert.match(validateOptionsRequest({ cut: 'b1.1', why: 'yếu', options: ok }).join(), /why/);
  assert.match(validateOptionsRequest({ cut: 'b1.1', why: 'cut phẳng, hai người đứng ngang nhau', options: [ok[0]] }).join(), /2–3/);
  const log = { rounds: [{ cut: 'b1.1' }], pending: null };
  assert.match(validateOptionsRequest({ cut: 'b1.1', why: 'cut phẳng, hai người đứng ngang nhau', options: ok, log }).join(), /đã thử/);
});

test('letters hide the current cut, and a choice must describe every letter', () => {
  const labels = shuffleLabels(3, n => n - 1);
  assert.deepEqual(Object.keys(labels), ['A', 'B', 'C']);
  assert.deepEqual(Object.values(labels).sort(), [0, 1, 2]);
  const pending = { labels: { A: {}, B: {}, C: {} } };
  const seen = { A: 'hai người đứng ngang hàng, nền trống', B: 'Phong ở tiền cảnh, Minh nhỏ ở sau', C: 'cận mặt Minh, mắt mở to' };
  assert.deepEqual(validateChoice({ pending, label: 'B', observations: seen, reason: 'B có chiều sâu và vẫn thấy rõ mặt Minh' }), []);
  assert.match(validateChoice({ pending, label: 'B', observations: { A: seen.A, B: seen.B }, reason: 'B có chiều sâu và vẫn thấy rõ mặt Minh' }).join(), /observations\.C/);
  assert.match(validateChoice({ pending, label: 'D', observations: seen, reason: 'B có chiều sâu và vẫn thấy rõ mặt Minh' }).join(), /label/);
});

test('exploration ends after the budget, then the human sees the scene', () => {
  const log = newOptionsLog('S03', 19);
  assert.equal(log.budget, 4);
  assert.equal(explorationState(null).status, 'not-started');
  assert.equal(explorationState(log).status, 'exploring');
  log.pending = { cut: 'b2.1', labels: { A: {}, B: {} }, board: 'x.jpg' };
  assert.equal(explorationState(log).status, 'choose');
  log.pending = null;
  log.rounds = ['b1.1', 'b2.1', 'b3.1', 'b4.1'].map(cut => ({ cut, chosen: cut === 'b3.1' ? 'option' : 'original' }));
  const done = explorationState(log);
  assert.equal(done.status, 'done');
  assert.deepEqual(done.changed, ['b3.1']);
});

async function stagedFixture() {
  const applied = [];
  const f = await episodeFixture({ onApply: body => applied.push(body.plan) });
  const args = { series: 'demo-series', episode: 'ep01', sceneId: 'S01', root: f.root };
  const brief = await sceneBrief(args);
  const direction = structuredClone(brief.currentDirection);
  direction.location = 'street'; direction.cast = ['minh'];
  const shot = { ratio: 0.5, shot: 'wide', camera: 'drift', actors: [{ who: 'minh', pose: '站立', face: '认真', at: 'left' }] };
  direction.beats.forEach(b => { b.cuts = [{ _intent: 'Giới thiệu Minh đứng giữa phố', ...shot }]; });
  const guarded = await sceneGuardCheck({ ...args, direction, applyAutoFix: false });
  assert.equal(guarded.passed, true, JSON.stringify(guarded.errors));
  return { f, args, applied, b1: direction.beats[0].ref ?? direction.beats[0].id };
}

test('scene_cut_options renders the current cut and each option through Studio, leaves the file as it was, and choose keeps one', async () => {
  const { f, args, applied, b1 } = await stagedFixture();
  try {
    const file = join(f.paths.scenesDir, 'S01.json');
    const bytes = readFileSync(file, 'utf8');
    const options = [
      { axis: 'framing', idea: 'cận Minh để thấy vẻ mặt khi đứng giữa phố', patch: { shot: 'close' } },
      { axis: 'staging', idea: 'Minh đứng lệch phải, phố trống mở ra bên trái', patch: { actors: [{ who: 'minh', pose: '双手抱胸', face: '认真', at: 'right' }] } },
      { axis: 'depth', idea: 'Minh lùi sâu, nhỏ trong khung phố rộng', patch: { actors: [{ who: 'minh', pose: '站立', face: '认真', at: 'nowhere-slot' }] } },
    ];
    const out = await sceneCutOptions({ ...args, cut: `${b1}.1`, why: 'cut rộng phẳng, Minh nhỏ ở giữa, không nói được gì', options, client: f.client, boundProjectId: 'proj-3', rand: n => 0 });
    assert.equal(out.rendered, true, JSON.stringify(out));
    assert.equal(readFileSync(file, 'utf8'), bytes, 'saved direction unchanged');
    // every viable option + the current cut were applied once each; the current cut last, so Studio ends on it
    const viable = options.length - out.rejected.length;
    assert.equal(applied.length, viable + 1);
    assert.equal(JSON.stringify(applied.at(-1)), JSON.stringify((await sceneGuardCheck({ ...args, applyAutoFix: false })).plan));
    assert.equal(out.letters.length, viable + 1);
    assert.ok(existsSync(out.board) && out.image.length > 100);
    const log = JSON.parse(readFileSync(join(f.paths.scenesDir, 'S01.options.json'), 'utf8'));
    const optionLetter = Object.entries(log.pending.labels).find(([, v]) => v.patch)[0];
    const observations = Object.fromEntries(out.letters.map(l => [l, `ảnh ${l}: Minh đứng trên phố, thấy rõ mặt`]));

    const blind = await sceneCutChoose({ ...args, label: optionLetter, observations: { [optionLetter]: 'chỉ xem một ảnh' }, reason: 'ảnh này rõ mặt Minh hơn hẳn' });
    assert.equal(blind.kept, false);
    const chose = await sceneCutChoose({ ...args, label: optionLetter, observations, reason: 'ảnh này rõ mặt Minh hơn hẳn, kể được cảm xúc' });
    assert.equal(chose.kept, true, JSON.stringify(chose));
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    const picked = log.pending.labels[optionLetter].patch;
    for (const [k, v] of Object.entries(picked)) assert.deepEqual(saved.beats[0].cuts[0][k], v);
    const after = JSON.parse(readFileSync(join(f.paths.scenesDir, 'S01.options.json'), 'utf8'));
    assert.equal(after.pending, null);
    assert.equal(after.rounds[0].chosen, 'option');
    assert.equal(after.status, 'done', 'a one-cut scene explores one cut');
    assert.equal((await sceneCutOptions({ ...args, cut: `${b1}.1`, why: 'thử lại đúng cut này một lần nữa xem sao', options, client: f.client, boundProjectId: 'proj-3' })).done, true, 'no more boards after the budget');
  } finally { f.close(); }
});

test('keeping the current cut is a valid choice and leaves the direction untouched', async () => {
  const { f, args, b1 } = await stagedFixture();
  try {
    const file = join(f.paths.scenesDir, 'S01.json');
    const bytes = readFileSync(file, 'utf8');
    const options = [
      { axis: 'framing', idea: 'cận Minh để thấy vẻ mặt khi đứng giữa phố', patch: { shot: 'close' } },
      { axis: 'action', idea: 'Minh khoanh tay, vẻ chờ đợi sốt ruột', patch: { actors: [{ who: 'minh', pose: '双手抱胸', face: '认真', at: 'left' }] } },
    ];
    const out = await sceneCutOptions({ ...args, cut: `${b1}.1`, why: 'cut rộng phẳng, Minh nhỏ ở giữa, không nói được gì', options, client: f.client, boundProjectId: 'proj-3' });
    const log = JSON.parse(readFileSync(join(f.paths.scenesDir, 'S01.options.json'), 'utf8'));
    const current = Object.entries(log.pending.labels).find(([, v]) => !v.patch)[0];
    const observations = Object.fromEntries(out.letters.map(l => [l, `ảnh ${l}: Minh đứng trên phố`]));
    const chose = await sceneCutChoose({ ...args, label: current, observations, reason: 'bản hiện tại thoáng nhất, hai bản kia không hơn' });
    assert.equal(chose.kept, true);
    assert.equal(chose.originalWas, current);
    assert.equal(readFileSync(file, 'utf8'), bytes);
  } finally { f.close(); }
});
