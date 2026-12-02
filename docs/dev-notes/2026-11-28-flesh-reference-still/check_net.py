# docs/dev-notes/2026-11-28-flesh-reference-still/check_net.py
#
# PARITY: does the network the game compiled answer what the trainer's copy answers? Reads a frame captured with
# NET_PARITY=1 (the shader's inputs, its two answers, the light it ran for), runs the trained JSON on those inputs in
# numpy, and reports the difference. A large difference means the shader fills the inputs differently from the
# trainer, or the generated WGSL is wrong.
#
#   NET_PARITY=1 SET_ONLY=7 SET_CAMS=2 ... node capture-net.mjs 5397 9397 .lab-tmp/neural/parity
#   python3 docs/dev-notes/2026-11-28-flesh-reference-still/check_net.py .lab-tmp/neural/parity/w7/c0 .lab-tmp/neural/fleshnet/flesh-net-32x3.json
import json
import sys

import numpy as np

d, net = sys.argv[1], json.load(open(sys.argv[2]))
meta = json.load(open(f'{d}/meta.json'))
W, H = meta['sizes']['f0']['w'], meta['sizes']['f0']['h']
P = np.array(meta['projection'], dtype=np.float64).reshape(4, 4).T
C = np.array(meta['camera'], dtype=np.float64).reshape(4, 4).T
rd = lambda n: np.fromfile(f'{d}/{n}.f32', dtype=np.float32).reshape(H, W, 4).astype(np.float64)
f0, f1, f2, f3, nb, nc, key, amb, ldir = (rd(n) for n in ('f0', 'f1', 'f2', 'f3', 'nb', 'nc', 'key', 'ambnet', 'ldir'))
depth = f0[..., 3]
viewz = -P[2, 3] / (depth + P[2, 2])
hit = (depth < 1.0) & (f3[..., 2] > 0.5)
xs = ((np.arange(W) + 0.5) / W * 2 - 1)[None, :]
ys = (1 - (np.arange(H) + 0.5) / H * 2)[:, None]
pv = np.stack([np.broadcast_to(xs, (H, W)) / P[0, 0] * -viewz, np.broadcast_to(ys, (H, W)) / P[1, 1] * -viewz, viewz], -1)
pw = pv @ C[:3, :3].T + C[:3, 3]
unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)
v, nb, nc, l = unit(C[:3, 3] - pw), nb[..., :3], nc[..., :3], ldir[..., :3]
feat = np.concatenate([f0[..., :3], f1[..., :3], f2[..., :3], f3[..., :2]], -1)
nbv, ncv, zero = (nb * v).sum(-1), (nc * v).sum(-1), np.zeros((H, W))
h = unit(l + v)
ch = np.clip((nc * h).sum(-1), 0, 1)
lit = [(nb * l).sum(-1), (nc * l).sum(-1), ch ** 64.0, ch ** 1200.0, np.clip((nb * h).sum(-1), 0, 1) ** 20.0, zero]


def run(tail):
    x = (np.concatenate([feat, np.stack([nbv, ncv, *tail], -1)], -1) - np.array(net['mean'])) / np.array(net['std'])
    for k, layer in enumerate(net['layers']):
        x = x @ np.array(layer['w']) + np.array(layer['b'])
        if k < len(net['layers']) - 1:
            x = np.maximum(x, 0.01 * x)
    return np.maximum(x, 0) ** 2


for name, got, want in (('ambient', amb[..., :3], run([zero, zero, zero, zero, zero, zero + 1])), ('dominant light', key[..., :3], run(lit))):
    e = np.abs(got - want)[hit]
    print(f'{name}: game mean {got[hit].mean():.4f}, trainer mean {want[hit].mean():.4f}, mean abs difference {e.mean():.5f}, '
          f'95th percentile {np.percentile(e, 95):.5f}, worst {e.max():.3f}')
print('light direction length', np.linalg.norm(l, axis=-1)[hit].mean().round(4), ' flesh texels', int(hit.sum()))
