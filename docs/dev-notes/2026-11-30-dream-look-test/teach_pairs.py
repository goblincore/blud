# docs/dev-notes/2026-11-30-dream-look-test/teach_pairs.py
#
# THE DISTILLED STUDENT'S LESSONS (2026-12-01; plan: docs/superpowers/plans/2026-12-01-dream-student-first-run.md).
# teach.py's teacher (Stable Diffusion 1.5 image-to-image over 16 steps under a depth ControlNet, a look of
# look_tables.py) over a folder of game frames, with ONE difference that matters: THE NOISE EACH PICTURE STARTED
# FROM IS KEPT. The three small networks were shown a frame and the teacher's picture and nothing that said which
# of the teacher's many possible pictures that was, so they learned the average of them (a smear). A pair here is
# (frame, look, noise) -> picture: one answer per question, and the student is handed the same noise.
#
# The pipeline is given its starting latents instead of drawing them, so the noise is ours: the frame's latent
# (the VAE's mean) noised to where image-to-image starts, with noise from a seed. The teacher paints at 512 x 384
# (latent 64 x 48); the student works at half that each way, so its copy of the noise is the 2 x 2 average,
# doubled to keep its spread, and the teacher's picture is scaled down to the student's size.
#
# A frame gets every look once, and a second seed on a share of frames (--extra), for measuring whether the
# student invents (two seeds on one frame should differ as the teacher's do). All of it is a pure function of the
# frame's name, so a stopped run carries on where it was and two pods can take halves (--shard).
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/teach_pairs.py .lab-tmp/dream \
#     <frames dir> --out <pairs dir> [--looks flesh,filth,rot] [--extra 0.25] [--steps 16] [--batch 4]
#     [--shard 0/2] [--limit N]
#
# Writes <out>/x/<frame>.png (the frame at the student's size), <out>/y/<key>.png (the teacher's picture at the
# student's size), <out>/z/<key>.npy (the student's noise, 4 x 24 x 32 half floats), <out>/full/<key>.jpg (every
# 200th picture at the teacher's size, to look at) and <out>/pairs.jsonl ({key, frame, look, seed, k, t} a line;
# t is the noise level, 0 to 999, that the teacher's image-to-image started from for that look).
import glob
import hashlib
import json
import os
import sys
import time

ROOT, FRAMES = sys.argv[1], sys.argv[2]
arg = lambda name, default: type(default)(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else default
OUT, LOOK_NAMES, EXTRA, STEPS, BATCH = arg('--out', 'pairs'), arg('--looks', 'flesh,filth,rot').split(','), arg('--extra', 0.25), arg('--steps', 16), arg('--batch', 4)
SHARD, LIMIT = arg('--shard', '0/1'), arg('--limit', 0)
os.environ['HF_HOME'] = os.path.abspath(os.environ.get('DREAM_HF', f'{ROOT}/hf'))
import numpy as np
import torch
from diffusers import ControlNetModel, StableDiffusionControlNetImg2ImgPipeline, UniPCMultistepScheduler
from PIL import Image
from transformers import pipeline

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from look_tables import CN, DEPTH, LOOKS, NEG, SD

W, H, SW, SH = 512, 384, 256, 192                          # the teacher's size and the student's
dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
DT = torch.float32 if dev == 'cpu' else torch.float16
for d in ('x', 'y', 'z', 'full'):
    os.makedirs(f'{OUT}/{d}', exist_ok=True)


def unit(*parts):
    """A number in 0..1 from names: the same on every machine and every run."""
    return int.from_bytes(hashlib.sha256('|'.join(map(str, parts)).encode()).digest()[:8], 'big') / 2 ** 64


# The lessons, in a fixed order: every frame x every look, and a second seed where the frame's draw falls under --extra.
frames = sorted(p for e in ('jpg', 'png') for p in glob.glob(f'{FRAMES}/*.{e}'))
shard, of = map(int, SHARD.split('/'))
frames = [p for i, p in enumerate(frames) if i % of == shard]
if LIMIT: frames = frames[:LIMIT]
name_of = lambda p: os.path.splitext(os.path.basename(p))[0]
lessons = []
for p in frames:
    for look in LOOK_NAMES:
        for k in range(2 if unit(name_of(p), look, 'extra') < EXTRA else 1):
            key = f'{name_of(p)}__{look}__{k}'
            lessons.append(dict(key=key, frame=name_of(p), path=p, look=look, k=k, seed=int(unit(key, 'seed') * 2 ** 31)))
todo = [l for l in lessons if not os.path.exists(f'{OUT}/y/{l["key"]}.png')]
print(f'{len(frames)} frames, {len(lessons)} lessons, {len(todo)} to do, on {dev}', flush=True)

depth_of = pipeline('depth-estimation', model=DEPTH, device=dev)
pipe = StableDiffusionControlNetImg2ImgPipeline.from_pretrained(
    SD, controlnet=ControlNetModel.from_pretrained(CN, variant='fp16', torch_dtype=DT), variant='fp16', torch_dtype=DT,
    safety_checker=None, feature_extractor=None, requires_safety_checker=False)
pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config)
pipe = pipe.to(dev)
pipe.set_progress_bar_config(disable=True)

