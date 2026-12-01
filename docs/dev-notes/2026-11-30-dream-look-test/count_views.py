# docs/dev-notes/2026-11-30-dream-look-test/count_views.py
#
# HOW MANY OF THE CAPTURED VIEWS ARE REALLY DIFFERENT PICTURES? (2026-12-01.) scripts/sdf-demo-views.mjs keeps a
# frame when the CAMERA has moved or turned enough; this checks the result by looking at the pictures. Each view is
# shrunk to a 32 x 24 grey thumbnail with its mean brightness taken out, and views are taken in order: one counts as
# NEW when its thumbnail differs from every view already counted by more than a threshold (the mean absolute
# difference, 0..255). The count is given at a few thresholds, pass by pass (how much each further pass adds to
# the ones before it), because "different" has no single right threshold: read the trend, not one number.
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/count_views.py <views dir> [more dirs]
import json
import os
import sys

import numpy as np
from PIL import Image

THRESHOLDS = (6, 10, 16)
views = []
for d in sys.argv[1:]:
    for line in open(os.path.join(d, 'views.jsonl')):
        v = json.loads(line)
        views.append((os.path.basename(d.rstrip('/')), v['pass'], os.path.join(d, v['file'])))
thumbs = np.empty((len(views), 24 * 32), np.float32)
for i, (_, _, f) in enumerate(views):
    t = np.asarray(Image.open(f).convert('L').resize((32, 24), Image.BILINEAR), np.float32).ravel()
    thumbs[i] = t - t.mean()
groups = []
for v in views:
    if (v[0], v[1]) not in groups: groups.append((v[0], v[1]))
print(f'{len(views)} views; NEW at thresholds {THRESHOLDS} (mean absolute thumbnail difference)')
print(f'{"recording":40s} {"pass":>4s} {"views":>6s} ' + ' '.join(f'{f"new@{t}":>8s}' for t in THRESHOLDS))
kept = {t: np.empty((0, thumbs.shape[1]), np.float32) for t in THRESHOLDS}
totals = {t: 0 for t in THRESHOLDS}
for g in groups:
    idx = [i for i, v in enumerate(views) if (v[0], v[1]) == g]
    new = {}
    for t in THRESHOLDS:
        n = 0
        for i in idx:
            if kept[t].shape[0] == 0 or np.abs(kept[t] - thumbs[i]).mean(1).min() > t:
                kept[t] = np.vstack([kept[t], thumbs[i][None]])
                n += 1
        new[t] = n
        totals[t] += n
    print(f'{g[0][:40]:40s} {g[1]:4d} {len(idx):6d} ' + ' '.join(f'{new[t]:8d}' for t in THRESHOLDS))
print(f'{"all":40s} {"":>4s} {len(views):6d} ' + ' '.join(f'{totals[t]:8d}' for t in THRESHOLDS))
