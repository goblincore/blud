# docs/dev-notes/2026-12-03-trooper/concept.py
#
# CONCEPT PAINTINGS for a soldier variant in the zombie variants' language (2026-12-03; the owner: "a new version of
# the soldier ... more visually aligned with the visual language of the zombie variants", same animations, its own
# armour mesh, skin, face and proportions). Not an asset: pictures to choose a direction from before anything is
# built. Painted over the soldier's bare rest body (skin-views.ts, front and side) with SD 1.5 + its depth
# ControlNet, loose (strength high, depth held lightly) so the armour can be invented on the mannequin.
#
#   <venv python> docs/dev-notes/2026-12-03-trooper/concept.py <views dir> <out dir> [--looks a,b] [--seeds 0,1]
import argparse
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '2026-12-01-generated-skins'))
from skin_common import load_pipe  # noqa: E402

ROOT = os.environ.get('SD_ROOT', os.path.expanduser('~/.cache/blud-sd'))
STYLE = 'full body concept art of a horror game enemy, standing, plain grey background, dark grimy, detailed, '
NEG = ('text, watermark, logo, cartoon, anime, cute, clean, shiny, sci-fi, robot, gun, weapon, cape, cloak, '
       'frame, border, blurry, cropped, multiple people, background scenery, handsome')
LOOKS = {
    # The dead conscript: the soldier as the zombie got him.
    'conscript': 'a dead soldier risen as a zombie, grey-green rotting skin, torn rusted iron chest plate strapped on with leather, gas mask fused to the jaw, exposed ribs, stitches',
    # Armour GROWN, the demon-skull anchor: bone crests, chevron ribs, sutures.
    'grafted': 'a biomechanical trooper, bone and chitin armour plates grown out of his flesh, chevron ribbed chest, bony crested helmet fused to the skull, sinew straps, sutures',
    # The butcher's flayed language with plate nailed on.
    'flayed': 'a flayed shock trooper, raw red muscle, riveted iron plates nailed into the flesh, thick stitches, a jaw cage, butcher hooks on the belt',
    # Charred and armoured: the burnt look with a hard shell.
    'carapace': 'a charred undead soldier in a black iron carapace like a beetle shell, ribbed segmented plates, cracked burnt skin glowing at the seams, a slit visor skull helmet',
}

ap = argparse.ArgumentParser()
ap.add_argument('views'); ap.add_argument('out')
ap.add_argument('--looks', default=','.join(LOOKS)); ap.add_argument('--seeds', default='0,1')
ap.add_argument('--far', type=float, default=0.88); ap.add_argument('--hold', type=float, default=0.55)
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)
import torch  # noqa: E402
pipe = load_pipe(ROOT)
for k in (0, 1):
    lit = Image.open(f'{a.views}/soldier-view{k}-lit.png').convert('RGB')
    depth = Image.open(f'{a.views}/soldier-view{k}-depth.png').convert('RGB')
    for look in a.looks.split(','):
        for seed in map(int, a.seeds.split(',')):
            img = pipe(prompt=STYLE + LOOKS[look], negative_prompt=NEG, image=lit, control_image=depth, strength=a.far,
                       controlnet_conditioning_scale=a.hold, num_inference_steps=24, guidance_scale=7.5,
                       generator=torch.Generator('cpu').manual_seed(seed)).images[0]
            img.save(f'{a.out}/{look}-{seed}-view{k}.png')
            print(f'{look} seed {seed} view {k}', flush=True)
print('CONCEPT-DONE', flush=True)