seen, darkness = {}, {}                                    # a frame's picture and depth, worked out once


def dark(path):
    """A frame of nothing teaches nothing."""
    if path not in darkness:
        darkness[path] = np.asarray(Image.open(path).convert('L').resize((32, 24))).mean() < 4
    return darkness[path]


def frame(path):
    if path not in seen:
        if len(seen) > 4 * BATCH: seen.clear()
        src = Image.open(path).convert('RGB').resize((W, H), Image.LANCZOS)
        seen[path] = (src, depth_of(src)['depth'].convert('RGB').resize((W, H)))
    return seen[path]


def teach(group, look):
    """One batch of lessons that share a look (so a strength, so a starting noise level)."""
    prompt, strength, hold, _ = LOOKS[look]
    srcs, depths = [frame(l['path'])[0] for l in group], [frame(l['path'])[1] for l in group]
    noise = torch.stack([torch.randn((4, H // 8, W // 8), generator=torch.Generator('cpu').manual_seed(l['seed'])) for l in group])
    with torch.no_grad():
        px = pipe.image_processor.preprocess(srcs).to(dev, DT)
        clean = pipe.vae.encode(px).latent_dist.mode() * pipe.vae.config.scaling_factor
        # The same order the pipeline uses: the steps, then where image-to-image starts among them, then the noising.
        pipe.scheduler.set_timesteps(STEPS, device=dev)
        steps, _ = pipe.get_timesteps(STEPS, strength, dev)
        start = pipe.scheduler.add_noise(clean, noise.to(dev, DT), steps[:1].repeat(len(group)))
        t_start = int(steps[0])
        out = pipe(prompt=[prompt] * len(group), negative_prompt=[NEG] * len(group), image=srcs, control_image=depths,
                   strength=strength, controlnet_conditioning_scale=hold, num_inference_steps=STEPS, guidance_scale=7.0,
                   latents=start).images
    small = torch.nn.functional.avg_pool2d(noise, 2) * 2   # the student's noise: the same draw at its size, unit spread
    for l, src, img, z in zip(group, srcs, out, small):
        if not os.path.exists(f'{OUT}/x/{l["frame"]}.png'):
            src.resize((SW, SH), Image.LANCZOS).save(f'{OUT}/x/{l["frame"]}.png')
        np.save(f'{OUT}/z/{l["key"]}.npy', z.numpy().astype(np.float16))
        if int(unit(l['key'], 'full') * 200) == 0:
            img.save(f'{OUT}/full/{l["key"]}.jpg', quality=92)
        img.resize((SW, SH), Image.LANCZOS).save(f'{OUT}/y/{l["key"]}.png')      # last: its being there marks the lesson done
        with open(f'{OUT}/pairs.jsonl', 'a') as f:
            f.write(json.dumps({**{k: l[k] for k in ('key', 'frame', 'look', 'seed', 'k')}, 't': t_start}) + '\n')


t0, done = time.time(), 0
for look in LOOK_NAMES:
    mine = [l for l in todo if l['look'] == look and not dark(l['path'])]
    for i in range(0, len(mine), BATCH):
        teach(mine[i:i + BATCH], look)
        done += len(mine[i:i + BATCH])
        if (i // BATCH) % 25 == 0:
            print(f'{look}: {done} taught, {(time.time() - t0) / done:.2f} s a lesson', flush=True)
print('TEACH done', done, 'new lessons in', OUT)
