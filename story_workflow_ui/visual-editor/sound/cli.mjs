// CLI for P2.4 Sound Design measurement:
//   node visual-editor/sound/cli.mjs --stats
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildAudioTracks } from '../scene-compiler/audio.mjs';
import { migrateScenePlan } from '../scene-compiler/migrations.mjs';
import { fakeAudioPreset, loadSnapshot, SNAPSHOT_DIR } from '../compiler-snapshot.mjs';
import { analyzeSceneSound, DEFAULT_SFX_MAPPING } from './index.mjs';

function pct(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
}

function summarize(arr) {
  if (!arr.length) return { count: 0, min: 0, p50: 0, max: 0 };
  const s = [...arr].sort((a, b) => a - b);
  return { count: s.length, min: s[0], p50: pct(s, 0.5), max: s[s.length - 1] };
}

export async function runStats() {
  const { scenes } = loadSnapshot(SNAPSHOT_DIR);
  const byCategory = { 'walk/run': 0, 'impact/hitstop': 0, 'strong-fx': 0 };
  const examples = [];
  const cutsWithMissing = new Set();
  const volumes = { bgm: [], ambience: [], sfx: [] };

  for (const { name, fixture } of scenes) {
    const { plan } = migrateScenePlan(fixture.plan);
    const audioTracks = await buildAudioTracks(plan, { prepareAudioPreset: fakeAudioPreset });
    const res = analyzeSceneSound(plan, { audioTracks });
    for (const m of res.missingSfx) {
      byCategory[m.category] = (byCategory[m.category] ?? 0) + 1;
      cutsWithMissing.add(`${name}:${m.label}`);
      if (examples.length < 10) examples.push({ scene: name, ...m });
    }
    for (const role of ['bgm', 'ambience', 'sfx']) volumes[role].push(...res.volumesByRole[role]);
  }

  return {
    scenes: scenes.length,
    totalTriggersMissingSfx: Object.values(byCategory).reduce((a, b) => a + b, 0),
    cutsWithMissingSfx: cutsWithMissing.size,
    byCategory,
    examples,
    volumes: Object.fromEntries(Object.entries(volumes).map(([k, v]) => [k, summarize(v)])),
    mapping: DEFAULT_SFX_MAPPING,
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const r = await runStats();
  console.log(`Sound stats over ${r.scenes} scenes · cutsMissingSfx=${r.cutsWithMissingSfx} · triggersMissingSfx=${r.totalTriggersMissingSfx}`);
  console.log('By category:', JSON.stringify(r.byCategory));
  console.log('Volumes:', JSON.stringify(r.volumes));
  console.log('Examples:');
  for (const ex of r.examples.slice(0, 6)) console.log(`  - ${ex.scene} ${ex.label} [${ex.category}] ${ex.trigger} @f${ex.frame}`);
}
