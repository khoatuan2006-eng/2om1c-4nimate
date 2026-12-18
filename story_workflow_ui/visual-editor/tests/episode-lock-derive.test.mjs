// Stage 2: a new scene of an episode that already has an approved casting-lock.json gets its own lock cut from it,
// instead of stopping for the same approval again (EP S06/S07 stalled on boards that only repeated the episode lock).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { episodePaths, readJson, writeJson } from '../pipeline/common.mjs';
import { scenePaths } from '../pipeline/scene-scope.mjs';
import { beatsDigest } from '../pipeline/stage1-beats.mjs';
import * as stage2 from '../pipeline/stage2-casting.mjs';
import { sceneNextStep } from '../agent-runtime/ide-workflow.mjs';

const item = (id, name, extra = {}) => ({ id: id.repeat(64), name, width: 100, height: 100, bbox: [0, 0, 100, 100], ...extra });
const catalog = [
  { id: 'film/forest', name: 'Lối nhỏ rừng đêm', type: 'backgrounds', groups: { layers: [item('1', 'nền')] } },
  { id: 'film/river', name: 'Bờ sông', type: 'backgrounds', groups: { layers: [item('2', 'nền')] } },
  { id: 'film/naruto', name: 'Naruto', type: 'characters', groups: { poses: [item('3', '站立'), item('4', '指责')], faces: [item('5', '认真', { style: 'bean' }), item('6', '认真', { style: 'detailed' })] } },
  { id: 'film/kurama', name: 'Kurama', type: 'characters', groups: { poses: [item('7', '站立')], faces: [item('8', '愤怒')] } },
  { id: 'film/kunai', name: 'Kunai', type: 'props', groups: { layers: [item('9', 'kunai')] } },
];
const client = { catalog: async () => catalog, json: async () => ({ items: [] }), bytes: async () => { throw Error('no images in this test'); } };
const episodeLock = {
  kind: 'casting-lock', series: 'demo', episode: 'ep02',
  cast: {
    naruto: { asset: 'film/naruto', assetName: 'Naruto', faceStyle: 'detailed', name: 'Naruto', names: ['Naruto'], posePalette: { '站立': 'đứng (tay chỉnh)' }, facePalette: { '认真': 'nghiêm túc' } },
    kurama: { asset: 'film/kurama', assetName: 'Kurama', name: 'Kurama', names: ['Kurama'], posePalette: { '站立': 'đứng' }, facePalette: { '愤怒': 'giận' } },
  },
  locations: { forest: { asset: 'film/forest', assetName: 'Lối nhỏ rừng đêm', names: ['rừng'] } },
  props: { kunai: { asset: 'film/kunai', assetName: 'Kunai' } },
};
const beat = (id, quote, speakerHint) => ({ id, quote, ...(speakerHint ? { speakerHint, dialogue: [{ text: quote, quoted: true, speakerHint }] } : {}) });
const SCENES = [
  { id: 'S06', beats: [beat('b60', 'Naruto rút kunai, đứng giữa rừng.'), beat('b61', '"Ngươi chậm quá." Kurama gầm lên.', 'Kurama')] },
  { id: 'S07', beats: [beat('b70', '"Đi thôi." Sasuke quay lưng bỏ đi.', 'Sasuke'), beat('b71', 'Naruto nhìn theo.')] },
];

function fixture({ lock = episodeLock } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'episode-lock-'));
  const paths = episodePaths({ series: 'demo', episode: 'ep02', root });
  const story = { scenes: SCENES.map(s => ({ ...s, beats: s.beats.map((b, i) => ({ ...b, sourceParas: [i + 1] })) })) };
  story.review = { status: 'approved', approvedDigest: beatsDigest(story) };
  writeJson(paths.storyBeats, story);
  mkdirSync(paths.scenesDir, { recursive: true });
  if (lock) writeJson(join(paths.episodeDir, 'casting-lock.json'), lock);
  const run = (scene, flags = {}, multi = {}) => stage2.main({ flags: { series: 'demo', episode: 'ep02', root, scene, 'no-images': true, ...flags }, getAll: k => multi[k] ?? [] }, { client, log: () => {} });
  return { root, paths, run };
}

