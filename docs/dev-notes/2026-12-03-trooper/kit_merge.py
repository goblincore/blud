# docs/dev-notes/2026-12-03-trooper/kit_merge.py
#
# The body views with the current kit worn (kit_views.py), as skin-views.ts would have drawn them: the nearer of the
# body and the kit per pixel, depth near = bright on the same 0.15..1 ramp, the same plain lit grey (the kit a shade
# darker, so its edges read as separate pieces in the picture SD starts from).
#   <venv python> docs/dev-notes/2026-12-03-trooper/kit_merge.py <views dir> [kit stem] [out stem]
#   -> <views>/<out stem, trooper-kitted>-view{0,1}-{depth,lit}.png
import sys

import numpy as np
from PIL import Image

V = sys.argv[1]
KIT = sys.argv[2] if len(sys.argv) > 2 else 'trooper-kit'
OUTS = sys.argv[3] if len(sys.argv) > 3 else 'trooper-kitted'
L = np.array([-0.35, 0.55, 0.75]); L /= np.linalg.norm(L)
for k in (0, 1):
    b = np.load(f'{V}/trooper-view{k}.npy'); kit = np.load(f'{V}/{KIT}-view{k}.npy')
    bhit = b[..., 3] > 0
    bc = np.where(bhit, b[..., 2] if k == 0 else b[..., 0], -np.inf)
    bn = np.asarray(Image.open(f'{V}/trooper-view{k}-normal.png').convert('RGB')).astype(np.float32) / 255 * 2 - 1
    kc = np.where(np.isfinite(kit[..., 0]), kit[..., 0], -np.inf)
    onkit = kc > bc
    c = np.maximum(bc, kc); hit = np.isfinite(c)
    n = np.where(onkit[..., None], kit[..., 1:], bn)
    lo, hi = c[hit].min(), c[hit].max()
    d = np.where(hit, 0.15 + 0.85 * (c - lo) / max(hi - lo, 1e-6), 0)
    lit = 0.25 + 0.75 * np.clip((n * L).sum(-1), 0, 1)
    lit = np.where(onkit, lit * 0.82, lit)
    lit = np.where(hit, lit, 1.0)
    for name, a in (('depth', d), ('lit', lit)):
        Image.fromarray((np.repeat(a[..., None], 3, -1) * 255 + 0.5).astype(np.uint8)).save(f'{V}/{OUTS}-view{k}-{name}.png')
    print(f'view {k}: {int(onkit.sum())} px of kit in front of the body')
