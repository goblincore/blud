# docs/dev-notes/2026-11-30-dream-look-test/steady_clip.py
#
# THE STEADY CLIP (2026-12-02; plan: docs/superpowers/plans/2026-12-01-dream-student-first-run.md, "After the first
# play"). One stretch of a recorded run, painted several ways, for the owner to watch side by side. The question:
# the one-step student played live shifts between every two frames, so what makes the picture hold still, and how
# much drift should be left in? Every arm is Stable Diffusion 1.5 and one look of look_tables.py.
#
#   game     the frames themselves
#   fixed    the teacher of teach_pairs.py a frame at a time, THE SAME NOISE EVERY FRAME (the lessons as a film)
#   locked   the same teacher, the noise CARRIED ALONG with the picture's motion (see carry below)
#   loose    as locked, with a share of new noise mixed in every frame (--fresh, default a quarter)
#   motion   the teacher with AnimateDiff's motion module beside the same weights, video-to-video under the depth
#            ControlNet, in sliding windows of 16 frames (FreeNoise). Downloads the motion adapter (about 1.8 GB).
#   student, student-locked, student-loose
#            a student of train_distill.py (--student <dir>), one step a frame, on the three kinds of noise
#
# CARRIED NOISE. The noise is kept at the picture's own resolution (a latent texel is the mean of its 8 x 8 block,
# times 8, which is again unit noise). For each new frame every pixel looks up where it was in the last frame (the
# motion from this frame back to the last) and takes that pixel's noise. Where several pixels pull the same old
# one (the picture grew: walking forward, a thing uncovered) plain copying would repeat the value and the noise
# would stop being noise, so the n that share an old value q get  z_i - mean(z) + q / sqrt(n)  with z fresh: each
# is unit noise, they are independent of one another, and together they still carry q. Pixels that came from
# outside the frame get fresh noise. The motion here is optical flow between frames (RAFT, torchvision's weights),
# a stand-in: live, the game's own depth, camera and bodies give the motion exactly, per body.
#
# HOW STEADY, as a number: each arm's picture is compared with its last picture moved by the same motion. The mean
# difference (0..1) is what changed that the motion does not explain; the game's own number is the floor.
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/steady_clip.py .lab-tmp/dream \
#     <frames dir> --out <dir> [--look flesh] [--arms fixed,locked,loose,student,student-locked,student-loose,motion]
#     [--student <dir>] [--fresh 0.25] [--limit N] [--steps 16] [--batch 8] [--flow raft|none] [--segment 0]
#
# Writes <out>/<arm>/<index>.jpg and <out>/clip.json ({arm: {steady: ..., size: [w, h]}}). clip_film.py makes the
# film. --flow none (no motion: the noise stays where it is) proves the plumbing on a machine without torchvision.
import glob
import json
import os
import re
import sys
import time

