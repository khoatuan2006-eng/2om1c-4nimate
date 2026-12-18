// Story → resources per beat: casting lock first, stand-ins labelled, library/archive candidates as proposals.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderResourceBrief, resolveSceneResources, resourceProposals } from '../pipeline/resource-resolver.mjs';
import { offStoryProps, scoreResources } from '../evals/agent-bench.mjs';

const lock = { props: {
  fireball: { asset: 'a/ball', assetName: 'Cầu lửa Hào Hỏa Cầu' },
  fireBreath: { asset: 'a/breath', assetName: 'Luồng lửa phun' },
  waterShark: { asset: 'a/shark', assetName: 'cá mập nước (Thủy Độn)' },
  windBlades: { asset: 'a/wind', assetName: 'Đàn lưỡi dao gió' },
  kunai: { asset: 'a/kunai', assetName: 'Kunai' },
  smokePoof: { asset: 'import/psd_smoke', assetName: 'Khói trắng Phân Thân' },
  frogWallet: { asset: 'a/wallet', assetName: 'Ví cóc Naruto · Đóng' },
  kurama: { asset: 'a/kurama', assetName: '九尾' },
} };
const bible = { propKeywords: { fireball: ['cau lua'], fireBreath: ['phun lua', 'hoa diem'], waterShark: ['ca map'], frogWallet: ['vi coc', 'chiec vi'] } };

/** Fake archive: name/type/poses like PsdArchiveIndex.search items. */
const items = [
  { id: 'p1', name: '飞镖，回旋镖，简易短剑，手里剑', type: 'backgrounds' },
  { id: 'p2', name: '爆炸果实，橡胶果实', type: 'effects' },
  { id: 'p3', name: '乌鸦', type: 'characters', poseCount: 40, faceCount: 20 },
  { id: 'p4', name: '水之呼吸', type: 'backgrounds' },
  { id: 'p5', name: '水上的桥梁', type: 'backgrounds' },
  { id: 'p6', name: '烟雾', type: 'effects', extractedCatalogId: 'import/psd_smoke' },
];
const archive = { search: q => ({ items: items.filter(i => i.name.includes(q)) }), meta: id => (id === 'p5' ? { layers: 30, top: '["天空","桥"]' } : { layers: 2, top: '["背景","元件 1"]' }) };
const run = (quote, a = archive) => resolveSceneResources({ beats: [{ id: 'b1', quote }], castingLock: lock, seriesBible: bible, archive: a })[0].needs;
const need = (needs, key) => needs.find(n => n.key === key);

test('figurative words raise no need: "bốc lửa", "suối nước nóng", "chớp mắt", "ví hình con cóc", "vận may bùng nổ", "phi tiêu xé gió"', () => {
  for (const q of ['thân hình bốc lửa của bà', 'đang ở hồ suối nước nóng', 'trong chớp mắt đã tới', 'lấy chiếc ví hình con cóc ra', 'vận may bùng nổ', 'giấy không thể gói được lửa', 'cú đấm xé gió']) {
    const keys = run(q).filter(n => n.key !== 'named').map(n => n.key);
    assert.deepEqual(keys, [], `${q} → ${keys}`);
  }
  assert.equal(need(run('tia lửa bắn ra tung tóe'), 'sparks').status, 'builtin');
  assert.equal(need(run('Phong Độn: lưỡi gió xé gió lao tới'), 'wind')?.key, 'wind', 'a wind technique is still a wind need');
  assert.deepEqual(run('Phi tiêu xé gió lao về phía Lan').filter(n => n.key !== 'named').map(n => n.key), ['shuriken'], 'the star is named, the speed is not a wind technique');
});

test('a prop the story names is "use now"; same element but not named is only a stand-in (a shark is not a water prison)', () => {
  const ball = need(run('tung ra một quả cầu lửa'), 'fire');
  assert.deepEqual([ball.status, ball.lock], ['lock', ['fireball']]);
  assert.ok(ball.near.includes('fireBreath'), 'same family listed as alternatives');
  const prison = need(run('Thủy Độn: Thủy Lao Chi Thuật!'), 'water');
  assert.deepEqual([prison.lock, prison.near, prison.status], [[], [], 'archive'], 'the shark is its own need, not a stand-in for every water technique');
  const shark = need(run('con cá mập nước lao tới'), 'shark');
  assert.deepEqual([shark.status, shark.lock], ['lock', ['waterShark']], 'named, it is used');
  assert.deepEqual(prison.archive.map(h => h.name), ['水之呼吸'], 'scenery (bridge, 30 layers) is dropped');
});

