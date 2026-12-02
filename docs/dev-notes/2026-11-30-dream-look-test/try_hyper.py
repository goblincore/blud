# docs/dev-notes/2026-11-30-dream-look-test/try_hyper.py
#
# HYPER-SD AS A FASTER TEACHER (2026-11-30, the owner's suggestion). ByteDance/Hyper-SD has add-ons for Stable
# Diffusion 1.5 that answer in 1, 2, 4 or 8 steps. This runs four training frames through the look test's teacher
# wearing three of them (1 step, 4 steps, 8 steps with guidance kept), with the same depth ControlNet and the same
# look, times each on this machine, and lays them beside the slow teacher's answers (teach.py, 16 steps).
#
# LICENCE NOT SETTLED: the repository declares none, and its only licence file is a non-commercial one written for
# another model family. Good enough to look at; not cleared for teaching a network that ships.
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/try_hyper.py .lab-tmp/dream flesh
#
# Writes <root>/hyper/<variant>/tNNN.png and <root>/hyper-sheet-<look>.jpg (slow teacher, then each variant).
import os
import sys
import time

ROOT, LOOK = sys.argv[1], sys.argv[2]
os.environ['HF_HOME'] = os.path.abspath(f'{ROOT}/hf')

import numpy as np
import torch
from diffusers import ControlNetModel, DDIMScheduler, StableDiffusionControlNetImg2ImgPipeline, TCDScheduler
from huggingface_hub import hf_hub_download
from PIL import Image
from transformers import pipeline

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from look_tables import CN, DEPTH, LOOKS, NEG, SD

W, H = 512, 384
FRAMES = ['t010', 't060', 't150', 't200']
# name: (file, steps actually run, guidance, scheduler)
VARIANTS = {
    'hyper1': ('Hyper-SD15-1step-lora.safetensors', 1, 0.0, 'tcd'),
    'hyper4': ('Hyper-SD15-4steps-lora.safetensors', 4, 0.0, 'ddim'),
    'hyper8cfg': ('Hyper-SD15-8steps-CFG-lora.safetensors', 8, 5.0, 'ddim'),
}
prompt, strength, hold, seed = LOOKS[LOOK]
dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
DT = torch.float32 if dev == 'cpu' else torch.float16
depth_of = pipeline('depth-estimation', model=DEPTH, device=dev)
pipe = StableDiffusionControlNetImg2ImgPipeline.from_pretrained(
    SD, controlnet=ControlNetModel.from_pretrained(CN, variant='fp16', torch_dtype=DT), variant='fp16', torch_dtype=DT,
    safety_checker=None, feature_extractor=None, requires_safety_checker=False).to(dev)
pipe.set_progress_bar_config(disable=True)
base = pipe.scheduler.config
src = {n: Image.open(f'{ROOT}/train/frames/{n}.png').convert('RGB').resize((W, H), Image.LANCZOS) for n in FRAMES}
depth = {n: depth_of(src[n])['depth'].convert('RGB').resize((W, H)) for n in FRAMES}
times = {}
for name, (file, run, guide, sched) in VARIANTS.items():
    pipe.load_lora_weights(hf_hub_download('ByteDance/Hyper-SD', file))
    pipe.fuse_lora()
    pipe.scheduler = (TCDScheduler.from_config(base) if sched == 'tcd' else DDIMScheduler.from_config(base, timestep_spacing='trailing'))
    os.makedirs(f'{ROOT}/hyper/{name}', exist_ok=True)
    extra = dict(eta=1.0) if sched == 'tcd' else {}
    # Image-to-image runs strength x steps of them: ask for enough that `run` are run.
    steps = max(run, int(np.ceil(run / strength)))
    took = []
    for k, n in enumerate(FRAMES + FRAMES[:1]):          # the first frame twice: its first run pays for warming up
        t0 = time.time()
        img = pipe(prompt=prompt, negative_prompt=NEG if guide > 1 else None, image=src[n], control_image=depth[n], strength=strength,
                   controlnet_conditioning_scale=hold, num_inference_steps=steps, guidance_scale=guide,
                   generator=torch.Generator('cpu').manual_seed(seed), **extra).images[0]
        if k > 0:
            took.append(time.time() - t0)
        img.save(f'{ROOT}/hyper/{name}/{n}.png')
    times[name] = float(np.median(took))
    print(f'{name}: {run} steps, {times[name]:.1f} s a frame at {W} x {H} on {dev}', flush=True)
    pipe.unfuse_lora()
    pipe.unload_lora_weights()
rows = []
for n in FRAMES:
    slow = f'{ROOT}/teachcheck/slow/{n}.png'
    tiles = [np.asarray(src[n])] + ([np.asarray(Image.open(slow).convert('RGB'))] if os.path.exists(slow) else [])
    rows.append(np.concatenate(tiles + [np.asarray(Image.open(f'{ROOT}/hyper/{v}/{n}.png').convert('RGB')) for v in VARIANTS], 1))
Image.fromarray(np.concatenate(rows, 0)).save(f'{ROOT}/hyper-sheet-{LOOK}.jpg', quality=88)
print('wrote', f'{ROOT}/hyper-sheet-{LOOK}.jpg', times)
