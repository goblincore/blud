# docs/dev-notes/2026-12-03-trooper/growths.py
#
# A LOPSIDED BODY FOR SD TO PAINT ON (2026-12-04). The owner, after rounds 1-5: "they are all a bit too generic. they
# need to be more body horror and asymmetrical even, or less rigid and more gooey and tumorous". Every earlier round
# painted over a clean, symmetric mannequin (or a symmetric kit), and SD keeps what it is given: balanced plates,
# a tidy suit. So this adds growth masses to the trooper's bare front view first: spheres in the view's own 3D frame
# (skin-views.ts: x right, y up, z toward camera), each merged into the depth as the nearer surface, shaded with the
# same light, so SD starts from a body that is ALREADY swollen on one side.
#
#   <venv python> docs/dev-notes/2026-12-03-trooper/growths.py <views dir>
#   -> <views>/trooper-grow<A|B|C>-view0-{depth,lit}.png
import sys

import numpy as np
from PIL import Image

V = sys.argv[1]
MPP, Y0, W, H = 0.00251723, 0.95990217, 512, 768
L = np.array([-0.35, 0.55, 0.75]); L /= np.linalg.norm(L)
# Joints (probe.ts): shoulder.l (0.188, 1.572, 0.086), elbow.l (0.247, 1.267, 0.108), wrist.l (0.267, 0.984, 0.158).
# +x is the body's LEFT, which is the picture's right in the front view.
SETS = {
    # A: a huge mass bursting off the left shoulder and neck, a lump low on the right of the gut, the left forearm swollen.
    'A': [((0.24, 1.60, 0.06), 0.17), ((0.15, 1.72, 0.02), 0.10), ((0.33, 1.48, 0.04), 0.11),
          ((-0.11, 1.16, 0.13), 0.09), ((0.27, 1.10, 0.13), 0.10), ((0.29, 1.00, 0.15), 0.08)],
    # B: the right arm swollen into a club, the left side of the chest erupting in a small cluster.
    'B': [((-0.21, 1.50, 0.09), 0.14), ((-0.25, 1.36, 0.10), 0.15), ((-0.27, 1.20, 0.12), 0.15),
          ((-0.28, 1.04, 0.15), 0.16), ((0.10, 1.42, 0.15), 0.06), ((0.14, 1.36, 0.16), 0.05),
          ((0.07, 1.33, 0.17), 0.045), ((0.16, 1.47, 0.13), 0.05)],
}
# C: cysts clustered down one side (the body's right): many small seeded spheres on torso, hip and thigh.
rng = np.random.default_rng(7)
SETS['C'] = [((-0.06 - 0.12 * rng.random(), 0.55 + 1.05 * rng.random(), 0.10 + 0.06 * rng.random()), 0.035 + 0.05 * rng.random())
             for _ in range(22)]

# v2: the first paint over v1 kept the clean spheres (a pink balloon man). So each mass is broken up into a lumpy
# cluster (secondary lumps seeded on its surface), and the lit picture SD starts from is mottled, flesh-tinted grime
# rather than smooth grey plastic.
def lumpy(blobs, seed):
    r = np.random.default_rng(seed); out = []
    for (c, rad) in blobs:
        out.append((c, rad * 0.92))
        for _ in range(int(3 + rad * 40)):
            v = r.normal(size=3); v[2] = abs(v[2]) * 0.6 + 0.3; v /= np.linalg.norm(v)
            out.append((tuple(np.array(c) + v * rad * (0.65 + 0.25 * r.random())), rad * (0.25 + 0.30 * r.random())))
    return out


SETS = {k: (lumpy(v, i) if k != 'C' else v) for i, (k, v) in enumerate(SETS.items())}


def mottle(seed):
    """A smooth random field ~1 (0.55..1.15): blurred noise at two scales."""
    from PIL import ImageFilter
    r = np.random.default_rng(seed); f = np.zeros((H, W), np.float32)
    for sc, amp in ((24, 0.30), (6, 0.15)):
        n = Image.fromarray((r.random((H // sc + 2, W // sc + 2)) * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC)
        f += (np.asarray(n.filter(ImageFilter.GaussianBlur(2)), np.float32) / 255 - 0.5) * 2 * amp
    return 0.85 + f


b = np.load(f'{V}/trooper-view0.npy')
bhit = b[..., 3] > 0
bz = np.where(bhit, b[..., 2], -np.inf)
bn = np.asarray(Image.open(f'{V}/trooper-view0-normal.png').convert('RGB')).astype(np.float32) / 255 * 2 - 1
xs = (np.arange(W) + 0.5 - W / 2) * MPP
ys = (H / 2 - np.arange(H) - 0.5) * MPP + Y0
X, Y = np.meshgrid(xs, ys)
for name, blobs in SETS.items():
    z = bz.copy(); n = bn.copy()
    for (cx, cy, cz), r in blobs:
        d2 = r * r - (X - cx) ** 2 - (Y - cy) ** 2
        inside = d2 > 0
        sz = np.where(inside, cz + np.sqrt(np.maximum(d2, 0)), -np.inf)
        near = sz > z
        z = np.where(near, sz, z)
        nn = np.stack([(X - cx) / r, (Y - cy) / r, (sz - cz) / r], -1)
        n = np.where(near[..., None], nn, n)
    hit = np.isfinite(z)
    lo, hi = z[hit].min(), z[hit].max()
    depth = np.where(hit, 0.15 + 0.85 * (z - lo) / (hi - lo), 0)
    shade = 0.25 + 0.75 * np.clip((n * L).sum(-1), 0, 1)
    tint = np.array([0.62, 0.52, 0.50])                     # grey-pink dead flesh
    lit = np.where(hit[..., None], (shade * mottle(len(name) * 11 + ord(name)))[..., None] * tint, 1.0)
    Image.fromarray((np.repeat(depth[..., None], 3, -1) * 255 + 0.5).astype(np.uint8)).save(f'{V}/trooper-grow{name}-view0-depth.png')
    Image.fromarray((np.clip(lit, 0, 1) * 255 + 0.5).astype(np.uint8)).save(f'{V}/trooper-grow{name}-view0-lit.png')
    print(f'grow{name}: {len(blobs)} masses')
