# docs/dev-notes/2026-11-30-dream-look-test/train_distill.py
#
# THE DISTILLED STUDENT (2026-12-01; plan: docs/superpowers/plans/2026-12-01-dream-student-first-run.md). The three
# small networks (train_student.py) were trained from nothing and came out a paint filter. This one starts from a
# network that already paints: BK-SDM-Tiny's U-Net (nota-ai/bk-sdm-tiny, CreativeML OpenRAIL-M; Stable Diffusion
# 1.5's U-Net with one block a level, no middle block and its deepest level removed, taught by its authors to
# imitate SD 1.5 over many steps). It is taught to give the 16-step teacher's picture (teach_pairs.py) in ONE step.
#
#   IN    8 channels: the noise the teacher's picture started from (teach_pairs.py kept it) beside the game
#         frame's latent. The 4 new input channels start at zero, so step 0 is the published model, undisturbed.
#   LOOK  the text encoder's answer for the look's prompt, worked out once here and saved (looks.pt): nothing
#         reads text when the student runs.
#   OUT   one U-Net call, read as the noise in its input, which gives the picture's latent in one move. Two ways
#         of posing it (--param):
#           start   (the default) the student is handed what the TEACHER was handed: the frame drowned in the kept
#                   noise to the level the teacher's image-to-image started from (pairs.jsonl's t, about 560 of
#                   999), at that timestep. Before any training this already answers with the frame, softened
#                   (measured on SD 1.5's own U-Net, 2026-12-01), so training has only the inventing to add.
#           eps999  pure noise at the noisiest timestep, the published one-step recipe's way (pix2pix-turbo,
#                   which starts from a model already taught one step). From a many-step model this starts as a
#                   soft colour field with nothing of the frame in it: a much longer road.
#         At 256 x 192, in and out through the tiny autoencoder (TAESD), as it will run.
#   --arm A  the U-Net as published.   --arm B  the same without attention at the top level (every other weight
#         kept): the shape that ran at 15 pictures a second on the dev M3 (bench_students.py).
#
# THE GRADING, the published recipe's three with its weights as the starting point: the difference from the
# teacher's latent (--l2 1); the difference as a pretrained network sees the two pictures (--lpips 5; needs the
# lpips package, skipped with a warning without it); a critic shown the frame beside a picture, which the student
# is rewarded for fooling (--gan 0.5; train_student.py's, spectrally normalised). Gradients are clipped, the rate
# warms up over 500 steps and falls to a tenth over the second half, and an averaged copy of the weights is what
# is judged and saved.
#
# WHAT IT REPORTS on frames never trained on (--hold name-prefix, else every 20th frame): G1, how different two
# seeds on one frame are, against how different the teacher's two are; G2, the fine detail of its pictures against
# the teacher's (the measure the small networks were held to).
#
#   python docs/dev-notes/2026-11-30-dream-look-test/train_distill.py <root> <pairs dir> --out <dir> [--arm A]
#     [--steps 30000] [--batch 64] [--lr 2e-5] [--init bk|none] [--l2 1] [--lpips 5] [--gan 0.5]
#     [--param start|eps999] [--hold prefix,prefix] [--sheet 2000] [--from <student dir>] [--body 0] [--head 0]
#   --from starts from a student already trained (its unet/, arm and --param; its other looks are kept in looks.pt
#   as they were), to teach it new lessons. --body and --head make the pixels inside the enemies' outlines, and
#   inside their heads' on top of that, count for more in the two picture grades (a pixel's weight is 1 + body +
#   head, feathered; the lessons' m/<frame>.png has the outlines, pack_lessons.py): faces are small and were the
#   first run's worst fault.
#   --init none builds the shape untrained (no download): for proving the plumbing, not for a result.
#
# Writes <out>/{sheet-NNNNN.jpg, held-out.jpg, unet/ (the averaged student, half floats), looks.pt, student.json,
# report.json}. A sheet's columns: the frame, the teacher, the student on the teacher's noise, the student on
# another noise.
import copy
import json
import os
import sys
import time

