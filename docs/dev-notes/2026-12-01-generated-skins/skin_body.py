# docs/dev-notes/2026-12-01-generated-skins/skin_body.py
#
# A BODY SKIN PAINTED ONCE BY THE IMAGE MODEL, WORN AS RELIEF (2026-12-01). A character with a baked body normal map
# (character-registry.ts `bodyNormal`) shades its torso and arms through an atlas of rest-space cylinder regions
# (body-normal-bake/regions.ts: per region, u = the angle round a rest-space segment, v = the distance along it; each
# texel the detailed normal in the plain skin's tangent frame). A different atlas of the same size and header drops
# in with no engine change (__sdfGame.setBodyNormalImage). This paints one:
#
#   HOW THE MODEL IS HELD TO THE BODY. Not in atlas space: an unrolled cylinder is a strip the model has never seen,
#   and what it paints there is wallpaper (the owner stopped a learnt texture for "it just looks like a texture").
#   It paints the BODY, in four orthographic views of the rest pose (skin-views.ts: front, right, back, left, one
#   scale), each held by the depth ControlNet to that view's own depth, from a plain lit render in the character's
#   flesh colour. So it sees a torso, a chest, a belly and arms, and puts the ribs, the sores and the folds where a
#   body has them.
#
#   RELIEF. Each painting's luminance, high-passed (a band from about 3 to 30 mm: the painted lighting of the whole
#   body goes, the folds, sores and creases stay), is a height: dark sinks. --depth scales it (mm per unit).
#
#   BACK ONTO THE ATLAS, AND THE SEAMS. skin-views.ts also marched every atlas texel's own ray (the bake's frame.ts),
#   so each texel has its rest-space skin point and normal. Each view that SEES that point (its own hit there within
#   12 mm) gives its height there, weighted by how squarely it faces that view (cos^2); texels no view sees (armpits,
#   inner arms) are filled from their atlas neighbours. Because every texel reads the painting at its own point on
#   the body, two regions that meet on the body (the torso band and an upper arm) read the same paint there: the
#   region seams are continuous by construction. The seams that remain are between VIEWS (two paintings disagree
#   at the sides of the body), softened by the facing weights.
#
#   THE NORMALS. The height's gradient over the atlas, in metres (a column is r x 2 pi / width round the axis, r the
#   texel's own distance from it; a row is the segment's length / rows), is the tangent-space normal the bake
#   stores (frame.ts: x round the axis, y toward the head). --keep k folds in k of the baked detail (the .detail
#   muscles and veins), whiteout-blended; 0 is the painting alone. The header row and every texel the bake did not
#   hit are the stock atlas's.
#
#   <dream venv python> docs/dev-notes/2026-12-01-generated-skins/skin_body.py <model root> <character> <views dir> \
#     <out dir> [--looks rot,flayed] [--seed 0] [--far 0.95] [--hold 0.8] [--depth 6] [--keep 1] [--synth 1]
#
# Writes <out>/<character>-<look>-<seed>-k<keep>-body-n.png (the atlas), -body-nc.png (the same with the BODY COLOUR
# band below it: the painting as a multiplier of the plain flesh, stored at half, header version 3, read only with
# ?bodycolour), -views.jpg (the four views painted, and their relief) and -atlas.jpg.
import json
import os
import sys
import time

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from skin_common import LOOKS, blob_colour, blur, load_pipe, masked_blur, paint, rgb  # noqa: E402

