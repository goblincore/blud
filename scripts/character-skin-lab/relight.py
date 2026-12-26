"""Offline paired-light experiment. Run from the Blud root, after relight-capture.mjs."""
import argparse
import gzip
import json
from pathlib import Path

import numpy as np
import torch
from torch import nn
from PIL import Image

TRAIN = ('left', 'right', 'high', 'low', 'dim', 'off')
TEST = (*TRAIN, 'diagonal')
ASSETS = Path('public/assets/character-skin-lab')


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-8)


def dot(a, b):
    return (a*b).sum(-1)


def geometry(mask, depth, fx, fy):
    """Right-handed camera coordinates. Do not differentiate through a depth step."""
    h, w = mask.shape
    y, x = np.indices((h, w), dtype=np.float32)
    rays = np.stack(((2*(x+.5)/w-1)/fx, (1-2*(y+.5)/h)/fy, -np.ones_like(x)), -1)
    points = rays * depth[..., None]
    p = points[mask]
    tangents = []
    for axis in (1, 0):
        delta = np.zeros_like(p)
        for step in (-2, -1, 1, 2):
            q = np.roll(points, -step, axis=axis)[mask]
            good = (abs(q[:, 2]-p[:, 2]) < .045) & (q[:, 2] < 0)
            good &= ((x, y)[1-axis][mask]+step >= 0) & ((x, y)[1-axis][mask]+step < mask.shape[axis])
            delta[good] += step*(q[good]-p[good])
        tangents.append(delta)
    normal = unit(np.cross(tangents[1], tangents[0]))
    invalid = dot(normal, normal) < .5
    normal[invalid] = -unit(p[invalid])
    return p, normal


def read_group(path):
    meta = json.loads(path.read_text())
    frames = {}
    for desc in meta['frames']:
        name = desc['lamp']['name']
        with gzip.open(path.with_name(path.stem+'-'+name+'.bin.gz')) as f:
            data = np.frombuffer(f.read(), np.uint32).reshape(-1, 5)
        h, w = desc['height'], desc['width']
        idx = data[:, 0]
        values = data[:, 1:].view(np.float32)
        if not np.isfinite(values).all() or np.any(np.diff(idx.astype('int64')) <= 0):
            raise ValueError(f'Invalid hit buffer in {path} {name}')
        if name == 'front':
            first = data
            mask = np.zeros((h, w), bool)
            mask.flat[idx] = True
            inv = desc['projectionInverse']
            depth = np.zeros((h, w), np.float32)
            depth[mask] = -inv[14]/(inv[11]*values[:, 3] + inv[15])
            geom = geometry(mask, depth, 1/inv[0], 1/inv[5])
        if not np.array_equal(data[:, [0, 4]], first[:, [0, 4]]):
            raise ValueError(f'Pixel or depth mismatch in {path} {name}')
        if name == 'repeat' and not np.array_equal(first, data):
            raise ValueError(f'Frontal render drifted in {path}')
        frames[name] = (desc, np.sqrt(values[:, :3].clip(0, 1)))
    if set(frames) != {'front', *TEST, 'repeat'}:
        raise ValueError(f'Incomplete light set in {path}')
    return mask, geom, frames


def features(geom, source, lamp):
    p, n = geom
    v = -unit(p)
    light = np.asarray(lamp['position'], np.float32)-p
    l = unit(light)
    nl, nv = dot(n, l), dot(n, v)
    # All foreground hits are inside the wide cone for these views.
    gate, inner, outer, reach = lamp['config']
    fall = ((dot(-l, np.asarray(lamp['axis'], np.float32))-outer)/(inner-outer)).clip(0, 1)
    beam = gate * fall**2 * (1-np.linalg.norm(light, axis=1)/reach).clip(0, 1)**2
    front = (1-np.linalg.norm(p, axis=1)/reach).clip(0, 1)**2
    power = beam / np.maximum(front, .001)
    angle = np.linalg.norm(l-v, axis=1)
    # The last feature forces an exact identity under the original light.
    change = np.minimum(1, angle+abs(1-power)*1.5)
    return np.column_stack((source, nv, nl, dot(n, unit(v+l)), nl-nv,
                            power, angle, change)).astype(np.float32)


