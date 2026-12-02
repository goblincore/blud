# docs/dev-notes/2026-11-30-dream-look-test/student_server.py
#
# THE DISTILLED STUDENT, LIVE (a dev preview, 2026-12-01; plan: docs/superpowers/plans/2026-12-01-dream-student-first-run.md).
# Serves a student trained by train_distill.py to live.html exactly as teacher_server.py serves the large model, so
# the same page plays either: the game's frame in, the dream picture out, one U-Net step through the tiny
# autoencoder, no text encoder (the looks are the saved looks.pt) and no ControlNet.
#
# The student works at its own size (student.json, 256 x 192): a frame of any size is scaled to it and the answer
# scaled back. It was taught at ONE noise level a look (student.json's t), so by default the request's `t` and
# `hold` (the page's dial) are ignored; --dial lets `t` through, which is outside what it was taught and a toy.
# --follow makes it work at the size the page asks for (the page's `y` key) instead of its own: the same weights
# at a size they were not taught, to see whether more pixels helps small things (faces) before paying to retrain.
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/student_server.py .lab-tmp/dream \
#     <student dir> [--port 8765] [--dial] [--follow]
#   then open  http://localhost:5173/docs/dev-notes/2026-11-30-dream-look-test/live.html
#
# POST /frame?w=384&h=288&look=filth&seed=23[&t=..&hold=..]   body: w x h RGBA bytes  ->  w x h RGBA bytes
# GET  /info  -> {"kind": "teacher", "student": arm, "looks": [...], "ms": last picture's time, "size": [w, h]}
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

ROOT, DIR = sys.argv[1], sys.argv[2]
PORT = int(sys.argv[sys.argv.index('--port') + 1]) if '--port' in sys.argv else 8765
DIAL, FOLLOW = '--dial' in sys.argv, '--follow' in sys.argv
os.environ['HF_HOME'] = os.path.abspath(os.environ.get('DREAM_HF', f'{ROOT}/hf'))
os.environ.setdefault('HF_HUB_OFFLINE', '1')
import numpy as np
import torch
import torch.nn.functional as F
from diffusers import AutoencoderTiny, DDPMScheduler, UNet2DConditionModel

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from look_tables import SD

dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
DT = torch.float32 if dev == 'cpu' else torch.float16
meta = json.load(open(f'{DIR}/student.json'))
SW, SH = meta['w'], meta['h']
unet = UNet2DConditionModel.from_pretrained(f'{DIR}/unet', torch_dtype=DT).to(dev).eval()
tae = AutoencoderTiny.from_pretrained('madebyollin/taesd', torch_dtype=DT).to(dev).eval()
LOOK_E = {k: v[None].to(dev, DT) for k, v in torch.load(f'{DIR}/looks.pt').items()}
ABAR = DDPMScheduler.from_pretrained(SD, subfolder='scheduler').alphas_cumprod
lock = threading.Lock()
last_ms = [0.0]


@torch.no_grad()
def answer(rgba, w, h, look, seed, t=None):
    px = torch.frombuffer(bytearray(rgba), dtype=torch.uint8).reshape(h, w, 4)[..., :3].permute(2, 0, 1)[None].to(dev).float() / 255
    sw, sh = (w, h) if FOLLOW else (SW, SH)
    if (w, h) != (sw, sh):
        px = F.interpolate(px, (sh, sw), mode='bilinear', align_corners=False)   # ('area' needs whole ratios on this Mac's GPU)
    xl = tae.encode(px.to(DT) * 2 - 1).latents
    z = torch.randn((1, 4, sh // 8, sw // 8), generator=torch.Generator('cpu').manual_seed(seed)).to(dev, DT)
    t = 999 if meta['param'] == 'eps999' else (t if DIAL and t else meta['t'][look])
    sa, s1m = float(ABAR[t]) ** 0.5, (1 - float(ABAR[t])) ** 0.5
    noisy = z if meta['param'] == 'eps999' else sa * xl + s1m * z
    o = unet(torch.cat([noisy, xl], 1), torch.tensor([t], device=dev), encoder_hidden_states=LOOK_E[look]).sample
    img = (tae.decode(((noisy - s1m * o) / sa).to(DT)).sample.float() * 0.5 + 0.5).clamp(0, 1)
    if (w, h) != (sw, sh):
        img = F.interpolate(img, (h, w), mode='bilinear', align_corners=False)
    out = np.full((h, w, 4), 255, np.uint8)
    out[..., :3] = (img[0].permute(1, 2, 0).cpu().numpy() * 255).round().astype(np.uint8)
    return out.tobytes()


class Handler(BaseHTTPRequestHandler):
    def cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Max-Age', '86400')

    def do_OPTIONS(self):
        self.send_response(204); self.cors(); self.end_headers()

    def do_GET(self):
        body = json.dumps(dict(kind='teacher', student=meta['arm'], looks=list(LOOK_E), ms=last_ms[0], device=dev, size=[SW, SH], follow=FOLLOW)).encode()
        self.send_response(200); self.cors(); self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)

    def do_POST(self):
        q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
        data = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        try:
            w, h = int(q.get('w', 384)), int(q.get('h', 288))
            look, seed = q.get('look', next(iter(LOOK_E))), int(q.get('seed', 23))
            t = min(999, max(1, int(q['t']))) if 't' in q else None
            ok = w % 8 == 0 and h % 8 == 0 and 64 <= w <= 1024 and 64 <= h <= 1024 and len(data) == w * h * 4 and look in LOOK_E
        except ValueError:
            ok = False
        if not ok:
            self.send_response(400); self.cors(); self.end_headers(); return
        with lock:
            t0 = time.time()
            body = answer(data, w, h, look, seed, t)
            if dev == 'mps': torch.mps.synchronize()
            last_ms[0] = (time.time() - t0) * 1000
        self.send_response(200); self.cors(); self.send_header('Content-Type', 'application/octet-stream')
        self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)

    def log_message(self, *a):
        pass


for _ in range(3):
    answer(bytes(384 * 288 * 4), 384, 288, next(iter(LOOK_E)), 23)                # warm up
print(f'student server: arm {meta["arm"]}, {", ".join(LOOK_E)} at {"the size asked" if FOLLOW else f"{SW} x {SH}"} on {dev}, http://localhost:{PORT}', flush=True)
ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