ROOT, PAIRS = sys.argv[1], sys.argv[2]
arg = lambda name, default: type(default)(sys.argv[sys.argv.index(name) + 1]) if name in sys.argv else default
OUT, ARM, STEPS, BATCH, LR = arg('--out', 'student'), arg('--arm', 'A'), arg('--steps', 30000), arg('--batch', 64), arg('--lr', 2e-5)
INIT, L2, LPIPS, GAN, PARAM = arg('--init', 'bk'), arg('--l2', 1.0), arg('--lpips', 5.0), arg('--gan', 0.5), arg('--param', 'start')
HOLD, SHEET = [p for p in arg('--hold', '').split(',') if p], arg('--sheet', 2000)
FROM, BODY, HEAD = arg('--from', ''), arg('--body', 0.0), arg('--head', 0.0)
if FROM:
    was = json.load(open(f'{FROM}/student.json'))
    ARM, PARAM = was['arm'], was['param']
os.environ['HF_HOME'] = os.path.abspath(os.environ.get('DREAM_HF', f'{ROOT}/hf'))
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from diffusers import AutoencoderTiny, DDPMScheduler, UNet2DConditionModel
from PIL import Image
from transformers import CLIPTextModel, CLIPTokenizer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from look_tables import LOOKS, SD

dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
os.makedirs(OUT, exist_ok=True)
torch.manual_seed(7)
rng = np.random.default_rng(7)

# ---- the lessons ----
pairs = [json.loads(l) for l in open(f'{PAIRS}/pairs.jsonl')]
names = sorted({p['frame'] for p in pairs})
looks = sorted({p['look'] for p in pairs})
held_names = {n for i, n in enumerate(names) if (any(n.startswith(h) for h in HOLD) if HOLD else i % 20 == 19)}
if not held_names: held_names = {names[-1]}                                        # a handful of frames: hold the last
px = lambda path: torch.from_numpy(np.asarray(Image.open(path).convert('RGB'))).permute(2, 0, 1)
X = torch.stack([px(f'{PAIRS}/x/{n}.png') for n in names])                         # the frames, bytes
Y = torch.stack([px(f'{PAIRS}/y/{p["key"]}.png') for p in pairs])                  # the teacher's pictures
Z = torch.stack([torch.from_numpy(np.load(f'{PAIRS}/z/{p["key"]}.npy')) for p in pairs])   # the noise each started from
FI = torch.tensor([names.index(p['frame']) for p in pairs])
LI = torch.tensor([looks.index(p['look']) for p in pairs])
TI = torch.tensor([p.get('t', 999) for p in pairs])                               # where the teacher's noising started
# The enemies' outlines a frame (0 the room, 127 a body, 254 its head), when body pixels are to count for more.
M = torch.stack([px(f'{PAIRS}/m/{n}.png')[0] for n in names]) if (BODY > 0 or HEAD > 0) and os.path.isdir(f'{PAIRS}/m') else None
is_held = torch.tensor([p['frame'] in held_names for p in pairs])
train_i, held_i = torch.nonzero(~is_held).flatten(), torch.nonzero(is_held).flatten()
H, W = X.shape[-2:]
print(f'{len(pairs)} lessons on {len(names)} frames ({len(held_i)} lessons on {len(held_names)} frames held out), '
      f'looks {looks}, {W} x {H}, on {dev}', flush=True)

# ---- the looks: each prompt through the text encoder once ----
with torch.no_grad():
    tok = CLIPTokenizer.from_pretrained(SD, subfolder='tokenizer')
    enc = CLIPTextModel.from_pretrained(SD, subfolder='text_encoder', variant='fp16').float().to(dev)   # the half-float files are the ones kept
    ids = tok([LOOKS[l][0] for l in looks], padding='max_length', max_length=tok.model_max_length, truncation=True, return_tensors='pt')
    LOOK_E = enc(ids.input_ids.to(dev))[0].float()                                 # looks x 77 x 768
    del enc
