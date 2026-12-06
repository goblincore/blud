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
#   bodies   as fixed, but EACH ENEMY HAS ITS OWN NOISE: a field drawn once from the enemy's id and moved with the
#            enemy across the screen, laid over the room's fixed noise inside the enemy's outline (see own_noise)
#   ref      as fixed, with A REFERENCE PICTURE of an enemy (--ref, enemy_portrait.py makes one) steering what is
#            painted INSIDE the enemies' outlines only (IP-Adapter through a mask; the room has the prompt alone)
#   bodies-ref   both
#   motion-ref       `motion` with the reference picture inside the enemies' outlines, each frame its own outline
#   motion-ref-all   `motion` with the reference picture steering the whole picture, no outline
#   ref2, motion-ref2   as ref and motion-ref, with A SECOND PICTURE FOR THE HEAD (--ref-head, enemy_portrait.py
#                    --part head): the body's picture steers the body less its head, the head's picture the head
#   motion-head      `motion` with the head's picture on the heads and nothing else steered
#                    (--ref-heads <dir>: A PICTURE FOR EACH TYPE OF ENEMY, <dir>/<kind>.png, each on the heads of
#                    its own type (views.jsonl's `kind`); --ref-head is then for the types with no picture)
#
# The outlines come from the capture: views.jsonl's `bodies` ([{id, discs}] a frame, scripts/sdf-demo-views.mjs),
# each body's hull spheres as screen discs, and `head` the same for its head alone. They are a little fatter than
# the flesh and ignore walls in front.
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
# `steady_bodies` is the same inside the enemies' outlines only, and `detail_bodies` is how much fine detail is in
# there (a picture against itself blurred), so an arm cannot look steady by going soft without it showing.
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/steady_clip.py .lab-tmp/dream \
#     <frames dir> --out <dir> [--look flesh] [--arms fixed,locked,loose,student,student-locked,student-loose,motion]
#     [--student <dir>] [--fresh 0.25] [--skip N] [--limit N] [--steps 16] [--batch 8] [--flow raft|none] [--segment 0]
#     [--views <views.jsonl>] [--ref <picture>] [--ref-scale 0.6] [--ref-adapter plus|base]
#     [--ref-head <picture>] [--ref-heads <dir>] [--ref-head-scale <as --ref-scale>]
#     [--motion-steps 25] [--motion-adapter <repo>|untrained] [--size 512x384]
#
# Writes <out>/<arm>/<index>.jpg, <out>/files.json (the captured file of each index) and <out>/clip.json
# ({arm: {steady: ..., size: [w, h]}}). clip_film.py makes the
# film. --flow none (no motion: the noise stays where it is) proves the plumbing on a machine without torchvision,
# and --motion-adapter untrained (random weights, a meaningless picture) proves the motion arms' without the download.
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
FLOW, SEGMENT, SKIP = arg('--flow', 'raft'), arg('--segment', 0), arg('--skip', 0)
VIEWS, REF, REF_SCALE, REF_ADAPTER = arg('--views', f'{FRAMES}/views.jsonl'), arg('--ref', ''), arg('--ref-scale', 0.6), arg('--ref-adapter', 'plus')
MOTION_STEPS, MOTION_ADAPTER, SIZE = arg('--motion-steps', 25), arg('--motion-adapter', 'guoyww/animatediff-motion-adapter-v1-5-3'), arg('--size', '512x384')
REF_HEAD, REF_HEADS, HEAD_SCALE = arg('--ref-head', ''), arg('--ref-heads', ''), arg('--ref-head-scale', -1.0)
if HEAD_SCALE < 0: HEAD_SCALE = REF_SCALE
IP_FILE = {'plus': 'ip-adapter-plus_sd15.safetensors', 'base': 'ip-adapter_sd15.safetensors'}
os.environ['HF_HOME'] = os.path.abspath(os.environ.get('DREAM_HF', f'{ROOT}/hf'))
import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from look_tables import CN, DEPTH, LOOKS, NEG, SD

W, H = (int(x) for x in SIZE.split('x'))                    # the teacher's size
SW, SH = W // 2, H // 2                                     # the student's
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


def bodies_of(views, files):
    """Each frame's bodies ([{id, kind, discs, head}]) from the capture's views.jsonl, by file name; [] where it has
    none. Only the bodies the camera can see, and a head only where it can see the head (`seen`, `headSeen`; a
    capture from before those flags is taken whole): with the culls off the capture lists every body in the level."""
    by = {}
    if os.path.exists(views):
        for line in open(views):
            v = json.loads(line)
            by[v['file']] = [{**b, 'head': b.get('head', []) if b.get('headSeen', True) else []} for b in v.get('bodies', []) if b.get('seen', True)]
    return [by.get(os.path.basename(p), []) for p in files]


