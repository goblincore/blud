"""Score matched checker-compare.mjs captures against the normal renderer (NumPy, Pillow)."""
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image


def load(root, mode, key):
    path = root / f'{mode}-{key}'
    rgba = np.fromfile(path.with_suffix('.bin'), '<f4').reshape(300, 400, 4)
    hit = rgba[:, :, 3] < 1
    if not np.isfinite(rgba).all() or not hit.any():
        raise ValueError(f'invalid pre-upscale image {path}')
    rgb = np.clip(rgba[:, :, :3], 0, 1) ** (1 / 2.2) * 255
    rgb[~hit] = 0
    with Image.open(path.with_suffix('.png')) as img:
        if img.size != (1280, 800):
            raise ValueError(f'unexpected viewport {path}')
        # Fixed final image region inside the pillarboxes, above the HUD and below the panels.
        shot = np.asarray(img.convert('RGB').crop((110, 96, 1170, 668)), dtype=np.float32)
    return rgb, hit, shot


def score(root, mode, scene):
    prev = None
    rows = []
    for i in range(12):
        key = f'{scene}{i}'
        ref, hit, baseline = load(root, 'ship', key)
        rgb, mask, shot = load(root, mode, key)
        residual = shot - baseline
        row = dict(inputMAE=float(np.abs(rgb - ref)[hit | mask].mean()),
                   missing=int(np.count_nonzero(hit & ~mask)),
                   excess=int(np.count_nonzero(mask & ~hit)),
                   finalMAE=float(np.abs(residual).mean()))
        if prev is not None:
            # Difference of consecutive frame changes at the same screen coordinates.
            # Includes spatial errors moving across the screen. This cannot isolate flicker.
            row['deltaMAE'] = float(np.abs(residual - prev).mean())
        rows.append(row)
        prev = residual
    return {key: float(np.mean([r[key] for r in rows if key in r])) for key in rows[-1]}


if __name__ == '__main__':
    directory = Path(sys.argv[1])
    report = json.loads((directory / 'timings.json').read_text())
    if 'actors11' not in report['traces'] or 'ship' not in report['configs']:
        raise ValueError('incomplete comparison')
    results = {name: {clip: score(directory, name, clip) for clip in ('pan', 'actors')}
               for name in report['configs'] if name != 'ship'}
    (directory / 'quality.json').write_text(json.dumps(results, indent=2) + '\n')
    print(json.dumps(results, indent=2))
