# docs/dev-notes/2026-11-30-dream-look-test/train_student.py
#
# THE SMALL DREAM NETWORK (2026-11-30): can a network small enough for the game keep the teacher's look, or does it
# smear it? The teacher (teach.py) never ships. This trains a small convolutional network that takes the game's frame
# and answers with the teacher's, and lays its answers for frames it never saw beside the teacher's.
#
# THE NETWORK: a U-Net at 320 x 240 (the game marches at 400 x 300). It shrinks the frame four times (to 20 x 15), so
# its deepest layer sees the whole picture, which is what lets it put a thing where the frame has none; skip
# connections carry the frame's own edges back up.
#   --shuffle (with --size 512x384): the frame is folded 2 x 2 into 12 channels at half the size, the same U-Net runs
#   there, and its last layer is unfolded into a picture twice as large each way: the teacher's own resolution for
#   LESS work than 320 x 240 (the U-Net runs at 256 x 192).
#
# THE LOSS: the plain difference from the teacher's picture alone makes a small network average the teacher's
# inventions into mush (the teacher's answer is a different invention for every frame). So a second small network (a
# critic, used only in training) is shown patches of teacher and student pictures and learns to tell them apart, and
# the student is also rewarded for fooling it: that rewards plausible detail over the average. --plain trains without
# the critic, for the comparison.
#   --percep [weight=10]: ALSO grade the answer on what it LOOKS like (LPIPS: the difference between the two pictures
#   as a pretrained VGG network sees their edges and textures), which does not mind a vein sitting a few texels off
#   where the plain difference does. With it the plain difference weighs 10, not 40. Needs `pip install lpips`
#   (and torchvision; the first use downloads VGG-16, 528 MB). The second run's width-16 network without it was a
#   soft, painted picture ("a Monet", the owner).
#   --steady: what keeps a run from falling over (the second run's width-32 network went black for good at step
#   17,500 of 30,000: one bad step pushed its output layer into the flat end of the sigmoid). Gradients are clipped,
#   the critic's layers are spectrally normalised, the learning rate falls to a tenth over the second half, and a run
#   whose difference from the teacher jumps to twice its usual goes back to its last checkpoint.
#   A checkpoint (student-NNNNN.pt) is saved with every sheet either way.
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/train_student.py .lab-tmp/dream flesh
#     [steps=6000] [--plain] [--width 32] [--size 512x384] [--shuffle] [--percep [10]] [--steady] [--l1 N] [--tag name]
#
# Writes <root>/student/<look>[-plain][-wN][-tag]/{sheet-NNNNN.jpg, student-NNNNN.pt, held-out.jpg, student.pt,
# student.json (what dream_server.py needs to build the network), report.json}.
import copy
import glob
import json
import os
import sys
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image

ROOT, LOOK = sys.argv[1], sys.argv[2]
STEPS = int(sys.argv[3]) if len(sys.argv) > 3 and not sys.argv[3].startswith('--') else 6000
PLAIN = '--plain' in sys.argv
SHUFFLE = '--shuffle' in sys.argv
STEADY = '--steady' in sys.argv


def opt(name, default, kind=float):
    """--name <value>, or the default when the flag is absent or bare."""
    if name not in sys.argv:
        return None
    i = sys.argv.index(name) + 1
    return kind(sys.argv[i]) if i < len(sys.argv) and not sys.argv[i].startswith('--') else default


PERCEP = opt('--percep', 10.0)                             # None: off
# --l1 <n>: how much the plain difference from the teacher weighs against fooling the critic (default 40, or 10 with
# --percep; lower lets the critic push for more detail). --tag <name> names the output folder apart from another run.
L1 = opt('--l1', 40.0) or (10.0 if PERCEP else 40.0)
TAG = opt('--tag', '', str) or ''
WIDTH = opt('--width', 32, int) or 32
W, H = (int(v) for v in (opt('--size', '320x240', str) or '320x240').split('x'))
CROP_W, CROP_H, BATCH = W * 4 // 5 // 32 * 32, H * 4 // 5 // 32 * 32, 8
OUT = f'{ROOT}/student/{LOOK}{"-plain" if PLAIN else ""}{"" if WIDTH == 32 else f"-w{WIDTH}"}{"-" + TAG if TAG else ""}'
os.makedirs(OUT, exist_ok=True)
dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
FAST = dev == 'cuda' and os.environ.get('FAST') == '1'    # a rented GPU's minutes: tuned convolutions, VGG in bfloat16
if FAST:
    torch.backends.cudnn.benchmark = True
