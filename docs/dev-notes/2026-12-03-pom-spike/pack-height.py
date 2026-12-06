"""POM spike (2026-12-03): pack bake-height.ts's raw heights into a copy of the shipped body normal atlas.

    python3 docs/dev-notes/2026-12-03-pom-spike/pack-height.py zombie [--range-mm R]
        [--rgb painted-body-n.png --add-npy painted-height.npy --out .lab-tmp/pom-spike/zombie-rot-body-nh.png]

--rgb / --add-npy / --out (a PAINTED skin, docs/dev-notes/2026-12-01-generated-skins/skin_body.py): take the rgb from
that atlas (same layout), add that height (metres, atlas layout) to the baked detail height, and write the copy there
instead (serve it with ?pom&pomatlas=/.lab-tmp/...). Stats and preview get the output's stem.

reads  public/assets/lab/<character>-body-n.png      (rgb kept byte for byte)
       .lab-tmp/pom-spike/<character>-h.f32 / .json  (bake-height.ts)
writes public/assets/lab/pom-spike/<character>-body-nh.png  (alpha = the carve depth; see bake-height.ts THE ENCODING)
       docs/dev-notes/2026-12-03-pom-spike/<character>-carve.png  (a grey preview: white = flush with the march surface)
       docs/dev-notes/2026-12-03-pom-spike/<character>-height-stats.json

carve c = hMax - h (>= 0), alpha = 255 - round(255 c / cRange); header texel (W - 1, 0) = 'P', 'H', cRange in 0.01 mm.
hMax / hMin are the 0.1 / 99.9 percentiles of the covered texels, so one stray texel cannot set the range.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
name = sys.argv[1]
def opt(k):
    return sys.argv[sys.argv.index(k) + 1] if k in sys.argv else None


range_mm = float(opt('--range-mm')) if opt('--range-mm') else None

meta = json.loads((ROOT / f'.lab-tmp/pom-spike/{name}-h.json').read_text())
W, TH = meta['width'], meta['height']
H = np.fromfile(ROOT / f'.lab-tmp/pom-spike/{name}-h.f32', dtype=np.float32).reshape(TH, W)
img = np.array(Image.open(ROOT / f'public/assets/lab/{name}-body-n.png').convert('RGBA'))
assert img.shape == (TH, W, 4), (img.shape, TH, W)
if opt('--rgb'):
    painted = np.array(Image.open(opt('--rgb')).convert('RGBA'))
    assert painted.shape[1] == W and painted.shape[0] >= TH, painted.shape
    img[1:, :, :3] = painted[1:TH, :, :3]
if opt('--add-npy'):
    extra = np.load(opt('--add-npy')).astype(np.float32)
    assert extra.shape == (TH, W), extra.shape
    H = H + np.nan_to_num(extra)
out_path = Path(opt('--out')) if opt('--out') else ROOT / f'public/assets/lab/pom-spike/{name}-body-nh.png'
stem = out_path.name.replace('-body-nh.png', '')

cov = np.isfinite(H)
cov[0] = False
hs = H[cov]
h_min, h_max = float(np.quantile(hs, 0.001)), float(np.quantile(hs, 0.999))
c_range = range_mm / 1e3 if range_mm else min(0.03, max(5e-4, h_max - h_min))
c = np.where(cov, np.clip(h_max - np.nan_to_num(H), 0.0, c_range), 0.0)
alpha = (255 - np.round(255 * c / c_range)).astype(np.uint8)
out = img.copy()
out[1:, :, 3] = alpha[1:]
q = int(round(c_range * 1e5))
out[0, W - 1] = [80, 72, q >> 8, q & 255]
out_path.parent.mkdir(parents=True, exist_ok=True)
Image.fromarray(out, 'RGBA').save(out_path, optimize=True)

prev = np.where(cov, alpha, 0).astype(np.uint8)
Image.fromarray(prev, 'L').save(Path(__file__).parent / f'{stem}-carve.png', optimize=True)

stats = {
    'character': name, 'atlas': str(out_path.relative_to(ROOT)) if out_path.is_relative_to(ROOT) else str(out_path), 'width': W, 'height': TH,
    'covered': int(cov.sum()),
    'h_mm': {'min': float(hs.min() * 1e3), 'p0.1': h_min * 1e3, 'p50': float(np.median(hs) * 1e3),
             'p99': float(np.quantile(hs, 0.99) * 1e3), 'p99.9': h_max * 1e3, 'max': float(hs.max() * 1e3)},
    'proud_pct': float((hs > 1e-4).mean() * 100), 'sunk_pct': float((hs < -1e-4).mean() * 100),
    'proud_over_2mm_pct': float((hs > 2e-3).mean() * 100),
    'c_range_mm': c_range * 1e3,
}
(Path(__file__).parent / f'{stem}-height-stats.json').write_text(json.dumps(stats, indent=2) + '\n')
print(json.dumps(stats, indent=2))
