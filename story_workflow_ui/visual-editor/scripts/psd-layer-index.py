# Reads PSD layer structure (names only, no pixel decoding) for the archive content index.
# stdin: one JSON object per line {"id": ..., "path": ...}
# stdout: one JSON object per line {"id", "w", "h", "layers", "top": [...], "groups": {group: [child names]}} or {"id", "error"}
import sys, json

sys.stdout.reconfigure(encoding='utf-8')
sys.stdin.reconfigure(encoding='utf-8')
from psd_tools import PSDImage


def describe(path):
    psd = PSDImage.open(path)
    top, groups, count = [], {}, 0
    for layer in psd:
        top.append(layer.name)
        if layer.is_group():
            groups[layer.name] = [c.name for c in layer][:400]
    for _ in psd.descendants():
        count += 1
        if count > 5000:
            break
    return {'w': psd.width, 'h': psd.height, 'layers': count, 'top': top[:200], 'groups': groups}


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
