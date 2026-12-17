// Shared still capture (leader-owned). Uses the Studio's own Remotion capture path through the cc10aaf evaluator's
// render.mjs (same adapter as the evaluator), with a work directory owned by the caller: every direction passes its own
// workDir so bundle/browser caches are never shared. Frames are cached by (content hash of the take, frame).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { abs, contentHash } from './common.mjs';

/**
 * Capture frames of a take into outDir/<frame>.jpg. Reuses cacheDir/<hash>/<frame>.jpg when present.
 * Returns { files, captured, reused, ms }.
 */
export async function captureFrames(take, frames, { outDir, workDir, cacheDir = null, concurrency = 1 }) {
  const { renderTake } = await import('../../s06-evaluation/render.mjs');
  const t0 = performance.now(), h = (await contentHash(take)).slice(0, 20);
  fs.mkdirSync(abs(outDir), { recursive: true });
  const need = [], files = [];
  let reused = 0;
  for (const f of frames) {
    const dst = path.join(abs(outDir), `${f}.jpg`), c = cacheDir ? path.join(abs(cacheDir), h, `${f}.jpg`) : null;
    files.push(dst);
    if (c && fs.existsSync(c)) { fs.copyFileSync(c, dst); reused++; } else need.push(f);
  }
  if (need.length) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rd1cap-'));
    const got = await renderTake(take, need, { outDir: tmp, workDir: abs(workDir), concurrency, keepBrowser: true });
    for (const [i, f] of need.entries()) {
      fs.copyFileSync(got[i], path.join(abs(outDir), `${f}.jpg`));
      if (cacheDir) { const c = path.join(abs(cacheDir), h, `${f}.jpg`); fs.mkdirSync(path.dirname(c), { recursive: true }); fs.copyFileSync(got[i], c); }
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return { files, captured: need.length, reused, ms: Math.round(performance.now() - t0) };
}

export async function closeCapture() {
  const { closeCaptureBrowser } = await import('../../s06-evaluation/render.mjs');
  await closeCaptureBrowser();
}
