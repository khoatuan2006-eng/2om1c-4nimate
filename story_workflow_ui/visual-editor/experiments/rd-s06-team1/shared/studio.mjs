// Shared Studio access for solvers (leader-owned). Only Studio modules and the take -> Studio scene mapping are exposed:
// buildScene is the same mapping the evaluator and the capture use (it lives in s06-evaluation/adapter.mjs and contains
// no rule or threshold). Solvers must import nothing else from s06-evaluation.
import { buildScene } from '../../s06-evaluation/adapter.mjs';
import { compileFrameIR, CANVAS_WIDTH, CANVAS_HEIGHT } from '../../../canvas-renderer/frame-ir.mjs';
import { buildAssetAlphaMask } from '../../../critic/alpha-mask.mjs';
import { abs, readJson, INPUTS, SOURCES, cutsOf } from './common.mjs';

export { buildScene, compileFrameIR, buildAssetAlphaMask, CANVAS_WIDTH, CANVAS_HEIGHT, cutsOf };

/** Everything a solver may read: template (timing, narration cues), asset table, media dir, C3 instructions, allowed ids. */
export function loadSolverInputs(source) {
  const template = readJson(INPUTS.template), assets = readJson(INPUTS.assets);
  const fs = globalThis.process ? null : null; void fs;
  return {
    template, assets, mediaDir: abs(INPUTS.media), allowedIds: [...SOURCES[source].allowed],
    narration: template.scenes[0].subtitleCues.map(c => ({ from: c.from, to: c.to, text: c.text })),
    shots: cutsOf(template),
    c3InstructionsPath: abs(INPUTS.c3Instructions),
  };
}

/** Alpha masks for a set of asset ids (Studio critic builder). */
export async function loadMasks(assets, ids, mediaDir = abs(INPUTS.media), maxDim = 256) {
  const out = new Map(), cache = new Map();
  for (const id of ids) if (assets[id]) out.set(Number(id), await buildAssetAlphaMask(assets[id], mediaDir, { maxDim, cache }));
  return out;
}
