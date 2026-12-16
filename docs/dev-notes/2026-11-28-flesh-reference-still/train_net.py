# docs/dev-notes/2026-11-28-flesh-reference-still/train_net.py
#
# THE FLESH NET, TRAINED. A small per-pixel network (no neighbours) that answers "this surface under ONE light": given
# the material inputs the game's shader works out (make_net_pairs.py) and a few lit terms for one light, the colour
# that light puts on the pixel when a white surface facing it would read 1. With the ambient flag set, the colour an
# even white surround puts on it. The teacher (render_net_teacher.py) kept each light's share apart, so every frame is
# five lessons. Plain numpy.
#
# HELD OUT, never trained on: the whole of the last wound set, and two cameras of every other set.
#
# Writes <out>/flesh-net-<size>.json, report.json, sheet.png, and (--export <size>) the shader function the game
# compiles: src/lab/sdf-zombie/webgpu/march/body/blocks/light/flesh-net-weights.ts.
#
#   python3 docs/dev-notes/2026-11-28-flesh-reference-still/train_net.py .lab-tmp/neural/netset .lab-tmp/neural/fleshnet [steps=12000] [--export 32x3]
#
# NIGHTMARE TEACHERS (2026-11-30): --look wax trains on target-wax.npz (render_net_teacher.py --look wax, net_looks.py)
# and writes flesh-net-wax-<size>.json, report-wax.json, sheet-wax.png and, with --export, flesh-net-weights-wax.ts,
# which the game compiles for ?fleshnet=wax (flesh-nets.ts). --models 32x3 trains only that size.
import glob
import json
import os
import sys

import numpy as np
from PIL import Image

from net_common import forward, train, weights, wgsl

ROOT, OUT = sys.argv[1], sys.argv[2]
STEPS = int(sys.argv[3]) if len(sys.argv) > 3 and not sys.argv[3].startswith('--') else 12000
EXPORT = sys.argv[sys.argv.index('--export') + 1] if '--export' in sys.argv else None
LOOK = sys.argv[sys.argv.index('--look') + 1] if '--look' in sys.argv else None
TARGET = f'target-{LOOK}.npz' if LOOK else 'target.npz'
TAG = f'-{LOOK}' if LOOK else ''
VAL_CAMS = {4, 10}
MODELS = {'16x2': [16, 16], '32x3': [32, 32, 32]}
if '--models' in sys.argv:
    MODELS = {k: MODELS[k] for k in sys.argv[sys.argv.index('--models') + 1].split(',')}
# The shader's order and exponents (flesh-net.wgsl.ts FLESH_NET_INPUTS, FLESH_NET_SPEC).
INPUTS = ['wm', 'wmRim', 'wmCav', 'cm', 'depth', 'thick', 'stain', 'grain', 'lob', 'mottle', 'fine',
          'nbv', 'ncv', 'nbl', 'ncl', 'coatLo', 'coatHi', 'baseSpec', 'amb']
SPEC = dict(coatLo=64.0, coatHi=1200.0, base=20.0)
PER_LIGHT = 12000
WEIGHTS_TS = f'src/lab/sdf-zombie/webgpu/march/body/blocks/light/flesh-net-weights{TAG}.ts'
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(3)
calib = json.load(open(f'{ROOT}/calib.json'))
unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def frame_id(p):
    d = os.path.dirname(p)
    return int(os.path.basename(os.path.dirname(d))[1:]), int(os.path.basename(d)[1:])


def load(p):
    z, t = np.load(p), np.load(os.path.join(os.path.dirname(p), TARGET))
    # A teacher rendered at every s-th texel (render_net_teacher.py --stride): take the same texels of the inputs.
    s = int(t['stride']) if 'stride' in t else 1
    z = {n: (z[n][::s, ::s] if n in ('feat', 'hit', 'pw', 'nb', 'nc', 'old') else z[n]) for n in ('feat', 'hit', 'pw', 'nb', 'nc', 'old', 'C')}
    hit = z['hit']
    inner = hit.copy()                                   # the body's outermost texels show the backdrop in the teacher
    inner[1:] &= hit[:-1]; inner[:-1] &= hit[1:]; inner[:, 1:] &= hit[:, :-1]; inner[:, :-1] &= hit[:, 1:]
    return dict(feat=z['feat'].astype(np.float32), hit=hit, inner=inner, pw=z['pw'].astype(np.float64), nb=z['nb'].astype(np.float32),
                nc=z['nc'].astype(np.float32), old=z['old'].astype(np.float32), eye=z['C'][:3, 3], lights=t['lights'], amb=t['amb'],
                pos=t['pos'], power=t['power'])


