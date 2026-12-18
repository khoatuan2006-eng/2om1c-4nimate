import {editorRoot} from '../../workspace-paths.mjs';
// Compiler snapshot: freezes the compiled output (document, source, warnings, …) of every real composed scene plan so a
// refactor of the scene compiler can prove it changes nothing. Inputs are frozen into test-fixtures/compiler-snapshots:
//   scenes/<series>__<episode>__<scene>.json  timed plan + narration cues (timing-lock already resolved)
//   catalog.json                              the catalog assets those plans use (Studio's catalog is slow and local)
//   expected.json                             sha256 per scene + a digest of the live data files the compiler reads
// Media are replaced by deterministic stand-ins (no prepare, no audio copies), so the snapshot runs offline in seconds.
//   node visual-editor/compiler-snapshot.mjs --capture          rebuild fixtures + expected (needs the local libraries)
//   node visual-editor/compiler-snapshot.mjs --capture --only naruto-hac-hoa/ep02/S01
//   node visual-editor/compiler-snapshot.mjs --check            compare with expected
//   node visual-editor/compiler-snapshot.mjs --check --only ep02/S01
//   node visual-editor/compiler-snapshot.mjs --dump=<dir>       write every compiled output as JSON (to diff two runs)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { compilePlan, resolvePlan } from '../../studio/src/scene-plan.mjs';
import { buildAudioTracks } from '../../studio/src/scene-compiler/audio.mjs';
import { migrateScenePlan } from '../../studio/src/scene-compiler/migrations.mjs';
import { prepareCatalogSelections } from '../../assets/src/assets/catalog-selection.mjs';
import { atomicWriteBytes } from '../../projects/src/storage/atomic-write.mjs';
import { PLAN_VERSION, STAGE_IR_VERSION, DOCUMENT_VERSION, FRAME_IR_VERSION } from '../../studio/src/composition/ir-versions.mjs';

export const SNAPSHOT_DIR = join(editorRoot, 'test-fixtures', 'compiler-snapshots');
const PREPRODUCTION = resolve(editorRoot, '../preproduction');
/** Live data files the compiler reads by itself; a change there is a data change, not a compiler change. */
export const DATA_FILES = ['semantic-registry.json', 'asset-name-translations.txt', 'pose-anchors.json'].map(f => join(editorRoot, f));

const sha = text => createHash('sha256').update(text).digest('hex');
/** JSON with sorted object keys, so key order never changes a digest. */
export function stableJson(value) {
  return JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
}
export const digest = value => sha(stableJson(value));
export const dataDigest = () => sha(DATA_FILES.map(f => existsSync(f) ? readFileSync(f, 'utf8') : '').join('\u0000'));

/** Studio's own prepareCatalogSelections (same geometry), with the image preparation replaced by a hash-named stand-in. */
export async function fakeSelections(requests, catalog) {
  const selections = {}, list = Object.entries(requests);
  for (let i = 0; i < Math.max(1, list.length); i += 50) {
    Object.assign(selections, await prepareCatalogSelections(Object.fromEntries(list.slice(i, i + 50)), {
      catalogReader: async () => catalog,
      prepare: async id => ({ src: `library-assets/${sha(String(id))}.png` }),
    }));
  }
  return selections;
}

/** Catalog item fields the resolver and the selection geometry read; file paths and hashes are dropped. */
const ITEM_FIELDS = ['id', 'name', 'bbox', 'width', 'height', 'style', 'role', 'composite', 'derivedFrom', 'origin', 'sourceAsset', 'sourceFace'];
export const slimAsset = a => ({ ...a, groups: Object.fromEntries(Object.entries(a.groups ?? {}).map(([k, items]) => [k, items.map(it => Object.fromEntries(ITEM_FIELDS.filter(f => it[f] !== undefined).map(f => [f, it[f]])))])) });

/** Deterministic stand-in for prepareAudioPreset (no file copies). */
export async function fakeAudioPreset(preset, { kind = 'sfx' } = {}) {
  return { publicPath: `audio-preset-cache/${kind}-${preset}.wav`, contentHash: sha(kind + ':' + preset), durationSec: 1.5 };
}

