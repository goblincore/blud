"""Build a standalone comparison from the measured views and existing SD captures."""
import base64
import io
import json
from pathlib import Path

import numpy as np
import torch
from torch import nn

from relight import ASSETS, TEST, features, geometry, picture, predict, read_group


def encode(image):
    buf = io.BytesIO()
    image.save(buf, 'WEBP', quality=96)
    return 'data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode()


def archive(key):
    look = json.loads((ASSETS / (key+'.json')).read_text())
    samples = np.array(look['samples'], np.uint32).reshape(-1, 3)
    h, w = look['height'], look['width']
    idx, color, bits = samples.T
    mask = np.zeros((h, w), bool)
    mask.flat[idx] = True
    depth = np.zeros_like(mask, np.float32)
    depth.flat[idx] = 1/bits.view(np.float32)
    vp = np.array(look['vp']).reshape(4, 4).T
    fx, fy = np.linalg.norm(vp[:2, :3], axis=1)
    rgb = ((color[:, None] >> np.array([0, 8, 16],np.uint32)) & 255).astype(np.float32)/255
    if 'portrait' in look:
        region = 1 + next(i for i,r in enumerate(look['actor']['regions']) if r['limb']=='head')
        detail = np.array(look['portrait'], np.uint32).view(np.uint8).reshape(-1, 4, 4)
        rgb[color >> 28 == region] = detail[:, :, :3].mean(1)/255
    # Use the saved color as a display-domain proxy for a frontal bake.
    # Its original illuminant and reflectance are unknown.
    return mask, geometry(mask, depth, fx, fy), rgb


@torch.no_grad()
def preview(root):
    out = root/'results'
    torch.set_num_threads(2)
    net = nn.Sequential(nn.Linear(10, 24), nn.SiLU(), nn.Linear(24, 16), nn.SiLU(), nn.Linear(16, 1))
    net.load_state_dict(torch.load(out/'relight.pt', weights_only=True))
    examples = {}
    for title, key in [('Hollow · native',None), ('Ember · mask','pair-mask'),
                       ('Hollow · SD','hollow-teeth'), ('Pale · SD','pair-2')]:
        if not key:
            mask, geom, frames = read_group(root/'data/hollow-1.json')
            source = frames['front'][1]
        else:
            mask, geom, source = archive(key)
        p, n = geom
        center = np.median(p, axis=0)
        r = -center[2]
        y, x = np.nonzero(mask)
        box = (int(x.min()), int(y.min()), int(x.max()+1), int(y.max()+1))
        def paint(arr):
            return encode(picture(mask, arr).crop(box))
        obj = {'front':paint(source), 'pred':{}, 'target':{}}
        for name in TEST:
            lamp, target = frames[name]
            if key:
                # Aim at the archived subject, which need not be centered on screen.
                lamp = dict(lamp, position=(center-r*np.asarray(lamp['axis'])).tolist())
            else:
                obj['target'][name] = paint(target)
            result = predict(net, torch.from_numpy(features(geom, source, lamp))).numpy()
            obj['pred'][name] = paint(result)
        examples[title] = obj
    template = Path(__file__).with_name('relight-preview.html').read_text()
    (out/'preview.html').write_text(template.replace('/* DATA */{}', json.dumps(examples)))


if __name__ == '__main__':
    preview(Path('.lab-tmp/relight'))
