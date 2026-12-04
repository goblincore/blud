# docs/dev-notes/2026-12-03-trooper/combo.py
#
# A PICKED MIX, repainted (2026-12-04). The owner, on the sci-fi round: "they all feel not enough flesh ... maybe
# rotted up top and the head of gothic up top and body parts of reliquary up top". Every painting in a round shares
# one frame (the same views, the same pixels), so the parts can be cut straight out of each and pasted together:
#   - the head (above the neck) from one painting,
#   - the chest (the torso between the waist and the neck, inside the shoulders) from another,
#   - everything else (pauldrons, arms, legs) from a third,
# with feathered masks; then SD 1.5 repaints the collage lightly (img2img, strength ~0.55, the same depth) to blend
# the seams and push the flesh the owner asked for between the plates.
#
#   <venv python> docs/dev-notes/2026-12-03-trooper/combo.py <views> <out> --head A.png --chest B.png --rest C.png \
#     [--base nohelm] [--seeds 0,1,2,3] [--far 0.55]
import argparse
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '2026-12-01-generated-skins'))
from skin_common import load_pipe  # noqa: E402

ROOT = os.environ.get('SD_ROOT', os.path.expanduser('~/.cache/blud-sd'))
MPP, Y0, W, H = 0.00251723, 0.95990217, 512, 768   # the front view's pixels (kit_views.py)
PROMPT = ('rotting green exo-armour with bone spikes, black ribcage chest plate, skull face, grey dead flesh and raw '
          'red muscle bulging out between the plates, sinew, blood, hulking undead space soldier, horror game '
          'character concept art, full body, grey background')
NEG = ('medieval, knight, fantasy, chainmail, clothes, text, watermark, cartoon, anime, clean, chrome, robot, gun, '
       'weapon, cape, blurry, cropped, multiple people, scenery')

ap = argparse.ArgumentParser()
ap.add_argument('views'); ap.add_argument('out')
ap.add_argument('--head', required=True); ap.add_argument('--chest', required=True); ap.add_argument('--rest', required=True)
ap.add_argument('--base', default='nohelm'); ap.add_argument('--seeds', default='0,1,2,3')
ap.add_argument('--far', type=float, default=0.55); ap.add_argument('--hold', type=float, default=0.6)
ap.add_argument('--prompt', default=PROMPT); ap.add_argument('--tag', default='combo')
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)


def py(y): return H / 2 - (y - Y0) / MPP - 0.5
def px(x): return x / MPP + W / 2 - 0.5


def box(x0, x1, y0, y1, feather=10):
    m = Image.new('L', (W, H), 0)
    m.paste(255, (int(px(x0)), int(py(y1)), int(px(x1)), int(py(y0))))
    return np.asarray(m.filter(ImageFilter.GaussianBlur(feather)), np.float32)[..., None] / 255


ims = {k: np.asarray(Image.open(getattr(a, k)).convert('RGB'), np.float32) for k in ('head', 'chest', 'rest')}
mh = box(-0.13, 0.13, 1.625, 2.2, 8)                 # above the neck (skull bone from 1.627)
mc = box(-0.165, 0.165, 1.17, 1.625, 10) * (1 - mh)  # the torso inside the shoulders, waist to neck
col = ims['rest'] * (1 - mh - mc) + ims['chest'] * mc + ims['head'] * mh
collage = Image.fromarray(np.clip(col, 0, 255).astype(np.uint8))
collage.save(f'{a.out}/{a.tag}-collage.png')

import torch  # noqa: E402
pipe = load_pipe(ROOT)
stem = {'bare': 'trooper', 'nohelm': 'trooper-nohelm', 'kitted': 'trooper-kitted'}[a.base]
depth = Image.open(f'{a.views}/{stem}-view0-depth.png').convert('RGB')
for s in map(int, a.seeds.split(',')):
    img = pipe(prompt=a.prompt, negative_prompt=NEG, image=collage, control_image=depth, strength=a.far,
               controlnet_conditioning_scale=a.hold, control_guidance_end=0.6, num_inference_steps=30,
               guidance_scale=7.5, generator=torch.Generator('cpu').manual_seed(s)).images[0]
    img.save(f'{a.out}/{a.tag}-{s}.png'); print(f'{a.out}/{a.tag}-{s}.png', flush=True)
print('COMBO-DONE', flush=True)