/** Compile one frozen scene exactly as buildScene does after timing, with stand-in media. */
export async function compileFixture(fixture, catalog) {
  if (fixture.planVersion !== undefined && fixture.planVersion !== fixture.plan.version) {
    throw Error(`Snapshot planVersion ${fixture.planVersion} không khớp plan.version ${fixture.plan.version}`);
  }
  catalog = fixture.catalog ?? catalog;
  if (fixture.plan.stage?.continuity !== 'episode' || !fixture.continuity?.before.length) {
    return compileFrozenScene(fixture.plan, fixture, catalog);
  }
  const { compileContinuityEpisode } = await import('./continuity/index.mjs');
  const inputs = new Map([...fixture.continuity.before, fixture].map(scene => [scene.plan, scene]));
  const compiled = await compileContinuityEpisode([...inputs.keys()], {
    catalog, castingLock: fixture.continuity.castingLock,
    compile: (effective, authored) => compileFrozenScene(effective, inputs.get(authored), catalog, true),
  });
  const { stageIR, ...output } = compiled.at(-1).result;
  return output;
}

async function compileFrozenScene(input, fixture, catalog, includeStageIR) {
  const { plan } = migrateScenePlan(input);
  const audioTracks = await buildAudioTracks(plan, { prepareAudioPreset: fakeAudioPreset });
  const resolved = resolvePlan(plan, catalog);
  const selections = await fakeSelections(resolved.requests, catalog);
  return compilePlan(input, resolved, selections, { cues: fixture.cues, timingMode: fixture.timingMode, audioTracks, includeStageIR });
}

const readJson = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const snapshotIndex = dir => ({ expected: readJson(join(dir, 'expected.json')), catalog: readJson(join(dir, 'catalog.json')) });
const sceneFiles = dir => readdirSync(join(dir, 'scenes')).filter(f => f.endsWith('.json')).sort()
  .map(file => ({ name: basename(file, '.json'), file: join(dir, 'scenes', file) }));

export function loadSnapshot(dir = SNAPSHOT_DIR) {
  return { ...snapshotIndex(dir), scenes: sceneFiles(dir).map(({ name, file }) => ({ name, fixture: readJson(file) })) };
}

function snapshotScene(scenes, only) {
  const key = String(only ?? '').toLowerCase().replaceAll('__', '/');
  if (!/^[\w-]+(?:\/[\w-]+){1,2}$/.test(key)) throw Error('ID cảnh cần dạng series/episode/scene hoặc episode/scene');
  const matches = scenes.filter(({ name }) => {
    const full = name.toLowerCase().replaceAll('__', '/');
    return full === key || full.split('/').slice(1).join('/') === key;
  });
  if (matches.length !== 1) throw Error(matches.length ? `ID cảnh "${only}" trùng nhiều series; dùng series/episode/scene` : `Không tìm thấy cảnh "${only}" trong snapshot`);
  return matches[0];
}

/** Compare every frozen scene with its expected digest. */
export async function checkSnapshot({ dir = SNAPSHOT_DIR, dump, only } = {}) {
  const { expected, catalog } = snapshotIndex(dir), files = sceneFiles(dir);
  const results = [];
  for (const { name, file } of only === undefined ? files : [snapshotScene(files, only)]) {
    const fixture = readJson(file);
    let out, error = null;
    try { out = await compileFixture(fixture, catalog); } catch (e) { error = String(e.message ?? e); }
    const got = error ? `error:${sha(error)}` : digest(out);
    if (dump) { mkdirSync(dump, { recursive: true }); writeFileSync(join(dump, name + '.json'), JSON.stringify(error ? { error } : out, null, 1)); }
    results.push({ name, planVersion: fixture.plan.version, ok: got === expected.scenes[name], expected: expected.scenes[name], got, error });
  }
  return { dataChanged: expected.dataDigest !== dataDigest(), results };
}

function composedPlanFiles() {
  const out = [];
  for (const series of readdirSync(PREPRODUCTION, { withFileTypes: true }).filter(d => d.isDirectory())) {
    for (const ep of readdirSync(join(PREPRODUCTION, series.name), { withFileTypes: true }).filter(d => d.isDirectory())) {
      const dir = join(PREPRODUCTION, series.name, ep.name, 'scenes', '_composed');
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir).filter(f => f.endsWith('.plan.json')).sort()) out.push({ name: `${series.name}__${ep.name}__${f.replace('.plan.json', '')}`, file: join(dir, f) });
    }
  }
  return out;
}

const noTts = async () => { throw Error('snapshot không gọi TTS'); };
const readLiveCatalog = async () => (await import('../../assets/src/library-server.mjs')).catalog();

