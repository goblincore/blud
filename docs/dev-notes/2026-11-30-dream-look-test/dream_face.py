# docs/dev-notes/2026-11-30-dream-look-test/dream_face.py
#
# A FACE PAINTED BY THE IMAGE MODEL, ONCE, AND WORN AS AN ORDINARY FACE (2026-11-30; the owner's idea). The model per
# frame is too slow and does not hold still; a texture made ONCE per dream costs nothing afterwards and the enemy
# is a normal enemy. The face is the cheapest place to try it: a character's face is already a picture projected
# on the front of the head (the .blob's `sheet` block: `image soldier-face.png`, 512 x 512, a front view of the
# head on white; in `decal` mode its colours are the skin's, and the same values are its relief). So a generated
# face is a different PNG in the same slot, and it fits the head because it is painted OVER the existing sheet:
#
#   - Stable Diffusion 1.5 (the plain model, many steps: nobody is waiting for a frame) repaints the sheet from
#     `--far` of the way to pure noise,
#   - held to the old face's depth (estimated from the sheet itself), so the eyes, the mouth and the outline of
#     the head stay where the projection expects them,
#   - and only inside the old head's outline: outside it the sheet stays as it was, its transparency included.
#
# SECOND ROUND (2026-12-01), after the first faces were seen on the soldier:
#   --shape dome   holds the model to the head's OUTLINE only (a smooth mound the shape of the sheet's alpha), not
#                  to the old face's depth, which kept every face an ordinary man's: eyes and mouth may go anywhere.
#   --grey 1       (the default) repaints from a grey copy of the sheet, so the old colours (the soldier's green
#                  hair) do not tint the new face.
#   --glowcut C    (default 0.55, the soldier's eyeGlowCut; 0 leaves the colours alone) takes the eye glow out of
#                  the picture. A sheet with eyeGlowRedOnly lights every texel whose red dominates
#                  (march/body/face.wgsl.ts: smoothstep(cut, 1, (r - max(g, b)) / r) * smoothstep(0.35, 0.7, r)),
#                  which is meant for painted red eyes and turns raw muscle to neon. Green and blue are raised
#                  just far enough that no texel passes; dark reds, which never glow, are left alone.
#   --eyes 1       (the default) then puts the sheet's OWN glowing eyes back: its strongly red texels (the painted
#                  irises), pasted over the new face where they were, so the eyes are the one thing that glows.
#                  They sit in the new face's eye sockets only while --shape face keeps the sockets in place.
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/dream_face.py .lab-tmp/dream \
#     public/assets/lab/faces/soldier-face.png --out .lab-tmp/dream2/face [--far 0.8] [--hold 1.0] [--seeds 2] \
#     [--shape face|dome] [--grey 1] [--glowcut 0.55] [--eyes 1] [--guide 7.0] [--tag name] [--only look,look]
#
# Writes <out>/<face>-<look>[-<tag>]-<seed>.png (each a drop-in sheet) and <out>/<face>[-<tag>]-sheet.jpg (all of
# them, to look at).
import os
import sys
import time

ROOT, SRC = sys.argv[1], sys.argv[2]
arg = lambda name, default: type(default)(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else default
OUT, FAR, HOLD, SEEDS, STEPS = arg('--out', '.'), arg('--far', 0.8), arg('--hold', 1.0), arg('--seeds', 2), arg('--steps', 24)
ONLY, SHAPE, GREY, GLOWCUT, GUIDE, TAG = arg('--only', ''), arg('--shape', 'face'), arg('--grey', 1), arg('--glowcut', 0.55), arg('--guide', 7.0), arg('--tag', '')
EYES = arg('--eyes', 1)
os.environ['HF_HOME'] = os.path.abspath(os.environ.get('DREAM_HF', f'{ROOT}/hf'))
os.environ.setdefault('HF_HUB_OFFLINE', '1')
import numpy as np
import torch
from diffusers import ControlNetModel, StableDiffusionControlNetImg2ImgPipeline, UniPCMultistepScheduler
from PIL import Image, ImageFilter
from transformers import pipeline

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from look_tables import CN, DEPTH, SD

FRONT = 'extreme close-up front view of the whole head filling the frame, centred, flat even light, plain white background, dark grimy saturated colours, horror film practical effects, photograph'
NEG = ('text, watermark, logo, cartoon, anime, drawing, side view, profile, hands, body, hat, hard shadows, '
       'dramatic lighting, frame, border, blurry, handsome, healthy skin, ordinary man, beard, hair, '
       'mannequin, porcelain, clean white skin')
FACES = {
    'flayed': 'a flayed human head, all skin peeled away, raw wet muscle fibres and white tendon, lidless bulging eyes, lipless bared teeth, dripping',
    'rot': 'a rotting corpse head, grey-green skin sloughing off in sheets, empty eye sockets, exposed jawbone and brown teeth, mould, maggots',
    'filth': 'a bloated diseased head, swollen shut eyes, weeping sores and bursting boils, pus, grime in every crease, split lips, yellow teeth, greasy',
    'eyes': 'a face with six extra eyes, more wet staring eyes open in the forehead and in both cheeks, veined raw eyelids, sallow sweating skin, a thin lipless mouth',
    'wax': 'a head of melting tallow wax, features sliding off and running downward in long drips, violet veins under translucent skin, black tears',
    'maw': 'a head that is one enormous gaping round mouth, no eyes, no nose, rings of long needle teeth all the way in, glistening red gums, torn lips',
    'tumour': 'a head swollen with lumpy tumours and cysts, one eye buried in growths, stretched shiny skin, burst veins, a slack drooling mouth',
    'stitched': 'a head sewn together from patches of different dead skin, thick black stitches, staples, one eye sewn shut, a mouth sewn closed, seeping',
}
dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
DT = torch.float32 if dev == 'cpu' else torch.float16
os.makedirs(OUT, exist_ok=True)
name = os.path.splitext(os.path.basename(SRC))[0]

raw = Image.open(SRC).convert('RGBA')
W, H = raw.size
own = Image.alpha_composite(Image.new('RGBA', raw.size, (255, 255, 255, 255)), raw).convert('RGB')
# The head's outline: the sheet's own alpha where it has one (the game draws the face only there, and shields the
# gore only there, so the new sheet keeps it), else everything that is not the white ground.
alpha = raw.getchannel('A')
cut_out = alpha.getextrema()[0] < 255
head = alpha.point(lambda v: 255 * (v > 127)) if cut_out else Image.fromarray(
    (((255 - np.asarray(own, np.int16)).max(2) > 12) * 255).astype(np.uint8))
inside = head.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.GaussianBlur(3))
src = Image.composite(own.convert('L').convert('RGB'), own, head) if GREY else own

