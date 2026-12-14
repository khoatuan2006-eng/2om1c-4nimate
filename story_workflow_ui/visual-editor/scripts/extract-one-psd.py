"""On-demand single-PSD thumbnail preview and lazy extraction into Studio imports/.
Reuses asset_browser/psd_bridge.py (ASSET_ROOT, <workspace>/asset_browser or D:/Doyin/asset_browser) for --extract so layout and bboxes stay
consistent with the asset browser; --thumb only needs psd_tools + Pillow.

Usage:
  python extract-one-psd.py --thumb <psd_path> --out <thumb.png> [--max-size=640]
  python extract-one-psd.py --extract <psd_path> --out-root <imports_root> --id <asset_id> --type <characters|backgrounds|props|effects> --label <name> [--keep-canvas]

--keep-canvas keeps every exported layer at full PSD canvas size (transparent padding, bbox = whole canvas) instead of
cropping it to its alpha bbox. Use it for props drawn relative to their frame (e.g. a necklace laid out on a 480x320
canvas to hang from a pose anchor): the scene compiler places a prop by its image box, so a cropped prop comes out
off-centre and scaled up when `height`/`attach` assume the frame. The visible content box is kept as `contentBBox`.
"""
from pathlib import Path
import os, sys, json, hashlib, argparse

from PIL import Image

# psd_bridge lives in the (gitignored) asset_browser workspace folder. Import it lazily so --thumb and the pure helpers
# still work on a machine without it (a cloud checkout); --extract needs it and says so.
_BRIDGE_DIRS = [os.environ.get('ASSET_ROOT', ''), str(Path(__file__).resolve().parents[3] / 'asset_browser'), 'D:/Doyin/asset_browser']
_bridge = None


def load_bridge():
    global _bridge
    if _bridge is None:
        for d in _BRIDGE_DIRS:
            if d and d not in sys.path:
                sys.path.insert(0, d)
        try:
            import psd_bridge
        except ModuleNotFoundError as e:
            raise SystemExit('psd_bridge.py not found (looked in ASSET_ROOT, <workspace>/asset_browser, D:/Doyin/asset_browser): ' + str(e))
        _bridge = psd_bridge
    return _bridge


def open_psd(psd_path: Path):
    try:
        return load_bridge().PSDImage.open(psd_path)
    except SystemExit:
        from psd_tools import PSDImage
        return PSDImage.open(psd_path)


def atomic_json(path: Path, value):
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
    tmp.replace(path)


def make_thumb(psd_path: Path, out_path: Path, max_size: int = 640):
    psd = open_psd(psd_path)
    im = psd.composite()
    if im is None:
        raise RuntimeError('PSD has no composite image')
    im = im.convert('RGBA')
    im.thumbnail((max_size, max_size), Image.LANCZOS)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_suffix('.tmp.png')
    im.save(tmp, format='PNG', optimize=True)
    tmp.replace(out_path)
    print(json.dumps({'ok': True, 'width': im.width, 'height': im.height, 'canvas': [psd.width, psd.height], 'out': str(out_path)}, ensure_ascii=False))


FAINT_ALPHA = 3          # alpha <= 3 of 255 (about 1%) cannot be seen; stray specks of it used to stretch a crop
GUIDE_MAX_PX = 3         # a guide frame is a 1-3 px line
GUIDE_COVER = 0.9        # ... running along at least 90% of each side


