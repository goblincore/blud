# docs/dev-notes/2026-12-01-generated-skins/skin_face.py
#
# A FACE PAINTED ONCE BY THE IMAGE MODEL, FOR A CHARACTER WHOSE SHEET IS A MULTIPLIER (2026-12-01). dream_face.py
# repaints the soldier's sheet, which is a whole picture of a face pasted on as the albedo (`decal 1`). Most of the
# cast wear a different kind: the butcher, deadeye, flayer and tallow carry a soft stain overlay (`decal 0`, rgb
# MULTIPLIES the flesh where its alpha is set, and its luminance is also the face's relief), and the zombie's shared
# 64 x 64 sheet multiplies the flesh by its LUMINANCE only and glows wherever it is bright. Neither has a picture of
# the face to repaint: their face is the SDF head itself. So the model paints over a RENDER of the head:
#
#   - skin-views.ts renders the rest head straight into the sheet's own coordinates (each texel is the head point
#     the face layer samples it at), with its depth and a plain lit grey;
#   - SD 1.5 + the depth ControlNet paints a face over the lit render, HELD to the head's own depth (default 0.8: the
#     paint sits on real geometry, the SDF's sockets, nose and mouth, which stay the character's);
#   - the painting becomes a MULTIPLIER: painting / (the character's flesh colour x the render's shading), so where
#     the painting matches the plain flesh the sheet is 1 and changes nothing, and the game's own lighting and the
#     SDF's shape do the shading. Stored at half (MEAN 0.5) so it can lighten as well as darken: worn with
#     setFaceImage(name, url, { mean: 0.5 }). Its luminance is the face's relief too (texRelief), so dark creases
#     sink.
#   - a sheet worn by luminance (`blendLuma 1`, the tallow) takes the same sheet: the game reads only its
#     luminance, so the painting's colour drops out and its light and dark stay.
#   - the zombie (its shared 64 x 64 sheet, luma mode): the same multiplier's luminance x the sheet's mean 0.406, kept under its glow cut
#     (0.88: a bright texel would glow), shrunk to 64 x 64, and the stock sheet's own bright eye texels pasted back,
#     so its eyes and only its eyes glow, where the per-eye glow switch (FACE_EYE_UV) expects them.
#
#   <dream venv python> docs/dev-notes/2026-12-01-generated-skins/skin_face.py <model root> <character> <views dir> \
#     <out dir> [--looks rot,flayed] [--seeds 2] [--far 0.92] [--hold 0.8] [--size 512 (the zombie)]
#
# Writes <out>/<character>-<look>-<seed>.png (each a drop-in sheet, the stock sheet's size) and
# <out>/<character>-faces.jpg (the render, the depth, then each painting over the sheet it became, as the game's
# multiply would show it on the plain flesh, unlit).
import json
import os
import sys
import time

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from skin_common import LOOKS, blob_colour, blur, load_pipe, paint, rgb  # noqa: E402

