# docs/dev-notes/2026-12-03-trooper/face_decal.py
#
# A skin_face.py PAINTING WORN AS A PASTED-ON FACE (`decal 1`), for a head with no sculpted face of its own
# (2026-12-05, the grotesque). skin_face.py turns its painting into a MULTIPLY sheet (`decal 0`): right for the
# butcher, whose SDF head has its own sockets, nose and mouth for the multiplier to darken. The grotesque's head is
# the soldier's, which was built to wear a picture (soldier-face.png, decal 1): under a multiplier it read as a bald
# mask with a ring for a brow and a ring for a mouth. So the painting itself becomes the sheet: its rgb is the
# albedo, its alpha the head (eased off at the rim as skin_face.py does), in the SAME projection it was painted in
# (the sheet block's projScale/projCentre are unchanged), so every painted feature lands where it was painted.
#
#   <venv python> docs/dev-notes/2026-12-03-trooper/face_decal.py <views dir> <name> <painting.png> <out.png>
# Prints the sheet's mean (the game's applyMeanOf: luminance over texels with alpha >= 8), for the registry `face`.
import json
import sys

import numpy as np
from PIL import Image, ImageFilter

VIEWS, NAME, PAINT, OUT = sys.argv[1:5]
xyz = np.load(f'{VIEWS}/{NAME}-head.npy')
meta = json.load(open(f'{VIEWS}/{NAME}-head.json'))
S = xyz.shape[0]
# The HEAD only (skin_face.py's test: within 1.45 of the head's own axes), not every body texel the sheet's square
# happens to see: the first cut kept the hump and the neck under the face, and pasted the painting's white
# background on them.
hs = (xyz[..., :3] - np.array(meta['head']['centre'])) / np.array(meta['head']['axes'])
hit = ((xyz[..., 3] > 0.5) & (np.linalg.norm(hs, axis=-1) < 1.45)).astype(np.float32)
p = np.asarray(Image.open(PAINT).convert('RGB').resize((S, S), Image.LANCZOS), np.float32) / 255
# ...and never the painting's own white background, wherever the model left it inside the head's outline.
hit *= np.clip((0.90 - p.min(-1)) / 0.15, 0, 1)
soft = np.asarray(Image.fromarray((hit * 255 + 0.5).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2)), np.float32) / 255
alpha = np.clip(soft * 2 - 0.6, 0, 1) * (hit > 0.02) * np.clip(hit * 1.5, 0, 1)
img = Image.fromarray((np.concatenate([p, alpha[..., None]], -1) * 255 + 0.5).astype(np.uint8), 'RGBA')
img.save(OUT)
a = np.asarray(img)
keep = a[..., 3] >= 8
lum = (0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2])[keep] / 255
print(f'{OUT}: {S} x {S}, mean {lum.mean():.6f}')