def inputs(f, light):
    """The network's 19 inputs over the whole frame for one light (0..3), or for the surround (light None)."""
    v = unit(f['eye'] - f['pw']).astype(np.float32)
    nbv, ncv = (f['nb'] * v).sum(-1), (f['nc'] * v).sum(-1)
    zero = np.zeros_like(nbv)
    if light is None:
        lit = [zero, zero, zero, zero, zero, zero + 1]
    else:
        l = unit(f['pos'][light] - f['pw']).astype(np.float32)
        h = unit(l + v)
        ch = np.clip((f['nc'] * h).sum(-1), 0, 1)
        lit = [(f['nb'] * l).sum(-1), (f['nc'] * l).sum(-1), ch ** SPEC['coatLo'], ch ** SPEC['coatHi'],
               np.clip((f['nb'] * h).sum(-1), 0, 1) ** SPEC['base'], zero]
    return np.concatenate([f['feat'], np.stack([nbv, ncv, *lit], -1)], -1).astype(np.float32)


def target(f, light):
    """What the network answers, as its square root (even steps to the eye, and the shader undoes it with a square)."""
    if light is None:
        y = f['amb'].astype(np.float32) / calib['white_under_surround']
    else:
        d2 = ((f['pos'][light] - f['pw']) ** 2).sum(-1)
        white = calib['white_per_watt_at_1m'] * f['power'][light] / np.maximum(d2, 1e-6)
        y = f['lights'][light].astype(np.float32) / white[..., None].astype(np.float32)
    return np.sqrt(np.clip(y, 0, 16))


paths = sorted(p for p in glob.glob(f'{ROOT}/w*/c*/ch.npz') if os.path.exists(os.path.join(os.path.dirname(p), TARGET)))
sets = sorted({frame_id(p)[0] for p in paths})
val_set = sets[-1]
train_p = [p for p in paths if frame_id(p)[0] != val_set and frame_id(p)[1] not in VAL_CAMS]
val_views = [p for p in paths if frame_id(p)[0] != val_set and frame_id(p)[1] in VAL_CAMS]
val_wounds = [p for p in paths if frame_id(p)[0] == val_set]
print(f'{len(paths)} frames: train {len(train_p)}, unseen views {len(val_views)}, unseen wounds {len(val_wounds)} (set {val_set})')

wi, ti, si = INPUTS.index('wm'), INPUTS.index('thick'), INPUTS.index('stain')
X, Y = [], []
for p in train_p:
    f = load(p)
    m = f['inner']
    for light in (0, 1, 2, 3, None):
        xs, ys = inputs(f, light)[m], target(f, light)[m]
        # The wounded and bloody texels are a small share of a body and all of the question: draw them more often.
        w = 1.0 + 3.0 * ((xs[:, wi] > 0.1) | (xs[:, ti] > 0.1) | (xs[:, si] > 0.2))
        pick = rng.choice(len(xs), size=min(len(xs), PER_LIGHT), replace=False, p=w / w.sum())
        X.append(xs[pick]); Y.append(ys[pick])
X, Y = np.concatenate(X), np.concatenate(Y)
mu, sd = X.mean(0), X.std(0) + 1e-3
# An input that never moved in the lessons (no cavity wound, no char in this set) is cut off: the network learned
# nothing about it, and scaled by its near-zero spread it would swamp the others the first time the game moves it.
dead = X.std(0) < 1e-3
sd[dead] = 1e9
print('inputs the lessons never moved:', [n for n, k in zip(INPUTS, dead) if k])
Xn = ((X - mu) / sd).astype(np.float32)
print(f'{len(X)} lessons, {X.shape[1]} inputs')


def predict(params, f, light):
    """The network's answer over the whole frame, in linear light."""
    o = forward(params, ((inputs(f, light) - mu) / sd).astype(np.float32))[-1]
    return np.maximum(o, 0) ** 2