torch.save({**(torch.load(f'{FROM}/looks.pt') if FROM else {}), **{l: LOOK_E[i].half().cpu() for i, l in enumerate(looks)}}, f'{OUT}/looks.pt')

# ---- the student ----
CA, DN, UP_CA, UP = 'CrossAttnDownBlock2D', 'DownBlock2D', 'CrossAttnUpBlock2D', 'UpBlock2D'
TINY = dict(block_out_channels=(320, 640, 1280), mid_block_type=None, layers_per_block=1,
            down_block_types=(CA, CA, CA), up_block_types=(UP_CA, UP_CA, UP_CA))
NO_TOP = dict(down_block_types=(DN, CA, CA), up_block_types=(UP_CA, UP_CA, UP))
shape = {**dict(UNet2DConditionModel.load_config(SD, subfolder='unet')), **TINY, **(NO_TOP if ARM == 'B' else {})}
if FROM:
    unet = UNet2DConditionModel.from_pretrained(f'{FROM}/unet').float()                   # 8 channels in already
    print(f'from {FROM}: arm {ARM}, output read as {PARAM}', flush=True)
else:
    if INIT == 'bk':
        published = UNet2DConditionModel.from_pretrained('nota-ai/bk-sdm-tiny', subfolder='unet')
        if ARM == 'B':
            unet = UNet2DConditionModel.from_config(shape)
            missing, extra = unet.load_state_dict(published.state_dict(), strict=False)
            print(f'arm B: {len(extra)} of the published tensors dropped (top-level attention), {len(missing)} left untrained', flush=True)
            assert not missing, missing[:5]
        else:
            unet = published
    else:
        unet = UNet2DConditionModel.from_config(shape)
        print('UNTRAINED WEIGHTS (--init none): this run proves the plumbing only', flush=True)
    wide = nn.Conv2d(8, unet.conv_in.out_channels, 3, padding=1)
    with torch.no_grad():
        wide.weight.zero_()
        wide.weight[:, :4] = unet.conv_in.weight
        wide.bias.copy_(unet.conv_in.bias)
    unet.conv_in = wide
    unet.register_to_config(in_channels=8)
unet = unet.to(dev).train()
avg = copy.deepcopy(unet).eval().requires_grad_(False)                             # the averaged copy that is judged
tae = AutoencoderTiny.from_pretrained('madebyollin/taesd').to(dev).eval().requires_grad_(False)
ABAR = DDPMScheduler.from_pretrained(SD, subfolder='scheduler').alphas_cumprod.to(dev).float()
AMP = dict(device_type='cuda', dtype=torch.bfloat16) if dev == 'cuda' else None


def paint(net, z, xl, li, t):
    """The student's one step: noise, the frame's latent, the look and the noise level in; the picture's latent out."""
    if PARAM == 'eps999': t = torch.full_like(t, 999)
    sa, s1m = ABAR[t].sqrt()[:, None, None, None], (1 - ABAR[t]).sqrt()[:, None, None, None]
    noisy = z if PARAM == 'eps999' else sa * xl + s1m * z      # start: what the teacher was handed
    inp = torch.cat([noisy, xl], 1)
    if AMP:
        with torch.autocast(**AMP):
            o = net(inp, t, encoder_hidden_states=LOOK_E[li]).sample
    else:
        o = net(inp, t, encoder_hidden_states=LOOK_E[li]).sample
    return (noisy - s1m * o.float()) / sa


to_lat = lambda img: tae.encode(img * 2 - 1).latents                               # img 0..1
to_img = lambda lat: (tae.decode(lat).sample * 0.5 + 0.5)


class Critic(nn.Module):
    """Judges patches a few dozen texels across, given the game frame beside the picture (train_student.py's)."""
    def __init__(self):
        super().__init__()
        c, layers = 6, []
        for o in (48, 96, 192):
            layers += [nn.utils.spectral_norm(nn.Conv2d(c, o, 4, stride=2, padding=1)), nn.LeakyReLU(0.2)]
            c = o
        self.net = nn.Sequential(*layers, nn.utils.spectral_norm(nn.Conv2d(c, 1, 4, padding=1)))

    def forward(self, x, y):
        return self.net(torch.cat([x, y], 1))


