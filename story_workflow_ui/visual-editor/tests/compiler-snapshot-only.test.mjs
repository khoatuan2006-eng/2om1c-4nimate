import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureSnapshot, checkSnapshot, compileFixture, dataDigest, digest, loadSnapshot, prepareSnapshotScene } from '../compiler-snapshot.mjs';
import { PLAN_VERSION } from '../composition/ir-versions.mjs';

const target = 'fixture-series__ep02__S01', other = 'fixture-series__ep07__S07';
const catalog = [{ id: 'fixture/set', name: 'Set', type: 'backgrounds', canvas: [1920, 1080], groups: {
  layers: [{ id: 'fixture/background', name: 'Background', bbox: [0, 0, 1920, 1080], width: 1920, height: 1080 }],
} }];
const source = (episode, scene) => `fixture-series/${episode}/scenes/_composed/${scene}.plan.json`;
const plan = id => ({ version: PLAN_VERSION, id, location: { asset: 'fixture/set' }, cast: {}, beats: [{ id: 'b1', quote: 'Test scene.', frames: 30 }] });
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');

async function tempSnapshot(t) {
  const root = mkdtempSync(join(tmpdir(), 'snapshot-only-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'snapshot'), preproduction = join(root, 'preproduction');
  const scenePath = name => join(dir, 'scenes', `${name}.json`);
  mkdirSync(join(dir, 'scenes'), { recursive: true });
  mkdirSync(join(preproduction, 'fixture-series', 'ep02', 'scenes', '_composed'), { recursive: true });
  writeFileSync(join(preproduction, source('ep02', 'S01')), JSON.stringify({ ...plan('test-one'), stage: { placement: 'depth' } }));
  writeFileSync(join(preproduction, 'fixture-series', 'ep02', 'casting-lock.json'), '{"version":2}');
  const first = { source: source('ep02', 'S01'), plan: plan('test-one'), cues: [], timingMode: 'draft', castingLock: { version: 1 }, catalog };
  const second = { source: source('ep07', 'S07'), plan: plan('test-two'), cues: [], timingMode: 'draft' };
  writeFileSync(scenePath(target), JSON.stringify(first));
  writeFileSync(scenePath(other), JSON.stringify(second, null, 2) + '\n');
  writeFileSync(join(dir, 'catalog.json'), JSON.stringify(catalog, null, 1));
  writeFileSync(join(dir, 'expected.json'), JSON.stringify({ dataDigest: dataDigest(), scenes: {
    [target]: digest(await compileFixture(first, catalog)), [other]: digest(await compileFixture(second, catalog)),
  } }, null, 1));
  const loadCatalog = async () => structuredClone(catalog);
  return { dir, preproduction, scenePath, loadCatalog };
}

test('capture --only updates one fixture, including its local casting lock and catalog', async t => {
  const opts = await tempSnapshot(t);
  const { dir, scenePath } = opts;
  const otherHash = sha(scenePath(other)), catalogHash = sha(join(dir, 'catalog.json'));
  const before = loadSnapshot(dir).expected;
  const prepared = await prepareSnapshotScene({ ...opts, only: 'fixture-series/EP02/S01' });
  assert.equal(prepared.name, target);
  assert.equal(prepared.fixture.plan.stage.placement, 'depth');
  assert.deepEqual(prepared.fixture.castingLock, { version: 2 });
  assert.deepEqual(prepared.fixture.catalog, catalog);
  assert.deepEqual(loadSnapshot(dir).expected, before);

  writeFileSync(scenePath(target), JSON.stringify(prepared.fixture));
  const mismatch = await checkSnapshot({ dir });
  assert.deepEqual(mismatch.results.map(({ name, ok }) => [name, ok]), [[target, false], [other, true]]);
  await captureSnapshot({ ...opts, only: 'ep02/S01', log: () => {} });
  const after = loadSnapshot(dir).expected;
  assert.equal(sha(scenePath(other)), otherHash);
  assert.equal(sha(join(dir, 'catalog.json')), catalogHash);
  assert.deepEqual(after, { ...before, scenes: { ...before.scenes, [target]: mismatch.results[0].got } });
  assert.ok((await checkSnapshot({ dir })).results.every(r => r.ok));

  writeFileSync(scenePath(other), 'unrelated malformed fixture');
  const cli = spawnSync(process.execPath, [join(import.meta.dirname,'..', 'compiler-snapshot.mjs'), '--check', '--dir', dir, '--only', 'EP02/S01'], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /1\/1/);
});

test('an absent or empty --only id leaves the temporary snapshot byte-identical', async t => {
  const { dir, scenePath } = await tempSnapshot(t);
  const paths = [scenePath(target), scenePath(other), join(dir, 'expected.json'), join(dir, 'catalog.json')];
  const before = paths.map(sha);
  for (const args of [['--only', 'fixture-series/ep99/S99'], ['--only']]) {
    const cli = spawnSync(process.execPath, [join(import.meta.dirname,'..', 'compiler-snapshot.mjs'), '--capture', '--dir', dir, ...args], { encoding: 'utf8' });
    assert.equal(cli.status, 1, cli.stderr);
    assert.match(cli.stderr, /Không tìm thấy cảnh|--only cần giá trị/);
    assert.deepEqual(paths.map(sha), before);
  }
});

test('capture --only freezes the prior scene needed by episode continuity', async t => {
  const opts = await tempSnapshot(t);
  const actor = { id: 'fixture/actor', name: 'Actor', type: 'characters', canvas: [200, 500], groups: {
    poses: [{ id: 'fixture/stand', name: 'Stand', bbox: [0, 0, 200, 500], width: 200, height: 500 }],
  } };
  const staging = (id, at) => ({ ...plan(id), lockedStage: true, cast: { guide: { asset: actor.id } },
    beats: [{ id: 'b1', quote: 'Test scene.', frames: 30, actors: [{ who: 'guide', pose: 'Stand', at }] }],
  });
  const earlier = join(opts.preproduction, source('ep02', 'S00'));
  const authored = { ...staging('test-one', 1050), stage: { continuity: 'episode' } };
  writeFileSync(earlier, JSON.stringify(staging('test-earlier', 560)));
  writeFileSync(join(opts.preproduction, source('ep02', 'S01')), JSON.stringify(authored));
  const otherHash = sha(opts.scenePath(other));
  await captureSnapshot({ ...opts, only: 'ep02/S01', loadCatalog: async () => [...catalog, actor], log: () => {} });
  const frozen = JSON.parse(readFileSync(opts.scenePath(target), 'utf8'));
  assert.deepEqual(frozen.plan, authored);
  assert.equal(frozen.continuity.before[0].plan.beats[0].actors[0].at, 560);
  const compiled = await compileFixture(frozen, catalog);
  assert.equal(compiled.source.scenePlan.plan.beats[0].actors[0].at, 560);
  assert.equal(sha(opts.scenePath(other)), otherHash);

  writeFileSync(earlier, JSON.stringify(staging('test-earlier', 700)));
  assert.ok((await checkSnapshot({ dir: opts.dir })).results.every(row => row.ok));
});
