# docs/dev-notes/2026-12-03-trooper/concept_face.py
#
# A CONCEPT PAINTING'S FACE, WORN (2026-12-05). The owner, on the grotesque's freshly painted face: "i like the faces in
# the concept art better, they are more grotesque". The concepts (ideas.py horror rounds, w1-graft-0 and w1-scrap-0)
# are SD 1.5 + depth ControlNet paintings over the FRONT VIEW of warp.py's club-arm body, whose head is the
# grotesque's own (the same skeleton, the same face block bar the brow). So no new painting is needed: each texel of
# the face sheet (skin-views.ts `head`: the head point that texel is worn at) looks the concept up at the pixel the
# front view put that point on. The pixel <-> world mapping is FITTED from the front view's own per-pixel points (its
# .npy), not assumed. Then the sheet is a pasted-on face (`decal 1`), limited to the head and never the painting's
# white background, as face_decal.py does.
#
#   <venv python> docs/dev-notes/2026-12-03-trooper/concept_face.py <head views dir> <name> <front view .npy> \
#     <concept.png> <out.png>
# Prints the sheet's mean (the game's applyMeanOf), for the registry `face`.
import json
import sys

import numpy as np
from PIL import Image, ImageFilter

VIEWS, NAME, FRONT, CONCEPT, OUT = sys.argv[1:6]
xyz = np.load(f'{VIEWS}/{NAME}-head.npy')
meta = json.load(open(f'{VIEWS}/{NAME}-head.json'))
S = xyz.shape[0]

# The front view: column is linear in world x, row in world y (orthographic). Fit both from its hit pixels.
v = np.load(FRONT)
vh = v[..., 3] > 0
rows, cols = np.nonzero(vh)
ax, bx = np.polyfit(v[vh][:, 0], cols, 1)
ay, by = np.polyfit(v[vh][:, 1], rows, 1)
print(f'fit: col = {ax:.2f} x + {bx:.2f}, row = {ay:.2f} y + {by:.2f}')

img = Image.open(CONCEPT).convert('RGB')
C = np.asarray(img, np.float32) / 255
H, W = C.shape[:2]
col = np.clip(ax * xyz[..., 0] + bx, 0, W - 1.001)
row = np.clip(ay * xyz[..., 1] + by, 0, H - 1.001)
c0, r0 = np.floor(col).astype(int), np.floor(row).astype(int)
fc, fr = (col - c0)[..., None], (row - r0)[..., None]
p = (C[r0, c0] * (1 - fc) * (1 - fr) + C[r0, c0 + 1] * fc * (1 - fr)
     + C[r0 + 1, c0] * (1 - fc) * fr + C[r0 + 1, c0 + 1] * fc * fr)

hs = (xyz[..., :3] - np.array(meta['head']['centre'])) / np.array(meta['head']['axes'])
hit = ((xyz[..., 3] > 0.5) & (np.linalg.norm(hs, axis=-1) < 1.45)).astype(np.float32)
hit *= np.clip((0.90 - p.min(-1)) / 0.15, 0, 1)
soft = np.asarray(Image.fromarray((hit * 255 + 0.5).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2)), np.float32) / 255
alpha = np.clip(soft * 2 - 0.6, 0, 1) * (hit > 0.02) * np.clip(hit * 1.5, 0, 1)
# The sheet's square ends under the chin, and the face stopped there in a hard horizontal line (2026-12-05 stills):
# fade it out over the bottom fifth, so the jaw melts into the neck's own flesh.
yy = (np.arange(S)[:, None] + 0.5) / S
alpha *= np.clip((0.97 - yy) / 0.20, 0, 1)
out = Image.fromarray((np.concatenate([p, alpha[..., None]], -1) * 255 + 0.5).astype(np.uint8), 'RGBA')
out.save(OUT)
a = np.asarray(out)
keep = a[..., 3] >= 8
lum = (0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2])[keep] / 255
print(f'{OUT}: {S} x {S}, mean {lum.mean():.6f}')
