// Gate 2.5: the story names a thing only the library/PSD archive has → the human approves an extraction or declines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { episodePaths, readJson, writeJson } from '../pipeline/common.mjs';
import { scenePaths } from '../pipeline/scene-scope.mjs';
import { beatsDigest } from '../pipeline/stage1-beats.mjs';
import { renderResourceBrief, resolveSceneResources } from '../pipeline/resource-resolver.mjs';
import { aliasFits, declinedKeys, evaluateResourceGate, gateFiles, main as gateMain, readDecisions, renderGateMarkdown, standInKeys, suggestAlias } from '../pipeline/resource-gate.mjs';
import { runAgentEpisode } from '../agent-runtime/orchestrator.mjs';
import { sceneNextStep } from '../agent-runtime/ide-workflow.mjs';

const SHEET = 'psd_' + 'a'.repeat(20), WATER = 'psd_' + 'b'.repeat(20), CROW = 'psd_' + 'c'.repeat(20);
const items = [
  { id: SHEET, name: '飞镖，回旋镖，简易短剑，手里剑', type: 'backgrounds' },
  { id: WATER, name: '水之呼吸', type: 'backgrounds' },
  { id: CROW, name: '乌鸦', type: 'characters', poseCount: 40, faceCount: 20 },
];
const archive = { search: q => ({ items: items.filter(i => i.name.includes(q)) }), meta: () => ({ layers: 2, top: '["元件 1"]' }) };
const lockNoKunai = { props: { fireball: { asset: 'a/ball', assetName: 'Cầu lửa' } } };
const beats = [{ id: 'b30', quote: 'Itachi ném hai chiếc phi tiêu khổng lồ' }, { id: 'b31', quote: 'phi tiêu xoay tít lao tới' }, { id: 'b32', quote: 'quả cầu lửa bùng lên' }];
const rowsOf = lock => resolveSceneResources({ beats, castingLock: lock, archive });

test('only needs with no lock prop and no stand-in block; a kunai stand-in lets the scene go on', () => {
  const gate = evaluateResourceGate({ rows: rowsOf(lockNoKunai), castingLock: lockNoKunai });
  assert.deepEqual(gate.blocking.map(i => [i.id, i.alias, i.candidates[0].id, i.waiting]), [['shuriken@b30+b31', 'shuriken', SHEET, 'decision']]);
  assert.ok(gate.blocking[0].candidates[0].gloss.includes('phi tiêu'), 'author name glossed for the human');
  const withKunai = { props: { ...lockNoKunai.props, kunai: { asset: 'a/k', assetName: 'Kunai' } } };
  assert.equal(evaluateResourceGate({ rows: rowsOf(withKunai), castingLock: withKunai }).open, false);
});

test('EP09 S05: a water shark in the lock does not hide a water prison / water wall from the gate', () => {
  const lock = { props: { waterShark: { asset: 'a/shark', assetName: 'cá mập nước (Thủy Độn)' } } };
  const rows = resolveSceneResources({ beats: [{ id: 'b20', quote: 'Thủy Độn: Thủy Lao Chi Thuật!' }, { id: 'b23', quote: 'một bức tường nước dựng lên chặn kunai' }], castingLock: lock, seriesBible: { propKeywords: { waterShark: ['ca map'] } }, archive });
  const gate = evaluateResourceGate({ rows, castingLock: lock });
  assert.deepEqual(gate.blocking.map(i => [i.id, i.alias, i.candidates[0].id]), [['water@b20+b23', 'waterFx', WATER]]);
});