if SHAPE == 'dome':
    # The outline only: a smooth mound over the head's area, near in the middle and falling to the rim.
    m = np.asarray(head, np.float32) / 255
    mound = sum(np.asarray(head.filter(ImageFilter.GaussianBlur(r)), np.float32) / 255 for r in (12, 30, 60)) / 3 * m
    depth = Image.fromarray((255 * mound / max(mound.max(), 1e-6)).astype(np.uint8)).convert('RGB')
else:
    depth = pipeline('depth-estimation', model=DEPTH, device=dev)(own)['depth'].convert('RGB').resize((W, H))


def no_glow(img):
    """Raise green and blue until no texel passes the sheet's red-only glow test (see the header)."""
    if GLOWCUT <= 0: return img
    p = np.asarray(img, np.float32) / 255
    r, most = p[..., 0], p[..., 1:].max(-1)
    lift = np.maximum(r * (1 - GLOWCUT) - most, 0) * np.clip((r - 0.30) / 0.06, 0, 1)
    p[..., 1:] += lift[..., None]
    return Image.fromarray((np.clip(p, 0, 1) * 255 + 0.5).astype(np.uint8))


# The sheet's own glowing eyes: its strongly red, bright texels inside the outline, grown a texel and feathered.
o = np.asarray(own, np.float32) / 255
red = (o[..., 0] - o[..., 1:].max(-1)) / np.maximum(o[..., 0], 1e-3)
eyes = Image.fromarray((((red > 0.8) & (o[..., 0] > 0.6) & (np.asarray(head) > 0)) * 255).astype(np.uint8))
print('own glowing eye texels:', int((np.asarray(eyes) > 0).sum()), 'in', eyes.getbbox())
eyes = eyes.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(0.8))

pipe = StableDiffusionControlNetImg2ImgPipeline.from_pretrained(
    SD, controlnet=ControlNetModel.from_pretrained(CN, variant='fp16', torch_dtype=DT), variant='fp16', torch_dtype=DT,
    safety_checker=None, feature_extractor=None, requires_safety_checker=False)
pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config)
pipe = pipe.to(dev)
pipe.set_progress_bar_config(disable=True)

looks = [k for k in FACES if not ONLY or k in ONLY.split(',')]
sheet = Image.new('RGB', (W * (len(looks) + 1), H * SEEDS), 'white')
sheet.paste(own, (0, 0)); sheet.paste(depth, (0, H)) if SEEDS > 1 else None
tag = f'-{TAG}' if TAG else ''
for c, look in enumerate(looks):
    for s in range(SEEDS):
        t0 = time.time()
        img = pipe(prompt=f'{FACES[look]}, {FRONT}', negative_prompt=NEG, image=src, control_image=depth, strength=FAR,
                   controlnet_conditioning_scale=HOLD, num_inference_steps=STEPS, guidance_scale=GUIDE,
                   generator=torch.Generator('cpu').manual_seed(100 + s)).images[0]
        face = no_glow(Image.composite(img, own, inside))
        if EYES: face = Image.composite(own, face, eyes)
        if cut_out: face.putalpha(alpha)
        face.save(f'{OUT}/{name}-{look}{tag}-{s}.png')
        sheet.paste(Image.alpha_composite(Image.new('RGBA', face.size, (255, 255, 255, 255)), face.convert('RGBA')).convert('RGB'), ((c + 1) * W, s * H))
        print(f'{look} {s}: {time.time() - t0:.0f} s', flush=True)
sheet.save(f'{OUT}/{name}{tag}-sheet.jpg', quality=88)
print('columns: the sheet as it is (the shape the model is held to under it),', ', '.join(looks))
