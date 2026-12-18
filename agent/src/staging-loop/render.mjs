import {editorRoot} from '../../../workspace-paths.mjs';
// Vẽ khung để nhìn: nền + các lớp theo thứ tự chân (xa trước, gần sau) + bóng thoại, và các lớp phủ để duyệt:
// ảnh phủ dấu của nền (bước 1), khung đánh nhãn từng lớp theo kết quả đo (bước 3), khung đánh số cho model nhìn (bước 4).
// Dùng @napi-rs/canvas (đã có trong dự án). Ảnh nền và ảnh cắt lấy từ thư mục tài nguyên truyền vào.
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { join } from 'node:path';
import { layerBox, faceBoxOfLayer, polyBox, personHeightAt } from './set-marks.mjs';

const FONT = 'Baloo 2';
let fontReady = false;
function ensureFont() {
  if (fontReady) return;
  fontReady = true;
  try { GlobalFonts.registerFromPath(join(editorRoot, 'fonts', 'baloo2-variable.ttf'), FONT); } catch { }
}

const imgCache = new Map();
async function img(path) { if (!imgCache.has(path)) imgCache.set(path, await loadImage(path)); return imgCache.get(path); }

function poly(ctx, pts) { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); }
function tag(ctx, text, x, y, { bg = 'rgba(0,0,0,0.75)', fg = '#fff', size = 22 } = {}) {
  ctx.font = `600 ${size}px "${FONT}"`;
  const w = ctx.measureText(text).width + 12;
  ctx.fillStyle = bg; ctx.fillRect(x, y, w, size + 10);
  ctx.fillStyle = fg; ctx.fillText(text, x + 6, y + size + 1);
  return w;
}
function wrap(ctx, text, maxW) {
  const words = String(text).split(/\s+/), lines = [];
  let line = '';
  for (const w of words) { const t = line ? `${line} ${w}` : w; if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; }
  if (line) lines.push(line);
  return lines;
}

/** Bóng thoại kiểu bản dựng thật: nền trắng, viền tối, chữ đen, đuôi chỉ về người nói. */
function drawBubble(ctx, b, speakerFace) {
  const { x0, y0, x1, y1 } = b.box;
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#1d2a2a'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.roundRect(x0, y0, x1 - x0, y1 - y0, 10); ctx.fill(); ctx.stroke();
  if (speakerFace) {
    const tx = Math.max(x0 + 30, Math.min(x1 - 30, (speakerFace.x0 + speakerFace.x1) / 2));
    const below = speakerFace.y0 > y1;
    const by = below ? y1 : y0, dir = below ? 1 : -1;
    ctx.beginPath(); ctx.moveTo(tx - 14, by); ctx.lineTo(tx, by + dir * 22); ctx.lineTo(tx + 14, by); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(tx - 14, by); ctx.lineTo(tx, by + dir * 22); ctx.lineTo(tx + 14, by); ctx.stroke();
  }
  ctx.fillStyle = '#111'; ctx.font = `italic 600 34px "${FONT}"`;
  wrap(ctx, b.text, x1 - x0 - 48).forEach((l, i) => ctx.fillText(l, x0 + 24, y0 + 50 + i * 40));
}

/**
 * @param o.assets   thư mục chứa ảnh nền và ảnh cắt
 * @param o.plate    tên file nền
 * @param o.layers   lớp như layer-audit (x, y chân; h; flip; sprite{file,…})
 * @param o.bubbles  [{box, text, speaker}]
 * @param o.overlay  'none' | 'layers' (cần o.audit) | 'som' (cần o.marks)
 */
