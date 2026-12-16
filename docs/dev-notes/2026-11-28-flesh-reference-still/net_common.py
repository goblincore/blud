"""Shared NumPy training and WGSL export for the flesh lighting networks."""
import time

import numpy as np


def init(sizes, rng):
    return [(rng.normal(0, np.sqrt(2 / a), (a, b)).astype(np.float32), np.zeros(b, np.float32)) for a, b in zip(sizes[:-1], sizes[1:])]


def forward(params, x):
    acts = [x]
    for k, (w, b) in enumerate(params):
        x = x @ w + b
        if k < len(params) - 1:
            x = np.maximum(x, 0.01 * x)                   # leaky ReLU
        acts.append(x)
    return acts


def train(hidden, Xn, Y, rng, steps, batch_size=8192):
    params = init([Xn.shape[1], *hidden, 3], rng)
    m = [(np.zeros_like(w), np.zeros_like(b)) for w, b in params]
    v = [(np.zeros_like(w), np.zeros_like(b)) for w, b in params]
    t0 = time.time()
    for step in range(1, steps + 1):
        lr = 3e-3 * 0.5 * (1 + np.cos(np.pi * step / steps)) + 1e-5
        i = rng.integers(0, len(Xn), batch_size)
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


def weights(params):
    return int(sum(w.size + b.size for w, b in params))


def wgsl(params, mu, sd):
    """The network as one WGSL function, the input scaling folded into its first layer."""
    lay = [(w.astype(np.float64).copy(), b.astype(np.float64).copy()) for w, b in params]
    w0, b0 = lay[0]
    lay[0] = (w0 / sd[:, None], b0 - (mu / sd) @ w0)
    num = lambda x: (lambda s: s if ('.' in s or 'e' in s) else s + '.0')(f'{float(x):.6g}')
    vec = lambda a: f'vec{len(a)}<f32>({", ".join(num(x) for x in a)})'
    n_in = len(mu)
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