torch.manual_seed(5)
rng = np.random.default_rng(5)

pairs = sorted(os.path.basename(p) for e in ('png', 'jpg') for p in glob.glob(f'{ROOT}/train/{LOOK}/[td]*.{e}'))
if os.environ.get('PAIRS_MAX'):                             # a quick check of the script on a spread of the set
    pairs = pairs[::max(1, len(pairs) // int(os.environ['PAIRS_MAX']))]
names = [p[:-4] for p in pairs]


def load(p):
    im = Image.open(p).convert('RGB')
    return np.asarray(im if im.size == (W, H) else im.resize((W, H), Image.LANCZOS), np.uint8)


# Bytes, not floats: five thousand pairs are 2.3 GB this way at 320 x 240, 5.8 GB at 512 x 384.
X = np.stack([load(f'{ROOT}/train/frames/{p}') for p in pairs]).transpose(0, 3, 1, 2)
Y = np.stack([load(f'{ROOT}/train/{LOOK}/{p}') for p in pairs]).transpose(0, 3, 1, 2)
# Never trained on: every tenth standing place (t*), and the LAST tenth of a recorded run (d*, capture-demo.mjs). A
# run's frames are a moment apart, so every tenth of those would be held out beside its own neighbours.
run = np.array([n.startswith('d') for n in names])
held = (np.arange(len(names)) % 10 == 9) & ~run
if run.any():
    held[np.flatnonzero(run)[-max(1, int(run.sum()) // 10):]] = True
Xt, Yt = torch.from_numpy(X[~held]), torch.from_numpy(Y[~held])
HELD_SHOW = 48                                             # the held-out frames the report is measured on
show = np.flatnonzero(held)[np.linspace(0, int(held.sum()) - 1, min(HELD_SHOW, int(held.sum()))).astype(int)]   # spread over both kinds
Xh, Yh = (torch.from_numpy(a[show]).to(dev).float() / 255 for a in (X, Y))
print(f'{len(names)} pairs: {int((~held).sum())} to train on, {int(held.sum())} held out; {W} x {H}; {dev}')


def block(a, b):
    return nn.Sequential(nn.Conv2d(a, b, 3, padding=1), nn.LeakyReLU(0.2), nn.Conv2d(b, b, 3, padding=1), nn.LeakyReLU(0.2))


class Student(nn.Module):
    def __init__(self, w, shuffle=False):
        super().__init__()
        self.shuffle = shuffle
        io = 12 if shuffle else 3
        c = [w, w * 2, w * 4, w * 6, w * 6]
        self.down = nn.ModuleList([block(io, c[0])] + [block(c[i], c[i + 1]) for i in range(4)])
        self.up = nn.ModuleList([block(c[i + 1] + c[i], c[i]) for i in range(3, -1, -1)])
        self.out = nn.Conv2d(c[0], io, 3, padding=1) if shuffle else nn.Conv2d(c[0], 3, 1)

    def forward(self, x):
        if self.shuffle:
            x = F.pixel_unshuffle(x, 2)
        skips = []
        for i, d in enumerate(self.down):
            x = d(x if i == 0 else F.avg_pool2d(x, 2))
            skips.append(x)
        for u in self.up:
            skips.pop()
            x = u(torch.cat([F.interpolate(x, size=skips[-1].shape[-2:], mode='bilinear', align_corners=False), skips[-1]], 1))
        x = self.out(x)
        return torch.sigmoid(F.pixel_shuffle(x, 2) if self.shuffle else x)


class Critic(nn.Module):
    """Judges patches a few dozen texels across, given the game frame beside the picture."""
    def __init__(self, steady=False):
        super().__init__()
        norm = nn.utils.spectral_norm if steady else (lambda m: m)
        c, layers = 6, []
        for i, o in enumerate([48, 96, 192]):
            layers += [norm(nn.Conv2d(c, o, 4, stride=2, padding=1)), nn.LeakyReLU(0.2)]
            c = o
        self.net = nn.Sequential(*layers, norm(nn.Conv2d(c, 1, 4, padding=1)))

    def forward(self, x, y):
        return self.net(torch.cat([x, y], 1))


def cost(model, w, h):
    """Multiply-adds for one frame, in thousands of millions."""
    total, sizes = 0, []
    hook = lambda m, i, o: sizes.append(m.weight.numel() / m.out_channels * o.numel())
    hs = [m.register_forward_hook(hook) for m in model.modules() if isinstance(m, nn.Conv2d)]
    with torch.no_grad():
        model(torch.zeros(1, 3, h, w, device=dev))
    for h_ in hs:
        h_.remove()
    return sum(sizes) / 1e9


G = Student(WIDTH, SHUFFLE).to(dev)
D = None if PLAIN else Critic(STEADY).to(dev)
og = torch.optim.Adam(G.parameters(), 2e-4, betas=(0.5, 0.999))
od = None if PLAIN else torch.optim.Adam(D.parameters(), 2e-4, betas=(0.5, 0.999))
fall = lambda s: 1.0 if not STEADY or s < STEPS / 2 else 1.0 - 0.9 * (s - STEPS / 2) / (STEPS / 2)
sg = torch.optim.lr_scheduler.LambdaLR(og, fall)
sd = None if PLAIN else torch.optim.lr_scheduler.LambdaLR(od, fall)
looks = None
if PERCEP:
    import lpips
    looks = lpips.LPIPS(net='vgg', verbose=False).to(dev).eval()
    for q in looks.parameters():
        q.requires_grad_(False)
weights = sum(p.numel() for p in G.parameters())
print(f'student: {weights} weights, {cost(G, 400, 300):.1f} thousand million multiply-adds a frame at 400 x 300, '
      f'{cost(G, W, H):.1f} at its own {W} x {H} (the shipped upscaler: about 1.8)')


def batch():
    i = rng.integers(0, len(Xt), BATCH)
    x0, y0 = rng.integers(0, W - CROP_W + 1) // 2 * 2, rng.integers(0, H - CROP_H + 1) // 2 * 2
    x, y = Xt[i, :, y0:y0 + CROP_H, x0:x0 + CROP_W], Yt[i, :, y0:y0 + CROP_H, x0:x0 + CROP_W]
    if rng.random() < 0.5:
        x, y = x.flip(-1), y.flip(-1)
    return x.to(dev).float() / 255, y.to(dev).float() / 255


def sheet(path, n=4):
    pick = torch.linspace(0, len(Xh) - 1, min(n, len(Xh))).long().to(dev)      # spread, so a run's frames are on it too
    with torch.no_grad():
        p = G(Xh[pick])
    rows = [torch.cat([Xh[k], p[i], Yh[k]], -1) for i, k in enumerate(pick.tolist())]
    img = (torch.cat(rows, -2).clamp(0, 1).permute(1, 2, 0).cpu().numpy() * 255).astype(np.uint8)
    Image.fromarray(img).save(path, quality=90)


def keep():
    return dict(G=G.state_dict(), D=D.state_dict() if D else None, og=og.state_dict(), od=od.state_dict() if od else None)


t0, usual, safe, fell = time.time(), [], None, 0
EVERY = max(int(os.environ.get("SHEET_MIN", 2000)), STEPS // 10)
for step in range(1, STEPS + 1):
    x, y = batch()
    p = G(x)
    if D is not None:
        # The critic first: teacher pictures up, the student's down (least squares).
        od.zero_grad()
        ld = ((D(x, y) - 1) ** 2).mean() + (D(x, p.detach()) ** 2).mean()
        ld.backward()
        if STEADY:
            nn.utils.clip_grad_norm_(D.parameters(), 1.0)
        od.step(); sd.step()
    og.zero_grad()
    l1 = (p - y).abs().mean()
    loss = l1 * (1 if D is None else L1) + (0 if D is None else ((D(x, p) - 1) ** 2).mean())
    if looks is not None:
        if FAST:                                           # VGG in 16-bit floats (bfloat16 keeps the range, so no underflow)
            with torch.autocast('cuda', dtype=torch.bfloat16):
                seen_as = looks(p * 2 - 1, y * 2 - 1)
            loss = loss + PERCEP * seen_as.float().mean()
        else:
            loss = loss + PERCEP * looks(p * 2 - 1, y * 2 - 1).mean()
    loss.backward()
    if STEADY:
        nn.utils.clip_grad_norm_(G.parameters(), 1.0)
    og.step(); sg.step()
    usual.append(l1.item())
    if step % 500 == 0 or step == STEPS:
        now, before = float(np.mean(usual[-100:])), float(np.median(usual[:-100] or usual))
        print(f'step {step}: difference from the teacher {now:.4f}  ({time.time() - t0:.0f} s)', flush=True)
        if STEADY and safe is not None and len(usual) > 1000 and now > 2 * before:
            G.load_state_dict(safe['G']); og.load_state_dict(safe['og'])
            if D is not None:
                D.load_state_dict(safe['D']); od.load_state_dict(safe['od'])
            usual, fell = usual[:-500], fell + 1
            print(f'  fell over ({now:.4f} against a usual {before:.4f}): back to the last checkpoint', flush=True)
    if step % EVERY == 0:
        sheet(f'{OUT}/sheet-{step:05d}.jpg')
        torch.save(G.state_dict(), f'{OUT}/student-{step:05d}.pt')
        safe = copy.deepcopy(keep())

with torch.no_grad():
    ph = torch.cat([G(Xh[i:i + 8]) for i in range(0, len(Xh), 8)])
    l1h = (ph - Yh).abs().mean().item()
    same = (Xh - Yh).abs().mean().item()                  # what leaving the frame untouched would score
    # How much fine detail the answer has, against the teacher's: mean size of the step between neighbouring texels.
    grad = lambda t: ((t[..., 1:] - t[..., :-1]).abs().mean() + (t[..., 1:, :] - t[..., :-1, :]).abs().mean()).item() / 2
    detail = dict(student=grad(ph), teacher=grad(Yh), frame=grad(Xh))
    seen = None
    if looks is not None:                                  # the same "looks like" measure, on frames never trained on
        lp = lambda a, b: float(np.mean([looks(a[i:i + 8] * 2 - 1, b[i:i + 8] * 2 - 1).mean().item() for i in range(0, len(a), 8)]))
        seen = dict(student=lp(ph, Yh), frame=lp(Xh, Yh))
sheet(f'{OUT}/held-out.jpg', n=6)
torch.save(G.state_dict(), f'{OUT}/student.pt')
json.dump(dict(width=WIDTH, shuffle=SHUFFLE, w=W, h=H), open(f'{OUT}/student.json', 'w'))
report = dict(look=LOOK, plain=PLAIN, width=WIDTH, shuffle=SHUFFLE, size=[W, H], l1=L1, percep=PERCEP, steady=STEADY, fell_over=fell,
              steps=STEPS, pairs=int((~held).sum()), held_out=int(held.sum()), weights=weights,
              gmacs_400x300=cost(G, 400, 300), gmacs_own_size=cost(G, W, H), held_out_difference=l1h,
              untouched_frame_difference=same, detail=detail, looks_like=seen, seconds=time.time() - t0)
json.dump(report, open(f'{OUT}/report.json', 'w'), indent=1)
print(json.dumps(report))