export async function renderFrame({ assets, plate, layers, bubbles = [], overlay = 'none', audit = null, marks = null, title = null, width = 1920, height = 1080 }) {
  ensureFont();
  const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
  ctx.drawImage(await img(join(assets, plate)), 0, 0, width, height);
  const order = [...layers].sort((a, b) => (a.z ?? a.y) - (b.z ?? b.y));
  for (const l of order) {
    const b = layerBox(l), im = await img(join(assets, l.sprite.file));
    ctx.save();
    if (l.flip) { ctx.translate(b.x0 + b.x1, 0); ctx.scale(-1, 1); }
    ctx.drawImage(im, b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    ctx.restore();
  }
  const by = new Map(layers.map(l => [l.id, l]));
  for (const b of bubbles) drawBubble(ctx, b, by.get(b.speaker) ? faceBoxOfLayer(by.get(b.speaker)) : null);
  if (overlay === 'layers') drawLayerLabels(ctx, layers, bubbles, audit);
  if (overlay === 'som') drawSetOfMarks(ctx, layers, bubbles, marks);
  if (title) tag(ctx, title, 16, 16, { size: 30 });
  return canvas.toBuffer('image/png');
}

/** Mỗi lớp một khung: xanh khi mọi phép đo đạt, đỏ khi có lỗi, kèm mã lỗi ngay trên lớp đó. */
function drawLayerLabels(ctx, layers, bubbles, audit) {
  const fails = new Map();
  for (const f of audit?.failed ?? []) for (const id of f.layers ?? [f.layer]) { if (!fails.has(id)) fails.set(id, []); fails.get(id).push(f.code); }
  for (const l of layers) {
    const b = layerBox(l), bad = fails.get(l.id) ?? [];
    ctx.strokeStyle = bad.length ? '#ff3b3b' : '#3bff7a'; ctx.lineWidth = 4; ctx.setLineDash(l.kind === 'prop' ? [12, 8] : []);
    ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); ctx.setLineDash([]);
    ctx.fillStyle = bad.length ? '#ff3b3b' : '#3bff7a'; ctx.beginPath(); ctx.arc(l.x, l.y, 8, 0, Math.PI * 2); ctx.fill();
    if (l.kind === 'actor') { const f = faceBoxOfLayer(l); ctx.strokeStyle = '#ffd400'; ctx.lineWidth = 2; ctx.strokeRect(f.x0, f.y0, f.x1 - f.x0, f.y1 - f.y0); }
    const lines = [l.id, ...[...new Set(bad)]];
    lines.forEach((t, i) => tag(ctx, t, b.x0, b.y0 - 34 * (lines.length - i), { bg: i === 0 ? 'rgba(0,0,0,0.8)' : 'rgba(170,0,0,0.85)', size: 20 }));
  }
  for (const b of bubbles) { ctx.strokeStyle = '#00d0ff'; ctx.lineWidth = 3; ctx.strokeRect(b.box.x0, b.box.y0, b.box.x1 - b.box.x0, b.box.y1 - b.box.y0); }
}

/** Set-of-mark: mỗi người, đạo cụ, bàn, bóng thoại một số to; bảng chú giải ở góc. Đây là ảnh đưa cho model nhìn. */
function drawSetOfMarks(ctx, layers, bubbles, marks) {
  const items = [];
  const mark = (n, x, y, color) => {
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, 24, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = `700 28px "${FONT}"`; const w = ctx.measureText(String(n)).width; ctx.fillText(String(n), x - w / 2, y + 10);
  };
  let n = 1;
  for (const l of [...layers].sort((a, b) => a.x - b.x)) {
    const b = layerBox(l);
    ctx.strokeStyle = l.kind === 'actor' ? 'rgba(255,80,80,0.9)' : 'rgba(80,160,255,0.9)'; ctx.lineWidth = 3;
    ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    mark(n, (b.x0 + b.x1) / 2, Math.max(30, b.y0 + (l.kind === 'actor' ? 0 : -6)), l.kind === 'actor' ? '#d32f2f' : '#1565c0');
    items.push(`${n++}: ${l.id}`);
  }
  for (const t of marks?.tables ?? []) { const b = polyBox(t.top); mark(n, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, '#2e7d32'); items.push(`${n++}: bàn ${t.id}`); }
  for (const bb of bubbles) { mark(n, bb.box.x1 - 10, bb.box.y0 + 10, '#6a1b9a'); items.push(`${n++}: thoại của ${bb.speaker}`); }
  ctx.font = `600 22px "${FONT}"`;
  const w = Math.max(...items.map(t => ctx.measureText(t).width)) + 24;
  ctx.fillStyle = 'rgba(0,0,0,0.72)'; ctx.fillRect(1920 - w - 16, 16, w, items.length * 30 + 16);
  ctx.fillStyle = '#fff'; items.forEach((t, i) => ctx.fillText(t, 1920 - w - 4, 44 + i * 30));
}