D = Critic().to(dev) if GAN > 0 else None
seen_as = None
if LPIPS > 0:
    try:
        import lpips
        seen_as = lpips.LPIPS(net='vgg', verbose=False, spatial=M is not None).to(dev).eval().requires_grad_(False)
    except ImportError:
        print('NO lpips PACKAGE: the "looks like" grade is skipped (pip install lpips for a real run)', flush=True)
og = torch.optim.AdamW(unet.parameters(), LR, weight_decay=1e-2)
od = torch.optim.Adam(D.parameters(), 2e-4, betas=(0.5, 0.999)) if D else None
rate = lambda s: min(1.0, (s + 1) / 500) * (1.0 if s < STEPS / 2 else 1.0 - 0.9 * (s - STEPS / 2) / (STEPS / 2))
sg = torch.optim.lr_scheduler.LambdaLR(og, rate)
sd = torch.optim.lr_scheduler.LambdaLR(od, rate) if D else None
print(f'student arm {ARM}: {sum(p.numel() for p in unet.parameters()) / 1e6:.0f} M weights, output read as {PARAM}', flush=True)


def batch(idx, mirror=None):
    x, y, z = X[FI[idx]], Y[idx], Z[idx]
    flip = (rng.random() < 0.5) if mirror is None else mirror                      # mirrored: frame, picture and noise alike
    if flip:
        x, y, z = x.flip(-1), y.flip(-1), z.flip(-1)
    w = None
    if M is not None:                                                              # what each pixel counts for, feathered
        m = M[FI[idx]].flip(-1) if flip else M[FI[idx]]
        m = m.to(dev).float()[:, None]
        w = F.avg_pool2d(1 + BODY * (m > 60).float() + HEAD * (m > 190).float(), 7, 1, 3, count_include_pad=False)
    return x.to(dev).float() / 255, y.to(dev).float() / 255, z.to(dev).float(), LI[idx].to(dev), TI[idx].to(dev), w


def sheet(path, n=6):
    pick = held_i[torch.linspace(0, len(held_i) - 1, min(n, len(held_i))).long()]
    x, y, z, li, t, _ = batch(pick, mirror=False)
    other = torch.randn(z.shape, generator=torch.Generator().manual_seed(99)).to(dev)
    with torch.no_grad():
        xl = to_lat(x)
        a, b = to_img(paint(avg, z, xl, li, t)), to_img(paint(avg, other, xl, li, t))
    rows = torch.cat([torch.cat([x[i], y[i], a[i], b[i]], -1) for i in range(len(pick))], -2)
    Image.fromarray((rows.clamp(0, 1).permute(1, 2, 0).cpu().numpy() * 255).astype(np.uint8)).save(path, quality=90)


def save():
    """The averaged student as it stands (a copy: the one in training keeps its full floats). Written at every sheet,
    so a run cut short still leaves a student; the learning rate's fall is then unfinished."""
    copy.deepcopy(avg).half().save_pretrained(f'{OUT}/unet')
    new_t = {l: int(TI[LI == i][0]) for i, l in enumerate(looks)}
    json.dump(dict(arm=ARM, param=PARAM, w=W, h=H, looks=sorted({*(was['looks'] if FROM else []), *looks}), t={**(was['t'] if FROM else {}), **new_t},
                   **({'from': FROM, 'taught': looks} if FROM else {})), open(f'{OUT}/student.json', 'w'))


