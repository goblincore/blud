# docs/dev-notes/2026-11-30-dream-look-test/teach.py
#
# THE SMALL DREAM NETWORK'S LESSONS, TEACHER HALF. Every frame capture-train.mjs wrote goes through the look test's
# teacher (look_test.py: Stable Diffusion 1.5 image-to-image under a depth ControlNet) wearing ONE look, at a lower
# cost a frame than the look test (512 x 384, fewer steps): the small network is trained far below that resolution.
# One seed for every frame, so the same place from two headings is answered as alike as this teacher can.
# It can be stopped and started again: a frame that has its answer is skipped.
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/teach.py .lab-tmp/dream flesh [--steps 16]
#
# Writes <root>/train/<look>/tNNN.png beside <root>/train/frames/tNNN.png.
import glob
import os
import sys
import time

ROOT, LOOK = sys.argv[1], sys.argv[2]
STEPS = int(sys.argv[sys.argv.index('--steps') + 1]) if '--steps' in sys.argv else 16
# --lcm: the FAST teacher. The LCM-LoRA (latent-consistency/lcm-lora-sdv1-5, OpenRAIL++, 135 MB) lets the same model
# answer in about four steps with almost no guidance, a tenth of the time. --only t000,t123 teaches just those frames
# and --out <dir> puts the answers somewhere else, for checking one teacher against the other.
LCM = '--lcm' in sys.argv
# --hyper1: the 1-STEP teacher (ByteDance/Hyper-SD, Hyper-SD15-1step-lora, 269 MB; try_hyper.py): most of the slow
# teacher's look at a fourteenth of the time (1.4 s a frame on the dev M3). The owner's choice for the second,
# larger set (2026-11-30). Licence: the page states none for these files; the owner reads them as inheriting SD 1.5's.
HYPER1 = '--hyper1' in sys.argv
ONLY = sys.argv[sys.argv.index('--only') + 1].split(',') if '--only' in sys.argv else None
OUT_DIR = sys.argv[sys.argv.index('--out') + 1] if '--out' in sys.argv else None
os.environ['HF_HOME'] = os.path.abspath(os.environ.get('DREAM_HF', f'{ROOT}/hf'))
import numpy as np
import torch
from diffusers import ControlNetModel, LCMScheduler, StableDiffusionControlNetImg2ImgPipeline, TCDScheduler, UniPCMultistepScheduler
from huggingface_hub import hf_hub_download
from PIL import Image
from transformers import pipeline

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from look_tables import CN, DEPTH, LOOKS, NEG, SD

W, H = 512, 384
prompt, strength, hold, seed = LOOKS[LOOK]
dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
DT = torch.float32 if dev == 'cpu' else torch.float16
depth_of = pipeline('depth-estimation', model=DEPTH, device=dev)
pipe = StableDiffusionControlNetImg2ImgPipeline.from_pretrained(
    SD, controlnet=ControlNetModel.from_pretrained(CN, variant='fp16', torch_dtype=DT), variant='fp16', torch_dtype=DT,
    safety_checker=None, feature_extractor=None, requires_safety_checker=False)
EXTRA = {}
if HYPER1:
    pipe.load_lora_weights(hf_hub_download('ByteDance/Hyper-SD', 'Hyper-SD15-1step-lora.safetensors'))
    pipe.fuse_lora()
    pipe.scheduler = TCDScheduler.from_config(pipe.scheduler.config)
    # Image-to-image runs strength x steps of them: two asked for, one run. No guidance, so no negative prompt.
    STEPS, GUIDE, NEG, EXTRA = max(1, int(np.ceil(1 / strength))), 0.0, None, dict(eta=1.0)
elif LCM:
    pipe.load_lora_weights('latent-consistency/lcm-lora-sdv1-5')
    pipe.fuse_lora()
    pipe.scheduler = LCMScheduler.from_config(pipe.scheduler.config)
    # Image-to-image runs only strength x steps of them: ask for enough that four are run.
    # LCM_RUN (steps actually run, default 4) and LCM_GUIDE (default 1.5): at 4 and 1.5 the answers came out smooth
    # and bland beside the slow teacher's (2026-11-30), so these are here to push it.
    RUN, GUIDE = int(os.environ.get('LCM_RUN', 4)), float(os.environ.get('LCM_GUIDE', 1.5))
    STEPS = max(RUN, round(RUN / strength))
else:
    pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config)
    GUIDE = 7.0
pipe = pipe.to(dev)
pipe.set_progress_bar_config(disable=True)
out = OUT_DIR or f'{ROOT}/train/{LOOK}'
os.makedirs(out, exist_ok=True)
# t* are standing places (capture-level.mjs), d* a recorded run (capture-demo.mjs); a packed set is JPEG.
frames = sorted(p for e in ('png', 'jpg') for p in glob.glob(f'{ROOT}/train/frames/[td]*.{e}'))
t0, done = time.time(), 0
for path in frames:
    dst = f'{out}/{os.path.basename(path)}'
    if os.path.exists(dst) or (ONLY and os.path.basename(path)[:-4] not in ONLY):
        continue
    src = Image.open(path).convert('RGB').resize((W, H), Image.LANCZOS)
    if np.asarray(src).mean() < 4:                       # a frame of nothing teaches nothing
        continue
    depth = depth_of(src)['depth'].convert('RGB').resize((W, H))
    img = pipe(prompt=prompt, negative_prompt=NEG, image=src, control_image=depth, strength=strength,
               controlnet_conditioning_scale=hold, num_inference_steps=STEPS, guidance_scale=GUIDE,
               generator=torch.Generator('cpu').manual_seed(seed), **EXTRA).images[0]
    img.save(dst, quality=95)
    done += 1
    if done % 10 == 0 or ONLY:
        print(f'{done} taught, {(time.time() - t0) / done:.0f} s a frame, at {os.path.basename(path)}', flush=True)
print('TEACH done', done, 'new answers in', out)
