// Resource management (2026-12-10): PSD content index, full cast inventory and the story-driven resource scout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PsdArchiveIndex, classifyPsdStructure, psdLayersOf } from '../psd-archive.mjs';
import { assetInventory, refreshLockInventory } from '../pipeline/stage2-casting.mjs';
import { scoutScene, renderScoutMarkdown } from '../pipeline/resource-scout.mjs';

test('PSD structure decides the type, not only the filename', () => {
  const posed = classifyPsdStructure({ w: 2000, h: 3000, layers: 150, groups: { 动作: ['站立', '逃跑', '图层 3'], 表情: ['惊吓'], 表情豆豆眼: ['大哭'] } }, { name: '大堂经理' });
  assert.equal(posed.structType, 'characters');
  assert.deepEqual(posed.poses, ['站立', '逃跑'], 'placeholder layer names are dropped');
  assert.deepEqual(posed.faces, ['惊吓', '大哭']);
  assert.equal(classifyPsdStructure({ w: 1920, h: 1080, layers: 1, groups: {}, layout: [{ name: '图层 1', kind: 'pixel', cov: 1, opq: 1, flat: false }] }, { name: '农舍内景（悬疑）', guessedType: 'characters' }).structType, 'backgrounds', 'one opaque full-frame layer is a scene');
  assert.equal(classifyPsdStructure({ w: 1200, h: 900, layers: 1, groups: {} }, { name: '火灾爆发', guessedType: 'characters' }).structType, 'effects');
  assert.equal(classifyPsdStructure({ w: 640, h: 360, layers: 1, groups: {} }, { name: '鲨鱼', guessedType: 'characters' }).structType, 'characters', 'a creature keeps its guess');
});

test('a pose inside a PSD is found in Vietnamese once the layer index has it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'psd-layers-')), root = join(dir, 'oss');
  mkdirSync(join(root, '20251020'), { recursive: true });
  writeFileSync(join(root, '20251020', '大堂经理_1760969277672.psd'), 'x');
  writeFileSync(join(root, '20251020', '鲨鱼_1760969277673.psd'), 'x');
  const idx = new PsdArchiveIndex(join(dir, 'a.sqlite'), { rootDir: root });
  try {
    idx.scan();
    assert.equal(idx.search('bỏ chạy').total, 0, 'before indexing only the filename is searchable');
    const manager = idx.db.prepare("SELECT * FROM psd_files WHERE name='大堂经理'").get();
    const c = classifyPsdStructure({ groups: { 动作: ['逃跑', '结印'], 表情: ['惊吓'] } }, { name: manager.name });
    idx.db.prepare('INSERT INTO psd_struct(id,mtime_ms,width,height,layers,struct_type,top_json,poses_json,faces_json,error,indexed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(manager.id, manager.mtime_ms, 2000, 3000, 120, c.structType, '[]', JSON.stringify(c.poses), JSON.stringify(c.faces), null, 'now');
    idx.scan();
    const hit = idx.search('bỏ chạy');
    assert.equal(hit.total, 1);
    assert.equal(hit.items[0].name, '大堂经理');
    assert.deepEqual(hit.items[0].matchedPoses, ['逃跑'], 'the result says which pose matched');
    assert.equal(idx.search('hoảng sợ').items[0]?.name, '大堂经理', 'faces too');
    assert.deepEqual(psdLayersOf(idx, manager.id).poses, ['逃跑', '结印']);
    assert.equal(idx.search('', { type: 'characters' }).total, 2);
  } finally { idx.close(); }
});

test('the locked cast exposes every pose and face of its asset, the palette stays a suggestion', () => {
  const asset = { id: 'import/n', name: 'Naruto', groups: { poses: [{ name: '站立' }, { name: '逃跑' }, { name: '结印' }], faces: [{ name: '认真', style: 'a' }, { name: '惊吓', style: 'b' }, { name: '大喊' }] } };
  assert.deepEqual(assetInventory(asset, { faceStyle: 'a', registry: {} }), { poses: ['站立', '逃跑', '结印'], faces: ['认真', '大喊'] });
  assert.deepEqual(assetInventory(asset, { omitFace: true, registry: {} }).faces, []);
  const lock = { cast: { naruto: { asset: 'import/n', posePalette: { 站立: 'đứng' } }, ghost: { asset: 'import/missing' } } };
  const changed = refreshLockInventory(lock, [asset], { registry: {} });
  assert.equal(changed.length, 1);
  assert.deepEqual(lock.cast.naruto.posePalette, { 站立: 'đứng' }, 'curated palette untouched');
  assert.equal(lock.cast.naruto.inventory.poses.length, 3);
});

test('the scout maps each story action to cast poses, archive PSDs and built-in effects, and names the gaps', () => {
  const ep = mkdtempSync(join(tmpdir(), 'scout-')), scenesDir = join(ep, 'scenes'), storyBeats = join(ep, 'story-beats.json');
  mkdirSync(scenesDir);
  writeFileSync(storyBeats, JSON.stringify({ scenes: [{ id: 'S03', beats: [{ id: 'b1', dialogue: [{ text: 'Naruto kết ấn rồi lao thẳng tới; con cá mập xanh lao tới, hai phân thân tung cú đá cực mạnh.', quoted: false }] }] }] }));
  const castingLock = { cast: { naruto: { name: 'Naruto', inventory: { poses: ['结印', '逃跑', '站立'], faces: ['大喊'] } }, kisame: { name: 'Kisame', inventory: { poses: ['结印'], faces: [] } } } };
  const archive = { search: q => ({ items: q === '鲨鱼' ? [{ id: 'psd_shark', name: '鲨鱼', type: 'characters', extractedCatalogId: null }] : [] }) };
  const rows = scoutScene({ paths: { scenesDir, storyBeats }, sceneId: 'S03', castingLock, archive });
  const needs = Object.fromEntries(rows.flatMap(r => r.needs.map(n => [n.need, n])));
  assert.equal(needs['kết ấn / nhẫn thuật'].status, 'có-trong-cast');
  assert.deepEqual(needs['kết ấn / nhẫn thuật'].cast.map(c => c.who), ['naruto'], 'only the character the text names');
  assert.equal(needs['cá mập'].status, 'có-trong-kho-cần-tách');
  assert.equal(needs['cá mập'].archive[0].id, 'psd_shark');
  assert.equal(needs['đá'].status, 'chỉ-hiệu-ứng-dựng-sẵn');
  const md = renderScoutMarkdown('S03', rows);
  assert.match(md, /Cần tách từ kho \(chờ người duyệt\):\*\* 鲨鱼 `psd_shark`/);
  assert.match(md, /Chỉ diễn được bằng hiệu ứng \/ chưa có:\*\* .*đá/);
});
