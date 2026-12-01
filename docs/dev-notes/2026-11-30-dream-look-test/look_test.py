# docs/dev-notes/2026-11-30-dream-look-test/look_test.py
#
# THE DREAM LOOK TEST, OFFLINE HALF (2026-11-30). The question, before any game code: does an image-generation model,
# run over the game's own frames, make pictures that a shader or a texture could not? Each frame capture-frames.mjs
# wrote goes through Stable Diffusion 1.5 as image-to-image, held to the frame's layout by a depth ControlNet (the
# depth is estimated from the frame; the game's own depth would replace it in a real pipeline), once for each LOOK
# below. The model would only ever be a TEACHER: nothing here ships.
#
# Models (Hugging Face, kept under <root>/hf, about 3 GB): stable-diffusion-v1-5/stable-diffusion-v1-5 (CreativeML
# OpenRAIL-M), lllyasviel/control_v11f1p_sd15_depth (OpenRAIL), depth-anything/Depth-Anything-V2-Small-hf (Apache-2.0).
#
#   uv venv --python 3.11 .lab-tmp/dream/venv
#   VIRTUAL_ENV=.lab-tmp/dream/venv uv pip install torch diffusers transformers accelerate safetensors pillow numpy huggingface_hub
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/look_test.py download .lab-tmp/dream
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/look_test.py run .lab-tmp/dream [--only 03,12] [--looks flesh,eyes]
#
# Writes <root>/out/<frame>-<look>.png, <root>/sheets/<frame>.png (the frame, then each look) and <root>/sheet-<look>.png.
import glob
import os
import sys
import time

STAGE, ROOT = sys.argv[1], sys.argv[2]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ['HF_HOME'] = os.path.abspath(f'{ROOT}/hf')
from look_tables import CN, DEPTH, LOOKS, NEG, SD  # noqa: E402

W, H, STEPS = 640, 480, 24

if STAGE == 'download':
    from huggingface_hub import snapshot_download
    snapshot_download(SD, allow_patterns=['model_index.json', 'scheduler/*', 'tokenizer/*', 'text_encoder/config.json',
                                          'text_encoder/model.fp16.safetensors', 'unet/config.json',
                                          'unet/diffusion_pytorch_model.fp16.safetensors', 'vae/config.json',
                                          'vae/diffusion_pytorch_model.fp16.safetensors'])
    snapshot_download(CN, allow_patterns=['config.json', 'diffusion_pytorch_model.fp16.safetensors'])
    snapshot_download(DEPTH)
    print('downloaded to', os.environ['HF_HOME'])
    sys.exit()

import numpy as np
import torch
from diffusers import ControlNetModel, StableDiffusionControlNetImg2ImgPipeline, UniPCMultistepScheduler
from PIL import Image
from transformers import pipeline

only = sys.argv[sys.argv.index('--only') + 1].split(',') if '--only' in sys.argv else None
looks = sys.argv[sys.argv.index('--looks') + 1].split(',') if '--looks' in sys.argv else list(LOOKS)
dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
# Half precision on the Mac's GPU: at full precision a 24 GB M3 with a browser open ran out of memory and took up to
# 100 s a picture (LOOK_FULL=1 puts it back).
DT = torch.float32 if dev == 'cpu' or os.environ.get('LOOK_FULL') else torch.float16
depth_of = pipeline('depth-estimation', model=DEPTH, device=dev)
cn = ControlNetModel.from_pretrained(CN, variant='fp16', torch_dtype=DT)
pipe = StableDiffusionControlNetImg2ImgPipeline.from_pretrained(SD, controlnet=cn, variant='fp16', torch_dtype=DT,
                                                                safety_checker=None, feature_extractor=None, requires_safety_checker=False)
pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config)
pipe = pipe.to(dev)
pipe.enable_attention_slicing()
pipe.set_progress_bar_config(disable=True)
os.makedirs(f'{ROOT}/out', exist_ok=True); os.makedirs(f'{ROOT}/sheets', exist_ok=True)

frames = sorted(glob.glob(f'{ROOT}/frames/*.png'))
rows = {k: [] for k in looks}
for path in frames:
    name = os.path.basename(path)[:-4]
    if only and name[:2] not in only:
        continue
    src = Image.open(path).convert('RGB').resize((W, H), Image.LANCZOS)
    if np.asarray(src).mean() < 4:                       # a frame of nothing: the tour looked at a dark wall
        continue
    depth = depth_of(src)['depth'].convert('RGB').resize((W, H))
    tiles = [np.asarray(src)]
    for k in looks:
        prompt, strength, hold, seed = LOOKS[k]
        t0 = time.time()
        img = pipe(prompt=prompt, negative_prompt=NEG, image=src, control_image=depth, strength=strength,
                   controlnet_conditioning_scale=hold, num_inference_steps=STEPS, guidance_scale=7.0,
                   generator=torch.Generator('cpu').manual_seed(seed)).images[0]
        img.save(f'{ROOT}/out/{name}-{k}.png')
        tiles.append(np.asarray(img))
        rows[k].append(np.concatenate([np.asarray(src), np.asarray(img)], 1))
        print(f'{name} {k}: {time.time() - t0:.0f} s', flush=True)
    Image.fromarray(np.concatenate(tiles, 1)).save(f'{ROOT}/sheets/{name}.png')
    Image.fromarray(np.asarray(depth)).save(f'{ROOT}/out/{name}-depth.png')
for k, r in rows.items():
    if r:
        Image.fromarray(np.concatenate(r, 0)).save(f'{ROOT}/sheet-{k}.jpg', quality=88)
print('wrote', ROOT)
