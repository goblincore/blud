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
import time

import numpy as np
from PIL import Image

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


def init(sizes):
    return [(rng.normal(0, np.sqrt(2 / a), (a, b)).astype(np.float32), np.zeros(b, np.float32)) for a, b in zip(sizes[:-1], sizes[1:])]


def forward(params, x):
    acts = [x]
    for k, (w, b) in enumerate(params):
        x = x @ w + b
        if k < len(params) - 1:
            x = np.maximum(x, 0.01 * x)                   # leaky ReLU
        acts.append(x)
    return acts


def train(hidden):
    params = init([Xn.shape[1], *hidden, 3])
    m = [(np.zeros_like(w), np.zeros_like(b)) for w, b in params]
    v = [(np.zeros_like(w), np.zeros_like(b)) for w, b in params]
    t0 = time.time()
    for step in range(1, STEPS + 1):
        lr = 3e-3 * 0.5 * (1 + np.cos(np.pi * step / STEPS)) + 1e-5
        i = rng.integers(0, len(Xn), 8192)
        acts = forward(params, Xn[i])
        diff = acts[-1] - Y[i]
        g = np.clip(diff / 0.02, -1, 1) / diff.size       # Huber: an L1 that is smooth within 0.02
        for k in range(len(params) - 1, -1, -1):
            w, b = params[k]
            gw, gb = acts[k].T @ g, g.sum(0)
            if k > 0:
                g = (g @ w.T) * np.where(acts[k] > 0, 1.0, 0.01)
            for j, (p_, g_) in enumerate(((w, gw), (b, gb))):
                m[k][j][...] = 0.9 * m[k][j] + 0.1 * g_
                v[k][j][...] = 0.999 * v[k][j] + 0.001 * g_ * g_
                p_ -= lr * (m[k][j] / (1 - 0.9 ** step)) / (np.sqrt(v[k][j] / (1 - 0.999 ** step)) + 1e-8)
        if step % 3000 == 0:
            print(f'  step {step}: batch L1 {np.abs(diff).mean():.4f}  ({time.time() - t0:.0f} s)', flush=True)
    return params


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


def weights(params):
    return int(sum(w.size + b.size for w, b in params))


def wgsl(params):
    """The network as one WGSL function, the input scaling folded into its first layer."""
    lay = [(w.astype(np.float64).copy(), b.astype(np.float64).copy()) for w, b in params]
    w0, b0 = lay[0]
    lay[0] = (w0 / sd[:, None], b0 - (mu / sd) @ w0)
    num = lambda x: (lambda s: s if ('.' in s or 'e' in s) else s + '.0')(f'{float(x):.6g}')
    vec = lambda a: f'vec{len(a)}<f32>({", ".join(num(x) for x in a)})'
    n_in = len(INPUTS)
    out = [f'fn fleshNet(x: array<f32, {n_in}>) -> vec3<f32> {{']
    names = []
    for i in range(0, n_in, 4):
        parts = [f'x[{j}]' if j < n_in else '0.0' for j in range(i, i + 4)]
        out.append(f'  let a{i // 4} = vec4<f32>({", ".join(parts)});'); names.append(f'a{i // 4}')
    for k, (w, b) in enumerate(lay):
        w = np.concatenate([w, np.zeros((len(names) * 4 - len(w), w.shape[1]))])
        last = k == len(lay) - 1
        nxt = []
        for o in range(0, w.shape[1], 3 if last else 4):
            width = 3 if last else 4
            terms = [vec(b[o:o + width])]
            for i, nm in enumerate(names):
                block = w[4 * i:4 * i + 4, o:o + width]                    # a row an input, a column an output
                terms.append(f'mat4x{width}<f32>({", ".join(num(x) for x in block.ravel())}) * {nm}')
            name = 'o' if last else f'h{k}_{o // 4}'
            out.append(f'  {"let" if last else "var"} {name} = {" + ".join(terms)};')
            if not last:
                out.append(f'  {name} = max({name}, 0.01 * {name});')
            nxt.append(name)
        names = nxt
    out += ['  let r = max(o, vec3<f32>(0.0));', '  return r * r;', '}']
    return '\n'.join(out)


report, trained = {}, {}
for name, hidden in MODELS.items():
    print(f'model {name}')
    params = train(hidden)
    trained[name] = params
    report[name] = dict(weights=weights(params), unseen_views=score(params, val_views), unseen_wounds=score(params, val_wounds))
    print(' ', json.dumps(report[name]))
    json.dump(dict(inputs=INPUTS, mean=mu.tolist(), std=sd.tolist(), activation='leaky_relu 0.01', output='max(o, 0)^2',
                   layers=[dict(w=w.tolist(), b=b.tolist()) for w, b in params]), open(f'{OUT}/flesh-net{TAG}-{name}.json', 'w'))
json.dump(dict(steps=STEPS, lessons=int(len(X)), frames=dict(train=len(train_p), unseen_views=len(val_views), unseen_wounds=len(val_wounds)),
               models=report), open(f'{OUT}/report{TAG}.json', 'w'), indent=1)

if EXPORT:
    body = wgsl(trained[EXPORT])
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