ROOT, NAME, VIEWS, OUT = sys.argv[1:5]
arg = lambda name, default: type(default)(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else default
LOOK_LIST, SEED, FAR, HOLD = arg('--looks', 'rot'), arg('--seed', 0), arg('--far', 0.95), arg('--hold', 0.8)
DEPTH, KEEP, PAINTS = arg('--depth', 6.0), arg('--keep', 1.0), arg('--paints', '')
SYNTH = arg('--synth', 0)   # 1: texels no view sees take relief COPIED from seen skin, not a smear (synth() below)
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
SIDE = ['front view', 'side view from the right', 'back view', 'side view from the left']
FRAME = 'full body standing, arms down, plain white background, even soft light, horror film practical effects, photograph'
W3 = np.array([0.2126, 0.7152, 0.0722], np.float32)
os.makedirs(OUT, exist_ok=True)

meta = json.load(open(f'{VIEWS}/{NAME}-views.json'))
W, H, mpp, mid = meta['width'], meta['height'], meta['mpp'], np.array(meta['mid'])
flesh = blob_colour(open(f'{REPO}/src/lab/sdf-zombie/characters/{NAME}.blob').read())
views = []
for k, v in enumerate(meta['views']):
    xyz = np.load(f'{VIEWS}/{NAME}-view{k}.npy')
    hit = xyz[..., 3] > 0.5
    back = np.array(v['back'], np.float32)
    z = (xyz[..., :3] - mid) @ back
    lo, hi = np.percentile(z[hit], 1), np.percentile(z[hit], 99.5)
    depth = np.where(hit, 0.15 + 0.85 * np.clip((z - lo) / max(hi - lo, 1e-6), 0, 1), 0)
    shade = np.asarray(Image.open(f'{VIEWS}/{NAME}-view{k}-lit.png').convert('L'), np.float32) / 255
    ref = flesh * shade[..., None]
    views.append(dict(xyz=xyz, hit=hit, right=np.array(v['right'], np.float32), back=back, ref=ref,
                      depth=rgb(np.repeat(blur(depth, 1.0)[..., None], 3, -1)),
                      init=rgb(np.where(hit[..., None], ref, 1.0))))

atlas = np.load(f'{VIEWS}/{NAME}-atlas.npy')                       # (AH, AW, 8): x y z nx ny nz hit 0
AH, AW = atlas.shape[:2]
P, N, A_HIT = atlas[..., :3], atlas[..., 3:6], atlas[..., 6] > 0.5
stock = np.asarray(Image.open(f'{REPO}/public/assets/lab/{NAME}-body-n.png').convert('RGBA'), np.float32)
assert stock.shape[:2] == (AH, AW), f'atlas {AW} x {AH} != stock {stock.shape[1]} x {stock.shape[0]}'


def sample(img, x, y):
    """Bilinear sample of img (H, W[, C]) at float pixel coords x, y (texel centres at +0.5), clamped."""
    x = np.clip(x - 0.5, 0, img.shape[1] - 1.001); y = np.clip(y - 0.5, 0, img.shape[0] - 1.001)
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - x0, y - y0
    if img.ndim == 3:
        fx, fy = fx[..., None], fy[..., None]
    return (img[y0, x0] * (1 - fx) * (1 - fy) + img[y0, x0 + 1] * fx * (1 - fy)
            + img[y0 + 1, x0] * (1 - fx) * fy + img[y0 + 1, x0 + 1] * fx * fy)


def project(per_view):
    """Carry a per-view picture (H, W[, C]) onto the atlas: each texel from the views that see its point, by facing."""
    acc, wsum = None, np.zeros((AH, AW), np.float32)
    for v, img in zip(views, per_view):
        d = P - mid
        x = d @ v['right'] / mpp + W / 2
        y = H / 2 - d[..., 1] / mpp
        xi, yi = np.clip(x.astype(int), 0, W - 1), np.clip(y.astype(int), 0, H - 1)
        seen = A_HIT & v['paint'][yi, xi] & (np.linalg.norm(v['xyz'][yi, xi, :3] - P, axis=-1) < 0.012)
        w = np.where(seen, np.clip(N @ v['back'], 0, 1) ** 2, 0).astype(np.float32)
        s = sample(img, x, y)
        acc = s * (w[..., None] if s.ndim == 3 else w) if acc is None else acc + s * (w[..., None] if s.ndim == 3 else w)
        wsum += w
    return acc, wsum


def fill(a, known, valid, rounds=6):
    """Texels in `valid` but not `known` take their known neighbours' value, wider each round (atlas space)."""
    a = np.where(known[..., None] if a.ndim == 3 else known, a, 0)
    k = known.astype(np.float32)
    for r in (2, 4, 8, 16, 32, 64)[:rounds]:
        f = masked_blur(a, k, r)
        a = np.where(k[..., None] > 0 if a.ndim == 3 else k > 0, a, f)
        k = np.maximum(k, (blur(k, r) > 1e-3).astype(np.float32))
    return np.where(valid[..., None] if a.ndim == 3 else valid, a, 0)


def synth(h, known, valid, T=32):
    """--synth 1 (2026-12-05, the grotesque): skin that no view sees takes relief COPIED from seen skin in its own region,
    instead of fill()'s smear. The four views are all side-on, so whatever faces UP is never seen: the top of the
    grotesque's hump came out smooth flesh under a hard line where the painted cracks stopped.
    In TILES: each T x T tile (stepping T/2, so they overlap) with unseen skin in it is copied whole from the nearest
    atlas offset whose source tile is seen skin of the same region (u wraps round the axis), and the overlapping tiles
    cross-fade under a smooth window. Copying per TEXEL (each its own nearest offset) striped: along a seen edge every
    texel stepped one column further and the same edge column was repeated across the gap."""
    region = np.full(AH, -1)
    for i, R in enumerate(meta['atlas']['regions']):
        region[R['row0']:R['row0'] + R['rows']] = i
    win = np.outer(np.hanning(T + 2)[1:-1], np.hanning(T + 2)[1:-1]).astype(np.float32)
    acc, wacc = np.zeros((AH, AW), np.float32), np.zeros((AH, AW), np.float32)
    shifts = sorted(((dy, dx) for dy in range(-64, 65, 8) for dx in range(-AW // 2, AW // 2, 8) if (dy, dx) != (0, 0)),
                    key=lambda s: (2 * s[0]) ** 2 + s[1] ** 2)
    hk = np.where(known, h, 0)
    for y0 in range(0, AH - T + 1, T // 2):
        for x0 in range(0, AW, T // 2):
            rows, cols = np.arange(y0, y0 + T), np.arange(x0, x0 + T) % AW
            need = valid[np.ix_(rows, cols)] & ~known[np.ix_(rows, cols)]
            if not need.any():
                continue
            mask = valid[np.ix_(rows, cols)]
            for dy, dx in shifts:
                sr, sc = rows + dy, (cols + dx) % AW
                if sr[0] < 0 or sr[-1] >= AH or not (region[sr] == region[rows]).all():
                    continue
                if known[np.ix_(sr, sc)][mask].mean() > 0.97:
                    acc[np.ix_(rows, cols)] += hk[np.ix_(sr, sc)] * win
                    wacc[np.ix_(rows, cols)] += win
                    break
    out = np.where(known, h, np.where(wacc > 1e-3, acc / np.maximum(wacc, 1e-6), 0))
    got = known | (wacc > 1e-3)
    # Feather the seen edge: the copied relief and the painted one cross-fade over a few texels, not a cut.
    k = np.clip(blur(known.astype(np.float32), 2.0) * 1.0, 0, 1)
    out = np.where(known & (wacc > 1e-3), k * h + (1 - k) * acc / np.maximum(wacc, 1e-6), out)
    rest = valid & ~got   # anything still bare (no seen tile anywhere in its region): the smear
    return np.where(rest, fill(np.where(got, out, 0), got, valid), out) * valid


# The metric size of a texel: round the axis (r x 2 pi / AW) and along it (length / rows), per region.
col_m, row_m = np.ones((AH, AW), np.float32), np.ones((AH, AW), np.float32)
for R in meta['atlas']['regions']:
    h, t = np.array(R['head']), np.array(R['tail'])
    rows = slice(R['row0'], R['row0'] + R['rows'])
    ax = (t - h) / np.linalg.norm(t - h)
    d = P[rows] - h
    radial = d - (d @ ax)[..., None] * ax
    col_m[rows] = np.maximum(np.linalg.norm(radial, axis=-1), 0.01) * 2 * np.pi / AW
    row_m[rows] = np.linalg.norm(t - h) / R['rows']


def normals_from(height):
    """Tangent-space normals (x round the axis, y toward the head, z out) of a height field over the atlas."""
    gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / (2 * col_m)
    gy = -(np.roll(height, -1, 0) - np.roll(height, 1, 0)) / (2 * row_m)   # rows run head -> tail
    n = np.stack([-gx, -gy, np.ones_like(gx)], -1)
    return n / np.linalg.norm(n, axis=-1, keepdims=True)


def encode(n):
    return np.clip((n * 0.5 + 0.5) * 255 + 0.5, 0, 255)


pipe = None if PAINTS else load_pipe(ROOT)
for look in LOOK_LIST.split(','):
    t0 = time.time()
    tag = f'{NAME}-{look}-{SEED}'
    paints, reliefs, colours = [], [], []
    for k, v in enumerate(views):
        done = f'{OUT}/{tag}-view{k}.png'
        if PAINTS or os.path.exists(done):   # a saved painting (--paints, or a run stopped part way) is reused
            img = Image.open(f'{PAINTS}/{tag}-view{k}.png' if PAINTS else done).convert('RGB')
        else:
            img = paint(pipe, f'{LOOKS[look][1]}, {SIDE[k]}, {FRAME}', v['init'], v['depth'], FAR, HOLD, 500 + SEED, steps=24)
            img.save(f'{OUT}/{tag}-view{k}.png')
        p = np.asarray(img, np.float32) / 255
        # The paint: on the body's outline (eroded a few pixels) and not the painting's own white ground, where the
        # model drew a limb thinner than the body's (that white, projected, smeared the first atlas).
        ground = (p.min(-1) > 0.86) & (p.max(-1) - p.min(-1) < 0.08)
        m = ((blur(v['hit'].astype(np.float32), 2.0) > 0.98) & ~ground).astype(np.float32)
        v['paint'] = m > 0
        lum = p @ W3
        relief = (masked_blur(lum, m, 1.0) - masked_blur(lum, m, 10.0)) * m     # ~3 mm to ~30 mm at mpp ~2.7 mm
        paints.append(img); reliefs.append(relief)
        colours.append(np.clip(p / np.maximum(v['ref'], 0.08), 0, 1.94))   # a multiplier of the plain flesh
        print(f'{look} view {k}: {time.time() - t0:.0f} s', flush=True)
    hsum, wsum = project(reliefs)
    csum, _ = project(colours)
    known = wsum > 1e-3
    h0 = np.where(known, hsum / np.maximum(wsum, 1e-6), 0)
    height = (synth(h0, known, A_HIT) if SYNTH else fill(h0, known, A_HIT)) * DEPTH / 1000
    colour = fill(np.where(known[..., None], csum / np.maximum(wsum, 1e-6)[..., None], 0), known, A_HIT)
    np.save(f'{OUT}/{tag}-height.npy', height.astype(np.float32))   # metres, for skin_shape.py
    gen = normals_from(height)
    base = stock[..., :3] / 255 * 2 - 1
    if KEEP > 0:   # whiteout blend: the baked detail's slopes plus the painting's
        bx, by = base[..., 0] * KEEP, base[..., 1] * KEEP
        n = np.stack([gen[..., 0] * base[..., 2] + bx * gen[..., 2], gen[..., 1] * base[..., 2] + by * gen[..., 2], gen[..., 2] * base[..., 2]], -1)
        n = n / np.linalg.norm(n, axis=-1, keepdims=True)
    else:
        n = gen
    out = stock.copy()
    out[A_HIT, :3] = encode(n)[A_HIT]
    out[0] = stock[0]                                                 # the header row: the region table
    Image.fromarray(out.astype(np.uint8), 'RGBA').save(f'{OUT}/{tag}-k{KEEP:g}-body-n.png')
    # The colour band (step 3): the multiplier stored at half, alpha 1 on the skin; under the normals in one
    # texture of twice the height, the header's version byte 3 (body-normal.wgsl.ts BODY_COLOUR_WGSL, ?bodycolour).
    col = np.zeros((AH, AW, 4), np.uint8)
    col[..., :3] = (np.clip(colour * 0.5, 0, 1) * 255 + 0.5).astype(np.uint8)
    col[A_HIT, 3] = 255
    col[0] = 0
    both = np.concatenate([out.astype(np.uint8), col], 0)
    both[0, 0, 2] = 3
    Image.fromarray(both, 'RGBA').save(f'{OUT}/{tag}-k{KEEP:g}-body-nc.png')
    # To look at: the views painted over their relief, and the atlas (stock, new, colour, coverage).
    T = 256
    sheet = Image.new('RGB', (T * 4, int(T * 1.5) * 2), 'white')
    for k, (img, rel) in enumerate(zip(paints, reliefs)):
        sheet.paste(img.resize((T, int(T * 1.5))), (k * T, 0))
        sheet.paste(rgb(np.repeat((0.5 + rel * 2)[..., None], 3, -1)).resize((T, int(T * 1.5))), (k * T, int(T * 1.5)))
    sheet.save(f'{OUT}/{tag}-views.jpg', quality=88)
    cover = np.where(A_HIT, np.clip(wsum, 0, 1), 0)
    strip = np.concatenate([stock[..., :3] / 255, out[..., :3] / 255, np.clip(colour * 0.5, 0, 1), np.repeat(cover[..., None], 3, -1)], 1)
    rgb(strip).save(f'{OUT}/{tag}-k{KEEP:g}-atlas.jpg', quality=88)
    print(f'{look}: atlas {AW} x {AH}, {100 * known[A_HIT].mean():.0f}% of the skin seen by a view, {time.time() - t0:.0f} s', flush=True)