async function readTimedPlan(file, resolvePlanTiming) {
  const plan = readJson(file);
  return plan.timing ? resolvePlanTiming(plan, { prepareAudio: noTts }) : { plan, cues: [], timingMode: 'draft' };
}

function castingFileForScene(dir, scene) {
  const file = join(dir, 'scenes', scene, 'casting-lock.json');
  return existsSync(file) ? file : join(dir, 'casting-lock.json');
}

function freezeContinuity(fixture, earlier, castingLockFile) {
  delete fixture.continuity;
  if (fixture.plan.stage?.continuity !== 'episode' || !earlier.length) return;
  fixture.continuity = {
    before: earlier.map(({ plan, cues, timingMode }) => ({ plan, cues, timingMode })),
    ...(existsSync(castingLockFile) ? { castingLock: readJson(castingLockFile) } : {}),
  };
}

function requiredAssets(plans, catalog) {
  return plans.flatMap(plan => [
    ...Object.values(resolvePlan(plan, catalog).requests).map(r => r.catalogId),
    ...Object.values(plan.cast).map(c => c.asset),
  ]);
}

/** Build one replacement fixture without writing it. Existing scenes keep their shared frozen catalog. */
export async function prepareSnapshotScene({ dir = SNAPSHOT_DIR, preproduction = PREPRODUCTION, only, loadCatalog = readLiveCatalog }) {
  const { name, file } = snapshotScene(sceneFiles(dir), only);
  const { expected, catalog } = snapshotIndex(dir), previous = readJson(file);
  if (!Object.hasOwn(expected.scenes, name)) throw Error(`Snapshot thiếu digest cho cảnh ${name}`);
  const [series, episode, scene] = name.split('__');
  const source = `${series}/${episode}/scenes/_composed/${scene}.plan.json`;
  const episodeDir = join(preproduction, series, episode);
  const composed = join(episodeDir, 'scenes', '_composed');
  const castingLockFile = castingFileForScene(episodeDir, scene);
  const { resolvePlanTiming } = await import('../../studio/src/audio/timing-resolver.mjs');
  const timed = await readTimedPlan(join(preproduction, source), resolvePlanTiming);
  const fixture = { ...previous, source, planVersion: timed.plan.version, plan: timed.plan, cues: timed.cues, timingMode: timed.timingMode };
  for (const field of ['castingLock', 'casting-lock']) {
    if (Object.hasOwn(previous, field)) fixture[field] = readJson(castingLockFile);
  }
  const earlier = timed.plan.stage?.continuity === 'episode'
    ? await Promise.all(readdirSync(composed).filter(file => file.endsWith('.plan.json') && file < `${scene}.plan.json`).sort()
      .map(file => readTimedPlan(join(composed, file), resolvePlanTiming))) : [];
  freezeContinuity(fixture, earlier, castingLockFile);
  const plans = [...earlier.map(s => s.plan), fixture.plan];
  if (!Object.hasOwn(previous, 'catalog')) {
    try {
      requiredAssets(plans, catalog);
      return { name, fixture };
    } catch { /* The scene now needs assets outside the shared catalog. */ }
  }
  const current = await loadCatalog();
  const used = new Set(requiredAssets(plans, current));
  fixture.catalog = current.filter(a => used.has(a.id) || used.has(a.name)).map(slimAsset);
  return { name, fixture };
}

async function captureOne({ dir, only, preproduction, loadCatalog, log }) {
  const { name, fixture } = await prepareSnapshotScene({ dir, only, preproduction, loadCatalog });
  const { catalog } = snapshotIndex(dir);
  const got = digest(await compileFixture(fixture, catalog));
  const file = join(dir, 'scenes', `${name}.json`), expectedFile = join(dir, 'expected.json');
  const original = readFileSync(file), expected = readJson(expectedFile);
  expected.scenes[name] = got;
  await atomicWriteBytes(file, JSON.stringify(fixture));
  try { await atomicWriteBytes(expectedFile, JSON.stringify(expected, null, 1)); }
  catch (error) { await atomicWriteBytes(file, original); throw error; }
  log(`✓ ${name} đã cập nhật snapshot · ${sceneFiles(dir).length - 1} fixture khác giữ nguyên`);
  return { [name]: got };
}