test('a scene the episode lock fully covers is locked at once, keeping the approved face style and curated palettes', async () => {
  const { root, paths, run } = fixture();
  try {
    const out = await run('S06');
    assert.equal(out.derived, true);
    const lock = readJson(scenePaths(paths, 'S06').castingLock);
    assert.deepEqual([lock.derivedFrom, lock.scene], ['episode-lock', 'S06']);
    assert.deepEqual(Object.keys(lock.cast).sort(), ['kurama', 'naruto']);
    assert.deepEqual(Object.keys(lock.locations), ['forest'], 'the only place of the episode lock');
    assert.deepEqual(Object.keys(lock.props), ['kunai'], 'the kunai the narration names');
    assert.equal(lock.cast.naruto.faceStyle, 'detailed');
    assert.deepEqual(lock.cast.naruto.posePalette, { '站立': 'đứng (tay chỉnh)' }, 'hand-curated palette kept');
    assert.ok(lock.cast.naruto.inventory.poses.includes('指责'), 'full inventory from the catalog');
    assert.ok(!existsSync(paths.seriesCasting), 'series memory is not rewritten by a derived lock');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('next step for the IDE agent: run stage 2 without --lock while the episode lock may cover the scene', async () => {
  const { root } = fixture();
  try {
    const next = await sceneNextStep({ series: 'demo', episode: 'ep02', sceneId: 'S06', root, allowUnapprovedPrevious: true, archive: null });
    assert.equal(next.next, 'scene_casting');
    assert.doesNotMatch(next.command, /--lock/);
    assert.match(next.why, /tự cắt casting-lock/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a scene with someone the episode lock lacks stays a draft for approval, naming the gap', async () => {
  const { root, paths, run } = fixture();
  try {
    const lines = [];
    const out = await stage2.main({ flags: { series: 'demo', episode: 'ep02', root, scene: 'S07', 'no-images': true }, getAll: () => [] }, { client, log: m => lines.push(String(m)) });
    assert.equal(out.derived, undefined);
    assert.ok(!existsSync(scenePaths(paths, 'S07').castingLock));
    assert.ok(out.pending.includes('characters.sasuke'));
    assert.match(lines.join('\n'), /chưa tự khóa từ casting-lock của tập — characters\.sasuke/);
    assert.equal(out.draft.entities.characters.naruto.asset, 'film/naruto', 'what the episode lock has is prefilled');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('an earlier scan that stopped for approval is replaced; a draft with a human pick is never overridden', async () => {
  const { root, paths, run } = fixture();
  try {
    const sp = scenePaths(paths, 'S06');
    mkdirSync(sp.sceneDir, { recursive: true });
    writeJson(sp.castingDraft, { kind: 'casting-draft', entities: { characters: { naruto: { status: 'new', query: 'Naruto' } }, locations: {}, props: {} } });
    assert.equal((await run('S06')).derived, true, 'stale scan without picks');

    const second = fixture();
    const sp2 = scenePaths(second.paths, 'S06');
    mkdirSync(sp2.sceneDir, { recursive: true });
    writeJson(sp2.castingDraft, { kind: 'casting-draft', entities: { characters: { naruto: { status: 'chosen', asset: 'film/naruto', faceStyle: 'bean' } }, locations: {}, props: {} } });
    const kept = await second.run('S06');
    assert.equal(kept.derived, undefined);
    assert.equal(readJson(sp2.castingDraft).entities.characters.naruto.faceStyle, 'bean', 'the human pick stays');
    rmSync(second.root, { recursive: true, force: true });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('manual flags, --no-episode-lock and a two-place episode lock with no named place all fall back to the draft', async () => {
  const twoPlaces = { ...episodeLock, locations: { ...episodeLock.locations, river: { asset: 'film/river', assetName: 'Bờ sông' } } };
  for (const [label, lock, flags, multi] of [
    ['no-episode-lock', episodeLock, { 'no-episode-lock': true }, {}],
    ['manual add', episodeLock, {}, { 'add-prop': ['scroll:Cuộn giấy'] }],
  ]) {
    const { root, paths, run } = fixture({ lock });
    try {
      const out = await run('S06', flags, multi);
      assert.equal(out.derived, undefined, label);
      assert.ok(!existsSync(scenePaths(paths, 'S06').castingLock), label);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
  const draft = { entities: { characters: { naruto: { asset: 'film/naruto', faceStyle: 'detailed' } }, locations: {}, props: {} } };
  assert.match(stage2.episodeLockGaps(draft, twoPlaces).join('\n'), /chưa xác định được bối cảnh/);
  const wrongFace = { entities: { characters: { naruto: { asset: 'film/naruto', faceStyle: 'bean' } }, locations: { forest: { asset: 'film/forest' } }, props: {} } };
  assert.match(stage2.episodeLockGaps(wrongFace, episodeLock).join('\n'), /naruto: không lấy từ casting-lock của tập/);
});

test('fuzz: a derived lock never contains anything the episode lock does not have, with the same asset and face', async () => {
  let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const words = ['Naruto', 'Kurama', 'Sasuke', 'kunai', 'rừng', 'sông', 'đứng', 'gầm lên', 'chạy'];
  for (let k = 0; k < 25; k++) {
    const quote = Array.from({ length: 2 + Math.floor(rnd() * 5) }, () => words[Math.floor(rnd() * words.length)]).join(' ') + '.';
    const root = mkdtempSync(join(tmpdir(), 'episode-lock-fuzz-'));
    try {
      const paths = episodePaths({ series: 'demo', episode: 'ep02', root });
      const story = { scenes: [{ id: 'S06', beats: [{ id: 'b60', quote, sourceParas: [1] }] }] };
      story.review = { status: 'approved', approvedDigest: beatsDigest(story) };
      writeJson(paths.storyBeats, story); mkdirSync(paths.scenesDir, { recursive: true });
      writeJson(join(paths.episodeDir, 'casting-lock.json'), episodeLock);
      const out = await stage2.main({ flags: { series: 'demo', episode: 'ep02', root, scene: 'S06', 'no-images': true }, getAll: () => [] }, { client, log: () => {} });
      if (!out.derived) continue;
      for (const [src] of [['cast'], ['locations'], ['props']]) for (const [key, e] of Object.entries(out.lock[src])) {
        assert.equal(e.asset, episodeLock[src][key]?.asset, `${quote} → ${src}.${key}`);
        assert.equal(e.faceStyle ?? null, episodeLock[src][key]?.faceStyle ?? null);
      }
      assert.ok(Object.keys(out.lock.cast).length && Object.keys(out.lock.locations).length, quote);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

test('a scene the episode lock cannot cover is not re-cut on every run, but stage 2 retries once the episode lock has it', async () => {
  const { root, paths, run } = fixture();
  try {
    await run('S07');
    assert.ok(readJson(scenePaths(paths, 'S07').castingDraft).episodeLockGaps.length);
    const next = await sceneNextStep({ series: 'demo', episode: 'ep02', sceneId: 'S07', root, allowUnapprovedPrevious: true, archive: null });
    assert.equal(next.next, 'scene_casting_approval', 'the IDE agent asks for approval instead of looping');
    const grown = structuredClone(episodeLock);
    grown.cast.sasuke = { asset: 'film/kurama', assetName: 'Kurama', name: 'Sasuke', names: ['Sasuke'] };
    writeJson(join(paths.episodeDir, 'casting-lock.json'), grown);
    assert.equal((await run('S07')).derived, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
