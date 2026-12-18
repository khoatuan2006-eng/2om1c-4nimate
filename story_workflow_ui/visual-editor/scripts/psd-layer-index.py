# Reads PSD layer structure for the archive content index: names, and for top-level layers their canvas coverage.
# Pixels are decoded only for a top-level layer that covers (almost) the whole canvas, downsampled, to tell an opaque
# scene from a full-frame effect drawn on transparency (water breathing) or the plain white Flash stage (背景).
# stdin: one JSON object per line {"id": ..., "path": ...}
# stdout: one JSON object per line {"id", "w", "h", "layers", "top": [...], "groups": {group: [child names]},
#         "layout": [{"name", "kind", "cov", "opq"?, "flat"?}]} or {"id", "error"}
import sys, json

sys.stdout.reconfigure(encoding='utf-8')
sys.stdin.reconfigure(encoding='utf-8')
from psd_tools import PSDImage

FULL = 0.97  # a layer covering this share of the canvas is "full-frame"
MAX_DECODE = 3  # full-frame layers decoded per file


def coverage(layer, w, h):
    x0, y0, x1, y1 = layer.bbox
    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(w, x1), min(h, y1)
    return round(max(0, x1 - x0) * max(0, y1 - y0) / float(w * h or 1), 3)


def pixels(layer, entry):
    """Share of opaque pixels and whether the layer is one flat colour (the Flash export's white 背景 stage)."""
    im = layer.topil()
    if im is None:
        return
    im = im.convert('RGBA').resize((96, 54))
    alpha = im.getchannel('A').histogram()
    entry['opq'] = round(sum(alpha[250:]) / float(sum(alpha) or 1), 3)
    lo_hi = im.convert('RGB').getextrema()
    entry['flat'] = all(hi - lo <= 2 for lo, hi in lo_hi)


def describe(path):
    psd = PSDImage.open(path)
    w, h = psd.width, psd.height
    top, groups, layout, count, decoded = [], {}, [], 0, 0
    for layer in psd:
        top.append(layer.name)
        if layer.is_group():
            groups[layer.name] = [c.name for c in layer][:400]
        if len(layout) < 200:
            entry = {'name': layer.name, 'kind': layer.kind, 'cov': coverage(layer, w, h)}
            if entry['cov'] >= FULL and not layer.is_group() and decoded < MAX_DECODE:
                decoded += 1
                try:
                    pixels(layer, entry)
                except Exception:
                    pass
            layout.append(entry)
    for _ in psd.descendants():
        count += 1
        if count > 5000:
            break
    return {'w': w, 'h': h, 'layers': count, 'top': top[:200], 'groups': groups, 'layout': layout}


if __name__ == '__main__':
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        job = json.loads(line)
        try:
            out = {'id': job['id'], **describe(job['path'])}
        except Exception as e:  # a corrupt or unsupported PSD must not stop the batch
            out = {'id': job['id'], 'error': str(e)[:200]}
        print(json.dumps(out, ensure_ascii=False), flush=True)