t0, EMA = time.time(), 0.999
for step in range(1, STEPS + 1):
    x, y, z, li, t, w = batch(train_i[torch.from_numpy(rng.integers(0, len(train_i), BATCH))])
    with torch.no_grad():
        xl, yl = to_lat(x), to_lat(y)
    pl = paint(unet, z, xl, li, t)
    p = to_img(pl)
    if D:
        od.zero_grad()
        ld = ((D(x, y) - 1) ** 2).mean() + (D(x, p.detach()) ** 2).mean()          # teacher pictures up, the student's down
        ld.backward()
        nn.utils.clip_grad_norm_(D.parameters(), 1.0)
        od.step(); sd.step()
    og.zero_grad()
    if w is None:
        l2 = ((pl - yl) ** 2).mean()
    else:                                                                          # (the mean weight divides: the grade keeps its size)
        wl = F.avg_pool2d(w, 8)
        l2 = (((pl - yl) ** 2).mean(1, keepdim=True) * wl).sum() / wl.sum()
    loss = L2 * l2
    if seen_as is not None:
        seen = seen_as(p * 2 - 1, y * 2 - 1)                                       # a number a picture, or a map of them (spatial)
        loss = loss + LPIPS * (seen.mean() if w is None else (seen * w).sum() / w.sum())
    if D:
        loss = loss + GAN * ((D(x, p) - 1) ** 2).mean()
    loss.backward()
    nn.utils.clip_grad_norm_(unet.parameters(), 1.0)
    og.step(); sg.step()
    with torch.no_grad():
        keep = min(EMA, step / (step + 10))                                        # the average follows closely at first
        for a, b in zip(avg.parameters(), unet.parameters()):
            a.lerp_(b, 1 - keep)
    if step % 100 == 0 or step == STEPS:
        print(f'step {step}: latent difference {l2.item():.4f}  ({time.time() - t0:.0f} s)', flush=True)
        if not np.isfinite(l2.item()): raise SystemExit('the difference is not a number: stopping')
    if step % SHEET == 0:
        sheet(f'{OUT}/sheet-{step:05d}.jpg')
        save()
        print(f'saved at step {step}', flush=True)

# ---- judged on frames never trained on ----
detail = lambda t: ((t[..., 1:] - t[..., :-1]).abs().mean() + (t[..., 1:, :] - t[..., :-1, :]).abs().mean()).item() / 2
with torch.no_grad():
    outs, l2s = [], []
    for i in range(0, len(held_i), 16):
        idx = held_i[i:i + 16]
        x, y, z, li, t, _ = batch(idx, mirror=False)
        pl = paint(avg, z, to_lat(x), li, t)
        l2s.append(((pl - to_lat(y)) ** 2).mean().item())
        outs.append(to_img(pl).clamp(0, 1).cpu())
    S = torch.cat(outs)
    Yh = Y[held_i].float() / 255
    # G1: lessons that share a frame and a look and differ only in the seed (teach_pairs.py's --extra).
    key = {(pairs[j]['frame'], pairs[j]['look'], pairs[j]['k']): n for n, j in enumerate(held_i.tolist())}
    twins = [(n, key[(f, l, 1)]) for (f, l, k), n in key.items() if k == 0 and (f, l, 1) in key]
    g1 = None
    if twins:
        a, b = torch.tensor([t[0] for t in twins]), torch.tensor([t[1] for t in twins])
        g1 = dict(student=(S[a] - S[b]).abs().mean().item(), teacher=(Yh[a] - Yh[b]).abs().mean().item(), frames=len(twins))
        g1['ratio'] = g1['student'] / max(g1['teacher'], 1e-9)
    g2 = dict(student=detail(S), teacher=detail(Yh), frame=detail(X[FI[held_i]].float() / 255))
    g2['ratio'] = g2['student'] / max(g2['teacher'], 1e-9)
sheet(f'{OUT}/held-out.jpg', n=8)
save()
report = dict(arm=ARM, init=FROM or INIT, body=BODY if M is not None else 0, head=HEAD if M is not None else 0, param=PARAM, steps=STEPS, batch=BATCH, lr=LR, grades=dict(l2=L2, lpips=LPIPS if seen_as is not None else 0, gan=GAN),
              lessons=len(train_i), held_out=len(held_i), held_out_latent_difference=float(np.mean(l2s)),
              G1_two_seeds_differ=g1, G2_detail=g2, seconds=time.time() - t0)
json.dump(report, open(f'{OUT}/report.json', 'w'), indent=1)
print(json.dumps(report))
