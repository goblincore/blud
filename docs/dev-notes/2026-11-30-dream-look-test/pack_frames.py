# docs/dev-notes/2026-11-30-dream-look-test/pack_frames.py
#
# ONE FOLDER OF FRAMES FOR THE TEACHER (2026-12-01; plan: docs/superpowers/plans/2026-12-01-dream-student-first-run.md).
# Gathers game frames from several captures (scripts/sdf-demo-views.mjs views, capture-level.mjs standing places,
# capture-demo.mjs runs) into one folder at the teacher's size, each named <source>-<its own name> so a whole
# source can be held out of the training by its prefix (train_distill.py --hold). Leaves out frames of nothing
# (mean brightness under 4 of 255) and near copies: a frame whose 32 x 24 grey thumbnail, mean taken out, differs
# from one already kept by less than --same (mean absolute difference, default 4) is dropped. Sources are taken in
# the order given, so put the one to keep whole first.
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/pack_frames.py <out dir> \
#     <source>=<dir> [<source>=<dir> ...] [--same 4] [--size 512x384]
#
# Writes <out>/<source>-<name>.jpg (quality 95) and <out>/frames.json ({source: {found, dark, copies, kept}}).
import glob
import json
import os
import sys

import numpy as np
from PIL import Image

OUT = sys.argv[1]
arg = lambda name, default: type(default)(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else default
SAME, SIZE = arg('--same', 4.0), tuple(map(int, arg('--size', '512x384').split('x')))
sources = [a.split('=', 1) for a in sys.argv[2:] if '=' in a and not a.startswith('--')]
os.makedirs(OUT, exist_ok=True)
kept = np.empty((0, 24 * 32), np.float32)
report = {}
for source, d in sources:
    files = sorted(p for e in ('jpg', 'png') for p in glob.glob(f'{d}/*.{e}'))
    r = dict(found=len(files), dark=0, copies=0, kept=0)
    for p in files:
        img = Image.open(p).convert('RGB')
        t = np.asarray(img.convert('L').resize((32, 24), Image.BILINEAR), np.float32).ravel()
        if t.mean() < 4:
            r['dark'] += 1
            continue
        t = t - t.mean()
        if len(kept) and np.abs(kept - t).mean(1).min() < SAME:
            r['copies'] += 1
            continue
        kept = np.vstack([kept, t[None]])
        img.resize(SIZE, Image.LANCZOS).save(f'{OUT}/{source}-{os.path.splitext(os.path.basename(p))[0]}.jpg', quality=95)
        r['kept'] += 1
    report[source] = r
    print(source, r, flush=True)
json.dump(report, open(f'{OUT}/frames.json', 'w'), indent=1)
print('PACK', sum(r['kept'] for r in report.values()), 'frames in', OUT)