def predict(model, x):
    # Learn one bounded exposure change. Preserve painted RGB ratios, even on novel looks.
    gain = (model(x).clamp(-2.8, 1.15) * x[:, -1:]).exp()
    return (x[:, :3]*gain).clamp(0, 1)


def train(paths, steps):
    rng = np.random.default_rng(37)
    samples = []
    for path in paths:
        mask, geom, frames = read_group(path)
        for name in TRAIN:
            desc, target = frames[name]
            ix = rng.choice(len(target), 6000, replace=False)
            x = features(tuple(a[ix] for a in geom), frames['front'][1][ix], desc)
            samples.append(np.column_stack((x, target[ix])))
    data = torch.from_numpy(np.concatenate(samples))
    torch.manual_seed(37)
    models = {'linear': nn.Linear(10, 1),
              'neural': nn.Sequential(nn.Linear(10, 24), nn.SiLU(), nn.Linear(24, 16), nn.SiLU(), nn.Linear(16, 1))}
    optim = torch.optim.Adam([p for model in models.values() for p in model.parameters()], lr=.008)
    for step in range(steps):
        batch = data[torch.randint(len(data), (2048,))]
        optim.zero_grad()
        loss = sum(nn.functional.smooth_l1_loss(predict(m, batch[:, :10]), batch[:, 10:], beta=.06)
                   for m in models.values())
        loss.backward()
        optim.step()
    print(len(data), 'training samples,', sum(p.numel() for p in models['neural'].parameters()), 'neural parameters')
    return models


def picture(mask, color):
    out = np.full((*mask.shape, 3), (18, 16, 16), np.uint8)
    out[mask] = np.rint(color.clip(0, 1)*255).astype(np.uint8)
    return Image.fromarray(out)


@torch.no_grad()
def evaluate(paths, models, out):
    rows = []
    for path in paths:
        mask, geom, frames = read_group(path)
        source = frames['front'][1]
        for name in ('front', *TEST):
            desc, target = frames[name]
            x = torch.from_numpy(features(geom, source, desc))
            predictions = {k: predict(m, x).numpy() for k, m in models.items()}
            if name == 'front':
                if not np.allclose(predictions['neural'], source, atol=1e-5):
                    raise ValueError('Identity failed')
                continue
            row = {'view':path.stem, 'lamp':name, 'pixels':len(source)}
            for k, pred in {'unchanged':source, **predictions}.items():
                row[k] = float(np.mean(np.abs(pred-target))*255)
            rows.append(row)
            if path.stem == 'hollow-1':
                comparison = [picture(mask, z) for z in (source, predictions['linear'], predictions['neural'], target)]
                Image.fromarray(np.concatenate(comparison, axis=1)).save(out/(name+'.png'))
    (out/'metrics.json').write_text(json.dumps(rows, indent=2))
    for label in (*TEST, 'all'):
        subset = [r for r in rows if r['lamp'] == label or label == 'all']
        print(label, {k:round(float(np.mean([r[k] for r in subset])), 2) for k in ('unchanged','linear','neural')})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path('.lab-tmp/relight'))
    parser.add_argument('--steps', type=int, default=2200)
    args = parser.parse_args()
    torch.set_num_threads(2)
    out = args.root/'results'
    out.mkdir(parents=True, exist_ok=True)
    def views(skins):
        return [args.root/'data'/f'{skin}-{i}.json' for skin in skins for i in range(4)]
    models = train(views(['ivory','red','grin']), args.steps)
    torch.save(models['neural'].state_dict(), out/'relight.pt')
    evaluate(views(['hollow']), models, out)


if __name__ == '__main__':
    main()
