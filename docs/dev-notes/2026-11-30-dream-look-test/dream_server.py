# docs/dev-notes/2026-11-30-dream-look-test/dream_server.py
#
# THE SMALL DREAM NETWORK, LIVE (a dev preview, 2026-11-30). Not the game's engine: a small local program that holds a
# trained student (train_student.py) on this machine's GPU and answers frames over HTTP, so the network can be SEEN
# over the running game before anyone writes it into the renderer. live.html (beside this file, opened through the
# game's own dev server) sends each game frame here and lays the answer over the game.
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/dream_server.py .lab-tmp/dream/student/flesh/student.pt [--width 32] [--port 8765]
#   then open  http://localhost:5173/docs/dev-notes/2026-11-30-dream-look-test/live.html
#
# The network's shape (width, folded 2 x 2 or not, frame size) is read from student.json beside the weights when the
# trainer wrote one; older weights are 320 x 240 and take --width.
#
# POST /frame  body: w x h RGBA bytes (the frame, top row first)  ->  w x h RGBA bytes (the answer)
# GET  /info   -> {"w", "h": the frame size this network takes, "ms": last inference time}
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

WEIGHTS = sys.argv[1]
WIDTH = int(sys.argv[sys.argv.index('--width') + 1]) if '--width' in sys.argv else 32
PORT = int(sys.argv[sys.argv.index('--port') + 1]) if '--port' in sys.argv else 8765
W, H, SHUFFLE = 320, 240, False
META = os.path.join(os.path.dirname(WEIGHTS), 'student.json')
if os.path.exists(META):
    m = json.load(open(META))
    WIDTH, SHUFFLE, W, H = m['width'], m['shuffle'], m['w'], m['h']
dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'


def block(a, b):
    return nn.Sequential(nn.Conv2d(a, b, 3, padding=1), nn.LeakyReLU(0.2), nn.Conv2d(b, b, 3, padding=1), nn.LeakyReLU(0.2))


class Student(nn.Module):                                 # train_student.py's network, to the letter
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


net = Student(WIDTH, SHUFFLE)
net.load_state_dict(torch.load(WEIGHTS, map_location='cpu'))
net = net.to(dev).eval()
if dev != 'cpu':
    net = net.half()
lock = threading.Lock()
last_ms = [0.0]


def answer(rgba):
    x = torch.from_numpy(np.frombuffer(rgba, np.uint8).reshape(H, W, 4)[..., :3].copy()).to(dev)
    x = x.permute(2, 0, 1)[None].to(next(net.parameters()).dtype) / 255
    with torch.no_grad():
        y = net(x)[0].permute(1, 2, 0)
    out = np.full((H, W, 4), 255, np.uint8)
    out[..., :3] = (y.float().clamp(0, 1) * 255).round().to(torch.uint8).cpu().numpy()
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
        body = json.dumps(dict(w=W, h=H, ms=last_ms[0], weights=WEIGHTS, device=dev)).encode()
        self.send_response(200); self.cors(); self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)

    def do_POST(self):
        data = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        if len(data) != W * H * 4:
            self.send_response(400); self.cors(); self.end_headers(); return
        with lock:
            t0 = time.time()
            body = answer(data)
            last_ms[0] = (time.time() - t0) * 1000
        self.send_response(200); self.cors(); self.send_header('Content-Type', 'application/octet-stream')
        self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)

    def log_message(self, *a):
        pass


answer(bytes(W * H * 4))                                   # warm up
print(f'dream server: {WEIGHTS} (width {WIDTH}, {W} x {H}{", folded" if SHUFFLE else ""}) on {dev}, http://localhost:{PORT}', flush=True)
ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
