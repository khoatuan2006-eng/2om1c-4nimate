import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { episodePaths, writeJson } from './pipeline/common.mjs';
import * as stage1 from './pipeline/stage1-beats.mjs';
import * as stage3 from './pipeline/stage3-timing.mjs';
import * as stage4 from './pipeline/stage4-direct.mjs';
import {
  buildFtsQuery,
  cosineSimilarity,
  indexCapabilities,
  indexCreativeMemory,
  indexSeriesContinuity,
  openMemoryDb,
  queryKnowledge,
  retrieveSceneContext,
  upsertDocument,
} from './memory/knowledge-rag.mjs';

const quiet = () => { const lines = []; return { log: m => lines.push(String(m)), lines }; };

test('Knowledge RAG: indexes 3 tiers, folds Vietnamese diacritics, and enforces beforeEpisode anti-spoiler guard', () => {
  const root = mkdtempSync(join(tmpdir(), 'rag-3tier-'));
  const paths = episodePaths({ series: 'demo-series', episode: 'ep05', root });
  try {
    mkdirSync(join(paths.seriesDir, 'ep03', 'scenes'), { recursive: true });
    mkdirSync(join(paths.seriesDir, 'ep08', 'scenes'), { recursive: true });

    // ep03 memory + scene (should be visible to ep05)
    writeJson(join(paths.seriesDir, 'ep03', 'episode-memory.json'), {
      stateChanges: [{ who: 'naruto', type: 'costume', detail: 'Naruto đặt may áo đen xoáy nước nhưng vẫn mặc áo đỏ rách.' }],
      events: [{ scene: 'S02', title: 'Đặt may áo mới', summary: 'Thợ may hẹn giao áo đen ở tập sau.', cast: ['naruto'] }],
    });
    writeJson(join(paths.seriesDir, 'ep03', 'scenes', 'S01.json'), {
      version: 1, scene: 'S01', title: 'Đối đầu mưa đêm', location: 'street', cast: ['naruto'],
      beats: [{ ref: 'b1', cuts: [{ _intent: 'Cận mặt phản ứng dưới mưa', shot: 'close', angle: 'ots', camera: 'push-in', particles: 'rain', actors: [] }] }],
    });

    // ep08 future episode (MUST NOT leak when querying with beforeEpisode: 'ep05')
    writeJson(join(paths.seriesDir, 'ep08', 'episode-memory.json'), {
      stateChanges: [{ who: 'naruto', type: 'costume', detail: 'Tập 8 bí mật tương lai không được lộ ở tập 5.' }],
    });

    const feedbackFile = join(root, 'feedback.json');
    writeJson(feedbackFile, [
      { id: 'fb1', date: '2026-12-01', userQuote: 'shot đối đầu tia sét rất đẹp', scope: ['đối đầu', 'tia sét'], meaning: 'Giữ nhịp cắt nhanh khi đối đầu' },
    ]);
    const audioManifest = join(root, 'manifest.json');
    writeJson(audioManifest, {
      tracks: [
        { preset: 'rain-thunder', kind: 'sfx', file: 'sfx/rain-thunder.mp3', durationSec: 2.1, tags: ['mua', 'sam set'] },
      ],
    });

    const db = openMemoryDb(paths.seriesMemory);
    try {
      const c1 = indexSeriesContinuity(db, { series: 'demo-series', seriesDir: paths.seriesDir });
      const c2 = indexCreativeMemory(db, { series: 'demo-series', feedbackFile, seriesDir: paths.seriesDir });
      const c3 = indexCapabilities(db, {
        audioManifestFile: audioManifest,
        extraCapabilities: [{ id: 'plugin:custom-shake', category: 'plugin-fx', title: 'customShake', body: 'Rung khung tùy biến mới thêm', tags: ['shake', 'plugin'] }],
      });
      assert.ok(c1 >= 2 && c2 >= 2 && c3 >= 10);

      // Query without diacritics + beforeEpisode=ep05
      const contHits = queryKnowledge(db, { tier: 'continuity', query: 'ao den', series: 'demo-series', beforeEpisode: 'ep05', cast: ['naruto'], limit: 5 });
      assert.ok(contHits.some(h => h.episode === 'ep03' && /áo đen/.test(h.body)), 'retrieves ep03 costume fact without diacritics');
      assert.equal(contHits.some(h => h.episode === 'ep08'), false, 'anti-spoiler: ep08 is excluded when beforeEpisode=ep05');

      const creativeHits = queryKnowledge(db, { tier: 'creative', query: 'doi dau tia set', series: 'demo-series', limit: 3 });
      assert.ok(creativeHits.some(h => h.id === 'creative:feedback:fb1'));

      const craftHits = queryKnowledge(db, { tier: 'creative', query: 'độc thoại nội tâm mặt ngoài điềm tĩnh', series: 'demo-series', limit: 3 });
      assert.ok(craftHits.some(h => h.id === 'creative:craft:inner-monologue-contrast' && h.category === 'jianbiqiji-craft'));

      const capHits = queryKnowledge(db, { tier: 'capability', query: 'plugin customShake', limit: 5 });
      assert.ok(capHits.some(h => h.id === 'cap:plugin:custom-shake'));
    } finally {
      db.close();
    }

    assert.equal(buildFtsQuery('"...!?" và của cho'), '');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Knowledge RAG: hybrid vector similarity boosts semantic matches cleanly', () => {
  assert.ok(cosineSimilarity([1, 0], [1, 0]) > 0.99);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);

  const db = openMemoryDb(':memory:');
  try {
    upsertDocument(db, {
      id: 'cap:a', tier: 'capability', category: 'acting', title: 'Đứng bất động ngỡ ngàng',
      body: 'Nhân vật sững sờ đứng ngây không nói nên lời', tags: ['shock'], embedding: [0.95, 0.05],
    });
    upsertDocument(db, {
      id: 'cap:b', tier: 'capability', category: 'acting', title: 'Chạy nhanh rời khỏi phố',
      body: 'Nhân vật lao đi nhanh', tags: ['run'], embedding: [0.05, 0.95],
    });
    // Query phrase shares zero exact keywords with doc A, so vector similarity picks A over B
    const hits = queryKnowledge(db, { tier: 'capability', query: 'chết trân như trời trồng', queryVector: [1, 0], limit: 2 });
    assert.equal(hits[0].id, 'cap:a');
  } finally {
    db.close();
  }
});