test('archive: a sheet must list the item itself, character templates never stand for objects, extracted lock assets are not proposed', () => {
  const shuriken = need(run('Itachi rút ra hai chiếc phi tiêu khổng lồ'), 'shuriken');
  assert.deepEqual([shuriken.status, shuriken.near, shuriken.archive.map(h => h.id)], ['near', ['kunai'], ['p1']]);
  assert.deepEqual(need(run('nổ tung giữa không trung'), 'explosion').archive, [], '爆炸果实 is a fruit, not 爆炸');
  const crow = need(run('đàn quạ bay vút lên'), 'crow');
  assert.ok(crow.archive[0].template, 'a creature may come from a character PSD, flagged for a human look');
  const smoke = need(run('hóa thành một làn khói trắng'), 'smoke');
  assert.equal(smoke.library.length + smoke.archive.length, 0, 'the archive hit is the lock prop itself');
});

test('Kurama talking is quiet (cast handles him); Kurama manifesting is a brief row', () => {
  const talk = run('Cửu Vĩ trầm mặc hồi lâu');
  assert.ok(talk.every(n => n.quiet || n.key === 'named'));
  assert.ok(!renderResourceBrief([{ beat: 'b1', needs: talk }]).join('\n').includes('Cửu Vĩ'));
  assert.equal(need(run('chakra của Cửu Vĩ tự động trào ra'), 'kurama').quiet, undefined);
});

test('proposals and brief: candidates for the human, and the no-wrong-meaning instruction', () => {
  const rows = resolveSceneResources({ beats: [{ id: 'b30', quote: 'ném hai chiếc phi tiêu khổng lồ' }, { id: 'b31', quote: 'quả cầu lửa' }], castingLock: lock, seriesBible: bible, archive });
  const props = resourceProposals(rows);
  assert.deepEqual(props.map(p => [p.beat, p.need, p.candidates[0].id]), [['b30', 'shuriken', 'p1']]);
  const md = renderResourceBrief(rows).join('\n');
  assert.match(md, /b30 · phi tiêu.*tạm dùng `kunai` \(gần nghĩa\).*chưa tách/);
  assert.match(md, /Không mượn đạo cụ khác nghĩa/);
  assert.match(md, /b31 · lửa.*dùng `fireball`/);
  assert.equal(resolveSceneResources({ beats: [{ id: 'b1', quote: 'phi tiêu' }], castingLock: lock, archive: null })[0].needs[0].status, 'near', 'works without an archive');
});

test('bench: resource expectations, forbidden needs, and wind blades drawn as shurikens', () => {
  const rows = resolveSceneResources({ beats: [{ id: 'b30', quote: 'ném phi tiêu' }, { id: 'b31', quote: 'thân hình bốc lửa' }], castingLock: lock, seriesBible: bible, archive });
  const s = scoreResources({ resources: rows, expect: [{ beat: 'b30', need: 'shuriken', archive: '手里剑' }, { beat: 'b30', need: 'shuriken', lock: ['kunai'] }], forbid: [{ need: 'fire' }] });
  assert.deepEqual([s.resourceRecall, s.resourceMisses.length, s.resourceFalse.length], [0.5, 1, 0]);
  const direction = { beats: [{ ref: 'b30', cuts: [{ props: [{ prop: 'windBlades' }, { prop: 'kunai' }] }] }, { ref: 'b31', cuts: [{ props: [{ prop: 'frogWallet' }] }] }] };
  assert.deepEqual(offStoryProps({ direction, resources: rows }), [{ beat: 'b30', prop: 'windBlades' }]);
});

test('archive PSDs are matched by their author name only: faithful translation, with diacritics, homonyms skipped', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { authorNameOf, authorGloss } = await import('../pipeline/author-names.mjs');
  const { authorNamesProp, matchSceneProps } = await import('../pipeline/scene-props.mjs');
  const root = mkdtempSync(join(tmpdir(), 'author-'));
  try {
    const dir = join(root, 'assets', 'psd_abc123', 'v1');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'asset.manifest.json'), JSON.stringify({ source: { path: 'D:\\kho\\20251020\\火影钞票_1760975661376.psd' } }));
    assert.equal(authorNameOf('import/psd_abc123', { importsRoot: root }), '火影钞票');
    assert.equal(authorNameOf('supplemental-1234', { importsRoot: root }), null, 'our own images have no author name');
    assert.ok(authorGloss('火影钞票').includes('tiền'));
    assert.ok(authorGloss('飞镖，回旋镖，简易短剑，手里剑').includes('phi tiêu'), 'each item of a sheet');
    assert.ok(authorGloss('青蛙1').includes('ếch'), 'copy number dropped');
  } finally { rmSync(root, { recursive: true, force: true }); }
  // real library: ryoCash is 火影钞票 — the agent label/keywords are ignored, "của nó" no longer means money
  const p = { asset: 'import/psd_041b33ce58f80308e225', assetName: 'nhãn agent tự đặt', keywords: ['cua no'] };
  if (authorNameOf(p.asset)) {
    for (const [t, want] of [['Nhìn đống tiền trước mặt', true], ['tiền bối Jiraiya', false], ['học Tiên thuật', false], ['cú đâm bất ngờ của nó', false]]) assert.equal(authorNamesProp(t, 'ryoCash', p), want, t);
    assert.deepEqual(matchSceneProps('cú đâm của nó', { props: { ryoCash: p } }, { propKeywords: { ryoCash: ['cua no'] } }), [], 'bible keywords of an archive PSD are ignored');
  }
});

