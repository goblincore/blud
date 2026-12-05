# docs/dev-notes/2026-12-01-generated-skins/skin_common.py
#
# What skin_face.py and skin_body.py share: the image model (plain Stable Diffusion 1.5 + the depth ControlNet, the
# same weights dream_face.py uses, read offline from the dream model root), the looks, and small picture helpers.
import os
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '2026-11-30-dream-look-test'))
from look_tables import CN, SD  # noqa: E402

NEG = ('text, watermark, logo, cartoon, anime, drawing, painting, illustration, hands, hat, clothes, armour, '
       'hard shadows, dramatic lighting, frame, border, blurry, handsome, healthy skin, clean skin, beard, hair, '
       'mannequin, porcelain, plastic, toy')

# One look, one prompt for the face and one for the body, so a character's face and body skin can be the same
# creature. Short on purpose: SD 1.5 drops what is past its 77 tokens.
LOOKS = {
    'rot': ('a rotting corpse face, grey-green skin sloughing off, sunken black eye sockets, exposed teeth, mould',
            'a rotting corpse body, grey-green skin sloughing off in sheets, black bruises, mould, exposed ribs'),
    'flayed': ('a flayed face, skin peeled away, raw wet red muscle fibres and white tendon, lipless teeth',
               'a flayed body, skin peeled away, raw wet red muscle fibres, white tendons and fat, glistening'),
    'filth': ('a bloated diseased face, weeping sores, bursting boils, pus, grime in every crease, yellow teeth',
              'a bloated diseased body, weeping sores and bursting boils, pus, grime and filth in every fold'),
    'burnt': ('a burnt face, charred black and cracked skin, raw red flesh in the cracks, blisters',
              'a burnt body, charred black cracked skin, raw red flesh showing through the cracks, blisters'),
    'stitched': ('a face sewn together from patches of dead skin, thick black stitches, staples, seeping',
                 'a body sewn together from patches of different dead skin, thick black stitches, staples, seeping'),
    'tumour': ('a face swollen with lumpy tumours and cysts, stretched shiny skin, burst veins',
               'a body covered in lumpy tumours and cysts, stretched shiny skin, burst purple veins'),
    # The base zombie's face, scarier (owner, 2026-12-01: "missing nose and exposed mouth/nasal area").
    'noseless': ('a rotting zombie face with no nose, a gaping black triangular nasal cavity, a lipless mouth of bared broken teeth, sunken eyes',
                 'a rotting zombie body, grey dead skin, open sores, exposed ribs'),
    'skullface': ('a decayed corpse face, the nose rotted away to a black hole, the lips rotted off showing every tooth and the gums, skin tight on the skull',
                  'a decayed corpse body, skin tight over the bones, rotted holes, exposed ribs'),
    'ghoul': ('a ghoul face, the nose cut off leaving two raw slits, torn cheeks, a lipless grin of long yellow teeth, grey dead skin',
              'a ghoul body, grey dead skin, torn flesh, long scratches'),
    # The grotesque (owner's picks, 2026-12-05: .lab-tmp/trooper/ideas9/w1-graft-0.png and w1-scrap-0.png).
    'graft': ('a mutated bald man face, bulging bloodshot eyes with red irises, a gaping lipless mouth of long jagged fangs, raw dark red veined flesh, swollen lumpy cheeks',
              'a mutated body of raw dark red flesh, knotted lumpy tumorous muscle, thick swollen veins, wet glistening'),
    'scrap': ('a mutated face of dark brown cracked flesh, deep sunken red eyes, a drooling mouth of long jagged fangs, black veins branching like roots',
              'a mutated body of dark brown cracked flesh, black veins branching like tree roots across it, knotted lumps, crusted blood'),
    'wax': ('a face of melting tallow wax, features running downward in drips, violet veins, black tears',
            'a body of melting tallow wax, skin running downward in long drips, violet veins under the skin'),
}


def load_pipe(root):
    """SD 1.5 + depth ControlNet img2img, offline from the dream model root, on the GPU if there is one."""
    os.environ['HF_HOME'] = os.path.abspath(os.environ.get('DREAM_HF', f'{root}/hf'))
    os.environ.setdefault('HF_HUB_OFFLINE', '1')
    import torch
    from diffusers import ControlNetModel, StableDiffusionControlNetImg2ImgPipeline, UniPCMultistepScheduler
    dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
    dt = torch.float32 if dev == 'cpu' else torch.float16
    pipe = StableDiffusionControlNetImg2ImgPipeline.from_pretrained(
        SD, controlnet=ControlNetModel.from_pretrained(CN, variant='fp16', torch_dtype=dt), variant='fp16', torch_dtype=dt,
        safety_checker=None, feature_extractor=None, requires_safety_checker=False)
    pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config)
    pipe = pipe.to(dev)
    pipe.set_progress_bar_config(disable=True)
    return pipe


def paint(pipe, prompt, init, depth, far, hold, seed, steps=24, guide=7.0):
    import torch
    return pipe(prompt=prompt, negative_prompt=NEG, image=init, control_image=depth, strength=far,
                controlnet_conditioning_scale=hold, num_inference_steps=steps, guidance_scale=guide,
                generator=torch.Generator('cpu').manual_seed(seed)).images[0]


def load_npy(path):
    return np.load(path)


def blob_colour(blob_src, key='baseColor'):
    """The first `key r g b` line of a .blob (its material's flesh colour), or mid flesh."""
    for line in blob_src.splitlines():
        p = line.split()
        if len(p) == 4 and p[0] == key:
            return np.array([float(v) for v in p[1:]], np.float32)
    return np.array([0.7, 0.55, 0.5], np.float32)


def rgb(a):
    return Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))


def blur(a, r):
    """Gaussian blur (sigma r pixels, edges clamped) of a float array (H, W) or (H, W, C), separable, through torch."""
    import torch
    import torch.nn.functional as F
    if r <= 0:
        return a.astype(np.float32)
    x = torch.from_numpy(np.ascontiguousarray(a, np.float32))
    x = x[None, None] if a.ndim == 2 else x.permute(2, 0, 1)[:, None]
    k = int(3 * r) + 1
    g = torch.exp(-torch.arange(-k, k + 1, dtype=torch.float32) ** 2 / (2 * r * r))
    g = g / g.sum()
    x = F.conv2d(F.pad(x, (k, k, 0, 0), mode='replicate'), g.view(1, 1, 1, -1))
    x = F.conv2d(F.pad(x, (0, 0, k, k), mode='replicate'), g.view(1, 1, -1, 1))
    out = x[:, 0].numpy()
    return out[0] if a.ndim == 2 else np.moveaxis(out, 0, -1)


def masked_blur(a, m, r):
    """Blur of `a` over the texels where m > 0 only (normalised convolution), so the ground does not bleed in."""
    w = blur(m.astype(np.float32), r)
    s = blur(a * (m[..., None] if a.ndim == 3 else m), r)
    return s / np.maximum(w[..., None] if a.ndim == 3 else w, 1e-4)
