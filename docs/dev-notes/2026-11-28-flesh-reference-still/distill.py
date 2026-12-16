"""Distill the shipped FleshNet into a smaller WGSL function using capture-net.mjs frames."""
import argparse
import json
from pathlib import Path
import re

import numpy as np

from net_common import forward, train, weights, wgsl

LIGHT = Path('src/lab/sdf-zombie/webgpu/march/body/blocks/light')
SETS = (0, 1, 3, 7)
CAMS = range(8)
VALIDATION = (4, 6)


def read_weights(text):
    """Read input-normalized matrices as compiled, including WGSL's column order."""
    layers = {}
    for name, expr in re.findall(r'(?:var|let) (h\d+_\d+|o) = (.*?);', text):
        block = [np.fromstring(v, sep=',', dtype=np.float32)
                 for v in re.findall(r'(?:vec[34]|mat4x[34])<f32>\(([^)]+)\)', expr)]
        bias = block[0]
        w = np.concatenate(block[1:]).reshape(-1, len(bias))
        layers.setdefault(name.split('_')[0], []).append((w, bias))
    params = []
    n = 19
    for blocks in layers.values():
        w = np.concatenate([b[0] for b in blocks], 1)
        assert n <= len(w) < n + 4 and not np.any(w[n:])
        params.append((w[:n], np.concatenate([b[1] for b in blocks])))
        n = w.shape[1]
    assert n == 3
    return params


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def frame(path, rng, training):
    """Return sampled shader inputs and square roots of captured linear light responses."""
    meta = json.loads((path / 'meta.json').read_text())
    size = meta['sizes']['f0']
    w, h = size['w'], size['h']
    def read(name):
        return np.fromfile(path / (name + '.f32'), np.float32).reshape(h, w, 4)

    f0, f1, f2, f3 = map(read, ('f0', 'f1', 'f2', 'f3'))
    y, x = np.nonzero((f0[..., 3] < 1) & (f3[..., 2] > 0.5))
    if not len(x):
        raise ValueError(f'no flesh in {path}')
    if training:
        wound = (f0[y, x, 0] > .1) | (f1[y, x, 2] > .1) | (f2[y, x, 0] > .2)
        prob = 1 + 3 * wound
        picks = rng.choice(len(x), 16000, p=prob / prob.sum())
        x, y = x[picks], y[picks]
    feat = np.concatenate([a[y, x, :3] for a in (f0, f1, f2)] + [f3[y, x, :2]], 1)
    nb, nc, light, key, amb = (read(k)[y, x, :3] for k in ('nb', 'nc', 'ldir', 'key', 'ambnet'))
    proj = np.array(meta['projection']).reshape(4, 4).T
    camera = np.array(meta['camera']).reshape(4, 4).T
    ray = np.stack([(1 - (x + .5) * 2 / w) / proj[0, 0],
                    ((y + .5) * 2 / h - 1) / proj[1, 1], np.ones(len(x))], 1)
    view = unit(ray @ camera[:3, :3].T).astype(np.float32)
    dot = lambda a, b: (a * b).sum(1)
    base = np.column_stack((feat, dot(nb, view), dot(nc, view)))
    def direct(l):
        half = unit(l + view)
        coat = dot(nc, half).clip(0, 1)
        return np.column_stack((base, dot(nb, l), dot(nc, l), coat**64, coat**1200,
                                dot(nb, half).clip(0, 1)**20, np.zeros_like(coat)))

    ambient = np.zeros((len(x), 19), np.float32)
    ambient[:, :13] = base
    ambient[:, 18] = 1
    xs = [ambient, direct(light)]
    ys = [np.sqrt(np.maximum(v, 0)) for v in (amb, key)]
    if training:
        # Cover light directions absent from the room, including near-mirror reflections.
        reflection = 2 * dot(nc, view)[:, None] * nc - view
        noise = rng.normal(size=view.shape).astype(np.float32)
        xs.extend([direct(unit(noise)), direct(unit(reflection + .12 * noise))])
    return xs, ys


def predict(net, x):
    return np.maximum(forward(net, x)[-1], 0)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('root', type=Path)
    p.add_argument('out', type=Path)
    p.add_argument('--width', type=int, default=16, choices=[8, 12, 16, 20])
    p.add_argument('--steps', type=int, default=12000)
    args = p.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    teacher = read_weights((LIGHT / 'flesh-net-weights.ts').read_text())
    rng = np.random.default_rng(46)
    training, labels, errors = [], [], []
    for s in SETS[:-1]:
        for c in CAMS:
            if c in VALIDATION:
                continue
            xs, ys = frame(args.root / f'w{s}/c{c}', rng, True)
            for i, x in enumerate(xs):
                y = predict(teacher, x)
                if i < 2:
                    errors.append(np.abs(y**2 - ys[i]**2).mean())
                training.append(x)
                labels.append(y)
    print('Mean teacher parity error (linear RGB)', np.mean(errors), flush=True)
    if not np.isfinite(errors).all() or max(errors) > .003:
        raise ValueError(f'Check input order, camera reconstruction or teacher weights: {max(errors)}')
    x, y = np.concatenate(training), np.concatenate(labels)
    del training, labels
    mu, sd = x.mean(0, dtype=np.float64), x.std(0, dtype=np.float64)
    sd[sd < .001] = 1e9
    # Normalize once. The exported function folds the transform into the first layer.
    x -= mu
    x /= sd
    params = train([args.width] * 2, x, y, rng, args.steps, batch_size=1536)
    body = wgsl(params, mu, sd)
    name = 'flesh-net-weights-lite.ts'
    (args.out / name).write_text(
        f'// {LIGHT}/{name}\n//\n// GENERATED by distill.py from FleshNet ({args.width}x2, {weights(params)} parameters).\n'
        f'export const FLESH_NET_FN = /* wgsl */ `{body}`;\n')
    student = read_weights(body)
    for split in ('views', 'wounds'):
        stats = {}
        for s in SETS:
            if (s == SETS[-1]) != (split == 'wounds'):
                continue
            for c in CAMS if split == 'wounds' else VALIDATION:
                xs, ys = frame(args.root / f'w{s}/c{c}', rng, False)
                for light, x, y in zip(('ambient', 'key'), xs, ys):
                    err = np.abs(predict(student, x) - y)
                    for region, mask in [('all', np.ones(len(x), bool)),
                                         ('wound', (x[:, 0] > .1) | (x[:, 5] > .1)),
                                         ('bright', y.max(1) > .75)]:
                        stats.setdefault((light, region), []).append(err[mask])
        for k, values in stats.items():
            e = np.concatenate(values)
            if len(e):
                print(split, *k, len(e), 'sqrt MAE %.5f p95 %.5f' % (e.mean(), np.percentile(e, 95)))


if __name__ == '__main__':
    main()