test('archive classified from layer layout (v2): scenery is dropped for every need, sheets come as props, real creatures before templates', () => {
  const v2 = [
    { id: 'q1', name: '飞镖，回旋镖，简易短剑，手里剑', type: 'props', indexed: true },
    { id: 'q2', name: '水之呼吸', type: 'effects', indexed: true },
    { id: 'q3', name: '水之呼吸2', type: 'effects', indexed: true },
    { id: 'q4', name: '水之呼吸3', type: 'effects', indexed: true },
    { id: 'q5', name: '水球防护罩', type: 'effects', indexed: true },
    { id: 'q6', name: '水龙卷', type: 'effects', indexed: true },
    { id: 'q7', name: '乌鸦', type: 'characters', poseCount: 29, faceCount: 50, indexed: true },
    { id: 'q8', name: '红眼黑鸦', type: 'characters', indexed: true },
    { id: 'q9', name: '乌鸦 墓地', type: 'backgrounds', indexed: true },
    { id: 'q10', name: '手里剑 训练场', type: 'backgrounds', indexed: true },
    { id: 'q11', name: '水之呼吸 瀑布', type: 'backgrounds', indexed: false },
  ];
  // q10 has 元件 on top and few layers (the old heuristic let it through); version 2 knows it is a scene
  const a = { search: q => ({ items: v2.filter(i => i.name.includes(q)) }), meta: id => ({ layers: 2, top: '["背景","元件 1"]', version: 2 }) };
  const shuriken = need(run('ném phi tiêu', a), 'shuriken');
  assert.deepEqual(shuriken.archive.map(h => h.id), ['q1']);
  const prison = need(run('Thủy Lao Chi Thuật', a), 'water');
  assert.deepEqual(prison.archive.map(h => h.id), ['q2', 'q3', 'q5', 'q6'], 'two per term: the water ball and tornado are offered too; name-guessed scenery dropped');
  const crow = need(run('đàn quạ bay vút lên', a), 'crow');
  assert.deepEqual(crow.archive.map(h => [h.id, Boolean(h.template)]), [['q8', false], ['q7', true]], 'the crow first, the man in a crow mask last, the graveyard never');
});

test('real archive names: an animal beside the term is a creature, not the effect (闪电青蛙 is a lightning frog, 火焰赤龙 a fire dragon); 龙卷 is still a tornado', () => {
  const real = [
    { id: 'r1', name: '闪电', type: 'effects' }, { id: 'r2', name: '闪电青蛙', type: 'effects' }, { id: 'r3', name: '闪电狼', type: 'effects' },
    { id: 'r4', name: '雷电紫鹰', type: 'effects' }, { id: 'r8', name: '雷电皮丘', type: 'effects' }, { id: 'r9', name: '雷电云', type: 'effects' }, { id: 'r10', name: '火焰赤龙', type: 'effects' }, { id: 'r11', name: '火焰', type: 'effects' }, { id: 'r5', name: '水龙卷', type: 'effects' }, { id: 'r6', name: '鲨鱼', type: 'effects' }, { id: 'r7', name: '水鲨鱼', type: 'effects' },
  ];
  const a = { search: q => ({ items: real.filter(i => i.name.includes(q)) }), meta: () => ({ layers: 2, top: '["元件 1"]' }) };
  assert.deepEqual(need(run('sấm sét rạch ngang bầu trời', a), 'lightning').archive.map(h => h.name), ['闪电', '雷电云']);
  assert.deepEqual(need(run('hỏa độn bùng lên', a), 'fire').archive.map(h => h.name), ['火焰']);
  assert.deepEqual(need(run('Thủy Độn: dòng nước cuồn cuộn', a), 'water').archive.map(h => h.name), ['水龙卷'], 'a waterspout is water; a water shark is its own need');
});
