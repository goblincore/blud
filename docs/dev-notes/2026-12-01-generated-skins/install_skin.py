# docs/dev-notes/2026-12-01-generated-skins/install_skin.py
#
# A GENERATED SKIN BECOMES A CHARACTER'S OWN ASSET (2026-12-01; the owner: the image model runs on his dev machine
# for authoring, and the game ships predefined skins). skin_face.py and skin_body.py write candidates under .lab-tmp;
# the author previews them in the game with the console hooks (setFaceImage, setBodyNormalImage), picks one, and
# this puts it where the hand-made assets live, under its own name so the stock asset stays:
#
#   face  public/assets/lab/faces/<character>-<label>-face.png   (the zombie: public/assets/lab/zombie-<label>-face.png)
#   body  public/assets/lab/<character>-<label>-body-n.png and its sidecar .json (the baked one's regions, plus a
#         `painted` record of how it was made)
#
# and prints the lines that DECLARE it (the .blob `sheet` block's `image`, and the character-registry.ts entry's
# `face` / `bodyNormal`). It edits neither: which skin a character wears is the author's call, and a variant can
# also be a new registry entry that points at it.
#
# Only for pictures painted with SD 1.5 and its depth ControlNet (their licences let the output ship); never from a
# model with no stated licence (Hyper-SD) or from anything derived from extracted Blood assets.
#
#   python3 docs/dev-notes/2026-12-01-generated-skins/install_skin.py face <character> <label> <candidate.png> [look seed]
#   python3 docs/dev-notes/2026-12-01-generated-skins/install_skin.py body <character> <label> <candidate-body-n.png> [look seed depth keep]
import json
import os
import shutil
import sys

from PIL import Image

KIND, NAME, LABEL, SRC = sys.argv[1:5]
EXTRA = sys.argv[5:]
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
LAB = f'{REPO}/public/assets/lab'
MODEL = 'stable-diffusion-v1-5 + lllyasviel/control_v11f1p_sd15_depth'
img = Image.open(SRC)

if KIND == 'face':
    stock = Image.open(f'{LAB}/zombie-face.png' if NAME == 'zombie' else f'{LAB}/faces/{NAME}-face.png')
    # A whole-picture sheet may be painted at another size (the zombie's 64 x 64 at 512): the projection is in uv.
    assert img.size == stock.size or img.size[0] == img.size[1], f'{SRC} is {img.size}, the stock sheet {stock.size}'
    if NAME == 'zombie':
        file = f'zombie-{LABEL}-face.png'
        shutil.copyfile(SRC, f'{LAB}/{file}')
        print(f'wrote public/assets/lab/{file}')
        print('declare (character-registry.ts, the zombie entry only: ZOMBIE_FLAT is shared by every body with no sheet):')
        print(f"  face: {{ url: '/assets/lab/{file}', rect: [0, 0, {img.size[0]}, {img.size[1]}, {img.size[0]}, {img.size[1]}], mean: 0.406 }},")
    else:
        file = f'{NAME}-{LABEL}-face.png'
        shutil.copyfile(SRC, f'{LAB}/faces/{file}')
        print(f'wrote public/assets/lab/faces/{file}')
        print(f'declare: in {NAME}.blob\'s `sheet` block   image       {file}')
        print(f"         and in character-registry.ts   face: {{ ...bakedFace('{file}'), mean: 0.5 }},   (stored at half: skin_face.py)")
    print(f'painted with {MODEL}' + (f', look {EXTRA[0]}, seed {EXTRA[1]}' if len(EXTRA) > 1 else '') + ' (docs/dev-notes/2026-12-01-generated-skins/skin_face.py)')
elif KIND == 'body':
    stock = Image.open(f'{LAB}/{NAME}-body-n.png')
    colour = img.size == (stock.size[0], stock.size[1] * 2)          # a -body-nc.png: the colour band below
    assert img.size == stock.size or colour, f'{SRC} is {img.size}, the stock atlas {stock.size} (or twice as tall)'
    meta = json.load(open(f'{LAB}/{NAME}-body-n.json'))
    meta['painted'] = {'by': 'docs/dev-notes/2026-12-01-generated-skins/skin_body.py', 'model': MODEL,
                       **dict(zip(['look', 'seed', 'depthMm', 'keepBaked'], EXTRA))}
    file = f'{NAME}-{LABEL}-body-n'
    shutil.copyfile(SRC, f'{LAB}/{file}.png')
    json.dump(meta, open(f'{LAB}/{file}.json', 'w'), indent=2)
    open(f'{LAB}/{file}.json', 'a').write('\n')
    print(f'wrote public/assets/lab/{file}.png and .json (the baked regions, plus how it was painted)')
    if colour:
        print('it carries the BODY COLOUR band (header version 3): drawn only while march/body-colour-flag.ts is on,')
        print('which today means ?bodycolour; shipping it needs that flag made a default (a march golden re-record).')
    print('declare (character-registry.ts):')
    print(f"  bodyNormal: {{ url: '/assets/lab/{file}.png', meta: '/assets/lab/{file}.json', strength: 1 }},")
else:
    sys.exit('kind is face or body')