/** Ảnh phủ dấu của nền (bước 1) để người duyệt bằng mắt. */
export async function renderSetMarks({ assets, plate, marks }) {
  ensureFont();
  const canvas = createCanvas(1920, 1080), ctx = canvas.getContext('2d');
  ctx.drawImage(await img(join(assets, plate)), 0, 0, 1920, 1080);
  const fillPoly = (pts, fill, stroke, dash = []) => { poly(ctx, pts); ctx.fillStyle = fill; ctx.fill(); ctx.setLineDash(dash); ctx.strokeStyle = stroke; ctx.lineWidth = 3; ctx.stroke(); ctx.setLineDash([]); };
  for (const n of marks.noStand ?? []) fillPoly(n.polygon, 'rgba(255,40,40,0.18)', 'rgba(255,60,60,0.9)', [10, 8]);
  fillPoly(marks.floor.polygon, 'rgba(40,255,120,0.22)', 'rgba(60,255,140,0.95)');
  for (const t of marks.tables) { fillPoly(t.top, 'rgba(40,140,255,0.35)', '#3d9bff'); fillPoly(t.footprint, 'rgba(0,230,255,0.25)', '#00e5ff', [6, 6]); }
  for (const o of marks.occluders ?? []) { const [x0, y0, x1, y1] = o.box; ctx.fillStyle = 'rgba(255,160,0,0.22)'; ctx.fillRect(x0, y0, x1 - x0, y1 - y0); ctx.strokeStyle = '#ffa000'; ctx.lineWidth = 3; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0); }
  const [bx0, by0, bx1, by1] = marks.frameLimits.subtitleBand;
  ctx.fillStyle = 'rgba(200,200,200,0.25)'; ctx.fillRect(bx0, by0, bx1 - bx0, by1 - by0);
  ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.setLineDash([4, 6]); ctx.beginPath(); ctx.moveTo(0, marks.depth.horizonY); ctx.lineTo(1920, marks.depth.horizonY); ctx.stroke(); ctx.setLineDash([]);
  // thước độ sâu: một người đứng ở vài mức sàn cao bao nhiêu
  for (const [x, y] of [[700, 880], [860, 920], [1020, 955]]) {
    const h = personHeightAt(marks, y);
    ctx.strokeStyle = '#ff4dff'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - h); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - 14, y); ctx.lineTo(x + 14, y); ctx.moveTo(x - 14, y - h); ctx.lineTo(x + 14, y - h); ctx.stroke();
    tag(ctx, `${Math.round(h)}px @y${y}`, x + 10, y - h - 6, { size: 18, bg: 'rgba(120,0,120,0.8)' });
  }
  tag(ctx, '1 sàn đứng được', 640, 1000, { bg: 'rgba(0,120,50,0.85)' });
  for (const [i, t] of marks.tables.entries()) { const b = polyBox(t.top); tag(ctx, `${2 + i} mặt bàn ${t.id} / chân bàn (vạch)`, b.x0, b.y0 - 40, { bg: 'rgba(0,70,160,0.85)' }); }
  for (const [i, o] of (marks.occluders ?? []).entries()) tag(ctx, `${4 + i} vật che ${o.id}`, o.box[0] + 8, o.box[1] + 8, { bg: 'rgba(160,90,0,0.85)' });
  tag(ctx, '6 ghế/quầy phía sau, không đứng', 600, 600, { bg: 'rgba(160,0,0,0.85)' });
  tag(ctx, '7 dải phụ đề', 40, 975, { bg: 'rgba(90,90,90,0.85)' });
  tag(ctx, `8 đường chân trời ước (y ${marks.depth.horizonY})`, 40, marks.depth.horizonY - 40, { bg: 'rgba(90,90,90,0.85)' });
  tag(ctx, '9 thước cao người theo độ sâu', 1120, 470, { bg: 'rgba(120,0,120,0.85)' });
  tag(ctx, `Dấu nền ${marks.location} · chưa duyệt`, 16, 16, { size: 30 });
  return canvas.toBuffer('image/png');
}
