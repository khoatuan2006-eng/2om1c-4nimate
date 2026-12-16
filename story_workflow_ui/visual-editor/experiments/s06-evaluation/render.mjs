// Frame capture and contact boards for the evaluation. Uses the Studio's own capture path (Remotion, like the E2 harness)
// with a work directory owned by the caller, so parallel agents never share a cache.
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { captureCompositionFrames, closeCaptureBrowser } from '../../preview-evidence.mjs';
import { abs, INPUTS, readJson } from './contract.mjs';
import { buildScene } from './adapter.mjs';

/** Capture concurrency from free memory: one Chromium page needs roughly 1.5 GB at 1280x720. */
export const captureConcurrency = () => Math.max(1, Math.min(4, Math.floor(os.freemem() / 1.5e9), os.cpus().length));

/** Render frames of a take; writes <outDir>/<frame>.jpg and returns the file paths in frame order. */
export async function renderTake(take, frames, { outDir, workDir, template = readJson(INPUTS.template), assets = readJson(INPUTS.assets), mediaDir = abs(INPUTS.media), scale = 2 / 3, concurrency = captureConcurrency(), keepBrowser = false } = {}) {
  const { project, scene, problems } = buildScene(take, { template, assets });
  if (problems.length) throw new Error(`adapter problems: ${problems.join('; ')}`);
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });
  try {
    const pics = await captureCompositionFrames({ project, scene, frames, mediaDirectory: mediaDir, workDirectory: workDir, scale, imageFormat: 'jpeg', jpegQuality: 90, rendererMode: 'remotion', concurrency });
    return pics.map((buf, i) => { const f = join(outDir, `${frames[i]}.jpg`); fs.writeFileSync(f, buf); return f; });
  } finally { if (!keepBrowser) await closeCaptureBrowser(); }
}
export { closeCaptureBrowser };

/** Contact board: one row per cut (from, mid, to-1), label under each picture; marks drawn in red when given. */
export async function makeBoard(files, labels, outFile, { cols = 3, w = 400, marks = [] } = {}) {
  const h = Math.round(w * 9 / 16), lab = 22, rows = Math.ceil(files.length / cols);
  const cv = createCanvas(cols * w, rows * (h + lab)), g = cv.getContext('2d');
  g.fillStyle = '#0d1620'; g.fillRect(0, 0, cv.width, cv.height);
  for (const [i, f] of files.entries()) {
    const x = (i % cols) * w, y = Math.floor(i / cols) * (h + lab);
    if (f && fs.existsSync(f)) g.drawImage(await loadImage(fs.readFileSync(f)), x, y, w, h);
    g.fillStyle = marks[i] ? '#ff6b6b' : '#e8eef4'; g.font = '14px sans-serif';
    g.fillText(String(labels[i] ?? '').slice(0, 60), x + 6, y + h + 16);
    if (marks[i]) { g.strokeStyle = '#ff3b3b'; g.lineWidth = 3; g.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3); }
  }
  fs.writeFileSync(outFile, cv.toBuffer('image/jpeg', 88));
  return outFile;
}
