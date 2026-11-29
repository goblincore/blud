# docs/dev-notes/2026-11-28-flesh-reference-still/train_mlp.py
#
# THE STUDENT: a small per-texel network (an MLP: no neighbours, one pass a texel) trained to turn make_pairs.py's
# inputs into render_teacher.py's picture. Plain numpy, so it runs wherever the rest of this folder does.
#
# HELD OUT, never trained on: the whole of the last wound set (wounds it has not seen), and two cameras of every
# other set (views it has not seen). The numbers and the sheet are from those.
#
#   python3 docs/dev-notes/2026-11-28-flesh-reference-still/train_mlp.py .lab-tmp/neural/set .lab-tmp/neural/net [steps=12000]
import glob
import json
import os
import sys
import time

import numpy as np
from PIL import Image

ROOT, OUT = sys.argv[1], sys.argv[2]
STEPS = int(sys.argv[3]) if len(sys.argv) > 3 else 12000
VAL_CAMS = {4, 10}
MODELS = {'16x2': [16, 16], '32x3': [32, 32, 32], '64x3': [64, 64, 64]}
DROP = os.environ.get('DROP', '')                      # input names to leave out, comma separated (an ablation)
TAG = os.environ.get('TAG', '')
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(3)


def frame_id(p):
    d = os.path.dirname(p)
    return int(os.path.basename(os.path.dirname(d))[1:]), int(os.path.basename(d)[1:])


LIT = os.environ.get('LIT', '0') == '1'
LIGHTS = dict(torch=(0.22, 0.16, 0.0), red=(-1.5, 0.25, -0.5), cool=(1.3, 0.9, -0.1))     # where render_teacher.py hangs them, in view space
LIT_NAMES = ['t_ndl', 't_cone', 't_spec_coat_lo', 't_spec_coat_hi', 't_spec_base', 'r_ndl', 'r_spec_coat', 'c_spec_coat']


def lit_terms(x):
    """CHEAP LIT TERMS (LIT=1): what an ordinary shader works out for a light anyway, handed to the network as inputs.
    A small network cannot draw a tight highlight out of a normal by itself; it can scale one it is given."""
    nb, nc, pos = x[..., 0:3], x[..., 3:6], x[..., 6:9]
    v = -pos / np.maximum(np.linalg.norm(pos, axis=-1, keepdims=True), 1e-6)
    out = []

    def one(light):
        l = np.asarray(light, np.float32) - pos
        l = l / np.maximum(np.linalg.norm(l, axis=-1, keepdims=True), 1e-6)
        h = l + v
        h = h / np.maximum(np.linalg.norm(h, axis=-1, keepdims=True), 1e-6)
        return l, np.clip((nb * l).sum(-1), 0, 1), np.clip((nc * h).sum(-1), 0, 1), np.clip((nb * h).sum(-1), 0, 1)

    l, ndl, nch, nbh = one(LIGHTS['torch'])
    axis = np.array([-0.22, -0.16, -1.0], np.float32); axis /= np.linalg.norm(axis)
    out += [ndl, np.clip((-l * axis).sum(-1), 0, 1) ** 8, nch ** 48, nch ** 700, nbh ** 30]
    _, ndl, nch, _ = one(LIGHTS['red']); out += [ndl, nch ** 24]
    _, _, nch, _ = one(LIGHTS['cool']); out += [nch ** 24]
    return np.stack(out, -1).astype(np.float32)


def load(p):
    z = np.load(p)
    hit = z['hit']
    inner = hit.copy()                                   # the outermost texels of the body show the wall in the teacher
    inner[1:] &= hit[:-1]; inner[:-1] &= hit[1:]; inner[:, 1:] &= hit[:, :-1]; inner[:, :-1] &= hit[:, 1:]
    y = np.asarray(Image.open(os.path.join(os.path.dirname(p), 'target.png')).convert('RGB'), dtype=np.float32) / 255
    x, nm = z['x'], list(z['names'])
    if LIT:
        x, nm = np.concatenate([x, lit_terms(x) * hit[..., None]], -1), nm + LIT_NAMES
    return x, y, hit, inner, nm


