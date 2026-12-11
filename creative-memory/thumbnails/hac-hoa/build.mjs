// Thumbnail "Naruto Hắc Hóa" — ghép bằng tài nguyên có sẵn trong kho (không vẽ AI). Chữ thêm trên Canva.
import {createRequire} from 'node:module';
const sharp = createRequire('D:/Doyin/story_workflow_ui/package.json')('sharp');
const R = 'D:/Doyin/story_workflow_ui/preproduction/nhat-thanh/resource-library/imports/assets/';
const I4 = 'D:/Doyin/story_workflow_ui/preproduction/naruto-hac-hoa/ep04/incoming/';
const OUT = process.argv[2] || 'D:/Doyin/creative-memory/thumbnails/hac-hoa/art.png';
const W = 1920, H = 1080;
const man = a => import('node:fs').then(fs => JSON.parse(fs.readFileSync(R + a + '/v1/asset.manifest.json', 'utf8')));
async function actor(a, pose, face, scale, flip = false) {
  const m = await man(a), c = m.capabilities;
  const p = c.poses.find(x => x.name === pose), f = c.faces.find(x => x.name === face);
  if (!p || !f) throw Error(a + ' thiếu ' + pose + '/' + face);
  let img = await sharp({create: {width: m.canvas[0], height: m.canvas[1], channels: 4, background: {r: 0, g: 0, b: 0, alpha: 0}}})
    .composite([{input: p.path, left: p.bbox[0], top: p.bbox[1]}, {input: f.path, left: f.bbox[0], top: f.bbox[1]}]).png().toBuffer();
  if (flip) img = await sharp(img).flop().png().toBuffer();
  return sharp(img).resize(Math.round(m.canvas[0] * scale)).png().toBuffer();
}
// cắt phần ảnh nằm ngoài khung để composite không lỗi
async function place(buf, left, top) {
  const md = await sharp(buf).metadata();
  const x0 = Math.max(0, -left), y0 = Math.max(0, -top);
  const w = Math.min(md.width - x0, W - Math.max(0, left)), h = Math.min(md.height - y0, H - Math.max(0, top));
  return {input: await sharp(buf).extract({left: x0, top: y0, width: w, height: h}).png().toBuffer(), left: Math.max(0, left), top: Math.max(0, top)};
}
async function glow(buf, color, blur, opacity) {
  const md = await sharp(buf).metadata();
  const alpha = await sharp(buf).extractChannel(3).toBuffer();
  const solid = await sharp({create: {width: md.width, height: md.height, channels: 3, background: color}}).joinChannel(alpha).png().toBuffer();
  const pad = blur * 3;
  return sharp(solid).extend({top: pad, bottom: pad, left: pad, right: pad, background: {r: 0, g: 0, b: 0, alpha: 0}}).blur(blur)
    .composite([{input: Buffer.from([255, 255, 255, Math.round(255 * opacity)]), raw: {width: 1, height: 1, channels: 4}, tile: true, blend: 'dest-in'}]).png().toBuffer();
}
const bg = await sharp(R + 'custom_burning_town_night/v1/source-composite.png').resize(W, H, {fit: 'cover'})
  .modulate({brightness: 0.55, saturation: 1.25}).tint({r: 255, g: 90, b: 60}).blur(3).png().toBuffer();
// vignette tối hai bên + đáy
const vig = Buffer.from(`<svg width="${W}" height="${H}"><defs>
<radialGradient id="g" cx="62%" cy="40%" r="75%"><stop offset="45%" stop-color="#000" stop-opacity="0"/><stop offset="100%" stop-color="#000" stop-opacity="0.85"/></radialGradient>
<linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0.6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#100000" stop-opacity="0.9"/></linearGradient></defs>
<rect width="100%" height="100%" fill="url(#g)"/><rect width="100%" height="100%" fill="url(#b)"/></svg>`);
const kurama = await sharp(I4 + 'kurama-chakra-head.png').resize(1250).png().toBuffer();
const kuramaSoft = await sharp(kurama).composite([{input: Buffer.from([255, 255, 255, 200]), raw: {width: 1, height: 1, channels: 4}, tile: true, blend: 'dest-in'}]).png().toBuffer();
const naruto = await actor('custom_naruto_black_coat', '双手抱胸', process.env.FACE ?? '九尾红眼张嘴', 2.15, true);
const nGlow = await glow(naruto, '#ff2a1a', 28, 0.9);
const hinata = await actor('psd_36339d3fec17e48107e3', '祈祷', '可怜哭泣', 1.18);
const hGlow = await glow(hinata, '#7cc4ff', 14, 0.55);
const band = await sharp(I4 + 'slashed-headband.png').resize(560).rotate(-14, {background: {r: 0, g: 0, b: 0, alpha: 0}}).png().toBuffer();
const nx = +(process.env.NX ?? 420), ny = -30, hx = -190, hy = 330;
const layers = [
  {input: vig},
  await place(kuramaSoft, 620, -150),
  await place(nGlow, nx - 84, ny - 84),
  await place(naruto, nx, ny),
  await place(hGlow, hx - 42, hy - 42),
  await place(hinata, hx, hy),
  await place(band, 470, 760),
];
await sharp(bg).composite(layers).png().toFile(OUT);
await sharp(OUT).resize(640).jpeg({quality: 85}).toFile(OUT.replace(/\.png$/, '-small.jpg'));
console.log('ok', OUT);
