// v5: bố cục trung tâm kiểu thumbnail ăn khách cùng thể loại — 1 nhân vật giữa, hào quang lớn, chữ viền dày trên/dưới.
import {createRequire} from 'node:module';
import fs from 'node:fs';
const req = createRequire('D:/Doyin/story_workflow_ui/package.json');
const sharp = req('sharp');
const R = 'D:/Doyin/story_workflow_ui/preproduction/nhat-thanh/resource-library/imports/assets/';
const I4 = 'D:/Doyin/story_workflow_ui/preproduction/naruto-hac-hoa/ep04/incoming/';
const D = 'D:/Doyin/creative-memory/thumbnails/hac-hoa/';
const W = 1920, H = 1080;
const POSE = process.env.POSE ?? '结印', FACE = process.env.FACE ?? '九尾红眼生气', TAG = process.env.TAG ?? 'v5';
const man = a => JSON.parse(fs.readFileSync(R + a + '/v1/asset.manifest.json', 'utf8'));
async function actor(a, pose, face, scale) {
  const m = man(a), c = m.capabilities, p = c.poses.find(x => x.name === pose), f = c.faces.find(x => x.name === face);
  const img = await sharp({create: {width: m.canvas[0], height: m.canvas[1], channels: 4, background: {r: 0, g: 0, b: 0, alpha: 0}}})
    .composite([{input: p.path, left: p.bbox[0], top: p.bbox[1]}, {input: f.path, left: f.bbox[0], top: f.bbox[1]}]).png().toBuffer();
  return sharp(img).resize(Math.round(m.canvas[0] * scale)).png().toBuffer();
}
async function place(buf, left, top) {
  const md = await sharp(buf).metadata();
  const x0 = Math.max(0, -left), y0 = Math.max(0, -top);
  const w = Math.min(md.width - x0, W - Math.max(0, left)), h = Math.min(md.height - y0, H - Math.max(0, top));
  return {input: await sharp(buf).extract({left: x0, top: y0, width: w, height: h}).png().toBuffer(), left: Math.max(0, left), top: Math.max(0, top)};
}
async function glow(buf, color, blur, opacity, grow = 0) {
  const md = await sharp(buf).metadata();
  let alpha = await sharp(buf).extractChannel(3).toBuffer();
  if (grow) alpha = await sharp(alpha).blur(grow).threshold(8).toBuffer();
  const solid = await sharp({create: {width: md.width, height: md.height, channels: 3, background: color}}).joinChannel(alpha).png().toBuffer();
  const pad = blur * 3;
  return sharp(solid).extend({top: pad, bottom: pad, left: pad, right: pad, background: {r: 0, g: 0, b: 0, alpha: 0}}).blur(blur)
    .composite([{input: Buffer.from([255, 255, 255, Math.round(255 * opacity)]), raw: {width: 1, height: 1, channels: 4}, tile: true, blend: 'dest-in'}]).png().toBuffer();
}
const bg = await sharp(R + 'custom_burning_town_night/v1/source-composite.png').resize(W, H, {fit: 'cover'})
  .modulate({brightness: 0.45, saturation: 1.3}).tint({r: 255, g: 70, b: 40}).blur(4).png().toBuffer();
const fx = Buffer.from(`<svg width="${W}" height="${H}"><defs>
<radialGradient id="a" cx="50%" cy="46%" r="42%"><stop offset="0" stop-color="#ffb347" stop-opacity="0.95"/><stop offset="0.35" stop-color="#ff3b1f" stop-opacity="0.7"/><stop offset="1" stop-color="#ff0000" stop-opacity="0"/></radialGradient>
<radialGradient id="v" cx="50%" cy="45%" r="70%"><stop offset="0.5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.9"/></radialGradient></defs>
<rect width="100%" height="100%" fill="url(#v)"/><ellipse cx="960" cy="470" rx="760" ry="520" fill="url(#a)"/></svg>`);
const kurama = await sharp(I4 + 'kurama-chakra-head.png').resize(1500).png().toBuffer();
const km = await sharp(kurama).metadata();
const naruto = await actor('custom_naruto_black_coat', POSE, FACE, 1.62);
const nm = await sharp(naruto).metadata();
const aura = await glow(naruto, '#ffcc33', 34, 1, 22);
const aura2 = await glow(naruto, '#ff2a1a', 18, 0.95, 6);
const nx = Math.round(W / 2 - nm.width / 2), ny = 160;
const band = await sharp(I4 + 'slashed-headband.png').resize(470).rotate(10, {background: {r: 0, g: 0, b: 0, alpha: 0}}).png().toBuffer();
const layers = [
  {input: fx},
  await place(kurama, Math.round(W / 2 - km.width / 2), -230),
  await place(aura, nx - 120, ny - 120),
  await place(aura2, nx - 54, ny - 54),
  await place(naruto, nx, ny),
  await place(band, 1380, 700),
];
await sharp(bg).composite(layers).png().toFile(D + `art-${TAG}.png`);
console.log('ok', TAG);
