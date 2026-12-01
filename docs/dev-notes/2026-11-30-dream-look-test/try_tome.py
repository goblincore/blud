# docs/dev-notes/2026-11-30-dream-look-test/try_tome.py
#
# TOKEN MERGING ON THE 1-STEP TEACHER (2026-11-30). The owner likes Stable Diffusion 1.5's pictures best, so the
# speed has to come out of its own step (about 200 ms of a 265 ms picture at 384 x 288 on the dev M3). Token merging
# (the tomesd package, 0.1.3) folds similar patches together before the U-Net's attention layers and unfolds them
# after, so those layers work on fewer patches. It needs no new weights. This times the same pipeline as
# teacher_server.py with merging off and at several settings, free and held to depth, and writes a sheet of each so
# the cost in the look can be seen beside the time.
#
#   ratio     the share of patches folded away (0.5 is the package's advice, 0.75 its most)
#   deep      merge at the U-Net's top level only (1), or the next level down too (2), or every level (8)
#   all       also merge for the cross-attention and the MLP of each block (the package advises against)
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/try_tome.py .lab-tmp/dream filth \
#     <frame.png> [...] --out .lab-tmp/dream2/tome [--size 384x288]
import os
import sys
import time

ROOT, LOOK = sys.argv[1], sys.argv[2]
OUT = sys.argv[sys.argv.index('--out') + 1]
FRAMES = sys.argv[3:sys.argv.index('--out')]
W, H = (int(v) for v in (sys.argv[sys.argv.index('--size') + 1] if '--size' in sys.argv else '384x288').split('x'))
os.environ['HF_HOME'] = os.path.abspath(os.environ.get('DREAM_HF', f'{ROOT}/hf'))
os.environ.setdefault('HF_HUB_OFFLINE', '1')
import numpy as np
import tomesd
import torch
from diffusers import (AutoencoderTiny, ControlNetModel, StableDiffusionControlNetImg2ImgPipeline,
                       StableDiffusionImg2ImgPipeline, TCDScheduler)
from huggingface_hub import hf_hub_download
from PIL import Image
from transformers import pipeline

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from look_tables import CN, DEPTH, LOOKS, SD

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
held.vae = AutoencoderTiny.from_pretrained('madebyollin/taesd', torch_dtype=DT)
held = held.to(dev)
held.set_progress_bar_config(disable=True)
free = StableDiffusionImg2ImgPipeline(vae=held.vae, text_encoder=held.text_encoder, tokenizer=held.tokenizer, unet=held.unet,
                                      scheduler=held.scheduler, safety_checker=None, feature_extractor=None,
                                      requires_safety_checker=False)
free.set_progress_bar_config(disable=True)
T = [550]
plain_set = held.scheduler.set_timesteps
held.scheduler.set_timesteps = lambda *a, device=None, **k: plain_set(timesteps=[T[0]], device=device)
words = held.encode_prompt(LOOKS[LOOK][0], dev, 1, False)[0]

unet_s = [0.0]
inner = held.unet.forward


def timed(*a, **k):
    sync(); t = time.time()
    r = inner(*a, **k)
    sync(); unet_s[0] += time.time() - t
    return r


held.unet.forward = timed


def merge(ratio, deep, everything):
    for model in (held.unet, held.controlnet):
        if ratio > 0:
            tomesd.apply_patch(model, ratio=ratio, max_downsample=deep, merge_crossattn=everything, merge_mlp=everything)
        else:
            tomesd.remove_patch(model)


def dream(im, t, hold):
    T[0] = t
    common = dict(prompt_embeds=words, image=im, strength=1.0, num_inference_steps=1, guidance_scale=0.0,
                  generator=torch.Generator('cpu').manual_seed(23), eta=1.0)
    if hold > 0:
        depth = depth_of(im)['depth'].convert('RGB').resize(im.size)
        return held(control_image=depth, controlnet_conditioning_scale=hold, **common).images[0]
    return free(**common).images[0]


WAYS = [('off', 0, 1, False), ('0.5', 0.5, 1, False), ('0.5 deep 2', 0.5, 2, False), ('0.75 deep 2', 0.75, 2, False),
        ('0.5 deep 2 all', 0.5, 2, True), ('0.75 deep 8 all', 0.75, 8, True)]
MODES = [('free', 600, 0.0), ('held', 550, 0.9)]             # the dial's 6 and 3
srcs = [Image.open(p).convert('RGB').resize((W, H), Image.LANCZOS) for p in FRAMES]
sheets = {m[0]: Image.new('RGB', (W * (len(WAYS) + 1), H * len(srcs))) for m in MODES}
for sheet in sheets.values():
    for r, im in enumerate(srcs):
        sheet.paste(im, (0, r * H))
print(f'{W} x {H}, ms a picture (the U-Net\'s part in brackets)')
for c, (name, ratio, deep, everything) in enumerate(WAYS):
    merge(ratio, deep, everything)
    line = f'  {name:16s}'
    for mode, t, hold in MODES:
        for _ in range(2):
            dream(srcs[0], t, hold)
        N = 8
        unet_s[0] = 0
        sync(); t0 = time.time()
        for i in range(N):
            dream(srcs[i % len(srcs)], t, hold)
        sync(); whole = (time.time() - t0) / N
        line += f'   {mode} {whole * 1000:4.0f} ({unet_s[0] / N * 1000:3.0f})'
        for r, im in enumerate(srcs):
            sheets[mode].paste(dream(im, t, hold), ((c + 1) * W, r * H))
    print(line, flush=True)
for mode, sheet in sheets.items():
    sheet.save(f'{OUT}/tome-{mode}-{LOOK}-{W}x{H}.jpg', quality=88)
print('columns: the game,', ', '.join(w[0] for w in WAYS))