def _guide_color(px):
    """A saturated drawing-guide colour (the red/blue boxes artists leave around a face), or None."""
    r, g, b, a = px
    return (r // 24, g // 24, b // 24) if a > 0 and max(r, g, b) - min(r, g, b) >= 150 else None


def strip_guide_frame(im):
    """Clear a one-colour rectangle drawn along all four edges of a cropped layer (a layout guide baked into the art,
    e.g. the 1-2 px red box around every 表情 face layer). Only a closed frame of one saturated colour counts, so red
    art that merely touches an edge is kept. Returns the number of frame lines cleared."""
    w, h = im.size
    if w < 32 or h < 32:
        return 0
    px = im.load()
    def line(side, k):
        pts = [(x, k) for x in range(w)] if side == 'top' else [(x, h - 1 - k) for x in range(w)] if side == 'bottom' \
            else [(k, y) for y in range(h)] if side == 'left' else [(w - 1 - k, y) for y in range(h)]
        cols = [_guide_color(px[p]) for p in pts]
        best = max(set(cols) - {None}, key=cols.count, default=None)
        return pts, best if best is not None and cols.count(best) >= GUIDE_COVER * len(pts) else None
    first = {side: line(side, 0)[1] for side in ('top', 'bottom', 'left', 'right')}
    colors = set(first.values())
    if None in colors or len(colors) != 1:
        return 0
    color = colors.pop()
    depth = {}
    for side in ('top', 'bottom', 'left', 'right'):
        k = 0
        while k <= GUIDE_MAX_PX and line(side, k)[1] == color:
            k += 1
        if k > GUIDE_MAX_PX:
            return 0  # thicker than a guide line: a filled shape of that colour is art
        depth[side] = k
    cleared = 0
    for side, k_max in depth.items():
        for k in range(k_max):
            for p in line(side, k)[0]:
                if _guide_color(px[p]) == color:
                    px[p] = (0, 0, 0, 0)
            cleared += 1
    return cleared


def visible_bbox(im):
    """Alpha bbox of what can be seen: faint specks (alpha <= FAINT_ALPHA) do not stretch it to the whole canvas."""
    return im.getchannel('A').point(lambda a: 255 if a > FAINT_ALPHA else 0).getbbox()


def is_registered(im, origin, canvas):
    """True when only faint registration specks stretch the layer to the whole PSD canvas (the artist's corner dots that
    keep every pose of a character in one frame). The crop then drops them, and the catalog keeps the poses aligned."""
    raw = im.getchannel('A').getbbox()
    if not raw:
        return False
    full = [origin[0] + raw[0], origin[1] + raw[1], origin[0] + raw[2], origin[1] + raw[3]] == [0, 0, int(canvas[0]), int(canvas[1])]
    return full and visible_bbox(im) != raw


def place_layer(im, origin, canvas, keep_canvas=False):
    """Crop a rasterized layer to its visible alpha, or with keep_canvas pad it back onto the full PSD canvas.

    A guide frame baked into the layer is cleared first, and invisible specks are ignored, so a pose's box is the
    figure (not the PSD canvas) and a face's box is the face (not its guide). Positions on the canvas are kept.
    im: RGBA image whose top-left sits at `origin` on the canvas. Returns (image, bbox, content_bbox) or None if empty.
    """
    im = im.convert('RGBA') if im.mode != 'RGBA' else im.copy()
    alpha = visible_bbox(im)
    if alpha:
        inner = im.crop(alpha)
        if strip_guide_frame(inner):
            im.paste(inner, alpha[:2])
            alpha = visible_bbox(im)
    if not alpha:
        return None
    content = [origin[0] + alpha[0], origin[1] + alpha[1], origin[0] + alpha[2], origin[1] + alpha[3]]
    if not keep_canvas:
        return im.crop(alpha), content, content
    full = Image.new('RGBA', (int(canvas[0]), int(canvas[1])), (0, 0, 0, 0))
    full.paste(im, (int(origin[0]), int(origin[1])), im)
    return full, [0, 0, int(canvas[0]), int(canvas[1])], content


def extract_one(psd_path: Path, out_root: Path, asset_id: str, asset_type: str, label: str, keep_canvas: bool = False):
    if asset_type not in ('characters', 'backgrounds', 'props', 'effects'):
        raise ValueError('Invalid asset type: ' + asset_type)
    bridge = load_bridge()
    rel_dir = Path('assets') / asset_id / 'v1'
    folder = out_root / rel_dir
    folder.mkdir(parents=True, exist_ok=True)

    psd = bridge.PSDImage.open(psd_path)
    canvas = [psd.width, psd.height]
    fp = bridge.file_fingerprint(psd_path)
    tree = [bridge.inspect_node(l, str(i)) for i, l in enumerate(psd)]
    errors, empty, records = [], [], {}
    choices = {'poses': [], 'faces': [], 'props': []}

    def export_layer(layer, lid, kind):
        if lid in records:
            return records[lid]
        try:
            bridge.enable_layer_chain(layer)
            im = bridge.rasterize_layer(layer)
            if im is None:
                raise ValueError('No raster data')
            original = list(layer.bbox)
            origin = (0, 0) if list(im.size) == canvas else original[:2]
            registered = is_registered(im, origin, canvas)
            placed = place_layer(im, origin, canvas, keep_canvas)
            if not placed:
                empty.append({'id': lid, 'name': layer.name})
                return None
            im, bbox, content = placed
            dest = folder / kind / (lid.replace('/', '__') + '_' + bridge.safe_name(layer.name) + '.png')
            dest.parent.mkdir(parents=True, exist_ok=True)
            im.save(dest)
            rec = {
                'id': lid,
                'sourceLayerId': lid,
                'name': layer.name,
                'bbox': bbox,
                'originalBBox': original,
                **({'registered': True} if registered else {}),
                **({'contentBBox': content, 'keepCanvas': True} if keep_canvas else {}),
                'width': im.width,
                'height': im.height,
                'path': str(dest),
                'relativePath': dest.relative_to(out_root).as_posix(),
                'sha256': hashlib.sha256(dest.read_bytes()).hexdigest(),
            }
            records[lid] = rec
            return rec
        except Exception as e:
            errors.append({'id': lid, 'name': getattr(layer, 'name', ''), 'error': str(e)})
            return None

    # Save source composite before toggling individual layers
    comp_path = folder / 'source-composite.png'
    try:
        comp = psd.composite().convert('RGBA')
        comp.save(comp_path)
    except Exception as e:
        errors.append({'id': 'composite', 'error': str(e)})

    for role in ['pose', 'face', 'prop']:
        for lid, layer in bridge.role_children(psd, role):
            bridge.select_role_child(psd, role, lid)
            rec = export_layer(layer, lid, role + 's')
            if rec:
                choices[role + 's'].append(rec)

    leaves = []
    for node in bridge.tree_nodes(tree):
        if node.get('children'):
            continue
        layer = bridge.layer_at(psd, node['id'])
        rec = export_layer(layer, node['id'], 'layers')
        if rec:
            leaves.append({**rec, 'role': node['role']})

    if asset_type in ('props', 'effects') and not choices['props']:
        choices['props'] = [r for r in leaves if r['role'] != 'background']
    if asset_type == 'backgrounds' and comp_path.exists():
        im = Image.open(comp_path)
        leaves.insert(0, {
            'id': 'composite',
            'sourceLayerId': 'composite',
            'name': 'Nền ghép gốc',
            'bbox': [0, 0, *canvas],
            'width': im.width,
            'height': im.height,
            'path': str(comp_path),
            'relativePath': comp_path.relative_to(out_root).as_posix(),
            'sha256': hashlib.sha256(comp_path.read_bytes()).hexdigest(),
            'role': 'background',
            'composite': True,
        })

    manifest = {
        'schemaVersion': 1,
        'assetId': asset_id,
        'displayName': label,
        'assetType': {'characters': 'character', 'backgrounds': 'background', 'props': 'prop', 'effects': 'effect'}[asset_type],
        'status': 'extracted' if not errors else 'extracted-with-errors',
        'source': {'path': str(psd_path), **fp},
        'canvas': canvas,
        **({'keepCanvas': True} if keep_canvas else {}),
        'capabilities': {**choices, 'layers': leaves},
        'layerTree': tree,
        'emptyLayers': empty,
        'errors': errors,
    }
    atomic_json(folder / 'asset.manifest.json', manifest)

    # Update imports/editor-index.json atomically (idempotent upsert)
    index_path = out_root / 'editor-index.json'
    entries = []
    if index_path.exists():
        try:
            entries = json.loads(index_path.read_text(encoding='utf-8'))
        except Exception:
            entries = []
    rel_posix = rel_dir.as_posix()
    entries = [e for e in entries if e.get('assetId') != asset_id]
    entries.append({'assetId': asset_id, 'relativePath': rel_posix, 'type': asset_type})
    atomic_json(index_path, entries)

    print(json.dumps({
        'ok': True,
        'assetId': asset_id,
        'catalogId': 'import/' + asset_id,
        'displayName': label,
        'type': asset_type,
        'relativePath': rel_posix,
        'poses': len(choices['poses']),
        'faces': len(choices['faces']),
        'props': len(choices['props']),
        'layers': len(leaves),
        'errors': len(errors),
    }, ensure_ascii=False))


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--thumb', type=str)
    p.add_argument('--extract', type=str)
    p.add_argument('--out', type=str)
    p.add_argument('--out-root', type=str)
    p.add_argument('--id', type=str)
    p.add_argument('--type', type=str, default='characters')
    p.add_argument('--label', type=str)
    p.add_argument('--max-size', type=int, default=640)
    p.add_argument('--keep-canvas', action='store_true', help='keep layers at full PSD canvas size (props aligned to their frame)')
    args = p.parse_args()

    if args.thumb:
        if not args.out:
            raise SystemExit('--out required for --thumb')
        make_thumb(Path(args.thumb), Path(args.out), args.max_size)
    elif args.extract:
        if not args.out_root or not args.id:
            raise SystemExit('--out-root and --id required for --extract')
        psd = Path(args.extract)
        extract_one(psd, Path(args.out_root), args.id, args.type, args.label or psd.stem, keep_canvas=args.keep_canvas)
    else:
        raise SystemExit('Specify --thumb or --extract')


if __name__ == '__main__':
    main()
