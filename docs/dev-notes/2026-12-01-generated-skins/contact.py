# docs/dev-notes/2026-12-01-generated-skins/contact.py
#
# Side-by-side sheet of check-skin.mjs's stills: one row per stand (near, side, far / front, side, back, far), one
# column per picture in the order taken (the character's own first), each labelled. Any python with Pillow.
#
#   python3 docs/dev-notes/2026-12-01-generated-skins/contact.py <shots dir> <out.jpg> [face|body] [crop 0..1]
import os
import re
import sys

from PIL import Image, ImageDraw

DIR, OUT = sys.argv[1], sys.argv[2]
KIND = sys.argv[3] if len(sys.argv) > 3 else 'face'
CROP = float(sys.argv[4]) if len(sys.argv) > 4 else 1.0
rows = {}
for f in sorted(os.listdir(DIR)):
    m = re.match(rf'{KIND}-([a-z]+)-(\d+)-(.*)\.png$', f)
    if m:
        rows.setdefault(m.group(1), []).append((int(m.group(2)), m.group(3).endswith('-skin'), m.group(3), f))
order = [s for s in ('near', 'side', 'far', 'front', 'back') if s in rows]
if KIND == 'body':
    order = [s for s in ('front', 'side', 'back', 'far') if s in rows]
TW, TH = 300, 225
cols = max(len(v) for v in rows.values())
sheet = Image.new('RGB', (TW * cols, (TH + 16) * len(order)), 'black')
g = ImageDraw.Draw(sheet)
for r, stand in enumerate(order):
    for c, (_, _, label, f) in enumerate(sorted(rows[stand])):
        im = Image.open(os.path.join(DIR, f)).convert('RGB')
        w, h = im.size
        cw, ch = int(w * CROP), int(h * CROP)
        im = im.crop(((w - cw) // 2, (h - ch) // 2, (w + cw) // 2, (h + ch) // 2)).resize((TW, TH), Image.LANCZOS)
        sheet.paste(im, (c * TW, r * (TH + 16) + 16))
        g.text((c * TW + 4, r * (TH + 16) + 2), f'{stand}: {label}', fill='white')
sheet.save(OUT, quality=90)
print(OUT, f'{len(order)} rows x {cols}')
