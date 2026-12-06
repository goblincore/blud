# docs/dev-notes/2026-11-30-dream-look-test/pack_lessons.py
#
# A PAINTED CLIP AS LESSONS (2026-12-02; plan: docs/superpowers/plans/2026-12-02-dream-student-second-run.md).
# steady_clip.py paints a run of consecutive frames with a teacher that holds together (AnimateDiff, each type of
# enemy's head steered by its own portrait). This lays one such clip out as train_distill.py reads lessons, the
# layout teach_pairs.py writes, so the student can be taught from it:
#
#   x/<frame>.png          the game's frame at the student's size
#   y/<frame>__<look>.png  the teacher's picture of it
#   z/<frame>__<look>.npy  the noise the student is handed for it (4 x h/8 x w/8, 16-bit floats)
#   m/<frame>.png          the enemies' outlines on it: 0 the room, 127 a body, 254 its head (train_distill.py --body, --head)
#   pairs.jsonl            one line a lesson: {key, frame, look, t, k}
#
# THE NOISE IS NOT THE TEACHER'S. teach_pairs.py's teacher started each picture from a noise it kept, and the
# student was handed the same one ("this frame, THIS noise gives this picture"). AnimateDiff shares and shuffles
# its noise across its 16-frame windows, so there is no one noise a picture came from. Each lesson gets a noise of
# its own, drawn from its name: the student is taught that the frame decides the picture and the noise does not,
# which is what a picture that holds still from frame to frame needs.
#
#   python docs/dev-notes/2026-11-30-dream-look-test/pack_lessons.py <clip dir> <arm> --out <lessons>
#     --views <views.jsonl> --prefix <name> [--look flesh] [--t 562] [--size 256x192]
#
# <clip dir> is steady_clip.py's --out (game/, <arm>/ and files.json, the captured file of each index). --prefix
# goes before each frame's name (train_distill.py holds lessons out by name prefix). --t is the noise level the
# student is handed the frame at: the level the student being retrained was taught at (its student.json). Run once
# a clip into the same <lessons>: pairs.jsonl grows.
import hashlib
import json
import os
import sys

import numpy as np
import torch
from PIL import Image

CLIP, ARM = sys.argv[1], sys.argv[2]
arg = lambda name, default: type(default)(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else default
OUT, VIEWS, PREFIX, LOOK, T = arg('--out', 'lessons'), arg('--views', ''), arg('--prefix', ''), arg('--look', 'flesh'), arg('--t', 562)
W, H = (int(v) for v in arg('--size', '256x192').split('x'))

files = json.load(open(f'{CLIP}/files.json'))
bodies = {}
if VIEWS:
    for line in open(VIEWS):
        v = json.loads(line)
        # Only what the camera can see: with the culls off the capture lists every body in the level, walls or no walls.
        bodies[v['file']] = [{**b, 'head': b.get('head', []) if b.get('headSeen', True) else []} for b in v.get('bodies', []) if b.get('seen', True)]


def outline(discs):
    """The union of discs (flat [u, v, r, ...]: u, v 0..1 across the frame, r in screen heights), H x W booleans."""
    m = torch.zeros((H, W), dtype=torch.bool)
    for u, v, r in zip(discs[0::3], discs[1::3], discs[2::3]):          # each disc inside its own box only (steady_clip.py)
        cx, cy, rr = u * W, v * H, r * H
        x0, x1, y0, y1 = max(int(cx - rr), 0), min(int(cx + rr) + 2, W), max(int(cy - rr), 0), min(int(cy + rr) + 2, H)
        if x0 >= x1 or y0 >= y1: continue
        xs, ys = torch.arange(x0, x1).float() + 0.5, torch.arange(y0, y1).float() + 0.5
        m[y0:y1, x0:x1] |= (xs[None] - cx) ** 2 + (ys[:, None] - cy) ** 2 <= rr ** 2
    return m


for d in 'xyzm': os.makedirs(f'{OUT}/{d}', exist_ok=True)
small = lambda path: Image.open(path).convert('RGB').resize((W, H), Image.LANCZOS)
with open(f'{OUT}/pairs.jsonl', 'a') as pairs:
    for i, file in enumerate(files):
        frame = f'{PREFIX}{os.path.splitext(file)[0]}'
        key = f'{frame}__{LOOK}'
        small(f'{CLIP}/game/{i:04d}.jpg').save(f'{OUT}/x/{frame}.png')
        small(f'{CLIP}/{ARM}/{i:04d}.jpg').save(f'{OUT}/y/{key}.png')
        seed = int.from_bytes(hashlib.sha256(key.encode()).digest()[:4], 'little')
        np.save(f'{OUT}/z/{key}.npy', torch.randn((4, H // 8, W // 8), generator=torch.Generator().manual_seed(seed)).numpy().astype(np.float16))
        m = torch.zeros((H, W), dtype=torch.uint8)
        for b in bodies.get(file, []):
            m[outline(b.get('discs', []))] = 127
        for b in bodies.get(file, []):
            m[outline(b.get('head', []))] = 254
        Image.fromarray(m.numpy()).save(f'{OUT}/m/{frame}.png')
        pairs.write(json.dumps(dict(key=key, frame=frame, look=LOOK, t=T, k=0)) + '\n')
print(f'LESSONS {len(files)} from {CLIP}/{ARM} into {OUT}')