def score(params, group):
    """PSNR of the square-root answer over the body's texels and over the wounded and bloody ones, every light."""
    e_all, e_w = [], []
    for p in group:
        f = load(p)
        sel = (f['feat'][..., wi] > 0.1) | (f['feat'][..., ti] > 0.1)
        for light in (0, 1, 2, 3, None):
            d = np.abs(np.clip(np.sqrt(predict(params, f, light)), 0, 1) - np.clip(target(f, light), 0, 1))
            e_all.append(d[f['inner']]); e_w.append(d[f['inner'] & sel])
    a, w = np.concatenate(e_all), np.concatenate(e_w)
    psnr = lambda e: float(-10 * np.log10((e ** 2).mean()))
    return dict(l1=float(a.mean()), psnr=psnr(a), l1_wound=float(w.mean()), psnr_wound=psnr(w))


report, trained = {}, {}
for name, hidden in MODELS.items():
    print(f'model {name}')
    params = train(hidden, Xn, Y, rng, STEPS)
    trained[name] = params
    report[name] = dict(weights=weights(params), unseen_views=score(params, val_views), unseen_wounds=score(params, val_wounds))
    print(' ', json.dumps(report[name]))
    json.dump(dict(inputs=INPUTS, mean=mu.tolist(), std=sd.tolist(), activation='leaky_relu 0.01', output='max(o, 0)^2',
                   layers=[dict(w=w.tolist(), b=b.tolist()) for w, b in params]), open(f'{OUT}/flesh-net{TAG}-{name}.json', 'w'))
json.dump(dict(steps=STEPS, lessons=int(len(X)), frames=dict(train=len(train_p), unseen_views=len(val_views), unseen_wounds=len(val_wounds)),
               models=report), open(f'{OUT}/report{TAG}.json', 'w'), indent=1)

if EXPORT:
    body = wgsl(trained[EXPORT], mu, sd)
    open(WEIGHTS_TS, 'w').write(
        f'// {WEIGHTS_TS}\n//\n// GENERATED by docs/dev-notes/2026-11-28-flesh-reference-still/train_net.py. Do not edit by hand.\n'
        f'// The flesh net{" taught by the " + LOOK + " teacher (net_looks.py)" if LOOK else ""} ({EXPORT}, {weights(trained[EXPORT])} weights, {STEPS} steps on {len(train_p)} frames): its inputs are '
        f'FLESH_NET_INPUTS\n// (flesh-net.wgsl.ts), its answer one light\'s colour on the pixel, in linear light.\n'
        f'export const FLESH_NET_FN = /* wgsl */ `{body}`;\n')
    print('exported', EXPORT, 'to', WEIGHTS_TS)

# The sheet: held-out frames lit the same way three times over. The game's old shading for reference, then the teacher
# and each network under one made-up rig: the light by the eye in warm white, a second light in red, a little surround.
RIG = [(0, np.array([1.0, 0.96, 0.9]) * 0.9), (1, np.array([1.0, 0.2, 0.15]) * 0.6), (None, np.array([0.05, 0.05, 0.06]))]
show_tm = lambda x: np.clip(x, 0, 1) ** (1 / 2.2)
show = [p for p in val_wounds if frame_id(p)[1] in (0, 5, 2)] + [p for p in val_views if frame_id(p)[0] in (0, 3)][:2]
rows = []
for p in show:
    f = load(p)
    hit = f['hit'][..., None]
    lit = lambda fn: sum(fn(light) * colour for light, colour in RIG) * hit
    teacher = lit(lambda light: target(f, light) ** 2)
    tiles = [show_tm(f['old'] * hit)] + [show_tm(lit(lambda light, n=name: predict(trained[n], f, light))) for name in MODELS] + [show_tm(teacher)]
    row = np.concatenate(tiles, 1)
    rows.append(row)
    Image.fromarray((row * 255).astype(np.uint8)).save(f'{OUT}/row{TAG}-w{frame_id(p)[0]}c{frame_id(p)[1]}.png')
if rows:
    Image.fromarray((np.concatenate(rows, 0) * 255).astype(np.uint8)).save(f'{OUT}/sheet{TAG}.png')
print('wrote', OUT)
