import {editorRoot} from '../../../workspace-paths.mjs';
// Blind labels and board layout from Duet fa3ecb5.
import { randomInt } from 'node:crypto';
const MIN_WHY_CHARS = 20, MIN_SEEN_CHARS = 12;
export function shuffleLabels(count, rand = n => randomInt(n)) {
  const order = [...Array(count).keys()];
  for (let i = order.length - 1; i > 0; i--) { const j = rand(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
  return Object.fromEntries(order.map((optionIndex, slot) => [String.fromCharCode(65 + slot), optionIndex]));
}

/** The choice must say what was seen in EVERY option (same bar as the per-cut review), then name the kept letter. */
export function validateChoice({ pending, label, observations, reason }) {
  const errors = [];
  if (!pending) return ['không có bảng phương án đang chờ chọn — gọi scene_cut_options trước'];
  const letters = Object.keys(pending.labels);
  if (!letters.includes(label)) errors.push(`label phải là một trong ${letters.join(', ')}`);
  for (const l of letters) {
    const seen = observations?.[l];
    if (typeof seen !== 'string' || seen.trim().length < MIN_SEEN_CHARS) errors.push(`observations.${l}: tả ≥${MIN_SEEN_CHARS} ký tự điều bạn thấy trong ảnh ${l}`);
  }
  if (typeof reason !== 'string' || reason.trim().length < MIN_WHY_CHARS) errors.push(`"reason" cần ≥${MIN_WHY_CHARS} ký tự: vì sao ảnh này kể tốt hơn các ảnh kia`);
  return errors;
}

/** Side-by-side board: one column per option, a letter bar on top. sharp is loaded only when a board is drawn. */
export async function composeOptionsBoard(columns, { cellWidth = 640, title = '' } = {}) {
  const sharp = (await import('sharp')).default;
  const bar = 44, gap = 8;
  const cells = await Promise.all(columns.map(async ({ letter, frames }) => {
    const resized = await Promise.all(frames.map(f => sharp(f).resize({ width: cellWidth }).jpeg({ quality: 85 }).toBuffer({ resolveWithObject: true })));
    return { letter, resized, height: resized.reduce((h, r) => h + r.info.height, 0) + gap * (resized.length - 1) };
  }));
  const height = bar + Math.max(...cells.map(c => c.height)) + (title ? bar : 0);
  const width = cells.length * cellWidth + (cells.length - 1) * gap;
  // Windows builds of libvips may omit all SVG text when fontconfig is unavailable.
  const { createCanvas, GlobalFonts } = await import('@napi-rs/canvas');
  const { join } = await import('node:path');
  if (!GlobalFonts.has('DirectorBoard')) GlobalFonts.registerFromPath(join(editorRoot, 'fonts/baloo2-variable.ttf'), 'DirectorBoard');
  const canvas = createCanvas(width, title ? 2 * bar : bar);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f0f5fc';
  ctx.font = '24px DirectorBoard';
  if (title) ctx.fillText(title, 16, 30);
  ctx.font = 'bold 32px DirectorBoard';
  cells.forEach((c, i) => ctx.fillText(c.letter, i * (cellWidth + gap) + 16, (title ? bar : 0) + 32));
  const overlay = canvas.toBuffer('image/png');
  const composite = [];
  cells.forEach((c, i) => {
    let top = bar + (title ? bar : 0);
    for (const r of c.resized) { composite.push({ input: r.data, left: i * (cellWidth + gap), top }); top += r.info.height + gap; }
  });
  composite.push({ input: overlay, left: 0, top: 0 });
  return sharp({ create: { width, height, channels: 3, background: '#161616' } }).composite(composite).jpeg({ quality: 85 }).toBuffer();
}
