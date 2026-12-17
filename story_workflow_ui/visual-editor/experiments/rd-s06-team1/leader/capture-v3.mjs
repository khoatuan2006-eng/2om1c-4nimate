#!/usr/bin/env node
// Capture the shared frame list for both V3 timelines (reference stills). From story_workflow_ui/.
import { readJson, SOURCES, INPUTS, OUT, frameList } from '../shared/common.mjs';
import { captureFrames, closeCapture } from '../shared/capture.mjs';
const frames = frameList(readJson(INPUTS.template));
for (const [src, cfg] of Object.entries(SOURCES)) {
  const r = await captureFrames(readJson(cfg.v3), frames, { outDir: `${OUT}/results/V3/${src}/frames`, workDir: `${OUT}/cache/leader/render`, cacheDir: `${OUT}/cache/frames` });
  console.log(src, frames.length, 'frames', r.captured, 'captured', r.reused, 'reused', r.ms, 'ms');
}
await closeCapture();
