#!/usr/bin/env node
// Contact boards from rendered Studio frames, with an optional overlay drawn from a visual-audit result: the floor
// polygon and no-stand zones through the frame's real camera, feet points, face boxes and the codes found there.
//   node board.mjs --frames <dir> --audit <audit.json> --out <board-prefix> [--cols 3] [--rows 6] [--width 560]
//   node board.mjs --compare <beforeDir> <afterDir> --audit <before.json> --audit2 <after.json> --out <prefix>
import sharp from 'sharp';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function overlaySvg(rec, W = 1920, H = 1080) {
  if (!rec) return null;
  const g = rec.geometry,
    parts = [];
  const poly = (pts, stroke, fill) =>
    `<polygon points="${pts.map((p) => p.join(',')).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="4"/>`;
  parts.push(poly(g.floor, '#22dd55', 'rgba(34,221,85,0.10)'));
  for (const n of g.noStand) parts.push(poly(n, '#ff8800', 'rgba(255,136,0,0.10)'));
  const bad = new Set(rec.findings.flatMap((f) => f.subjects.map(String)));
  for (const a of g.actors) {
    const fx = (a.screen.x0 + a.screen.x1) / 2,
      fy = a.screen.y1,
      col = bad.has(a.who) ? '#ff2244' : '#22dd55';
    parts.push(`<circle cx="${fx}" cy="${fy}" r="12" fill="${col}" stroke="#000" stroke-width="3"/>`);
    if (a.face)
      parts.push(
        `<rect x="${a.face.x0}" y="${a.face.y0}" width="${a.face.x1 - a.face.x0}" height="${a.face.y1 - a.face.y0}" fill="none" stroke="#33aaff" stroke-width="4"/>`,
      );
  }
  for (const p of g.props)
    if (bad.has(String(p.id)))
      parts.push(
        `<rect x="${p.screen.x0}" y="${p.screen.y0}" width="${p.screen.x1 - p.screen.x0}" height="${p.screen.y1 - p.screen.y0}" fill="none" stroke="#ff2244" stroke-width="4" stroke-dasharray="14 8"/>`,
      );
  return `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`;
}

async function tile({ file, rec, label, width, overlay }) {
  const h = Math.round((width * 9) / 16),
    band = 46;
  let img = existsSync(file)
    ? sharp(file).removeAlpha()
    : sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#333' } });
  const svg = overlay && overlaySvg(rec);
  if (svg)
    img = sharp(
      await img
        .composite([{ input: Buffer.from(svg) }])
        .png()
        .toBuffer(),
    );
  const body = await img.resize(width, h).png().toBuffer();
  const codes = rec ? [...new Set(rec.findings.map((f) => f.code))].sort().join(' ') : '';
  const text =
    `<svg width="${width}" height="${band}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#111"/>` +
    `<text x="8" y="19" font-family="Arial" font-size="17" fill="#fff">${esc(label)}</text>` +
    `<text x="8" y="40" font-family="Arial" font-size="15" fill="${codes ? '#ff7788' : '#77dd88'}">${esc(codes || 'không có lỗi đo được')}</text></svg>`;
  return sharp({ create: { width, height: h + band, channels: 3, background: '#000' } })
    .composite([
      { input: Buffer.from(text), top: 0, left: 0 },
      { input: body, top: band, left: 0 },
    ])
    .png()
    .toBuffer();
}

export async function makeBoards({ columns, out, cols = 3, rows = 6, width = 560, title = '' }) {
  // columns: [{ frames:[{file, rec, label}], overlay }] laid side by side per frame (compare) or wrapped (single).
  const cells =
    columns.length === 1
      ? columns[0].frames.map((f) => ({ ...f, overlay: columns[0].overlay }))
      : columns[0].frames.flatMap((_, i) => columns.map((c) => ({ ...c.frames[i], overlay: c.overlay })));
  const perBoard = cols * rows,
    files = [];
  for (let b = 0; b * perBoard < cells.length; b++) {
    const chunk = cells.slice(b * perBoard, (b + 1) * perBoard),
      tiles = await Promise.all(chunk.map((c) => tile({ ...c, width })));
    const th = Math.round((width * 9) / 16) + 46,
      gap = 6,
      head = 40;
    const W = cols * width + (cols + 1) * gap,
      H = head + Math.ceil(chunk.length / cols) * (th + gap) + gap;
    const header = `<svg width="${W}" height="${head}" xmlns="http://www.w3.org/2000/svg"><text x="10" y="28" font-family="Arial" font-size="22" fill="#fff">${esc(title)} — bảng ${b + 1}</text></svg>`;
    const file = `${out}-${b + 1}.jpg`;
    await sharp({ create: { width: W, height: H, channels: 3, background: '#222' } })
      .composite([
        { input: Buffer.from(header), top: 0, left: 0 },
        ...tiles.map((t, i) => ({
          input: t,
          left: gap + (i % cols) * (width + gap),
          top: head + gap + Math.floor(i / cols) * (th + gap),
        })),
      ])
      .jpeg({ quality: 86 })
      .toFile(file);
    files.push(file);
  }
  return files;
}

const recsOf = (file) => new Map(JSON.parse(readFileSync(file, 'utf8')).perFrame.map((r) => [r.frame, r]));
const framesOf = (dir, recs, tag) =>
  [...recs.keys()].map((f) => ({
    file: resolve(dir, `frame-${String(f).padStart(4, '0')}.png`),
    rec: recs.get(f),
    label: `${tag}${recs.get(f).cut} · f${f}`,
  }));
const arg = (n) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const overlay = !process.argv.includes('--plain');
  const cols = Number(arg('cols') ?? 3),
    rows = Number(arg('rows') ?? 6),
    width = Number(arg('width') ?? 560);
  let files;
  if (process.argv.includes('--compare')) {
    const i = process.argv.indexOf('--compare'),
      [before, after] = [process.argv[i + 1], process.argv[i + 2]];
    const r1 = recsOf(arg('audit')),
      r2 = recsOf(arg('audit2'));
    files = await makeBoards({
      columns: [
        { frames: framesOf(before, r1, 'TRƯỚC '), overlay },
        { frames: framesOf(after, r2, 'SAU '), overlay },
      ],
      out: arg('out'),
      cols: 2,
      rows,
      width,
      title: arg('title') ?? 'Trước / sau',
    });
  } else {
    files = await makeBoards({
      columns: [{ frames: framesOf(arg('frames'), recsOf(arg('audit')), ''), overlay }],
      out: arg('out'),
      cols,
      rows,
      width,
      title: arg('title') ?? '',
    });
  }
  console.log(files.join('\n'));
}
