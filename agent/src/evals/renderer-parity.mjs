// Parity & speed benchmark comparing Remotion (Chromium) vs Canvas2D/Skia (@napi-rs/canvas).
// Usage (from D:\Doyin or D:\Doyin\story_workflow_ui):
//   node story_workflow_ui/visual-editor/evals/renderer-parity.mjs [--scene=EP09-S01] [--frames=19] [--scale=0.5] [--format=jpeg] [--out=parity.jpg]
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { getProjectStore, mediaRoot } from '../../../projects/src/project-store.mjs';
import { captureCompositionFrames, closeCaptureBrowser } from '../../../story_workflow_ui/visual-editor/preview-evidence.mjs';
import { inspectSceneCanvasSupport } from '../../../studio/src/canvas-renderer/frame-ir.mjs';
import { captureCanvasFrames, clearCanvasImageCache } from '../../../studio/src/canvas-renderer/node-backend.mjs';

function parseArgs(argv) {
  const flags = {};
  for (const arg of argv) {
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq < 0) flags[arg.slice(2)] = true;
    else flags[arg.slice(2, eq)] = arg.slice(eq + 1);
  }
  return flags;
}

export async function compareImageBuffers(bufA, bufB) {
  const [a, b] = await Promise.all([
    sharp(bufA).removeAlpha().raw().toBuffer({ resolveWithObject: true }),
    sharp(bufB).removeAlpha().raw().toBuffer({ resolveWithObject: true }),
  ]);
  if (a.info.width !== b.info.width || a.info.height !== b.info.height) {
    throw Error(`Dimension mismatch: ${a.info.width}x${a.info.height} vs ${b.info.width}x${b.info.height}`);
  }
  const pa = a.data, pb = b.data;
  const pixels = a.info.width * a.info.height;
  let absSum = 0, sqSum = 0, within15 = 0;
  const diffRaw = Buffer.allocUnsafe(pa.length);

  for (let p = 0; p < pixels; p++) {
    const i = p * 3;
    const dr = Math.abs(pa[i] - pb[i]);
    const dg = Math.abs(pa[i + 1] - pb[i + 1]);
    const db = Math.abs(pa[i + 2] - pb[i + 2]);
    const meanPx = (dr + dg + db) / 3;
    absSum += dr + dg + db;
    sqSum += dr * dr + dg * dg + db * db;
    if (meanPx <= 15) within15++;
    diffRaw[i] = Math.min(255, dr * 4);
    diffRaw[i + 1] = Math.min(255, dg * 4);
    diffRaw[i + 2] = Math.min(255, db * 4);
  }

  const channels = pixels * 3;
  const mae = +(absSum / channels).toFixed(2);
  const rmse = +Math.sqrt(sqSum / channels).toFixed(2);
  const pctWithin15 = +((within15 / pixels) * 100).toFixed(2);
  const similarity = +(1 - mae / 255).toFixed(4);
  const diffPng = await sharp(diffRaw, { raw: { width: a.info.width, height: a.info.height, channels: 3 } }).png().toBuffer();
  return { width: a.info.width, height: a.info.height, mae, rmse, pctWithin15, similarity, diffPng };
}

async function buildParitySheet(rows, outPath) {
  const thumbW = 480, thumbH = 270, headerH = 28, pad = 10;
  const sheetW = thumbW * 3 + pad * 4;
  const sheetH = rows.length * (thumbH + headerH + pad) + pad;
  const composites = [];

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const y = pad + r * (thumbH + headerH + pad);
    const labelText = `f${row.frame} | sim ${(row.similarity * 100).toFixed(1)}% | MAE ${row.mae} | <=15: ${row.pctWithin15}%`;
    const svg = Buffer.from(
      `<svg width="${sheetW}" height="${headerH}" xmlns="http://www.w3.org/2000/svg">` +
      `<text x="${pad}" y="19" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="700" fill="#e2e8f0">${labelText.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>` +
      `<text x="${pad + thumbW * 2 + pad * 2}" y="19" font-family="Segoe UI, Arial, sans-serif" font-size="14" fill="#94a3b8">Remotion | Canvas | 4x Diff</text>` +
      `</svg>`
    );
    composites.push({ input: svg, left: 0, top: y });
    const [imgA, imgB, imgD] = await Promise.all([
      sharp(row.remotionBuf).resize(thumbW, thumbH, { fit: 'fill' }).png().toBuffer(),
      sharp(row.canvasBuf).resize(thumbW, thumbH, { fit: 'fill' }).png().toBuffer(),
      sharp(row.diffPng).resize(thumbW, thumbH, { fit: 'fill' }).png().toBuffer(),
    ]);
    composites.push({ input: imgA, left: pad, top: y + headerH });
    composites.push({ input: imgB, left: pad * 2 + thumbW, top: y + headerH });
    composites.push({ input: imgD, left: pad * 3 + thumbW * 2, top: y + headerH });
  }

  mkdirSync(dirname(outPath), { recursive: true });
  const sheet = await sharp({ create: { width: sheetW, height: sheetH, channels: 4, background: { r: 15, g: 23, b: 42, alpha: 1 } } })
    .composite(composites)
    .jpeg({ quality: 88 })
    .toBuffer();
  writeFileSync(outPath, sheet);
}

