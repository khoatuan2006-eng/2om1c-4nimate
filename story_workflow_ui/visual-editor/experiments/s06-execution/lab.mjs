// Team Cloud 1 / leader — runs the variants on one timeline and compares them with the baseline.
//   baseline : the timeline as given
//   B        : anchors.alignTimeline (emitters on mouths, projectiles aimed)
//   C        : framing.frameTimeline (stream levels, safe area, effects behind faces they cover)
//   BC       : B then C, then B again so the streams follow characters C moved
// Every variant is scored by the same geometry checks (anchors.measureCut + framing.assessCut), so only the
// variable under test differs. Run from story_workflow_ui:
//   node visual-editor/experiments/s06-execution/lab.mjs --set main  [--out scratch/team1] [--variants baseline,B,C,BC]
//   node visual-editor/experiments/s06-execution/lab.mjs --set water
import fs from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, replay, closeRenderer, checkContract, loadMasks, C3_IDS, WATER_IDS } from './replay.mjs';
import { alignTimeline } from './anchors.mjs';
import { frameTimeline } from './framing.mjs';

export const SETS = {
  main: { timeline: 'scratch/S06-director-C/take3.json', allowed: [...C3_IDS], note: 'C3 take 3, chỉ ID của C3' },
  water: { timeline: 'scratch/S06-director-E2/take3.json', allowed: [...C3_IDS, ...WATER_IDS], note: 'E2 take 3, có PSD nước 101–104 (thử nghiệm tách riêng)' },
};

export function makeVariant(code, base, anchors, assets, masks) {
  const log = [];
  let t = structuredClone(base);
  const B = () => { const r = alignTimeline(t, anchors, assets); t = r.timeline; log.push({ step: 'B', changes: r.changes, unknown: r.unknown }); };
  const C = () => { const r = frameTimeline(t, anchors, assets, masks); t = r.timeline; log.push({ step: 'C', changes: r.changes, skipped: r.skipped }); };
  if (code === 'B') B();
  else if (code === 'C') C();
  else if (code === 'BC') { B(); C(); B(); }
  else if (code !== 'baseline') throw Error('unknown variant ' + code);
  return { timeline: t, log };
}

const key = f => `${f.cutId}|${f.frame}|${f.rule}|${f.evidence?.geometry?.index ?? ''}|${(f.observed.match(/^(luồng layer \d+ và \d+|mặt layer \d+|layer \d+)/) ?? [''])[0]}`;
export function compare(base, other) {
  const fail = list => new Map(list.filter(f => f.status === 'fail').map(f => [key(f), f]));
  const a = fail(base), b = fail(other);
  return { fixed: [...a.keys()].filter(k => !b.has(k)), introduced: [...b.keys()].filter(k => !a.has(k)).map(k => b.get(k)), still: [...a.keys()].filter(k => b.has(k)) };
}

function args(argv) { const o = {}; for (let i = 0; i < argv.length; i += 2) o[argv[i].replace(/^--/, '')] = argv[i + 1]; return o; }

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const o = args(process.argv.slice(2)), set = SETS[o.set ?? 'main'];
  const outRoot = join(o.out ?? 'scratch/team1', o.set ?? 'main');
  const template = readJson(o.template ?? 'scratch/S06-director-C/take3-preview.json');
  const assets = readJson(o.assets ?? 'scratch/S06-director-E2/assets.json'), media = o.media ?? 'scratch/S06-director-E2/media';
  const anchors = readJson(o.anchors ?? 'visual-editor/experiments/s06-execution/data/anchors-s06.json');
  const base = readJson(set.timeline);
  const problems = checkContract(base, template, { allowedIds: set.allowed });
  if (problems.length) { console.error('contract', problems); process.exit(1); }
  const ids = [...new Set(base.cuts.flatMap(c => c.layers.map(l => Number(l[0]))))];
  const masks = await loadMasks(assets, media, ids.filter(id => !['characters', 'backgrounds'].includes(assets[id]?.type)));
  const results = {};
  for (const code of (o.variants ?? 'baseline,B,C,BC').split(',')) {
    const { timeline, log } = makeVariant(code, base, anchors, assets, masks);
    const bad = checkContract(timeline, template, { allowedIds: set.allowed });
    if (bad.length) throw Error(`${code} broke the contract: ${bad.join('; ')}`);
    const out = join(outRoot, code);
    fs.rmSync(out, { recursive: true, force: true });
    const cmd = `node visual-editor/experiments/s06-execution/lab.mjs --set ${o.set ?? 'main'} --variants ${code}`;
    const r = await replay({ timeline, assets, template, media, out, variant: code, anchors, command: cmd, extra: { set: o.set ?? 'main', source: set.timeline, note: set.note } });
    fs.writeFileSync(join(out, 'changes.json'), JSON.stringify(log, null, 1));
    results[code] = r.findings;
    const n = s => r.findings.filter(f => f.status === s).length;
    console.log(`${code}: fail ${n('fail')} pass ${n('pass')} UNKNOWN ${n('UNKNOWN')} (${r.manifest.seconds}s)`);
  }
  await closeRenderer();
  if (results.baseline) {
    const summary = {};
    for (const [code, f] of Object.entries(results)) {
      const byRule = {};
      for (const x of f) { byRule[x.rule] ??= { pass: 0, fail: 0, UNKNOWN: 0, info: 0 }; byRule[x.rule][x.status] = (byRule[x.rule][x.status] ?? 0) + 1; }
      summary[code] = { byRule, ...(code === 'baseline' ? {} : compare(results.baseline, f)) };
    }
    fs.writeFileSync(join(outRoot, 'summary.json'), JSON.stringify(summary, null, 1));
    for (const [code, s] of Object.entries(summary)) if (s.introduced) console.log(`${code}: fixed ${s.fixed.length}, new ${s.introduced.length}, still ${s.still.length}`);
  }
}