test('decisions: decline opens the gate, approve waits for the lock, a lock prop of the right kind clears the item', () => {
  const rows = rowsOf(lockNoKunai);
  const declined = evaluateResourceGate({ rows, castingLock: lockNoKunai, decisions: [{ need: 'shuriken', beats: ['b30', 'b31', 'b32'], decision: 'decline', note: 'ném bằng motion' }] });
  assert.deepEqual([declined.open, declined.declined.length], [false, 1]);
  const partial = evaluateResourceGate({ rows, castingLock: lockNoKunai, decisions: [{ need: 'shuriken', beats: ['b30'], decision: 'decline' }] });
  assert.equal(partial.open, true, 'a decision for b30 does not cover b31');
  const approved = evaluateResourceGate({ rows, castingLock: lockNoKunai, decisions: [{ need: 'shuriken', beats: ['b30', 'b31'], decision: 'approve', candidate: SHEET, alias: 'shuriken' }] });
  assert.deepEqual(approved.blocking.map(i => i.waiting), ['lock']);
  const locked = { props: { ...lockNoKunai.props, shuriken: { asset: `import/${SHEET}`, assetName: items[0].name } } };
  assert.equal(evaluateResourceGate({ rows: rowsOf(locked), castingLock: locked }).open, false);
});

test('aliases: suggested per kind and free; a wrong-kind alias is refused', () => {
  assert.equal(suggestAlias('water', {}), 'waterFx');
  assert.equal(suggestAlias('water', { waterFx: {} }), 'waterFx2');
  assert.equal(suggestAlias('shuriken', {}), 'shuriken');
  assert.ok(aliasFits('water', 'waterStream') && aliasFits('shuriken', 'shuriken') && aliasFits('kurama', suggestAlias('kurama')));
  assert.ok(!aliasFits('shuriken', 'windBlades') && !aliasFits('water', 'flow'));
});

test('markdown for the human: thumbnails, character-PSD warning, the exact approve/decline commands', () => {
  const rows = resolveSceneResources({ beats: [{ id: 'b5', quote: 'đàn quạ bay vút lên' }, { id: 'b6', quote: 'phi tiêu' }], castingLock: lockNoKunai, archive });
  const gate = evaluateResourceGate({ rows, castingLock: lockNoKunai });
  const md = renderGateMarkdown({ series: 'nr', episode: 'ep09', sceneId: 'S07', gate, studio: 'http://127.0.0.1:3022' });
  assert.match(md, new RegExp(`api/psd-archive/thumb\\?id=${SHEET}`));
  assert.match(md, /dạng nhân vật — xem ảnh trước/);
  assert.match(md, new RegExp(`resource-gate\\.mjs --series=nr --episode=ep09 --scene=S07 --approve=shuriken --beats=b6 --candidate=${SHEET} --as=shuriken`));
  assert.match(md, /--decline=crow --beats=b5/);
});

test('brief: a declined need tells the director not to wait for the archive picture', () => {
  const rows = rowsOf(lockNoKunai);
  const md = renderResourceBrief(rows, { declined: declinedKeys([{ need: 'shuriken', beats: ['b30', 'b31'], decision: 'decline', note: 'ném bằng motion' }]) }).join('\n');
  assert.match(md, /b30 · phi tiêu.*người duyệt chọn không tách \(ném bằng motion\)/);
  assert.doesNotMatch(md, /b30 · phi tiêu.*đã ghi đề xuất/);
});