export async function runParity({ sceneId = 'EP09-S01', maxFrames = 19, scale = 0.5, imageFormat = 'jpeg', outPath = null, keepBrowser = false, workBaseDir = null } = {}) {
  const store = getProjectStore();
  let proj = null, scene = null;
  for (const p of store.list()) {
    const full = store.get(p.id);
    const s = (full.scenes || []).find(x => x.id === sceneId) || (!sceneId ? (full.scenes || []).find(x => (x.shots || []).length >= 1) : null);
    if (s) { proj = full; scene = s; break; }
  }
  if (!scene) throw Error(`Không tìm thấy cảnh ${sceneId} trong Studio SQLite`);

  const shots = scene.shots ?? [];
  let frames = [...new Set(shots.flatMap(sh => [sh.from + 2, Math.floor((sh.from + sh.to - 1) / 2)]))]
    .filter(f => f >= 0 && f < scene.duration)
    .sort((a, b) => a - b)
    .slice(0, maxFrames);
  if (!frames.length) frames = [0];

  const support = inspectSceneCanvasSupport(scene, frames);
  const work = workBaseDir ? resolve(workBaseDir) : join(tmpdir(), 'doyin-parity-cache');
  const workDir = join(work, 'req');
  mkdirSync(workDir, { recursive: true });

  try {
    // Remotion warm measurement (1st call primes cache if cold, 2nd measures warm)
    await captureCompositionFrames({ project: proj, scene, frames: [frames[0]], workDirectory: workDir, mediaDirectory: mediaRoot, scale, imageFormat, rendererMode: 'remotion' });
    const tRem0 = performance.now();
    const remotionBufs = await captureCompositionFrames({ project: proj, scene, frames, workDirectory: workDir, mediaDirectory: mediaRoot, scale, imageFormat, rendererMode: 'remotion' });
    const remotionWarmMs = Math.round(performance.now() - tRem0);

    // Canvas cold + warm
    clearCanvasImageCache();
    const tCanCold0 = performance.now();
    const canvasColdBufs = await captureCanvasFrames({ project: proj, scene, frames, mediaDirectory: mediaRoot, scale, imageFormat });
    const canvasColdMs = Math.round(performance.now() - tCanCold0);

    const tCanWarm0 = performance.now();
    const canvasWarmBufs = await captureCanvasFrames({ project: proj, scene, frames, mediaDirectory: mediaRoot, scale, imageFormat });
    const canvasWarmMs = Math.round(performance.now() - tCanWarm0);

    const perFrame = [];
    for (let i = 0; i < frames.length; i++) {
      const m = await compareImageBuffers(remotionBufs[i], canvasWarmBufs[i]);
      perFrame.push({ frame: frames[i], ...m, remotionBuf: remotionBufs[i], canvasBuf: canvasWarmBufs[i] });
    }

    if (outPath) {
      await buildParitySheet(perFrame, resolve(outPath));
    }

    const avg = key => +(perFrame.reduce((s, r) => s + r[key], 0) / perFrame.length).toFixed(key === 'similarity' ? 4 : 2);
    return {
      sceneId: scene.id,
      frames: frames.length,
      scale,
      imageFormat,
      support,
      timing: {
        remotionWarmMs,
        canvasColdMs,
        canvasWarmMs,
        speedupVsWarm: +(remotionWarmMs / Math.max(1, canvasWarmMs)).toFixed(2),
      },
      parity: {
        avgMae: avg('mae'),
        avgRmse: avg('rmse'),
        avgPctWithin15: avg('pctWithin15'),
        avgSimilarity: avg('similarity'),
        worstFrame: perFrame.reduce((w, r) => (r.mae > w.mae ? r : w), perFrame[0]),
      },
      perFrame: perFrame.map(({ remotionBuf, canvasBuf, diffPng, ...stats }) => stats),
      outPath: outPath ? resolve(outPath) : null,
      coldFramesMatch: canvasColdBufs.length === canvasWarmBufs.length,
    };
  } finally {
    if (!keepBrowser) await closeCaptureBrowser();
  }
}