test('Knowledge RAG: stage4 --brief auto-injects 2d/2e/2f when memory.sqlite exists and stays clean when absent', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rag-brief-'));
  const paths = episodePaths({ series: 'demo-series', episode: 'ep05', root });
  const out = quiet();
  try {
    mkdirSync(join(paths.seriesDir, 'ep03'), { recursive: true });
    writeFileSync(join(paths.seriesDir, 'source.txt'), 'Naruto đứng giữa mưa đêm nhớ lại chiếc áo đen năm xưa.');
    writeJson(join(paths.seriesDir, 'ep03', 'episode-memory.json'), {
      stateChanges: [{ who: 'naruto', type: 'costume', detail: 'Naruto giữ chiếc áo đen đặc biệt từ tập 3.' }],
    });

    await stage1.main({ flags: { series: 'demo-series', episode: 'ep05', root, source: 'source.txt', scenes: '1-1' } }, { log: out.log });
    await stage1.main({ flags: { series: 'demo-series', episode: 'ep05', root, approve: true } }, { log: out.log });
    writeJson(paths.castingLock, {
      cast: { naruto: { asset: 'film/naruto', name: 'Naruto', faceStyle: 'detailed', posePalette: { '站立': 'đứng' }, facePalette: { '认真': 'nghiêm túc' } } },
      locations: { forest: { asset: 'film/forest', assetName: 'Rừng đêm' } },
      props: {},
    });
    await stage3.main({ flags: { series: 'demo-series', episode: 'ep05', root, speed: '1.5' } }, {
      prepareAudio: async () => ({ publicPath: 'audio/a.mp3', sha256: 'c'.repeat(64), durationSec: 2.0 }), log: out.log,
    });

    // Without memory.sqlite -> brief works normally with no 2d/2e/2f sections
    const plainBrief = await stage4.main({ flags: { series: 'demo-series', episode: 'ep05', root, brief: 'S01' } }, { log: out.log });
    assert.doesNotMatch(plainBrief.markdown, /## 2d\./);

    // Index memory.sqlite -> brief auto-injects 2d, 2e, 2f
    const db = openMemoryDb(paths.seriesMemory);
    try {
      indexSeriesContinuity(db, { series: 'demo-series', seriesDir: paths.seriesDir });
      indexCreativeMemory(db, {
        series: 'demo-series',
        feedbackFile: join(root, 'missing.json'),
        seriesDir: paths.seriesDir,
      });
      upsertDocument(db, { id: 'creative:ep02:S01', tier: 'creative', series: 'demo-series', episode: 'ep02', scene: 'S01', category: 'verified-scene', title: 'Mẫu mưa đêm ep02', body: 'Mưa đêm push-in kết hợp hồi ức rất mượt.', tags: ['mua', 'ao den'] });
      indexCapabilities(db, { audioManifestFile: join(root, 'missing-manifest.json') });
    } finally {
      db.close();
    }

    const ctxCheck = retrieveSceneContext(paths.seriesMemory, { series: 'demo-series', episode: 'ep05', sceneText: 'Naruto mưa đêm áo đen', cast: ['naruto'] });
    assert.ok(ctxCheck.continuity.length >= 1 && ctxCheck.capability.length >= 1);

    const ragBrief = await stage4.main({ flags: { series: 'demo-series', episode: 'ep05', root, brief: 'S01' } }, { log: out.log });
    assert.match(ragBrief.markdown, /## 2d\. Ký ức liên tập \(Continuity RAG\)/);
    assert.match(ragBrief.markdown, /chiếc áo đen đặc biệt/);
    assert.match(ragBrief.markdown, /## 2e\. Gợi ý đạo diễn từ bộ nhớ sáng tạo \(Creative RAG\)/);
    assert.match(ragBrief.markdown, /## 2f\. Công cụ & Animation gợi ý cho cảnh \(Capability RAG\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