/** Temp episode with an approved story and a locked scene S07. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'resource-gate-'));
  const paths = episodePaths({ series: 'nr', episode: 'ep09', root });
  const story = { scenes: [{ id: 'S07', beats: beats.map((b, i) => ({ ...b, sourceParas: [i + 1] })) }] };
  story.review = { status: 'approved', approvedDigest: beatsDigest(story) };
  writeJson(paths.storyBeats, story);
  const lockFile = scenePaths(paths, 'S07').castingLock;
  mkdirSync(join(paths.scenesDir, 'S07'), { recursive: true });
  writeJson(lockFile, { kind: 'casting-lock', cast: { itachi: { asset: 'c/it' } }, locations: {}, props: structuredClone(lockNoKunai.props) });
  return { root, paths, lockFile };
}

test('CLI: decline is remembered; approve extracts through Studio and locks under the alias (stage2 add/set/lock)', async () => {
  const { root, paths, lockFile } = fixture();
  try {
    const flags = { series: 'nr', episode: 'ep09', scene: 'S07', root };
    const quiet = () => {};
    const listed = await gateMain({ flags }, { archive, log: quiet });
    assert.equal(listed.open, true);
    assert.match(readFileSync(gateFiles(paths, 'S07').md, 'utf8'), /chờ quyết/);
    await assert.rejects(gateMain({ flags: { ...flags, approve: 'shuriken', candidate: SHEET, as: 'windBlade' } }, { archive, log: quiet }), /không được nhận là loại/);
    await assert.rejects(gateMain({ flags: { ...flags, approve: 'shuriken', candidate: WATER } }, { archive, log: quiet }), /không thuộc ứng viên/);

    const calls = [];
    const client = { json: async (path, opt) => { calls.push([path, opt.body]); return { ok: true }; } };
    const stage2 = { main: async ({ flags: f, getAll }) => {
      calls.push(['stage2', f.lock, getAll('add-prop'), getAll('set-prop')]);
      const lock = readJson(lockFile); lock.props.shuriken = { asset: `import/${SHEET}`, assetName: items[0].name }; writeJson(lockFile, lock);
    } };
    const after = await gateMain({ flags: { ...flags, approve: 'shuriken', candidate: SHEET } }, { archive, client, stage2, log: quiet });
    assert.deepEqual(calls, [
      ['/api/psd-archive/extract', { id: SHEET, type: 'props', label: items[0].name }],
      ['stage2', true, [`shuriken:${items[0].name}`], [`shuriken=import/${SHEET}`]],
    ]);
    assert.equal(after.open, false, 'locked prop of the right kind clears the gate');
    assert.deepEqual(readDecisions(paths, 'S07').map(d => [d.need, d.decision, d.alias]), [['shuriken', 'approve', 'shuriken']]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('orchestrator pauses at awaiting-resource-approval before any prepare/model work; decline lets it pass the gate', async () => {
  const { root, paths } = fixture();
  try {
    writeJson(join(paths.scenesDir, 'S07.resources.json'), { version: 1, scene: 'S07', actions: [] });
    const logs = [];
    const opts = { series: 'nr', episode: 'ep09', root, scene: 'S07', archive, trustPolicy: null };
    const res = await runAgentEpisode(opts, { client: {}, log: m => logs.push(m) });
    assert.equal(res.state, 'awaiting-resource-approval');
    assert.equal(res.paused, true);
    assert.match(res.nextCommand, /resource-gate\.mjs --series=nr --episode=ep09 --scene=S07/);
    assert.deepEqual(res.scenes.S07.resourceGate.map(i => i.id), ['shuriken@b30+b31']);
    assert.ok(logs.some(l => /Cổng duyệt tài nguyên S07/.test(l)));
    const ide = await sceneNextStep({ series: 'nr', episode: 'ep09', sceneId: 'S07', root, archive });
    assert.equal(ide.next, 'scene_resource_gate');
    assert.equal((await sceneNextStep({ series: 'nr', episode: 'ep09', sceneId: 'S07', root })).next, 'scene_prepare', 'a temp root never opens the machine archive');

    await gateMain({ flags: { series: 'nr', episode: 'ep09', scene: 'S07', root, decline: 'shuriken', note: 'ném bằng motion' } }, { archive, log: () => {} });
    assert.equal((await sceneNextStep({ series: 'nr', episode: 'ep09', sceneId: 'S07', root, archive })).next, 'scene_prepare');
    writeJson(join(paths.scenesDir, 'S07.applied-doc.json'), { revision: 1 });
    rmSync(gateFiles(paths, 'S07').decisions);
    const applied = await runAgentEpisode(opts, { client: {}, log: () => {}, prepareAudio: async () => { throw Object.assign(Error('stop-at-prepare'), { code: 'STOP' }); } }).catch(e => e);
    assert.notEqual(applied?.state, 'awaiting-resource-approval', 'an already applied scene is not re-gated (same as scene_next_step)');
    rmSync(join(paths.scenesDir, 'S07.applied-doc.json'));
    const skipped = await runAgentEpisode({ ...opts, resourceGate: false }, { client: {}, log: () => {}, prepareAudio: async () => { throw Object.assign(Error('stop-at-prepare'), { code: 'STOP' }); } }).catch(e => e);
    assert.notEqual(skipped?.state, 'awaiting-resource-approval');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('CLI: a scene without its own casting lock says so and how to lock it, instead of a vague message', async () => {
  const { root, lockFile } = fixture();
  try {
    rmSync(lockFile);
    const logs = [];
    const res = await gateMain({ flags: { series: 'nr', episode: 'ep09', scene: 'S07', root } }, { archive, log: m => logs.push(m) });
    assert.match(res.missing, /S07 chưa có casting-lock riêng/);
    assert.match(logs.join('\n'), /stage2-casting\.mjs --series=nr --episode=ep09 --scene=S07/);
    const other = await gateMain({ flags: { series: 'nr', episode: 'ep09', scene: 'S99', root } }, { archive, log: () => {} });
    assert.match(other.missing, /Không có cảnh S99/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('CLI: a candidate already extracted under a non-prop type is refused before any lock attempt', async () => {
  const { root } = fixture();
  try {
    const extracted = { search: q => ({ items: items.filter(i => i.name.includes(q)).map(i => i.id === SHEET ? { ...i, extractedCatalogId: `import/${SHEET}` } : i) }), meta: archive.meta };
    const calls = [];
    const client = { json: async p => { calls.push(p); return {}; } };
    await assert.rejects(gateMain({ flags: { series: 'nr', episode: 'ep09', scene: 'S07', root, approve: 'shuriken', candidate: SHEET } }, { archive: extracted, client, stage2: { main: async () => calls.push('stage2') }, log: () => {} }), /chỉ nhận đạo cụ loại "props"/);
    assert.deepEqual(calls, []);
    // extracted as a prop already: no extraction, locked by its catalog id
    const asProp = { search: q => ({ items: items.filter(i => i.name.includes(q)).map(i => i.id === SHEET ? { ...i, type: 'props', extractedCatalogId: `import/${SHEET}` } : i) }), meta: archive.meta };
    const sets = [];
    await gateMain({ flags: { series: 'nr', episode: 'ep09', scene: 'S07', root, approve: 'shuriken', candidate: SHEET } }, { archive: asProp, client, stage2: { main: async ({ getAll }) => sets.push(...getAll('set-prop')) }, log: () => {} });
    assert.deepEqual([calls, sets], [[], [`shuriken=import/${SHEET}`]]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('near match: a kunai stand-in is listed for review with both thumbnails, never blocks, and accept-near reaches the brief', async () => {
  const withKunai = { props: { ...lockNoKunai.props, kunai: { asset: 'lib/kunai01', assetName: 'Kunai' } } };
  const rows = rowsOf(withKunai);
  const gate = evaluateResourceGate({ rows, castingLock: withKunai });
  assert.equal(gate.open, false);
  assert.deepEqual(gate.review.map(i => [i.id, i.near.map(n => n.alias), i.candidates[0].id]), [['shuriken@b30+b31', ['kunai'], SHEET]]);
  const md = renderGateMarkdown({ series: 'nr', episode: 'ep09', sceneId: 'S07', gate, studio: 'http://127.0.0.1:3022' });
  assert.match(md, /đang tạm dùng `kunai` \(gần nghĩa\) — không chặn/);
  assert.match(md, /!\[kunai\]\(http:\/\/127\.0\.0\.1:3022\/api\/library\/sheet\?asset=lib%2Fkunai01&limit=6\)/, 'stand-in thumbnail');
  assert.match(md, new RegExp(`!\\[${SHEET}\\]\\(http://127\\.0\\.0\\.1:3022/api/psd-archive/thumb\\?id=${SHEET}\\)`), 'archive thumbnail inline');
  assert.match(md, /--accept-near=shuriken --beats=b30,b31 --use=kunai/);

  const kept = evaluateResourceGate({ rows, castingLock: withKunai, decisions: [{ need: 'shuriken', beats: ['b30', 'b31'], decision: 'near', alias: 'kunai' }] });
  assert.deepEqual([kept.open, kept.review.length, kept.standIn.length], [false, 0, 1]);
  const brief = renderResourceBrief(rows, { standIn: standInKeys([{ need: 'shuriken', beats: ['b30', 'b31'], decision: 'near', alias: 'kunai' }]) }).join('\n');
  assert.match(brief, /b30 · phi tiêu.*người duyệt chọn giữ `kunai` làm đồ thay thế/);
  assert.doesNotMatch(brief, /b30 · phi tiêu.*đã ghi đề xuất/);
  const approved = evaluateResourceGate({ rows, castingLock: withKunai, decisions: [{ need: 'shuriken', beats: ['b30', 'b31'], decision: 'approve', candidate: SHEET, alias: 'shuriken' }] });
  assert.deepEqual(approved.blocking.map(i => i.waiting), ['lock'], 'asking for the right picture waits for the lock again');
});

test('CLI accept-near: only an alias the lock really has is accepted, and the decision is remembered', async () => {
  const { root, paths, lockFile } = fixture();
  try {
    const lock = readJson(lockFile); lock.props.kunai = { asset: 'lib/kunai01', assetName: 'Kunai' }; writeJson(lockFile, lock);
    const flags = { series: 'nr', episode: 'ep09', scene: 'S07', root };
    const quiet = () => {};
    const listed = await gateMain({ flags }, { archive, log: quiet });
    assert.deepEqual([listed.open, listed.review.length], [false, 1]);
    const saved = readJson(gateFiles(paths, 'S07').json);
    assert.ok(saved.review[0].near[0].thumb?.includes('/api/library/sheet?asset=lib%2Fkunai01'), 'json keeps the thumbnail for the IDE');
    await assert.rejects(gateMain({ flags: { ...flags, 'accept-near': 'shuriken', use: 'fireball' } }, { archive, log: quiet }), /không phải đồ gần nghĩa/);
    await assert.rejects(gateMain({ flags: { ...flags, 'accept-near': 'fire' } }, { archive, log: quiet }));
    const after = await gateMain({ flags: { ...flags, 'accept-near': 'shuriken', use: 'kunai' } }, { archive, log: quiet });
    assert.deepEqual([after.open, after.review.length, after.standIn.length], [false, 0, 1]);
    assert.deepEqual(readDecisions(paths, 'S07').map(d => [d.need, d.decision, d.alias]), [['shuriken', 'near', 'kunai']]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('fuzz: whatever the decisions, a need with a stand-in never blocks unless the human asked for the archive picture', () => {
  const withKunai = { props: { ...lockNoKunai.props, kunai: { asset: 'lib/kunai01', assetName: 'Kunai' } } };
  const rows = rowsOf(withKunai);
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const kinds = ['decline', 'near', 'approve', null];
  for (let k = 0; k < 200; k++) {
    const decisions = [];
    for (let j = 0, n = Math.floor(rnd() * 4); j < n; j++) {
      const d = kinds[Math.floor(rnd() * kinds.length)];
      if (d) decisions.push({ need: 'shuriken', beats: rnd() < 0.5 ? ['b30', 'b31'] : ['b30'], decision: d, alias: d === 'near' ? 'kunai' : 'shuriken', candidate: SHEET });
    }
    const gate = evaluateResourceGate({ rows, castingLock: withKunai, decisions });
    const last = decisions.filter(d => d.beats.length === 2).at(-1)?.decision ?? null;
    assert.equal(gate.open, last === 'approve', JSON.stringify(decisions));
    assert.equal(gate.review.length + gate.standIn.length + gate.declined.length + gate.blocking.length, 1, 'each item lands in exactly one list');
  }
});