ROOT, FRAMES = sys.argv[1], sys.argv[2]
arg = lambda name, default: type(default)(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else default
OUT, LOOK, ARMS = arg('--out', 'clip'), arg('--look', 'flesh'), arg('--arms', 'fixed,locked,loose').split(',')
STUDENT, FRESH, LIMIT, STEPS, BATCH = arg('--student', ''), arg('--fresh', 0.25), arg('--limit', 0), arg('--steps', 16), arg('--batch', 8)
FLOW, SEGMENT = arg('--flow', 'raft'), arg('--segment', 0)
os.environ['HF_HOME'] = os.path.abspath(os.environ.get('DREAM_HF', f'{ROOT}/hf'))
import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from look_tables import CN, DEPTH, LOOKS, NEG, SD

W, H, SW, SH = 512, 384, 256, 192                          # the teacher's size and the student's
dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
DT = torch.float32 if dev == 'cpu' else torch.float16
PROMPT, STRENGTH, HOLD, SEED = LOOKS[LOOK]


def carry(prev, flow, gen):
    """Last frame's noise (C x H x W) moved to this frame. flow (2 x H x W: x then y, in pixels) says where each of
    this frame's pixels was in the last frame, as an offset. The result is unit noise whatever the motion."""
    c, h, w = prev.shape
    ys, xs = torch.meshgrid(torch.arange(h), torch.arange(w), indexing='ij')
    sx, sy = (xs + flow[0]).round().long(), (ys + flow[1]).round().long()
    inside = ((sx >= 0) & (sx < w) & (sy >= 0) & (sy < h)).view(-1)
    k = (sy.clamp(0, h - 1) * w + sx.clamp(0, w - 1)).view(-1)[inside]              # the old pixel each new one pulls
    z = torch.randn((c, h * w), generator=gen)
    n = torch.bincount(k, minlength=h * w).float()                                  # how many pull each old pixel
    zsum = torch.zeros(c, h * w).index_add_(1, k, z[:, inside])
    out = z.clone()                                                                 # from outside the frame: fresh
    out[:, inside] = z[:, inside] - zsum[:, k] / n[k] + prev.view(c, -1)[:, k] / n[k].sqrt()
    return out.view(c, h, w)


def noises(flows, fresh, seed=SEED):
    """The fine noise of every frame: frame 0's draw carried along the motion, `fresh` of it new each frame."""
    gen = torch.Generator().manual_seed(seed)
    fine = [torch.randn((4, H, W), generator=gen)]
    for f in flows:
        moved = carry(fine[-1], f, gen)
        if fresh > 0:
            moved = (1 - fresh) ** 0.5 * moved + fresh ** 0.5 * torch.randn((4, H, W), generator=gen)
        fine.append(moved)
    return torch.stack(fine)


coarse = lambda fine, by: F.avg_pool2d(fine, by) * by       # a latent's noise from the fine noise: unit noise again


def moved_by(img, flow):
    """A picture (n x 3 x h x w, 0..1) of the LAST frame, moved to this frame by the same lookup as the noise."""
    n, _, h, w = img.shape
    f = F.interpolate(flow, (h, w), mode='bilinear', align_corners=False) * torch.tensor([w / W, h / H]).view(1, 2, 1, 1)
    ys, xs = torch.meshgrid(torch.arange(h).float(), torch.arange(w).float(), indexing='ij')
    gx, gy = (xs + f[:, 0] + 0.5) / w * 2 - 1, (ys + f[:, 1] + 0.5) / h * 2 - 1
    inside = (gx.abs() <= 1) & (gy.abs() <= 1)
    return F.grid_sample(img, torch.stack([gx, gy], -1), mode='bilinear', align_corners=False), inside


def steadiness(pics, flows):
    """Mean difference between each picture and the last one moved by the motion: what the motion does not explain."""
    x = torch.stack([torch.from_numpy(np.asarray(p.convert('RGB').resize((SW, SH), Image.BILINEAR))).permute(2, 0, 1).float() / 255 for p in pics])
    if len(x) < 2: return 0.0
    was, inside = moved_by(x[:-1], flows)
    d = (x[1:] - was).abs().mean(1)
    return float(d[inside].mean())


if __name__ == '__main__':
    files = sorted(glob.glob(f'{FRAMES}/*.jpg') + glob.glob(f'{FRAMES}/*.png'), key=lambda p: int(re.findall(r'\d+', os.path.basename(p))[-1]))
    if LIMIT: files = files[:LIMIT]
    srcs = [Image.open(p).convert('RGB').resize((W, H), Image.LANCZOS) for p in files]
    N = len(srcs)
    print(f'{N} frames, look {LOOK}, arms {ARMS}, on {dev}', flush=True)
    report = {}

    def save(arm, pics):
        os.makedirs(f'{OUT}/{arm}', exist_ok=True)
        for i, p in enumerate(pics):
            p.save(f'{OUT}/{arm}/{i:04d}.jpg', quality=92)
        report[arm] = dict(steady=steadiness(pics, flows), size=list(pics[0].size))
        print(f'{arm}: {report[arm]["steady"]:.4f} changed beyond the motion', flush=True)
        json.dump(report, open(f'{OUT}/clip.json', 'w'), indent=1)

    # The motion from each frame back to the one before it.
    if FLOW == 'raft' and N > 1:
        from torchvision.models.optical_flow import Raft_Large_Weights, raft_large
        raft = raft_large(weights=Raft_Large_Weights.DEFAULT).to(dev).eval()
        px = torch.stack([torch.from_numpy(np.asarray(s)).permute(2, 0, 1).float() / 127.5 - 1 for s in srcs])
        now, last = px[1:], px[:-1]                                                 # from each frame back to the one before
        with torch.no_grad():
            flows = torch.cat([raft(now[i:i + BATCH].to(dev), last[i:i + BATCH].to(dev))[-1].float().cpu() for i in range(0, N - 1, BATCH)])
        del raft
    else:
        flows = torch.zeros((max(N - 1, 0), 2, H, W))
    print(f'motion: {flows.abs().mean():.2f} pixels a frame on average, {flows.abs().amax():.0f} at most', flush=True)
    save('game', srcs)

    NOISE = {'fixed': None, 'locked': 0.0, 'loose': FRESH}
    fine = {}

    def fine_of(kind):
        if kind not in fine:
            fine[kind] = noises(flows, NOISE[kind]) if NOISE[kind] is not None else noises(flows[:0], 0).repeat(N, 1, 1, 1)
        return fine[kind]

    teacher_arms = [a for a in ARMS if a in NOISE]
    student_arms = [a for a in ARMS if a.startswith('student')]
    depths = None
    if teacher_arms or 'motion' in ARMS:
        from transformers import pipeline
        depth_of = pipeline('depth-estimation', model=DEPTH, device=dev)
        depths = [depth_of(s)['depth'].convert('RGB').resize((W, H)) for s in srcs]
        del depth_of

    if teacher_arms:
        from diffusers import ControlNetModel, StableDiffusionControlNetImg2ImgPipeline, UniPCMultistepScheduler
        pipe = StableDiffusionControlNetImg2ImgPipeline.from_pretrained(
            SD, controlnet=ControlNetModel.from_pretrained(CN, variant='fp16', torch_dtype=DT), variant='fp16', torch_dtype=DT,
            safety_checker=None, feature_extractor=None, requires_safety_checker=False)
        pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config)
        pipe = pipe.to(dev)
        pipe.set_progress_bar_config(disable=True)
        for arm in teacher_arms:
            t0, pics, z = time.time(), [], coarse(fine_of(arm), 8)
            for i in range(0, N, BATCH):
                s, d, n = srcs[i:i + BATCH], depths[i:i + BATCH], z[i:i + BATCH]
                with torch.no_grad():
                    clean = pipe.vae.encode(pipe.image_processor.preprocess(s).to(dev, DT)).latent_dist.mode() * pipe.vae.config.scaling_factor
                    pipe.scheduler.set_timesteps(STEPS, device=dev)                 # teach_pairs.py's order exactly
                    steps, _ = pipe.get_timesteps(STEPS, STRENGTH, dev)
                    start = pipe.scheduler.add_noise(clean, n.to(dev, DT), steps[:1].repeat(len(s)))
                    pics += pipe(prompt=[PROMPT] * len(s), negative_prompt=[NEG] * len(s), image=s, control_image=d, strength=STRENGTH,
                                 controlnet_conditioning_scale=HOLD, num_inference_steps=STEPS, guidance_scale=7.0, latents=start).images
            print(f'{arm}: {(time.time() - t0) / N:.2f} s a frame', flush=True)
            save(arm, pics)
        del pipe

    if student_arms:
        from diffusers import AutoencoderTiny, DDPMScheduler, UNet2DConditionModel
        meta = json.load(open(f'{STUDENT}/student.json'))
        unet = UNet2DConditionModel.from_pretrained(f'{STUDENT}/unet', torch_dtype=DT).to(dev).eval()
        tae = AutoencoderTiny.from_pretrained('madebyollin/taesd', torch_dtype=DT).to(dev).eval()
        look_e = torch.load(f'{STUDENT}/looks.pt')[LOOK][None].to(dev, DT)
        abar = DDPMScheduler.from_pretrained(SD, subfolder='scheduler').alphas_cumprod
        t = 999 if meta['param'] == 'eps999' else meta['t'][LOOK]
        sa, s1m = float(abar[t]) ** 0.5, (1 - float(abar[t])) ** 0.5
        x = torch.stack([torch.from_numpy(np.asarray(s.resize((SW, SH), Image.LANCZOS))).permute(2, 0, 1).float() / 255 for s in srcs])
        for arm in student_arms:
            pics, z = [], coarse(fine_of({'student': 'fixed', 'student-locked': 'locked', 'student-loose': 'loose'}[arm]), 16)
            with torch.no_grad():
                for i in range(0, N, BATCH):
                    xl = tae.encode(x[i:i + BATCH].to(dev, DT) * 2 - 1).latents
                    zz = z[i:i + BATCH].to(dev, DT)
                    noisy = zz if meta['param'] == 'eps999' else sa * xl + s1m * zz
                    o = unet(torch.cat([noisy, xl], 1), torch.full((len(xl),), t, device=dev), encoder_hidden_states=look_e.expand(len(xl), -1, -1)).sample
                    img = (tae.decode((noisy - s1m * o) / sa).sample.float() * 0.5 + 0.5).clamp(0, 1).cpu()
                    pics += [Image.fromarray((p.permute(1, 2, 0).numpy() * 255).round().astype(np.uint8)) for p in img]
            save(arm, pics)
        del unet, tae

    if 'motion' in ARMS:
        from diffusers import AnimateDiffVideoToVideoControlNetPipeline, ControlNetModel, DDIMScheduler, MotionAdapter
        pipe = AnimateDiffVideoToVideoControlNetPipeline.from_pretrained(
            SD, motion_adapter=MotionAdapter.from_pretrained('guoyww/animatediff-motion-adapter-v1-5-3', torch_dtype=DT),
            controlnet=ControlNetModel.from_pretrained(CN, variant='fp16', torch_dtype=DT), variant='fp16', torch_dtype=DT)
        pipe.scheduler = DDIMScheduler.from_pretrained(SD, subfolder='scheduler', beta_schedule='linear', clip_sample=False,
                                                       timestep_spacing='linspace', steps_offset=1)
        pipe = pipe.to(dev)
        pipe.vae.enable_slicing()
        pipe.enable_free_noise(context_length=16, context_stride=4)                 # 16 frames at a time, sliding by 4
        # 150 frames at once ask for more than a 24 GB card, so the blocks work 16 frames at a time. This is
        # enable_free_noise_split_inference() by hand, leaving out the mid block: diffusers 0.43 wraps its layers too,
        # they are called without keywords, and the wrapper fails with "list index out of range".
        for block in [*pipe.unet.down_blocks, *pipe.unet.up_blocks]:
            if getattr(block, 'motion_modules', None) is not None: pipe._enable_split_inference_motion_modules_(block.motion_modules, 256)
            if getattr(block, 'attentions', None) is not None: pipe._enable_split_inference_attentions_(block.attentions, 16)
            if getattr(block, 'resnets', None) is not None: pipe._enable_split_inference_resnets_(block.resnets, 16)
            if getattr(block, 'downsamplers', None) is not None: pipe._enable_split_inference_samplers_(block.downsamplers, 16)
            if getattr(block, 'upsamplers', None) is not None: pipe._enable_split_inference_samplers_(block.upsamplers, 16)
        t0, pics = time.time(), []
        seg = SEGMENT or N
        for i in range(0, N, seg):                                                  # (--segment: pieces, if all at once will not fit)
            pics += pipe(video=srcs[i:i + seg], conditioning_frames=depths[i:i + seg], height=H, width=W,   # (it paints 512 x 512 unless told)
                         prompt=PROMPT, negative_prompt=NEG, strength=STRENGTH,
                         guidance_scale=7.0, num_inference_steps=25, controlnet_conditioning_scale=HOLD,
                         generator=torch.Generator('cpu').manual_seed(SEED), decode_chunk_size=8).frames[0]
        print(f'motion: {(time.time() - t0) / N:.2f} s a frame', flush=True)
        save('motion', pics)
    print('CLIP done', json.dumps(report))