def body_mask(discs, w=W, h=H):
    """The union of discs (flat [u, v, r, ...]: u, v 0..1 across the frame, r in screen heights), h x w booleans."""
    m = torch.zeros((h, w), dtype=torch.bool)
    for u, v, r in zip(discs[0::3], discs[1::3], discs[2::3]):
        # Each disc inside its own box only: a body is about a hundred discs, and whole-frame tests of each took 23
        # minutes for a 957-frame pass on the pod (2026-12-02).
        cx, cy, rr = u * w, v * h, r * h
        x0, x1, y0, y1 = max(int(cx - rr), 0), min(int(cx + rr) + 2, w), max(int(cy - rr), 0), min(int(cy + rr) + 2, h)
        if x0 >= x1 or y0 >= y1: continue
        xs, ys = torch.arange(x0, x1).float() + 0.5, torch.arange(y0, y1).float() + 0.5
        m[y0:y1, x0:x1] |= (xs[None] - cx) ** 2 + (ys[:, None] - cy) ** 2 <= rr ** 2
    return m


def body_centre(discs):
    """Where a body is, in pixels: its discs' centres weighted by their areas."""
    u, v, r = (torch.tensor(discs[k::3]) for k in range(3))
    a = r * r
    return float((u * a).sum() / a.sum() * W), float((v * a).sum() / a.sum() * H)


def own_noise(base, bodies, seed=SEED):
    """The room's fine noise (N x 4 x H x W) with each body's OWN noise over its outline. A body's field is drawn
    once from its id and moved rigidly with the body's centre (whole pixels, wrapping), so it is unit noise and the
    same body starts from the same noise wherever it stands. It does not grow or shrink with the body: as an enemy
    comes nearer only the middle of it keeps its noise. Smaller bodies first, so the nearer one wins an overlap."""
    out, fields = base.clone(), {}
    for f, bs in enumerate(bodies):
        for b in sorted(bs, key=lambda b: max(b['discs'][2::3])):
            if b['id'] not in fields:
                fields[b['id']] = torch.randn((4, H, W), generator=torch.Generator().manual_seed(seed * 1000003 + b['id']))
            cx, cy = body_centre(b['discs'])
            moved = torch.roll(fields[b['id']], (round(cy - H / 2), round(cx - W / 2)), (1, 2))
            m = body_mask(b['discs'])
            out[f][:, m] = moved[:, m]
    return out


def moved_by(img, flow):
    """A picture (n x 3 x h x w, 0..1) of the LAST frame, moved to this frame by the same lookup as the noise."""
    n, _, h, w = img.shape
    f = F.interpolate(flow, (h, w), mode='bilinear', align_corners=False) * torch.tensor([w / W, h / H]).view(1, 2, 1, 1)
    ys, xs = torch.meshgrid(torch.arange(h).float(), torch.arange(w).float(), indexing='ij')
    gx, gy = (xs + f[:, 0] + 0.5) / w * 2 - 1, (ys + f[:, 1] + 0.5) / h * 2 - 1
    inside = (gx.abs() <= 1) & (gy.abs() <= 1)
    return F.grid_sample(img, torch.stack([gx, gy], -1), mode='bilinear', align_corners=False), inside


small = lambda pics: torch.stack([torch.from_numpy(np.asarray(p.convert('RGB').resize((SW, SH), Image.BILINEAR))).permute(2, 0, 1).float() / 255 for p in pics])


def steadiness(pics, flows, where=None):
    """Mean difference between each picture and the last one moved by the motion: what the motion does not explain.
    `where` (N x SH x SW booleans) keeps it to those pixels of each picture."""
    x = small(pics)
    if len(x) < 2: return 0.0
    was, inside = moved_by(x[:-1], flows)
    if where is not None: inside = inside & where[1:]
    d = (x[1:] - was).abs().mean(1)
    return float(d[inside].mean()) if inside.any() else 0.0


def detail(pics, where):
    """How much fine detail is inside `where`: the mean difference between a picture and itself blurred (5 pixels)."""
    x = small(pics)
    d = (x - F.avg_pool2d(x, 5, 1, 2, count_include_pad=False)).abs().mean(1)
    return float(d[where].mean()) if where.any() else 0.0


