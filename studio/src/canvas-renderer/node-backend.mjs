import {editorRoot} from '../../../workspace-paths.mjs';
// Node.js @napi-rs/canvas backend for FrameIR rendering (zero Chromium/Webpack startup).
import { createCanvas, loadImage, Path2D, GlobalFonts } from '@napi-rs/canvas';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { compileFrameIR, collectIRImageSrcs } from './frame-ir.mjs';
import { drawFrameIR } from './draw-frame.mjs';

let fontsRegistered = false;
function ensureSystemFonts() {
  if (fontsRegistered) return;
  fontsRegistered = true;
  const pottaFont = resolve(editorRoot, 'fonts', 'pottaone-regular.ttf');
  const candidates = [
    ['C:\\Windows\\Fonts\\segoeui.ttf', 'Segoe UI'],
    ['C:\\Windows\\Fonts\\segoeuib.ttf', 'Segoe UI'],
    ['C:\\Windows\\Fonts\\segoeuii.ttf', 'Segoe UI'],
    ['C:\\Windows\\Fonts\\segoeuiz.ttf', 'Segoe UI'],
    ['C:\\Windows\\Fonts\\arial.ttf', 'Arial'],
    ['C:\\Windows\\Fonts\\arialbd.ttf', 'Arial'],
    ['C:\\Windows\\Fonts\\impact.ttf', 'Impact'],
    ['C:\\Windows\\Fonts\\ariblk.ttf', 'Arial Black'],
    [pottaFont, 'Doyin Potta One'],
  ];
  for (const [fontPath, family] of candidates) {
    if (!existsSync(fontPath)) continue;
    try { GlobalFonts.registerFromPath(fontPath, family); } catch { }
  }
}

const MAX_IMAGE_CACHE = 512;
const decodedImageCache = new Map(); // resolvedPath -> { mtimeMs, size, img }

function isWithinRoot(root, target) {
  const rel = relative(root, target);
  return rel !== '' && !isAbsolute(rel) && !rel.startsWith('..');
}

function safeMediaPath(mediaRoot, src) {
  const clean = String(src ?? '').split('?')[0].replace(/^\/+/, '');
  if (!clean || clean.includes('\\') || clean.split('/').some(p => !p || p === '..' || p.startsWith('.'))) {
    throw Error(`Đường dẫn tài nguyên không hợp lệ: ${src}`);
  }
  const target = resolve(mediaRoot, clean);
  if (!isWithinRoot(resolve(mediaRoot), target)) throw Error(`Tài nguyên nằm ngoài kho: ${src}`);
  return { clean, target };
}

async function resolveVerifiedImage(mediaRoot, canonicalRoot, src) {
  const { clean, target } = safeMediaPath(mediaRoot, src);
  const real = await realpath(target);
  if (!isWithinRoot(canonicalRoot, real)) throw Error(`Tài nguyên trỏ ra ngoài kho: ${src}`);
  const st = await stat(real);
  const cached = decodedImageCache.get(real);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
    decodedImageCache.delete(real);
    decodedImageCache.set(real, cached);
    return cached.img;
  }
  const bytes = await readFile(real);
  const hashMatch = /^library-assets\/([a-f0-9]{64})\.png$/.exec(clean);
  if (hashMatch) {
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== hashMatch[1]) throw Error(`Tài nguyên đã thay đổi hoặc bị hỏng: ${clean}`);
  }
  const img = await loadImage(bytes);
  if (decodedImageCache.size >= MAX_IMAGE_CACHE) {
    const oldest = decodedImageCache.keys().next().value;
    if (oldest) decodedImageCache.delete(oldest);
  }
  decodedImageCache.set(real, { mtimeMs: st.mtimeMs, size: st.size, img });
  return img;
}

export function clearCanvasImageCache() {
  decodedImageCache.clear();
}

/** Render one or more frames of a `created` scene via @napi-rs/canvas, returning PNG/JPEG Buffers. */
export async function captureCanvasFrames({
  project,
  scene,
  frames,
  mediaDirectory,
  scale = 1,
  imageFormat = 'png',
  jpegQuality = 85,
} = {}) {
  ensureSystemFonts();
  const fps = project?.fps ?? 30;
  const irList = frames.map(frame => compileFrameIR(scene, frame, { fps }));

  // Preload & verify all distinct image sources once per request
  const uniqueSrcs = new Set();
  for (const ir of irList) {
    collectIRImageSrcs(ir, uniqueSrcs);
  }
  const canonicalRoot = await realpath(mediaDirectory);
  const loadedBySrc = new Map();
  const srcArray = [...uniqueSrcs];
  let idx = 0;
  await Promise.all(Array.from({ length: Math.min(8, srcArray.length) }, async () => {
    for (let i = idx++; i < srcArray.length; i = idx++) {
      const src = srcArray[i];
      loadedBySrc.set(src, await resolveVerifiedImage(mediaDirectory, canonicalRoot, src));
    }
  }));

  const outW = Math.max(1, Math.round(1920 * scale));
  const outH = Math.max(1, Math.round(1080 * scale));
  const canvas = createCanvas(outW, outH);
  const ctx = canvas.getContext('2d');
  const spriteCache = new Map();
  const helpers = {
    getImage: src => loadedBySrc.get(src) ?? null,
    createOffscreen: (w, h) => createCanvas(w, h),
    Path2DCtor: Path2D,
    spriteCache,
  };

  const outputs = [];
  for (const ir of irList) {
    drawFrameIR(ctx, ir, helpers, { scale });
    const buf = imageFormat === 'jpeg'
      ? await canvas.encode('jpeg', jpegQuality)
      : await canvas.encode('png');
    outputs.push(Buffer.isBuffer(buf) ? buf : Buffer.from(buf));
  }
  return outputs;
}