ROOT, NAME, VIEWS, OUT = sys.argv[1:5]
arg = lambda name, default: type(default)(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else default
LOOK_LIST, SEEDS, FAR, HOLD = arg('--looks', 'rot,flayed,filth,burnt'), arg('--seeds', 2), arg('--far', 0.92), arg('--hold', 0.8)
ZSIZE = arg('--size', 0)    # the zombie's sheet: 0 = its own 64 x 64; 512 paints it finer (its crop is the whole picture)
MEAN = 0.5                      # a multiply sheet is stored at half, worn with { mean: 0.5 }
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
FRONT = 'extreme close-up front view of the whole face filling the frame, centred, flat even light, plain white background, horror film practical effects, photograph'
os.makedirs(OUT, exist_ok=True)

meta = json.load(open(f'{VIEWS}/{NAME}-head.json'))
xyz = np.load(f'{VIEWS}/{NAME}-head.npy')
S = xyz.shape[0]
hit = xyz[..., 3] > 0.5
c, ax, fwd = np.array(meta['head']['centre']), np.array(meta['head']['axes']), meta['forward']
hs = (xyz[..., :3] - c) / ax
# The head: the texels on the body within the face layer's head region (it fades the sheet out from |hs| 1.3).
head = hit & (np.linalg.norm(hs, axis=-1) < 1.45)
z = (xyz[..., 2] - c[2]) * fwd
lo, hi = np.percentile(z[head], 2), np.percentile(z[head], 99.5)
depth = np.where(head, 0.2 + 0.8 * np.clip((z - lo) / max(hi - lo, 1e-6), 0, 1), 0)
depth_img = rgb(np.repeat(blur(depth, 1.0)[..., None], 3, -1))
shade = np.asarray(Image.open(f'{VIEWS}/{NAME}-head-lit.png').convert('L'), np.float32) / 255
flesh = blob_colour(open(f'{REPO}/src/lab/sdf-zombie/characters/{NAME}.blob').read())
ref = flesh * shade[..., None]                                     # the plain head, as the game would light it
mode = meta['mode']

# The stock sheet: its size (a swap must match it), and for the zombie its bright eye texels.
stock_path = f'{REPO}/public/assets/lab/' + ('zombie-face.png' if NAME == 'zombie' else f'faces/{NAME}-face.png')
stock = Image.open(stock_path)
SW, SH = stock.size
if NAME == 'zombie' and ZSIZE: SW = SH = ZSIZE
print(f'{NAME}: {mode} sheet {SW} x {SH}, flesh {flesh.round(2)}, head {int(head.sum())} texels', flush=True)
# The start: the plain head, or with --from-sheet 1 (the zombie's default) the character's OWN sheet on it, so the
# model finds sockets, nose and mouth where the sheet has them (the zombie's eyes are pasted back at its own eye
# texels: a painting that put its sockets elsewhere left them floating on the brow).
FROM_SHEET = arg('--from-sheet', 1 if NAME == 'zombie' else 0)
start = ref
if FROM_SHEET:
    own_l = np.asarray(stock.convert('L').resize((S, S), Image.BILINEAR), np.float32) / 255
    own_a = np.asarray(stock.convert('RGBA').resize((S, S), Image.BILINEAR), np.float32)[..., 3] / 255
    own_mean = 0.406 if NAME == 'zombie' else 1.0
    start = ref * (1 - own_a[..., None] + own_a[..., None] * np.clip(own_l / own_mean, 0, 2)[..., None])
init = rgb(np.where(head[..., None], start, 1.0))

# The sheet's alpha: the head, eased off over its last few texels (the face layer fades by facing as well).
alpha = np.clip(blur(head.astype(np.float32), 2.0) * 2 - 0.6, 0, 1) * head


def to_sheet(painting):
    p = np.asarray(painting, np.float32) / 255
    m = np.clip(p / np.maximum(ref, 0.08), 0, 1.94)                 # 1 = the plain flesh, unchanged
    if NAME == 'zombie':
        W = np.array([0.2126, 0.7152, 0.0722], np.float32)
        lum = np.clip((m @ W) * 0.406, 0, 0.84)                     # under the 0.88 glow cut
        lum = np.where(head, lum, 0.406)
        small = np.asarray(rgb(np.repeat(lum[..., None], 3, -1)).resize((SW, SH), Image.BOX), np.float32) / 255
        own = np.asarray(stock.convert('RGB').resize((SW, SH), Image.NEAREST), np.float32) / 255
        eyes = (own @ W) >= 0.88                                    # its own glowing eyes, put back
        small[eyes] = own[eyes]
        return rgb(small), small[..., 0] / 0.406
    sheet = np.concatenate([np.clip(m * MEAN, 0, 0.97), alpha[..., None]], -1)
    img = Image.fromarray((sheet * 255 + 0.5).astype(np.uint8), 'RGBA')
    return (img.resize((SW, SH), Image.LANCZOS) if (SW, SH) != (S, S) else img), None


def preview(sheet_img):
    """The sheet on the plain head, as the game's multiply would show it (unlit, shading from the render)."""
    s = np.asarray(sheet_img.convert('RGBA').resize((S, S), Image.NEAREST), np.float32) / 255
    if NAME == 'zombie':
        m = np.repeat(((s[..., :3] @ np.array([0.2126, 0.7152, 0.0722], np.float32)) / 0.406)[..., None], 3, -1)
        out = ref * m
    else:
        out = ref * (1 - s[..., 3:]) + ref * s[..., :3] / MEAN * s[..., 3:]
    return rgb(np.where(head[..., None], out, 1.0))


pipe = load_pipe(ROOT)
looks = [k for k in LOOK_LIST.split(',') if k in LOOKS]
T = 256
grid = Image.new('RGB', (T * (2 + len(looks) * SEEDS), T * 2), 'white')
grid.paste(init.resize((T, T)), (0, 0)); grid.paste(depth_img.resize((T, T)), (T, 0))
for i, look in enumerate(looks):
    for s in range(SEEDS):
        t0 = time.time()
        img = paint(pipe, f'{LOOKS[look][0]}, {FRONT}', init, depth_img, FAR, HOLD, 300 + s)
        img.save(f'{OUT}/{NAME}-{look}-{s}-painting.png')
        sheet, _ = to_sheet(img)
        sheet.save(f'{OUT}/{NAME}-{look}-{s}.png')
        col = 2 + i * SEEDS + s
        grid.paste(Image.composite(img, Image.new('RGB', img.size, 'white'), Image.fromarray((head * 255).astype(np.uint8))).resize((T, T)), (col * T, 0))
        grid.paste(preview(sheet).resize((T, T)), (col * T, T))
        print(f'{look} {s}: {time.time() - t0:.0f} s', flush=True)
grid.save(f'{OUT}/{NAME}-faces.jpg', quality=88)
print('top: the plain head (the init), its depth (the hold), then each painting; bottom: the sheet each became, on the plain head')
