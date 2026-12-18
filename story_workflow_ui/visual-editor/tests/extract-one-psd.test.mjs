import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../scripts/extract-one-psd.py', import.meta.url));

// place_layer is pure (PIL only); load the module by path without running main().
const PROBE = String.raw`
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('extract_one_psd', sys.argv[1])
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
from PIL import Image
# A 40x20 layer raster whose top-left is at (100, 60) on a 480x320 canvas; opaque content only at (10..30, 5..15).
im = Image.new('RGBA', (40, 20), (0, 0, 0, 0))
im.paste((255, 0, 0, 255), (10, 5, 30, 15))
out = {}
for keep in (False, True):
    img, bbox, content = mod.place_layer(im, (100, 60), (480, 320), keep)
    out['keep' if keep else 'crop'] = {'size': list(img.size), 'bbox': bbox, 'content': content,
        'pixelAtContent': list(img.getpixel((content[0] - bbox[0], content[1] - bbox[1]))), 'corner': list(img.getpixel((0, 0)))}
out['empty'] = mod.place_layer(Image.new('RGBA', (8, 8), (0, 0, 0, 0)), (0, 0), (480, 320), True)
print(json.dumps(out))
`;

const python = () => {
  for (const exe of ['python', 'python3']) {
    const r = spawnSync(exe, ['-c', 'import PIL, psd_tools'], { encoding: 'utf8', env: { ...process.env, PYTHONPATH: 'D:/Doyin/asset_browser' } });
    if (r.status === 0) return exe;
  }
  return null;
};

test('extract-one-psd --keep-canvas keeps a prop at full canvas size, contentBBox records the visible area', t => {
  const exe = python();
  if (!exe) return t.skip('python with Pillow + psd_tools not available');
  const r = spawnSync(exe, ['-c', PROBE, SCRIPT], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split(/\r?\n/).at(-1));
  assert.deepEqual(out.crop, { size: [20, 10], bbox: [110, 65, 130, 75], content: [110, 65, 130, 75], pixelAtContent: [255, 0, 0, 255], corner: [255, 0, 0, 255] }, 'default stays cropped to alpha (unchanged behaviour)');
  assert.deepEqual(out.keep.size, [480, 320], 'keep-canvas image has the PSD canvas size');
  assert.deepEqual(out.keep.bbox, [0, 0, 480, 320], 'bbox covers the whole canvas, so placement uses the frame');
  assert.deepEqual(out.keep.content, [110, 65, 130, 75], 'content box is still recorded');
  assert.deepEqual(out.keep.pixelAtContent, [255, 0, 0, 255], 'content is painted at its original canvas position');
  assert.equal(out.keep.corner[3], 0, 'padding is transparent');
  assert.equal(out.empty, null, 'empty layers are still reported as empty');
});

test('extract-one-psd exposes --keep-canvas on the CLI and the PSD archive API forwards it', () => {
  const py = readFileSync(SCRIPT, 'utf8');
  assert.match(py, /add_argument\('--keep-canvas', action='store_true'/);
  assert.match(py, /keep_canvas=args\.keep_canvas/);
  const archive = readFileSync(new URL('../../../assets/src/psd-archive.mjs', import.meta.url), 'utf8');
  assert.match(archive, /keepCanvas\s*\?\s*\['--keep-canvas'\]\s*:\s*\[\]/);
  const server = readFileSync(new URL('../../../assets/src/library-server.mjs', import.meta.url), 'utf8');
  assert.match(server, /keepCanvas: keepCanvas === true/);
});

test('extract-one-psd --thumb works with psd_tools alone (no asset_browser/psd_bridge on this machine)', t => {
  const exe = python();
  if (!exe) return t.skip('python with Pillow + psd_tools not available');
  const dir = mkdtempSync(join(tmpdir(), 'psd-thumb-'));
  try {
    const psd = join(dir, 'tiny.psd'), out = join(dir, 'thumb.png');
    const mk = spawnSync(exe, ['-c', "import sys\nfrom PIL import Image\nfrom psd_tools import PSDImage\nPSDImage.frompil(Image.new('RGBA',(320,180),(10,120,200,255))).save(sys.argv[1])", psd], { encoding: 'utf8' });
    assert.equal(mk.status, 0, mk.stderr);
    const r = spawnSync(exe, [SCRIPT, '--thumb', psd, '--out', out, '--max-size=64'], { encoding: 'utf8', env: { ...process.env, ASSET_ROOT: dir } });
    assert.equal(r.status, 0, r.stderr);
    const res = JSON.parse(r.stdout.trim().split(/\r?\n/).at(-1));
    assert.deepEqual([res.ok, res.width, res.height, res.canvas], [true, 64, 36, [320, 180]]);
    assert.ok(existsSync(out));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
