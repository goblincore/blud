"""Compare post-T16 character layers and display captures from checker-replay.mjs."""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image


def layer(root, mode, frame):
    a = np.fromfile(root / f'{mode}-{frame}.bin', '<f4').reshape(600, 800, 4)
    if not np.isfinite(a).all():
        raise ValueError(f'nonfinite layer {mode} {frame}')
    hit = a[:, :, 3] < 1
    rgb = np.clip(a[:, :, :3], 0, 1) ** (1 / 2.2) * 255
    rgb[~hit] = 0
    return rgb, hit


def capture(root, mode, frame):
    with Image.open(root / f'{mode}-{frame}.png') as img:
        if img.size != (800, 600):
            raise ValueError('expected an 800 x 600 demo viewport')
        # Exclude the tuning panels and the model label, which differs across runs.
        return np.asarray(img.convert('RGB').crop((0, 90, 800, 480)), dtype=np.float32)


def interior_contrast(inputs):
    # Compare two-pixel changes only where every mode sees a solid 5x5 interior.
    common = np.logical_and.reduce([hit for _, hit in inputs.values()])
    y, x = np.where(np.lib.stride_tricks.sliding_window_view(common, (5, 5)).all((-2, -1)))
    y, x = y + 2, x + 2

    def luma(rgb):
        return 0.2126 * rgb[:, 0] + 0.7152 * rgb[:, 1] + 0.0722 * rgb[:, 2]

    def changes(rgb):
        return np.concatenate((luma(rgb[y, x+1]) - luma(rgb[y, x-1]),
                               luma(rgb[y+1, x]) - luma(rgb[y-1, x])))

    ref = changes(inputs['ship'][0])
    strong = np.abs(ref) >= 24
    kept = {}
    for mode, (rgb, _) in inputs.items():
        if mode != 'ship':
            retained = changes(rgb)[strong] * np.sign(ref[strong]) >= 0.5 * np.abs(ref[strong])
            kept[mode] = int(retained.sum())
    return int(strong.sum()), kept


def compare(root):
    data = json.loads((root / 'replay.json').read_text())
    modes = list(data['modes'])
    if ('ship' not in modes or len(modes) < 2 or
            len({v['hash'] for v in data['modes'].values()}) != 1):
        raise ValueError('need matched simulation traces')
    rows = {mode: [] for mode in modes if mode != 'ship'}
    previous = {}
    for f in data['frames']:
        if f in data['starts']:
            previous.clear()
        inputs = {mode: layer(root, mode, f) for mode in modes}
        pairs, kept = interior_contrast(inputs)
        baseline = capture(root, 'ship', f)
        ref, mask = inputs['ship']
        # Same scoring region for every model. Include new excess edges and missing pixels.
        union = np.logical_or.reduce([hit for _, hit in inputs.values()])
        # Approximate display-space actor region. Keep the same mask across all modes,
        # including 16px of extra tiles for the lens and other post effects.
        tiles = np.pad(union, ((0, 8), (0, 0))).reshape(38, 16, 50, 16).any((1, 3))
        padded = np.lib.stride_tricks.sliding_window_view(np.pad(tiles, 1), (3, 3)).any((2, 3))
        band = padded.repeat(16, 0).repeat(16, 1)[90:480]
        for mode in rows:
            rgb, hit = inputs[mode]
            diff = rgb - ref
            screen = np.abs(capture(root, mode, f) - baseline)
            d = dict(frame=f, strongPairs=pairs, retained=kept[mode], pixels=int(union.sum()), missing=int((mask & ~hit).sum()),
                     excess=int((hit & ~mask).sum()),
                     displayMAE=float(screen.mean()))
            if band.any():
                d['nearMAE'] = float(screen[band].mean())
            if not band.all():
                d['outsideMAE'] = float(screen[~band].mean())
            if union.any():
                d['layerMAE'] = float(np.abs(diff[union]).mean())
            if mode in previous:
                last, prev_mask = previous[mode]
                both = union | prev_mask
                if both.any():
                    d['deltaMAE'] = float(np.abs((diff - last)[both]).mean())
            previous[mode] = diff, union
            rows[mode].append(d)
    summary = {mode: {k: float(np.mean([r[k] for r in samples if k in r]))
                      for k in ('layerMAE', 'displayMAE', 'nearMAE', 'outsideMAE', 'deltaMAE', 'missing', 'excess')}
               for mode, samples in rows.items()}
    for mode, samples in rows.items():
        pairs = sum(r['strongPairs'] for r in samples)
        if pairs:
            summary[mode]['contrastKeptPct'] = 100 * sum(r['retained'] for r in samples) / pairs
    (root / 'scores.json').write_text(json.dumps(dict(summary=summary, frames=rows), indent=2)+'\n')
    print(json.dumps(summary, indent=2))


if __name__ == '__main__':
    compare(Path(sys.argv[1]))
