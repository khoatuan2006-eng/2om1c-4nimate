#!/usr/bin/env node
// Calibrate prop anchor points (hand/eye/head/...) on a character pose.
//   node visual-editor/pose-anchor-cli.mjs --asset=鸣人中期 --pose=举起拳头 --grid=out.png [--suggest] → pose PNG with a 50px grid (and suggested crosshairs)
//   node visual-editor/pose-anchor-cli.mjs --asset=鸣人中期 --pose=举起拳头 --set=hand:580,370        → stores [dx, dy] in pose-anchors.json
// Reads the pose through the Studio library API (port 3022 by default); never writes SQLite.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { ANCHOR_POINTS, resetPoseAnchors } from './pose-anchors.mjs';
import { renderAnchorOverlaySvg, suggestAnchorsFromPng } from './assets/pose-anchor-suggest.mjs';

const args = Object.fromEntries(process.argv.slice(2).map(a => { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); return m ? [m[1], m[2] ?? true] : [a, true]; }));
const die = m => { console.error('✗ ' + m); process.exit(1); };
if (!args.asset || !args.pose) die('cần --asset=<tên nhân vật trong kho> --pose=<tên tư thế>');
const base = args.studio ?? 'http://127.0.0.1:3022';
const res = await fetch(`${base}/api/library/search?q=${encodeURIComponent(args.asset)}&limit=200`);
if (!res.ok) die('Studio không trả lời ' + res.status);
const item = (await res.json()).items.find(i => i.asset === args.asset && i.kind === 'poses' && i.name === args.pose);
if (!item) die(`không thấy tư thế "${args.pose}" của "${args.asset}"`);
let png = fileURLToPath(new URL(`./data/media/library-assets/${item.id}.png`, import.meta.url));
// A pose no scene has used yet is not cached on disk: read it from the Studio instead.
if (!existsSync(png)) {
  const image = await fetch(`${base}/api/library/image?id=${item.id}`);
  if (!image.ok) die('Studio không trả ảnh tư thế ' + image.status);
  png = Buffer.from(await image.arrayBuffer());
}
const { width: W, height: H } = await sharp(png).metadata();
let suggestion = null;
if (args.suggest) {
  suggestion = await suggestAnchorsFromPng(png);
  console.log(`Gợi ý điểm neo cho ${args.asset}/${args.pose} (${W}×${H}, bbox [${suggestion.bbox.minX},${suggestion.bbox.minY}..${suggestion.bbox.maxX},${suggestion.bbox.maxY}]):`);
  for (const [pt, info] of Object.entries(suggestion.points)) {
    console.log(`  - ${pt.padEnd(6)} px=(${info.x},${info.y}) norm=[${info.normalized.join(', ')}] → --set=${pt}:${info.x},${info.y}`);
  }
}

if (args.grid) {
  const lines = [];
  for (let x = 0; x <= W; x += 50) lines.push(`<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${x % 100 ? '#9bf' : '#36f'}" stroke-width="1"/><text x="${x + 2}" y="14" font-size="13" fill="#36f">${x}</text>`);
  for (let y = 0; y <= H; y += 50) lines.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${y % 100 ? '#f99' : '#e22'}" stroke-width="1"/><text x="2" y="${y - 2}" font-size="13" fill="#e22">${y}</text>`);
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${lines.join('')}</svg>`);
  const layers = [{ input: png }, { input: svg }];
  if (suggestion) layers.push({ input: Buffer.from(renderAnchorOverlaySvg(W, H, suggestion.points)) });
  await sharp({ create: { width: W, height: H, channels: 4, background: '#ffffff' } }).composite(layers).png().toFile(args.grid);
  console.log(`✓ ${args.grid} (${W}×${H}) — đọc toạ độ pixel rồi chạy --set=<điểm>:x,y`);
}
if (args.set) {
  const m = /^([a-z0-9]+):(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(args.set);
  if (!m || !ANCHOR_POINTS.includes(m[1])) die('--set=<' + ANCHOR_POINTS.join('|') + '>:x,y');
  const file = fileURLToPath(new URL('./pose-anchors.json', import.meta.url));
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const value = [+((+m[2] - W / 2) / H).toFixed(4), +((H - +m[3]) / H).toFixed(4)];
  ((data[args.asset] ??= {})[args.pose] ??= {})[m[1]] = value;
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n'); resetPoseAnchors();
  console.log(`✓ ${args.asset}/${args.pose}.${m[1]} = [${value}]`);
}
