// Real Drive PSDs (路人 characters) draw every pose on one 900x1200 canvas held by near-invisible corner specks, and
// every 表情 face layer carries a 1-2 px red guide box. Extraction drops both; the catalog keeps the poses aligned.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepareCatalogSelections } from '../assets/catalog-selection.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/extract-one-psd.py', import.meta.url));
const PROBE = String.raw`
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('extract_one_psd', sys.argv[1])
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
from PIL import Image, ImageDraw
W, H = 300, 400
def pose(x0, x1):
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.rectangle((x0, 40, x1, 359), fill=(90, 90, 90, 255))
    for p in [(0, 0), (1, 0), (0, 1), (W - 1, H - 1), (0, H - 1)]: im.putpixel(p, (0, 0, 0, 3))  # registration specks
    return im
out = {}
for name, im in [('stand', pose(100, 199)), ('point', pose(100, 269))]:
    img, bbox, content = mod.place_layer(im, (0, 0), (W, H))
    out[name] = {'bbox': bbox, 'size': list(img.size), 'registered': mod.is_registered(im, (0, 0), (W, H))}
face = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(face)
d.rectangle((60, 50, 239, 209), outline=(248, 0, 18, 220), width=2)   # guide box
d.ellipse((110, 100, 189, 169), fill=(250, 220, 200, 255)); d.ellipse((140, 150, 160, 160), fill=(230, 20, 30, 255))  # face, red mouth
img, bbox, content = mod.place_layer(face, (0, 0), (W, H))
px = img.load()
out['face'] = {'bbox': bbox, 'mouthKept': px[150 - bbox[0], 155 - bbox[1]][3] == 255,
               'guideLeft': sum(1 for y in range(img.height) for x in range(img.width) if px[x, y][0] > 200 and px[x, y][1] < 40 and not (140 - bbox[0] <= x <= 160 - bbox[0] and 150 - bbox[1] <= y <= 160 - bbox[1]))}
edge = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(edge)
d.rectangle((60, 50, 239, 209), fill=(240, 10, 20, 255)); d.rectangle((60, 50, 239, 60), fill=(240, 10, 20, 255))
img, bbox, _ = mod.place_layer(edge, (0, 0), (W, H))
out['redArt'] = {'bbox': bbox}
plain = Image.new('RGBA', (W, H), (0, 0, 0, 0)); plain.paste((90, 90, 90, 255), (100, 40, 200, 360))
out['plainRegistered'] = mod.is_registered(plain, (0, 0), (W, H))
print(json.dumps(out))
`;
const python = () => {
  for (const exe of ['python', 'python3']) if (spawnSync(exe, ['-c', 'import PIL'], { encoding: 'utf8' }).status === 0) return exe;
  return null;
};

test('extraction: corner specks no longer stretch a pose to the canvas; a guide box around a face is cleared, red art is kept', t => {
  const exe = python();
  if (!exe) return t.skip('python with Pillow not available');
  const r = spawnSync(exe, ['-c', PROBE, SCRIPT], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split(/\r?\n/).at(-1));
  assert.deepEqual(out.stand, { bbox: [100, 40, 200, 360], size: [100, 320], registered: true }, 'the figure, not the 300x400 canvas');
  assert.deepEqual(out.point.bbox, [100, 40, 270, 360]);
  assert.deepEqual(out.face.bbox, [110, 100, 190, 170], 'the face, not its guide box');
  assert.equal(out.face.mouthKept, true, 'red inside the face stays');
  assert.equal(out.face.guideLeft, 0, 'no guide line left');
  assert.deepEqual(out.redArt.bbox, [60, 50, 240, 210], 'a filled red shape is art, not a guide frame');
  assert.equal(out.plainRegistered, false, 'an ordinary layer is not flagged');
});

test('catalog: poses of a registered character share one box, so a pose change neither slides nor rescales the figure', async () => {
  const pose = (id, name, bbox, registered = true) => ({ id, name, bbox, width: bbox[2] - bbox[0], height: bbox[3] - bbox[1], ...(registered ? { registered } : {}) });
  const owner = (registered) => ({ id: 'real/green', name: 'green', type: 'characters', canvas: [900, 1200], groups: {
    poses: [pose('a'.repeat(64), '站立', [260, 54, 640, 1176], registered), pose('b'.repeat(64), '手指向前', [260, 54, 805, 1176], registered), pose('c'.repeat(64), '蹲下', [300, 400, 620, 1176], registered)],
    faces: [pose('d'.repeat(64), '通用', [397, 146, 583, 293], false)] } });
  const select = async (o, poseId) => (await prepareCatalogSelections({ k: { catalogId: o.id, itemIds: [poseId, 'd'.repeat(64)] } }, { catalogReader: async () => [o], prepare: async id => ({ src: `library-assets/${id}.png` }) })).k;
  const reg = owner(true);
  const [stand, point, crouch] = await Promise.all(['a', 'b', 'c'].map(c => select(reg, c.repeat(64))));
  for (const s of [stand, point, crouch]) assert.deepEqual([s.width, s.height], [545, 1122], 'one box: tight to the figure, the height of the tallest pose');
  assert.deepEqual([stand.parts[0].left, point.parts[0].left, crouch.parts[0].left, crouch.parts[0].top], [0, 0, 40, 346], 'each pose keeps its place on the canvas');
  const loose = owner(false);
  assert.deepEqual([(await select(loose, 'a'.repeat(64))).width, (await select(loose, 'b'.repeat(64))).width], [380, 545], 'other characters keep the box of what is chosen (unchanged)');
});