const SUITE_SCENES = ['EP09-S01', 'EP09-S02', 'EP09-S03', 'EP08-S05', 'EP08-S02', 'EP08-S03'];

export async function runParitySuite({ sceneIds = SUITE_SCENES, maxFrames = 12, scale = 0.5, imageFormat = 'jpeg', outDir = null } = {}) {
  const results = [];
  if (outDir) mkdirSync(resolve(outDir), { recursive: true });
  const sharedWork = join(tmpdir(), 'doyin-parity-cache');
  try {
    for (const sceneId of sceneIds) {
      const outPath = outDir ? join(resolve(outDir), `parity-${sceneId}.${imageFormat === 'png' ? 'png' : 'jpg'}`) : null;
      const r = await runParity({ sceneId, maxFrames, scale, imageFormat, outPath, keepBrowser: true, workBaseDir: sharedWork });
      results.push(r);
      console.error(`  [${results.length}/${sceneIds.length}] ${r.sceneId}: Rem=${r.timing.remotionWarmMs}ms | Can=${r.timing.canvasWarmMs}ms (${r.timing.speedupVsWarm}x) | sim=${(r.parity.avgSimilarity * 100).toFixed(2)}% | MAE=${r.parity.avgMae}`);
    }
  } finally {
    await closeCaptureBrowser();
  }
  return results;
}

if (import.meta.main) {
  const flags = parseArgs(process.argv.slice(2));
  const maxFrames = flags.frames ? Number(flags.frames) : (flags.suite || flags.scenes ? 12 : 19);
  const scale = flags.scale ? Number(flags.scale) : 0.5;
  const imageFormat = flags.format ?? 'jpeg';
  if (flags.suite || flags.scenes) {
    const sceneIds = flags.scenes ? String(flags.scenes).split(',').map(s => s.trim()).filter(Boolean) : SUITE_SCENES;
    const results = await runParitySuite({ sceneIds, maxFrames, scale, imageFormat, outDir: flags.outDir ?? null });
    console.log(`Parity suite (${results.length} scenes, maxFrames=${maxFrames}, scale=${scale}, format=${imageFormat}):`);
    for (const r of results) {
      console.log(
        `  ${r.sceneId.padEnd(10)} | f=${String(r.frames).padEnd(2)} | sup=${String(r.support.supported).padEnd(5)} | Rem=${String(r.timing.remotionWarmMs).padStart(5)}ms | Can=${String(r.timing.canvasWarmMs).padStart(4)}ms (${String(r.timing.speedupVsWarm).padStart(4)}x) | sim=${(r.parity.avgSimilarity * 100).toFixed(2)}% | MAE=${r.parity.avgMae} | <=15px=${r.parity.avgPctWithin15}% | worst=f${r.parity.worstFrame.frame}(${(r.parity.worstFrame.similarity * 100).toFixed(1)}%)`,
      );
    }
    const totRem = results.reduce((s, r) => s + r.timing.remotionWarmMs, 0);
    const totCan = results.reduce((s, r) => s + r.timing.canvasWarmMs, 0);
    const avgSim = results.reduce((s, r) => s + r.parity.avgSimilarity, 0) / results.length;
    console.log(`TOTAL: Remotion=${totRem}ms | Canvas=${totCan}ms (${(totRem / Math.max(1, totCan)).toFixed(2)}x faster) | Mean similarity=${(avgSim * 100).toFixed(2)}%`);
    if (flags.outDir) console.log(`Sheets dir: ${resolve(flags.outDir)}`);
  } else {
    const res = await runParity({
      sceneId: flags.scene ?? 'EP09-S01',
      maxFrames,
      scale,
      imageFormat,
      outPath: flags.out ?? null,
    });
    console.log(`Parity report: ${res.sceneId} (${res.frames} frames, scale=${res.scale}, format=${res.imageFormat})`);
    console.log(`Canvas support:`, res.support);
    console.log(`Timing: Remotion warm = ${res.timing.remotionWarmMs} ms | Canvas cold = ${res.timing.canvasColdMs} ms | Canvas warm = ${res.timing.canvasWarmMs} ms (${res.timing.speedupVsWarm}x faster)`);
    console.log(`Parity: similarity=${(res.parity.avgSimilarity * 100).toFixed(2)}% | MAE=${res.parity.avgMae}/255 | RMSE=${res.parity.avgRmse} | <=15px=${res.parity.avgPctWithin15}%`);
    console.log(`Worst frame: f${res.parity.worstFrame.frame} (MAE=${res.parity.worstFrame.mae}, sim=${(res.parity.worstFrame.similarity * 100).toFixed(2)}%)`);
    if (res.outPath) console.log(`Sheet: ${res.outPath}`);
  }
}