paths = sorted(p for p in glob.glob(f'{ROOT}/w*/c*/ch.npz') if os.path.exists(os.path.join(os.path.dirname(p), 'target.png')))
sets = sorted({frame_id(p)[0] for p in paths})
val_set = sets[-1]
train_p = [p for p in paths if frame_id(p)[0] != val_set and frame_id(p)[1] not in VAL_CAMS]
val_views = [p for p in paths if frame_id(p)[0] != val_set and frame_id(p)[1] in VAL_CAMS]
val_wounds = [p for p in paths if frame_id(p)[0] == val_set]
print(f'{len(paths)} frames: train {len(train_p)}, unseen views {len(val_views)}, unseen wounds {len(val_wounds)} (set {val_set})')

names = load(paths[0])[4]
keep = [i for i, n in enumerate(names) if n not in DROP.split(',')]
wi, ti, si = names.index('wm'), names.index('thick'), names.index('stain')
X, Y = [], []
for p in train_p:
    x, y, hit, inner, _ = load(p)
    xs, ys = x[inner], y[inner]
    # The wounded and bloody texels are a small share of a body and all of the question: draw them more often.
    w = 1.0 + 3.0 * ((xs[:, wi] > 0.1) | (xs[:, ti] > 0.1) | (xs[:, si] > 0.2))
    pick = rng.choice(len(xs), size=min(len(xs), 60000), replace=False, p=w / w.sum())
    X.append(xs[pick][:, keep]); Y.append(ys[pick])
X, Y = np.concatenate(X), np.concatenate(Y)
mu, sd = X.mean(0), X.std(0) + 1e-6
Xn = ((X - mu) / sd).astype(np.float32)
print(f'{len(X)} training texels, {X.shape[1]} inputs')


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


def predict(params, p):
    x, y, hit, inner, _ = load(p)
    out = y.copy()
    out[hit] = np.clip(forward(params, ((x[hit][:, keep] - mu) / sd).astype(np.float32))[-1], 0, 1)
    return out, y, hit, inner, x


def score(params, group):
    """Mean absolute error and PSNR over the body's texels, and the same over the wounded and bloody ones alone."""
    e_all, e_w = [], []
    for p in group:
        out, y, hit, inner, x = predict(params, p)
        d = np.abs(out - y)
        e_all.append(d[inner]); e_w.append(d[inner & ((x[..., wi] > 0.1) | (x[..., ti] > 0.1))])
    a, w = np.concatenate(e_all), np.concatenate(e_w)
    psnr = lambda e: float(-10 * np.log10((e ** 2).mean()))
    return dict(l1=float(a.mean()), psnr=psnr(a), l1_wound=float(w.mean()), psnr_wound=psnr(w))


def weights(params):
    return int(sum(w.size + b.size for w, b in params))


report, trained = {}, {}
for name, hidden in MODELS.items():
    print(f'model {name}')
    params = train(hidden)
    trained[name] = params
    report[name] = dict(weights=weights(params), unseen_views=score(params, val_views), unseen_wounds=score(params, val_wounds))
    print(' ', json.dumps(report[name]))
    json.dump(dict(names=[names[i] for i in keep], mean=mu.tolist(), std=sd.tolist(), activation='leaky_relu 0.01',
                   layers=[dict(w=w.tolist(), b=b.tolist()) for w, b in params]), open(f'{OUT}/mlp-{name}{TAG}.json', 'w'))
json.dump(dict(steps=STEPS, drop=DROP, frames=dict(train=len(train_p), unseen_views=len(val_views), unseen_wounds=len(val_wounds)), models=report),
          open(f'{OUT}/report{TAG}.json', 'w'), indent=1)

# The sheet: the game's own frame, each network, the teacher. Unseen wounds on top, unseen views below.
show = [p for p in val_wounds if frame_id(p)[1] in (0, 5, 2)] + [p for p in val_views if frame_id(p)[0] in (0, 3)][:2]
rows = []
for p in show:
    game = np.fromfile(os.path.join(os.path.dirname(p), 'beauty.f32'), dtype=np.float32).reshape(600, 800, 4)[..., :3]
    tiles = [np.clip(game, 0, 1) ** (1 / 2.2)]
    for name in MODELS:
        tiles.append(predict(trained[name], p)[0])
    tiles.append(predict(trained[name], p)[1])
    rows.append(np.concatenate(tiles, 1))
    Image.fromarray((np.concatenate(tiles, 1) * 255).astype(np.uint8)).save(f'{OUT}/row{TAG}-w{frame_id(p)[0]}c{frame_id(p)[1]}.png')
Image.fromarray((np.concatenate(rows, 0) * 255).astype(np.uint8)).save(f'{OUT}/sheet{TAG}.png')
print('wrote', OUT)
