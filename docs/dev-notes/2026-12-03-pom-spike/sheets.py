"""POM spike: contact sheets from pom-stills.mjs runs (off | flat | carve per stand), cropped to the body, as JPEG.

    python3 docs/dev-notes/2026-12-03-pom-spike/sheets.py <run dir> <prefix> <variant,variant,...> [--native]

Writes docs/dev-notes/2026-12-03-pom-spike/stills/<prefix>-<stand>.jpg, the variants left to right, labelled.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

run, prefix, variants = Path(sys.argv[1]), sys.argv[2], sys.argv[3].split(',')
OUT = Path(__file__).parent / 'stills'
OUT.mkdir(exist_ok=True)
# Crop boxes on the 960 x 720 stills: the body, clear of most HUD panels.
BOX = {'front': (330, 100, 630, 640), 'side': (360, 80, 620, 640), 'grazing': (330, 90, 630, 640),
       'edge': (150, 80, 810, 720), 'far': (400, 170, 560, 560),
       # wound-stills.mjs stands (front is shared): the chest's craters.
       'close': (280, 100, 680, 560), 'angled': (250, 100, 700, 560), 'profile': (300, 60, 660, 640),
       # the arm stands (TARGET body, STANDS env): the flank by the arm, close.
       'near': (160, 60, 800, 700), 'left': (160, 60, 800, 700), 'right': (160, 60, 800, 700), 'side': (160, 60, 800, 700)}
SCALE = {'front': 1, 'side': 1, 'grazing': 1, 'edge': 1, 'far': 2, 'close': 1, 'angled': 1, 'profile': 1, 'near': 1, 'left': 1, 'right': 1, 'side': 1}
for stand, box in BOX.items():
    ims = []
    for v in variants:
        f = run / f'{stand}-{v}.png'
        if not f.exists():
            break
        im = Image.open(f).convert('RGB').crop(box)
        k = SCALE[stand]
        ims.append((v, im.resize((im.width * k, im.height * k), Image.NEAREST)))
    if len(ims) != len(variants):
        continue
    w, h = ims[0][1].size
    sheet = Image.new('RGB', (w * len(ims) + 4 * (len(ims) - 1), h + 22), (20, 20, 20))
    d = ImageDraw.Draw(sheet)
    for i, (v, im) in enumerate(ims):
        sheet.paste(im, (i * (w + 4), 22))
        d.text((i * (w + 4) + 6, 5), f'{stand}: {v}', fill=(240, 240, 240))
    sheet.save(OUT / f'{prefix}-{stand}.jpg', quality=88)
    print(OUT / f'{prefix}-{stand}.jpg')
