// Shared still capture through the Studio's own Remotion path (s06-evaluation/render.mjs -> preview-evidence.mjs).
// Each caller passes its own `owner` (agent id), so the Remotion work directory, the browser bundle folder and the image
// cache are never shared between agents. A frame only depends on its own cut (layers and Studio fx are clamped to the
// cut), so the cache key is the cut content + frame + template/assets hashes; a cache hit costs no render.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderTake, closeCaptureBrowser } from '../../s06-evaluation/render.mjs';
import { abs, canonical, sha256, sha256File, INPUTS, OUT, readJson } from './inputs.mjs';

let inputsKey = null;
const keyInputs = () => (inputsKey ??= sha256File(INPUTS.template) + sha256File(INPUTS.assets));
const cutOfFrame = (take, f) => take.cuts.find(c => c.from <= f && f < c.to);
/** Cache key of one still. */
export const stillKey = (take, f) => sha256(keyInputs() + canonical(cutOfFrame(take, f) ?? null) + '|' + f).slice(0, 24);

/** Per-owner counters: { newImages, cacheHits, ms }. */
export const captureStats = {};
const conc = () => Number(process.env.RD_CAPTURE_CONCURRENCY) || 1;

/**
 * Capture stills of a take. Returns { files: {frame: path}, newImages, cacheHits }.
 * owner: agent id (cache and Remotion work dir are scratch/rd-s06-team2/cache/<owner>/).
 */
export async function captureStills(take, frames, { owner, keepBrowser = false } = {}) {
  if (!owner) throw new Error('captureStills cần owner (mỗi agent một cache riêng)');
  const st = (captureStats[owner] ??= { newImages: 0, cacheHits: 0, ms: 0 });
  const cacheDir = abs(path.join(OUT, 'cache', owner, 'stills')), workDir = abs(path.join(OUT, 'cache', owner, 'remotion'));
  fs.mkdirSync(cacheDir, { recursive: true });
  const uniq = [...new Set(frames)].sort((a, b) => a - b), files = {}, missing = [];
  for (const f of uniq) { const p = path.join(cacheDir, `${stillKey(take, f)}.jpg`); files[f] = p; if (fs.existsSync(p)) st.cacheHits++; else missing.push(f); }
  let newImages = 0;
  if (missing.length) {
    const t0 = performance.now(), tmp = fs.mkdtempSync(path.join(os.tmpdir(), `rd-${owner}-`));
    const out = await renderTake(take, missing, { outDir: tmp, workDir, concurrency: conc(), keepBrowser });
    out.forEach((src, i) => fs.copyFileSync(src, files[missing[i]]));
    fs.rmSync(tmp, { recursive: true, force: true });
    st.ms += Math.round(performance.now() - t0); st.newImages += missing.length; newImages = missing.length;
  }
  return { files, newImages, cacheHits: uniq.length - missing.length };
}
export { closeCaptureBrowser };

/** Decoded RGBA pixels of a captured still (1280x720 at the default 2/3 scale). */
export async function readPixels(file) {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const img = await loadImage(fs.readFileSync(file)), cv = createCanvas(img.width, img.height), g = cv.getContext('2d');
  g.drawImage(img, 0, 0);
  return { width: img.width, height: img.height, data: g.getImageData(0, 0, img.width, img.height).data, scale: img.width / 1920 };
}
export const templateJson = () => readJson(INPUTS.template);
