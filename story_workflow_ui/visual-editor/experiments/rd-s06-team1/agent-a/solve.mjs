#!/usr/bin/env node
// Agent A solver (RD S06 Team 1): identity + event relations -> Studio timeline.
//   node visual-editor/experiments/rd-s06-team1/agent-a/solve.mjs --source C3|E2 --in <timeline.json> --out <timeline.json> [--ablate] [--decl <file>] [--drop-decl <section>]
// Deterministic, offline. Writes <out> and <out>.metrics.json (cost, declarations used, unsolved cuts, identity report).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSolverInputs, loadMasks } from '../shared/studio.mjs';
import { buildCatalog, resolveEvents, storyTimeline } from './lib/model.mjs';
import { compileTake } from './lib/compile.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DECL_PATH = path.join(HERE, 'declarations.json');

/** Count of hand-declared entries actually present. */
export function declCount(decl) {
  return { aliases: Object.keys(decl.aliases ?? {}).length, nativeFacing: decl.nativeFacing != null ? 1 : 0, poseLexicon: Object.keys(decl.poseLexicon ?? {}).length,
    fxLexicon: (decl.fxLexicon ?? []).length, events: (decl.events ?? []).length };
}

/** Solve a take in memory. */
export async function solve(input, source, { ablate = false, decl = null, dropDecl = [] } = {}) {
  const I = loadSolverInputs(source);
  const d = structuredClone(decl ?? JSON.parse(fs.readFileSync(DECL_PATH, 'utf8')));
  for (const k of dropDecl) delete d[k];
  const masks = await loadMasks(I.assets, I.allowedIds.filter(id => I.assets[id]?.type !== 'characters' && I.assets[id]?.type !== 'backgrounds'), I.mediaDir, 128);
  const cat = buildCatalog(I.assets, I.allowedIds, masks, d);
  const { events, missing } = resolveEvents(d, I.narration);
  const story = storyTimeline(events, I.shots[I.shots.length - 1].to);
  if (!Array.isArray(input?.cuts)) throw new Error('timeline đầu vào không có cuts');
  // template order and timing are authoritative: any input cut is matched by id, missing cuts start empty
  const cuts = I.shots.map(sh => { const c = input.cuts.find(x => x.id === sh.id); return { ...(c ?? { layers: [], fx: [] }), id: sh.id, from: sh.from, to: sh.to, layers: (c?.layers ?? []).filter(l => Array.isArray(l)), fx: Array.isArray(c?.fx) ? c.fx : [] }; });
  const { take, report } = compileTake({ ...input, cuts }, { cat, allowedIds: I.allowedIds, events, story, nativeFacing: d.nativeFacing ?? 1, narration: I.narration, masks }, { ablate });
  // safety: only allowed assets leave the solver
  const allowed = new Set(I.allowedIds);
  for (const c of take.cuts) c.layers = c.layers.filter(l => { const ok = allowed.has(Number(l[0])); if (!ok) report.notes.push(`${c.id}: bỏ asset ${l[0]} ngoài danh sách được phép`); return ok; });
  report.missingEvents = missing;
  report.story = { tc: Math.round(story.tc), tBurst: Math.round(story.tBurst), windows: story.windows.map(w => ({ key: w.key, element: w.element, from: Math.round(w.from), to: Math.round(w.to) })), origin: [...story.origin], dest: [...story.dest] };
  return { take, report, declUsed: declCount(d) };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(`--${k}`); return i < 0 ? null : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
  const t0 = performance.now(), c0 = process.cpuUsage();
  const source = opt('source'), inP = opt('in'), outP = opt('out');
  if (!['C3', 'E2'].includes(source) || typeof inP !== 'string' || typeof outP !== 'string') { console.error('cần --source C3|E2 --in <timeline.json> --out <timeline.json> [--ablate]'); process.exit(2); }
  const input = JSON.parse(fs.readFileSync(inP, 'utf8').replace(/^\uFEFF/, ''));
  const decl = typeof opt('decl') === 'string' ? JSON.parse(fs.readFileSync(opt('decl'), 'utf8')) : null;
  const dropDecl = typeof opt('drop-decl') === 'string' ? opt('drop-decl').split(',') : [];
  const { take, report, declUsed } = await solve(input, source, { ablate: !!opt('ablate'), decl, dropDecl });
  fs.mkdirSync(path.dirname(path.resolve(outP)), { recursive: true });
  fs.writeFileSync(outP, JSON.stringify(take, null, 1));
  const cpu = process.cpuUsage(c0);
  const metrics = { solver: 'agent-a', source, ablate: !!opt('ablate'), dropDecl, wallMs: Math.round(performance.now() - t0), cpuMs: Math.round((cpu.user + cpu.system) / 1000),
    peakRssMB: Math.round(process.resourceUsage().maxRSS / 1024), newImages: 0, cacheHits: 0, manualDeclarations: declUsed, manualDeclarationsTotal: Object.values(declUsed).reduce((a, b) => a + b, 0),
    manualEdits: 0, unsolvedCuts: report.unsolved, report };
  fs.writeFileSync(`${outP}.metrics.json`, JSON.stringify(metrics, null, 1));
  console.log(`${source}${metrics.ablate ? ' (ablate)' : ''}: ${take.cuts.length} cut -> ${outP}; ${metrics.wallMs} ms wall, ${metrics.cpuMs} ms CPU, ${metrics.peakRssMB} MB; không giải được ${report.unsolved.length}; đổi danh tính ${report.identity.recast?.length ?? 0}`);
}
