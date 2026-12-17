// Shared loader for Team Cloud 2 round rd-s06 (leader). Offline only: no model, no key, no TTS, no video.
// Every path is relative to story_workflow_ui/ (ROOT). Inputs come from the take3 ZIP extracted under scratch/ and the
// V3 baseline: the real merged timelines from S06-RD-baseline.zip when present (scratch/RD-v3/runs/<SRC>/), otherwise the
// local rebuild (scratch/RD-v3-rebuilt/runs/<SRC>/) made from Team 1's 79 candidates at 2ab9003 with the cc10aaf selector.
import fs from 'node:fs';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';

export const ROOT = resolve(import.meta.dirname, '../../../..');
export const EVAL_DIR = resolve(ROOT, 'visual-editor/experiments/s06-evaluation');
export const OUT = 'scratch/rd-s06-team2';
export const COMMITS = Object.freeze({ team1: '2ab9003964a2ecbecddbb4e354b96a4789b0d9b0', evaluator: 'cc10aaf1e494b3b9b52c9198616273f58dc99def' });
export const SOURCES = Object.freeze(['C3', 'E2']);
export const INPUTS = Object.freeze({
  template: 'scratch/S06-director-C/take3-preview.json',
  assets: 'scratch/S06-director-E2/assets.json',
  media: 'scratch/S06-director-E2/media',
  take3: { C3: 'scratch/S06-director-C/take3.json', E2: 'scratch/S06-director-E2/take3.json' },
  instructions: 'scratch/C3-E2-handoff/C3-instructions.txt',
});
/** Asset ids each source may use (the evaluator's contract sets): C3 only what C3 used, E2 adds the water PSDs 101-104. */
const CORE = [0, 1, 11, 49, 56, 78, 79, 87, 88, 89, 90, 91, 92, 93, 95], WATER = [101, 102, 103, 104];
export const ALLOWED_IDS = Object.freeze({ C3: Object.freeze([...CORE]), E2: Object.freeze([...CORE, ...WATER]) });

export const abs = p => resolve(ROOT, p);
export const readJson = p => JSON.parse(fs.readFileSync(abs(p), 'utf8').replace(/^\uFEFF/, ''));
export const writeJson = (p, v) => { fs.mkdirSync(resolve(abs(p), '..'), { recursive: true }); fs.writeFileSync(abs(p), JSON.stringify(v, null, 1)); };
export const sha256 = buf => createHash('sha256').update(buf).digest('hex');
export const sha256File = p => sha256(fs.readFileSync(abs(p)));
/** Canonical JSON (sorted keys) for content hashes. */
export const canonical = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(q => [q, x[q]])) : x));
export const contentHash = v => sha256(canonical(v));

/** V3 baseline of a source: { take, path, sha256, provenance: 'real' | 'rebuilt' }. Throws when neither exists. */
export function v3Baseline(source) {
  for (const [dir, provenance] of [['scratch/RD-v3/runs', 'real'], ['scratch/RD-v3-rebuilt/runs', 'rebuilt']]) {
    const p = `${dir}/${source}/selected-timeline.json`;
    if (fs.existsSync(abs(p))) return { take: readJson(p), path: p, sha256: sha256File(p), provenance };
  }
  // the real baseline package may keep the run folder under a longer name: scratch/RD-v3/runs/<anything with SRC>/
  const runs = abs('scratch/RD-v3/runs');
  if (fs.existsSync(runs)) for (const d of fs.readdirSync(runs)) if (d.includes(source)) {
    const p = `scratch/RD-v3/runs/${d}/selected-timeline.json`;
    if (fs.existsSync(abs(p))) return { take: readJson(p), path: p, sha256: sha256File(p), provenance: 'real' };
  }
  throw new Error(`không có baseline V3 cho ${source}: cần scratch/RD-v3/runs/${source}/ (S06-RD-baseline.zip) hoặc bản dựng lại`);
}

/** Template cuts in timeline order: { id, from, to }. */
export const templateCuts = template => template.scenes[0].shots.map(s => ({ id: s.label, from: s.from, to: s.to }));

/**
 * Story inputs that a solver may use to set requirements: narration cues (text + frames), the cut table, the asset table
 * (names, types, sizes) and the C3 instructions text. No evaluator expectations, no candidate intent.
 */
export function story() {
  const template = readJson(INPUTS.template), scene = template.scenes[0];
  return {
    fps: scene.fps, duration: scene.duration,
    cuts: templateCuts(template),
    narration: scene.subtitleCues.map(c => ({ from: c.from, to: c.to, text: c.text })),
    instructions: fs.existsSync(abs(INPUTS.instructions)) ? fs.readFileSync(abs(INPUTS.instructions), 'utf8') : null,
  };
}

/** Everything a solver gets for one source. */
export function solverInput(source) {
  const base = v3Baseline(source);
  return {
    source, take: structuredClone(base.take), baseline: { path: base.path, sha256: base.sha256, provenance: base.provenance },
    take3: readJson(INPUTS.take3[source]), allowedIds: [...ALLOWED_IDS[source]], story: story(),
    template: readJson(INPUTS.template), assets: readJson(INPUTS.assets), mediaDir: abs(INPUTS.media),
  };
}

/** Hashes of every input file, for metrics and the lock. */
export function inputHashes() {
  const out = { template: sha256File(INPUTS.template), assets: sha256File(INPUTS.assets), take3C3: sha256File(INPUTS.take3.C3), take3E2: sha256File(INPUTS.take3.E2) };
  for (const s of SOURCES) { try { const b = v3Baseline(s); out[`v3${s}`] = b.sha256; out[`v3${s}Provenance`] = b.provenance; } catch { out[`v3${s}`] = 'MISSING'; } }
  return out;
}
export const outPath = (...parts) => join(OUT, ...parts);
