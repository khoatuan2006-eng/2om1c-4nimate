// Bước 1 của vòng "dựng, nhìn, sửa": dấu sàn, bàn, vật che của một nền, vẽ một lần cho mỗi nền và lưu riêng
// (set-marks/<nền>.json) để người duyệt bằng mắt trên ảnh phủ. Module này chỉ đọc và tính hình học trên các dấu đó.
// Toạ độ theo `space` của file dấu (bản thử: khung toàn cảnh 1920×1080). Thuần, không đọc ảnh.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const SET_MARKS_DIR = join(import.meta.dirname, 'set-marks');

export function loadSetMarks(name, dir = SET_MARKS_DIR) {
  return JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8'));
}

/** Điểm trong đa giác (tia ngang). */
export function inPolygon([x, y], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const polyBox = poly => ({
  x0: Math.min(...poly.map(p => p[0])), y0: Math.min(...poly.map(p => p[1])),
  x1: Math.max(...poly.map(p => p[0])), y1: Math.max(...poly.map(p => p[1])),
});

/** Khoảng cách từ điểm tới đa giác (0 khi ở trong). */
export function distToPolygon(pt, poly) {
  if (inPolygon(pt, poly)) return 0;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) best = Math.min(best, distToSegment(pt, poly[j], poly[i]));
  return best;
}
function distToSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export const boxArea = b => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
export const overlapArea = (a, b) => boxArea({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
export const arrBox = ([x0, y0, x1, y1]) => ({ x0, y0, x1, y1 });

/** Chiều cao người đứng (px) khi chân ở y, theo mô hình độ sâu của nền. */
export function personHeightAt(marks, y) {
  const d = marks.depth;
  return d.refHeight * (y - d.horizonY) / (d.refY - d.horizonY);
}

export const tableById = (marks, id) => marks.tables.find(t => t.id === id);

/** Mọi lớp (người, đạo cụ) quy về hộp trên khung: chân ở (x, y), cao h, rộng theo tỉ lệ ảnh cắt. */
export function layerBox(layer) {
  const w = layer.h * layer.sprite.w / layer.sprite.h;
  return { x0: layer.x - w / 2, y0: layer.y - layer.h, x1: layer.x + w / 2, y1: layer.y };
}
/** Hộp mặt theo phần trăm ảnh cắt; lật ngang khi flip. */
export function faceBoxOfLayer(layer) {
  const f = layer.sprite.face;
  if (!f) return null;
  const b = layerBox(layer), w = b.x1 - b.x0;
  const [fx0, fy0, fx1, fy1] = layer.flip ? [1 - f[2], f[1], 1 - f[0], f[3]] : f;
  return { x0: b.x0 + fx0 * w, y0: b.y0 + fy0 * layer.h, x1: b.x0 + fx1 * w, y1: b.y0 + fy1 * layer.h };
}
/** Hướng nhìn sau khi lật: +1 phải, -1 trái. */
export const facingOf = layer => (layer.sprite.facing === 'left' ? -1 : 1) * (layer.flip ? -1 : 1);