/** Rebuild the fixtures from the composed plans on disk and the local catalog. */
export async function captureSnapshot({ dir = SNAPSHOT_DIR, log = console.log, only, preproduction, loadCatalog: scopedCatalog } = {}) {
  if (only !== undefined) return captureOne({ dir, only, preproduction, loadCatalog: scopedCatalog, log });
  const { catalog: loadCatalog } = await import('../../assets/src/library-server.mjs');
  const { resolvePlanTiming } = await import('../../studio/src/audio/timing-resolver.mjs');
  const fullCatalog = await loadCatalog();
  const scenes = {}, used = new Set(), fixtures = [], episodeInputs = new Map();
  for (const { name, file } of composedPlanFiles()) {
    try {
      const timed = await readTimedPlan(file, resolvePlanTiming);
      const fixture = { source: file.slice(PREPRODUCTION.length + 1).replaceAll('\\', '/'), planVersion: timed.plan.version, plan: timed.plan, cues: timed.cues, timingMode: timed.timingMode };
      for (const id of requiredAssets([fixture.plan], fullCatalog)) used.add(id);
      const episode = resolve(file, '..', '..', '..');
      const earlier = episodeInputs.get(episode) ?? [];
      freezeContinuity(fixture, earlier, castingFileForScene(episode, basename(file, '.plan.json')));
      earlier.push(timed);
      episodeInputs.set(episode, earlier);
      fixtures.push({ name, fixture });
    } catch (e) { log(`  bỏ qua ${name}: ${String(e.message ?? e).split('\n')[0].slice(0, 160)}`); }
  }
  // keep every catalog asset a plan names (by id or by name) so resolvePlan sees the same choices
  const catalog = fullCatalog.filter(a => used.has(a.id) || used.has(a.name)).map(slimAsset);
  for (const { name, fixture } of fixtures) {
    try { scenes[name] = digest(await compileFixture(fixture, catalog)); }
    catch (e) { log(`  bỏ qua ${name}: ${String(e.message ?? e).split('\n')[0].slice(0, 160)}`); continue; }
  }
  mkdirSync(join(dir, 'scenes'), { recursive: true });
  for (const f of readdirSync(join(dir, 'scenes'))) if (!scenes[basename(f, '.json')]) rmSync(join(dir, 'scenes', f));
  for (const { name, fixture } of fixtures) if (scenes[name]) writeFileSync(join(dir, 'scenes', name + '.json'), JSON.stringify(fixture));
  writeFileSync(join(dir, 'catalog.json'), JSON.stringify(catalog));
  const irVersions = { plan: PLAN_VERSION, stageIR: STAGE_IR_VERSION, document: DOCUMENT_VERSION, frameIR: FRAME_IR_VERSION };
  writeFileSync(join(dir, 'expected.json'), JSON.stringify({ version: 1, irVersions, capturedAt: new Date().toISOString(), dataDigest: dataDigest(), scenes }, null, 1));
  log(`✓ ${Object.keys(scenes).length} cảnh, ${catalog.length} asset → ${dir}`);
  return scenes;
}

async function main(args) {
  const arg = k => args.find(a => a === `--${k}` || a.startsWith(`--${k}=`));
  const valueOf = k => {
    const option = arg(k);
    if (option === undefined) return undefined;
    const value = option.includes('=') ? option.slice(option.indexOf('=') + 1) : args[args.indexOf(option) + 1];
    if (!value || value.startsWith('--')) throw Error(`--${k} cần giá trị`);
    return value;
  };
  const only = valueOf('only'), dir = valueOf('dir');
  if (arg('capture')) await captureSnapshot({ only, dir });
  else {
    const dumpArg = arg('dump');
    const { dataChanged, results } = await checkSnapshot({ only, dir, dump: dumpArg?.includes('=') ? resolve(dumpArg.slice(dumpArg.indexOf('=') + 1)) : undefined });
    if (dataChanged) console.log('⚠ semantic-registry/translations/pose-anchors đã đổi sau lần chụp: chạy --capture nếu thay đổi đó là chủ ý.');
    for (const r of results) if (!r.ok) console.log(`✗ ${r.name}${r.error ? ' — ' + r.error.slice(0, 200) : ''}`);
    const bad = results.filter(r => !r.ok).length;
    console.log(`${results.length - bad}/${results.length} cảnh giữ nguyên đầu ra`);
    const migrated = results.filter(r => r.ok && r.planVersion < PLAN_VERSION).length;
    if (migrated) console.log(`${migrated} fixture plan cũ đã qua migration lên v${PLAN_VERSION}`);
    process.exitCode = bad ? 1 : 0;
  }
}

export async function runCommand() {
  try { await main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

if (import.meta.main) await runCommand();