class SplitFrames(torch.nn.Module):
    """One of the U-Net's attention layers, run `size` frames at a time. It is diffusers' SplitInferenceModule for
    the case that one cannot do: that splits tensors only, and with the reference adapter loaded the text arrives
    as a pair (text, [the picture's tokens]) and the outlines ride in cross_attention_kwargs, one a frame."""

    def __init__(self, module, size):
        super().__init__()
        self.module, self.size = module, size

    def forward(self, hidden_states, encoder_hidden_states=None, cross_attention_kwargs=None, **kw):
        outs = []
        for i in range(0, len(hidden_states), self.size):
            cut = lambda x: x[i:i + self.size]
            e, c = encoder_hidden_states, cross_attention_kwargs
            if isinstance(e, tuple): e = (cut(e[0]), [cut(x) for x in e[1]])
            elif e is not None: e = cut(e)
            if c and c.get('ip_adapter_masks') is not None:
                c = {**c, 'ip_adapter_masks': [m if m is None else cut(m) for m in c['ip_adapter_masks']]}
            outs.append(self.module(hidden_states=cut(hidden_states), encoder_hidden_states=e, cross_attention_kwargs=c, **kw)[0])
        return (torch.cat(outs),)


if __name__ == '__main__':
    files = sorted(glob.glob(f'{FRAMES}/*.jpg') + glob.glob(f'{FRAMES}/*.png'), key=lambda p: int(re.findall(r'\d+', os.path.basename(p))[-1]))
    files = files[SKIP:]
    if LIMIT: files = files[:LIMIT]
    srcs = [Image.open(p).convert('RGB').resize((W, H), Image.LANCZOS) for p in files]
    N = len(srcs)
    print(f'{N} frames, look {LOOK}, arms {ARMS}, on {dev}', flush=True)
    os.makedirs(OUT, exist_ok=True)
    json.dump([os.path.basename(p) for p in files], open(f'{OUT}/files.json', 'w'))    # which captured file each index is (pack_lessons.py)
    report = {}

    def save(arm, pics):
        os.makedirs(f'{OUT}/{arm}', exist_ok=True)
        for i, p in enumerate(pics):
            p.save(f'{OUT}/{arm}/{i:04d}.jpg', quality=92)
        report[arm] = dict(steady=steadiness(pics, flows), size=list(pics[0].size))
        if hard.any():
            report[arm].update(steady_bodies=steadiness(pics, flows, hard_small), detail_bodies=detail(pics, hard_small))
        print(f'{arm}: ' + ', '.join(f'{k} {v:.4f}' for k, v in report[arm].items() if k != 'size'), flush=True)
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

    # The enemies' outlines, a frame each: hard (for the numbers) and soft-edged (for the reference picture's reach).
    bodies = bodies_of(VIEWS, files)
    print(f'bodies: {sum(1 for b in bodies if b)} of {N} frames have one, {len({x["id"] for b in bodies for x in b})} different', flush=True)
    hard = torch.stack([torch.stack([body_mask(b['discs']) for b in bs]).any(0) if bs else torch.zeros((H, W), dtype=torch.bool) for bs in bodies])
    hard_small = F.interpolate(hard[:, None].float(), (SH, SW), mode='area')[:, 0] > 0.5
    soft = F.avg_pool2d(hard[:, None].float(), 9, 1, 4)                             # N x 1 x H x W, 0..1
    outline = lambda bs, key, keep=lambda b: True: torch.stack([body_mask(b.get(key, [])) for b in bs if keep(b)] or [torch.zeros((H, W), dtype=torch.bool)]).any(0)
    soft_of = lambda hard: F.avg_pool2d(hard[:, None].float(), 9, 1, 4)
    soft_head = soft_of(torch.stack([outline(bs, 'head') for bs in bodies]))       # every head, whatever its type
    # The heads' pictures: one a type of enemy ('' = the types with no picture of their own, --ref-head).
    head_pics = {**({'': REF_HEAD} if REF_HEAD else {}),
                 **({os.path.splitext(os.path.basename(p))[0]: p for p in sorted(glob.glob(f'{REF_HEADS}/*.png'))} if REF_HEADS else {})}
    head_kinds = list(head_pics)
    if head_kinds: print(f'head pictures: {head_kinds}; types on screen: {sorted({b.get("kind", "?") for bs in bodies for b in bs})}', flush=True)
    ref_pics = [[Image.open(p).convert('RGB') for p in ([REF] if REF else []) + list(head_pics.values())]]   # one adapter: the body's picture, then the heads'

    def ref_for(where, i, j):
        """The reference pictures at work on frames i..j and where each steers: ([2 x pictures x tokens x width],
        (2 x frames) x pictures x H x W), an outline a frame, for both halves of the guidance pair. Only the
        pictures with something to steer on these frames are handed over (each costs a pass of every attention
        layer). The adapter's strength is --ref-scale; a head's own strength rides in its mask. `where`: bodies (the
        body's picture over the whole body), all (over the whole frame), parts (the body's picture on the body less
        its head, each head's picture on the heads of its type), head (the heads' pictures alone)."""
        body = soft[i:j]
        if where == 'all': body = torch.ones_like(body)
        if where == 'parts': body = body * (1 - soft_head[i:j])
        chans, used = ([body], [0]) if REF and where != 'head' else ([], [])
        if where in ('parts', 'head'):
            for k, kind in enumerate(head_kinds):
                mine = (lambda b: b.get('kind') == kind) if kind else (lambda b: b.get('kind') not in head_pics)
                m = soft_of(torch.stack([outline(bs, 'head', mine) for bs in bodies[i:j]]))
                if m.any():
                    chans.append(m * (HEAD_SCALE / REF_SCALE))
                    used.append(len(ref_pics[0]) - len(head_kinds) + k)
        if not chans: chans, used = [torch.zeros_like(body)], [0]                   # nothing to steer here: one picture, steering nowhere
        return [ref[0][:, used]], torch.cat(chans, 1).repeat(2, 1, 1, 1).to(dev, DT)
    save('game', srcs)

    NOISE = {'fixed': None, 'locked': 0.0, 'loose': FRESH}                         # the room's noise: None = the same every frame
    fine = {}

    def fine_of(kind):
        if kind not in fine:
            fine[kind] = noises(flows, NOISE[kind]) if NOISE[kind] is not None else noises(flows[:0], 0).repeat(N, 1, 1, 1)
        return fine[kind]

    # arm: (the room's noise, each body its own noise, where the reference pictures steer). Arms with a reference go
    # last: once the adapter is loaded the U-Net wants a picture's embedding on every call.
    TEACH = {'fixed': ('fixed', False, None), 'locked': ('locked', False, None), 'loose': ('loose', False, None),
             'bodies': ('fixed', True, None), 'ref': ('fixed', False, 'bodies'), 'bodies-ref': ('fixed', True, 'bodies'),
             'ref2': ('fixed', False, 'parts')}
    teacher_arms = sorted([a for a in ARMS if a in TEACH], key=lambda a: TEACH[a][2] is not None)
    student_arms = [a for a in ARMS if a.startswith('student')]
    depths = None
    MOTION = {'motion': None, 'motion-ref': 'bodies', 'motion-ref-all': 'all', 'motion-ref2': 'parts', 'motion-head': 'head'}   # arm: ref_for's `where`
    motion_arms = [a for a in ARMS if a in MOTION]
    if teacher_arms or motion_arms:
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
        ref = None
        for arm in teacher_arms:
            kind, own, use_ref = TEACH[arm]
            fine_arm = own_noise(fine_of(kind), bodies) if own else fine_of(kind)
            t0, pics, z = time.time(), [], coarse(fine_arm, 8)
            if use_ref and ref is None:
                pipe.load_ip_adapter('h94/IP-Adapter', subfolder='models', weight_name=IP_FILE[REF_ADAPTER])
                pipe.set_ip_adapter_scale(REF_SCALE)
                ref = pipe.prepare_ip_adapter_image_embeds(ref_pics, None, dev, 1, True)
            for i in range(0, N, BATCH):
                s, d, n = srcs[i:i + BATCH], depths[i:i + BATCH], z[i:i + BATCH]
                extra = {}
                if use_ref:
                    e, m = ref_for(use_ref, i, i + len(s))
                    extra = dict(ip_adapter_image_embeds=e, cross_attention_kwargs={'ip_adapter_masks': [m]})
                with torch.no_grad():
                    clean = pipe.vae.encode(pipe.image_processor.preprocess(s).to(dev, DT)).latent_dist.mode() * pipe.vae.config.scaling_factor
                    pipe.scheduler.set_timesteps(STEPS, device=dev)                 # teach_pairs.py's order exactly
                    steps, _ = pipe.get_timesteps(STEPS, STRENGTH, dev)
                    start = pipe.scheduler.add_noise(clean, n.to(dev, DT), steps[:1].repeat(len(s)))
                    pics += pipe(prompt=[PROMPT] * len(s), negative_prompt=[NEG] * len(s), image=s, control_image=d, strength=STRENGTH,
                                 controlnet_conditioning_scale=HOLD, num_inference_steps=STEPS, guidance_scale=7.0, latents=start, **extra).images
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

    if motion_arms:
        from diffusers import AnimateDiffVideoToVideoControlNetPipeline, ControlNetModel, DDIMScheduler, MotionAdapter, StableDiffusionPipeline
        adapter = MotionAdapter().to(dtype=DT) if MOTION_ADAPTER == 'untrained' else MotionAdapter.from_pretrained(MOTION_ADAPTER, torch_dtype=DT)
        # Built from the teacher's own parts: asked for by name, this pipeline also fetches the repo's safety checker.
        sd = StableDiffusionPipeline.from_pretrained(SD, variant='fp16', torch_dtype=DT, safety_checker=None, feature_extractor=None, requires_safety_checker=False)
        pipe = AnimateDiffVideoToVideoControlNetPipeline(
            vae=sd.vae, text_encoder=sd.text_encoder, tokenizer=sd.tokenizer, unet=sd.unet, motion_adapter=adapter,
            controlnet=ControlNetModel.from_pretrained(CN, variant='fp16', torch_dtype=DT),
            scheduler=DDIMScheduler.from_pretrained(SD, subfolder='scheduler', beta_schedule='linear', clip_sample=False,
                                                    timestep_spacing='linspace', steps_offset=1))
        del sd
        pipe = pipe.to(dev)
        pipe.set_progress_bar_config(disable=True)
        pipe.vae.enable_slicing()
        ref = None
        if any(MOTION[a] for a in motion_arms):                                     # (before the layers are wrapped below: the loader goes by their names)
            pipe.load_ip_adapter('h94/IP-Adapter', subfolder='models', weight_name=IP_FILE[REF_ADAPTER])
            ref = pipe.prepare_ip_adapter_image_embeds(ref_pics, None, dev, 1, True)
            pipe.image_encoder.to('cpu')                                            # its work is done; the card is tight
        pipe.enable_free_noise(context_length=16, context_stride=4)                 # 16 frames at a time, sliding by 4
        # 150 frames at once ask for more than a 24 GB card, so the blocks work 16 frames at a time. This is
        # enable_free_noise_split_inference() by hand, leaving out the mid block (diffusers 0.43 wraps its layers too,
        # they are called without keywords, and the wrapper fails with "list index out of range") and with our own
        # wrapper on the attention layers (SplitFrames: the library's cannot split the reference's inputs).
        for block in [*pipe.unet.down_blocks, *pipe.unet.up_blocks]:
            if getattr(block, 'motion_modules', None) is not None: pipe._enable_split_inference_motion_modules_(block.motion_modules, 256)
            if getattr(block, 'attentions', None) is not None:
                for k in range(len(block.attentions)): block.attentions[k] = SplitFrames(block.attentions[k], 16)
            if getattr(block, 'resnets', None) is not None: pipe._enable_split_inference_resnets_(block.resnets, 16)
            if getattr(block, 'downsamplers', None) is not None: pipe._enable_split_inference_samplers_(block.downsamplers, 16)
            if getattr(block, 'upsamplers', None) is not None: pipe._enable_split_inference_samplers_(block.upsamplers, 16)
        seg = SEGMENT or N
        for arm in motion_arms:
            t0, pics, extra = time.time(), [], {}
            if ref is not None:                                                     # (the adapter wants its picture on every call; at 0 it is skipped)
                pipe.set_ip_adapter_scale(REF_SCALE if MOTION[arm] else 0.0)
                extra['ip_adapter_image_embeds'] = [ref[0][:, :1]]
            for i in range(0, N, seg):                                              # (--segment: pieces, if all at once will not fit)
                if MOTION[arm]:                                                     # the U-Net's batch is every frame twice: unguided, then guided
                    extra['ip_adapter_image_embeds'], m = ref_for(MOTION[arm], i, min(i + seg, N))
                    extra['cross_attention_kwargs'] = {'ip_adapter_masks': [m]}
                pics += pipe(video=srcs[i:i + seg], conditioning_frames=depths[i:i + seg], height=H, width=W,   # (it paints 512 x 512 unless told)
                             prompt=PROMPT, negative_prompt=NEG, strength=STRENGTH,
                             guidance_scale=7.0, num_inference_steps=MOTION_STEPS, controlnet_conditioning_scale=HOLD,
                             generator=torch.Generator('cpu').manual_seed(SEED), decode_chunk_size=8, **extra).frames[0]
            print(f'{arm}: {(time.time() - t0) / N:.2f} s a frame', flush=True)
            save(arm, pics)
    print('CLIP done', json.dumps(report))
