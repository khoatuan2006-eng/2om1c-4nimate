// Xuất từng lớp riêng của thumbnail v5 để dựng trong Canva (mỗi lớp di chuyển/sửa được).
import {createRequire} from 'node:module';
import fs from 'node:fs';
const sharp = createRequire('D:/Doyin/story_workflow_ui/package.json')('sharp');
const R = 'D:/Doyin/story_workflow_ui/preproduction/nhat-thanh/resource-library/imports/assets/';
const I4 = 'D:/Doyin/story_workflow_ui/preproduction/naruto-hac-hoa/ep04/incoming/';
const O = 'D:/Doyin/creative-memory/thumbnails/hac-hoa/layers/'; fs.mkdirSync(O, {recursive: true});
const W = 1920, H = 1080;
const man = a => JSON.parse(fs.readFileSync(R + a + '/v1/asset.manifest.json', 'utf8'));
async function actor(a, pose, face, scale) {
  const m = man(a), c = m.capabilities, p = c.poses.find(x => x.name === pose), f = c.faces.find(x => x.name === face);
  const img = await sharp({create: {width: m.canvas[0], height: m.canvas[1], channels: 4, background: {r: 0, g: 0, b: 0, alpha: 0}}})
    .composite([{input: p.path, left: p.bbox[0], top: p.bbox[1]}, {input: f.path, left: f.bbox[0], top: f.bbox[1]}]).png().toBuffer();
  return sharp(img).resize(Math.round(m.canvas[0] * scale)).png().toBuffer();
}
async function glow(buf, color, blur, opacity, grow) {
  const md = await sharp(buf).metadata();
  let alpha = await sharp(buf).extractChannel(3).toBuffer();
  alpha = await sharp(alpha).blur(grow).threshold(8).toBuffer();
  const solid = await sharp({create: {width: md.width, height: md.height, channels: 3, background: color}}).joinChannel(alpha).png().toBuffer();
  const pad = blur * 3;
  return sharp(solid).extend({top: pad, bottom: pad, left: pad, right: pad, background: {r: 0, g: 0, b: 0, alpha: 0}}).blur(blur)
    .composite([{input: Buffer.from([255, 255, 255, Math.round(255 * opacity)]), raw: {width: 1, height: 1, channels: 4}, tile: true, blend: 'dest-in'}]).png().toBuffer();
}
const pos = {};
// 1. nền
const fx = Buffer.from(`<svg width="${W}" height="${H}"><defs>
<radialGradient id="a" cx="50%" cy="46%" r="42%"><stop offset="0" stop-color="#ffb347" stop-opacity="0.95"/><stop offset="0.35" stop-color="#ff3b1f" stop-opacity="0.7"/><stop offset="1" stop-color="#ff0000" stop-opacity="0"/></radialGradient>
<radialGradient id="v" cx="50%" cy="45%" r="70%"><stop offset="0.5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.9"/></radialGradient></defs>
<rect width="100%" height="100%" fill="url(#v)"/><ellipse cx="960" cy="470" rx="760" ry="520" fill="url(#a)"/></svg>`);
await sharp(R + 'custom_burning_town_night/v1/source-composite.png').resize(W, H, {fit: 'cover'})
  .modulate({brightness: 0.45, saturation: 1.3}).tint({r: 255, g: 70, b: 40}).blur(4).composite([{input: fx}]).jpeg({quality: 92}).toFile(O + '1-nen.jpg');
pos.nen = [0, 0, W, H];
// 2. Cửu Vĩ
const k = await sharp(I4 + 'kurama-chakra-head.png').resize(1500).png().toBuffer(); const km = await sharp(k).metadata();
await sharp(k).toFile(O + '2-cuu-vi.png'); pos.cuuvi = [Math.round(W / 2 - km.width / 2), -230, km.width, km.height];
// 3. Naruto + hào quang (một lớp)
const n = await actor('custom_naruto_black_coat', '结印', '九尾红眼张嘴', 1.62); const nm = await sharp(n).metadata();
const a1 = await glow(n, '#ffcc33', 34, 1, 22), a2 = await glow(n, '#ff2a1a', 18, 0.95, 6);
const p1 = 34 * 3, p2 = 18 * 3;
await sharp({create: {width: nm.width + 2 * p1, height: nm.height + 2 * p1, channels: 4, background: {r: 0, g: 0, b: 0, alpha: 0}}})
  .composite([{input: a1, left: 0, top: 0}, {input: a2, left: p1 - p2, top: p1 - p2}, {input: n, left: p1, top: p1}]).png().toFile(O + '3-naruto.png');
pos.naruto = [Math.round(W / 2 - nm.width / 2) - p1, 160 - p1, nm.width + 2 * p1, nm.height + 2 * p1];
// 4. băng trán
const b = await sharp(I4 + 'slashed-headband.png').resize(470).rotate(10, {background: {r: 0, g: 0, b: 0, alpha: 0}}).png().toBuffer(); const bm = await sharp(b).metadata();
await sharp(b).toFile(O + '4-bang-tran.png'); pos.bangtran = [1380, 700, bm.width, bm.height];
// đổi sang khung Canva 1280x720
const s = 1280 / W; for (const k2 in pos) pos[k2] = pos[k2].map(v => Math.round(v * s * 10) / 10);
fs.writeFileSync(O + 'positions-1280.json', JSON.stringify(pos, null, 1)); console.log(pos);
