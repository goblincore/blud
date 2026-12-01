# docs/dev-notes/2026-11-30-dream-look-test/profile_teacher.py
#
# WHERE THE 1-STEP TEACHER'S TIME GOES ON THIS MACHINE (2026-11-30), and what the cuts that need no new model buy:
# no depth ControlNet (and so no depth estimate), and smaller pictures. Times each part of teach.py's --hyper1
# pipeline (depth estimate, text encoder, VAE in, ControlNet, U-Net, VAE out) and writes one sheet of answers so the
# cost in the look can be seen beside the time saved.
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/profile_teacher.py .lab-tmp/dream filth \
#     <frame.png> [<frame.png> ...] --out .lab-tmp/dream2/profile [--tiny]
#
# --tiny: the TINY AUTOENCODER (madebyollin/taesd, 10 MB) in place of Stable Diffusion's own, which is over half of
# the time on this machine (VAE in 299 ms + out 547 ms of 1,596 at 512 x 384).
import os
import sys
import time

ROOT, LOOK = sys.argv[1], sys.argv[2]
OUT = sys.argv[sys.argv.index('--out') + 1]
FRAMES = [a for a in sys.argv[3:sys.argv.index('--out')]]
TINY = '--tiny' in sys.argv
os.environ['HF_HOME'] = os.path.abspath(os.environ.get('DREAM_HF', f'{ROOT}/hf'))
import numpy as np
import torch
from diffusers import AutoencoderTiny, ControlNetModel, StableDiffusionControlNetImg2ImgPipeline, StableDiffusionImg2ImgPipeline, TCDScheduler
from huggingface_hub import hf_hub_download
from PIL import Image
from transformers import pipeline

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from look_tables import CN, DEPTH, LOOKS, SD

prompt, strength, hold, seed = LOOKS[LOOK]
dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
DT = torch.float32 if dev == 'cpu' else torch.float16
sync = (lambda: torch.mps.synchronize()) if dev == 'mps' else (lambda: torch.cuda.synchronize()) if dev == 'cuda' else (lambda: None)
os.makedirs(OUT, exist_ok=True)

depth_of = pipeline('depth-estimation', model=DEPTH, device=dev)
held = StableDiffusionControlNetImg2ImgPipeline.from_pretrained(
    SD, controlnet=ControlNetModel.from_pretrained(CN, variant='fp16', torch_dtype=DT), variant='fp16', torch_dtype=DT,
    safety_checker=None, feature_extractor=None, requires_safety_checker=False)
held.load_lora_weights(hf_hub_download('ByteDance/Hyper-SD', 'Hyper-SD15-1step-lora.safetensors'))
held.fuse_lora()
held.scheduler = TCDScheduler.from_config(held.scheduler.config)
if TINY:
    held.vae = AutoencoderTiny.from_pretrained('madebyollin/taesd', torch_dtype=DT)
held = held.to(dev)
held.set_progress_bar_config(disable=True)
free = StableDiffusionImg2ImgPipeline(vae=held.vae, text_encoder=held.text_encoder, tokenizer=held.tokenizer, unet=held.unet,
                                      scheduler=held.scheduler, safety_checker=None, feature_extractor=None,
                                      requires_safety_checker=False)
free.set_progress_bar_config(disable=True)

# A clock round each part.
spent = {}


def clock(name, module, method='forward'):
    inner = getattr(module, method)

    def timed(*a, **k):
        sync(); t = time.time()
        r = inner(*a, **k)
        sync(); spent[name] = spent.get(name, 0) + time.time() - t
        return r
    setattr(module, method, timed)


clock('text encoder', held.text_encoder)
clock('VAE in', held.vae.encoder)
clock('VAE out', held.vae.decoder)
clock('ControlNet', held.controlnet)
clock('U-Net', held.unet)
STEPS = max(1, int(np.ceil(1 / strength)))


def run(src, size, with_depth):
    w, h = size
    im = src.resize((w, h), Image.LANCZOS)
    common = dict(prompt=prompt, image=im, strength=strength, num_inference_steps=STEPS, guidance_scale=0.0,
                  generator=torch.Generator('cpu').manual_seed(seed), eta=1.0)
    if with_depth:
        sync(); t = time.time()
        depth = depth_of(im)['depth'].convert('RGB').resize((w, h))
        sync(); spent['depth estimate'] = spent.get('depth estimate', 0) + time.time() - t
        return held(control_image=depth, controlnet_conditioning_scale=hold, **common).images[0]
    return free(**common).images[0]


srcs = [Image.open(p).convert('RGB') for p in FRAMES]
VARIANTS = [('512x384 held to depth', (512, 384), True), ('512x384 free', (512, 384), False),
            ('384x288 held to depth', (384, 288), True), ('384x288 free', (384, 288), False),
            ('320x240 free', (320, 240), False)]
rows = [[s.resize((512, 384), Image.LANCZOS) for s in srcs]]
for name, size, with_depth in VARIANTS:
    run(srcs[0], size, with_depth)                         # warm up at this size
    spent.clear()
    sync(); t0 = time.time()
    N = 3
    outs = [run(s, size, with_depth) for s in srcs for _ in range(N)][::N]
    sync(); total = (time.time() - t0) / (len(srcs) * N)
    parts = ', '.join(f'{k} {v / (len(srcs) * N) * 1000:.0f}' for k, v in sorted(spent.items(), key=lambda kv: -kv[1]))
    print(f'{name}: {total * 1000:.0f} ms a picture  ({parts})', flush=True)
    rows.append([o.resize((512, 384), Image.LANCZOS) for o in outs])
sheet = Image.new('RGB', (512 * len(srcs), 384 * len(rows)))
for r, row in enumerate(rows):
    for c, im in enumerate(row):
        sheet.paste(im, (c * 512, r * 384))
sheet.save(f'{OUT}/teacher-speed-{LOOK}{"-tiny" if TINY else ""}.jpg', quality=88)
print('rows: the game,', ', '.join(v[0] for v in VARIANTS))
