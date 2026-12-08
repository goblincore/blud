# scripts/blood-sheet-downscale.py
#
# BLOOD SHEET DOWNSCALE (2026-12-08): writes a half-resolution copy of baked blood-sheet atlases (256 px cells ->
# 128 px), so the game can be compared at a quarter of the texture memory (`?sheetres=128`, game-wound-vfx.ts).
# The bake (blood-sheet-bake.py) stays the source of truth: rebake at 256, then rerun this.
#
# Each output texel is one 2x2 block of the input. The channels are DATA (blood-sheet-view.ts):
#   A  coverage        plain mean of the four
#   R, G  normal       mean weighted by coverage, so a rim texel takes the normal of the liquid in it and not the flat
#                      128 of the empty texels beside it (a plain mean would tilt every rim toward flat). Where the
#                      block has no coverage at all, the plain mean (stays 128 = flat, as the bake writes it).
#   B  thickness       weighted the same way
# The cell's pad halves with it (2 -> 1), so the cell grid maps exactly and no frame bleeds into its neighbour.
#
#   python3 scripts/blood-sheet-downscale.py impact impact-b ...      (default: every <burst>-side.json found)
#   ... --src public/assets/lab/blood-sheets --dst public/assets/lab/blood-sheets/128
#   ... --pack-angles 4 --angles-src <dir>   MULTI-ANGLE: the side atlas becomes the plain side view followed by the
#        turned ones from <dir> (<burst>-side-a1..a3, blood-sheet-bake.py --angles 4 --angles-only --out <dir>), each
#        downscaled, stacked top to bottom (angle k is rows k*rows..), and its sidecar gets `angles`. A burst whose
#        turned views are missing from <dir> is written single-angle, with a warning.
import json, os, sys
import numpy as np
from PIL import Image

args = sys.argv[1:]
def opt(name, default):
    if name in args:
        i = args.index(name); v = args[i + 1]; del args[i:i + 2]; return v
    return default
SRC = opt('--src', 'public/assets/lab/blood-sheets')
PACK = int(opt('--pack-angles', '1'))
ANGLES_SRC = opt('--angles-src', None)
DST = opt('--dst', 'public/assets/lab/blood-sheets/128')
bursts = args or sorted(f[:-len('-side.json')] for f in os.listdir(SRC) if f.endswith('-side.json'))
os.makedirs(DST, exist_ok=True)

def half(path, meta, what):
    if meta['cell'] % 2 or meta['pad'] % 2:
        sys.exit(f'{what}: cell {meta["cell"]} / pad {meta["pad"]} do not halve')
    img = Image.open(path)
    if img.mode != 'RGBA':
        sys.exit(f'{what}: expected RGBA, got {img.mode}')
    a = np.asarray(img, dtype=np.float64)
    h, w = a.shape[:2]
    blocks = a.reshape(h // 2, 2, w // 2, 2, 4)
    cov = blocks[..., 3]
    wsum = cov.sum(axis=(1, 3))
    out = np.empty((h // 2, w // 2, 4))
    out[..., 3] = cov.mean(axis=(1, 3))
    for c in range(3):
        plain = blocks[..., c].mean(axis=(1, 3))
        weighted = (blocks[..., c] * cov).sum(axis=(1, 3)) / np.maximum(wsum, 1e-9)
        out[..., c] = np.where(wsum > 0, weighted, plain)
    return np.clip(np.rint(out), 0, 255).astype(np.uint8)

for burst in bursts:
    for view in ('side', 'front'):
        meta = json.load(open(f'{SRC}/{burst}-{view}.json'))
        if view == 'side' and PACK > 1:
            turned = [f'{ANGLES_SRC}/{burst}-side-a{k}' for k in range(1, PACK)] if ANGLES_SRC else []
            if turned and all(os.path.exists(t + '.png') for t in turned):
                parts = [half(f'{SRC}/{burst}-side.png', meta, f'{burst}-side')]
                for k, t in enumerate(turned, 1):
                    tm = json.load(open(t + '.json'))
                    if tm.get('angle') != k or tm.get('angles') != PACK or any(tm[f] != meta[f] for f in ('cols', 'rows', 'cell', 'pad', 'frames', 'fps', 'worldSize', 'anchor')):
                        sys.exit(f'{t}.json does not match {burst}-side.json (angle {k} of {PACK})')
                    parts.append(half(t + '.png', tm, t))
                Image.fromarray(np.concatenate(parts, 0), 'RGBA').save(f'{DST}/{burst}-side.png', optimize=True)
                json.dump({**meta, 'rows': meta['rows'] * PACK, 'angles': PACK, 'cell': meta['cell'] // 2, 'pad': meta['pad'] // 2},
                          open(f'{DST}/{burst}-side.json', 'w'))
                print(f'{burst}-side: {PACK} angles packed')
                continue
            print(f'warning: {burst} has no turned side views in {ANGLES_SRC}; written single-angle')
        Image.fromarray(half(f'{SRC}/{burst}-{view}.png', meta, f'{burst}-{view}'), 'RGBA').save(f'{DST}/{burst}-{view}.png', optimize=True)
        json.dump({**meta, 'cell': meta['cell'] // 2, 'pad': meta['pad'] // 2}, open(f'{DST}/{burst}-{view}.json', 'w'))
        print(f'{burst}-{view}: halved')
