# docs/dev-notes/2026-11-30-dream-look-test/teacher_server.py
#
# THE LARGE MODEL ITSELF, LIVE AT A LOW RATE (a dev preview, 2026-11-30). The small networks trained to imitate the
# teacher came out "a smeary paint filter rather than hallucinations" (the owner): inventing things is the large
# model's, and no 1 to 3 M-weight network learns it. So this holds the 1-step teacher (Stable Diffusion 1.5 +
# Hyper-SD 1 step, with the tiny autoencoder that halves its time on this machine: profile_teacher.py) and answers
# the game's frames over HTTP, a few a second; live.html cross-fades from one answer to the next over the game.
#
# Every request says how far the picture may leave the game's frame, so the page can have ONE dial:
#   w, h    the picture's size (multiples of 8; smaller is faster and stranger)
#   t       the noise the frame is drowned in before the one step, 1 to 999: about 300 keeps the frame, 550 is the
#           teacher that taught the small networks, 700 puts figures in the room, 999 ignores the frame
#   hold    how firmly the picture is held to the room's depth (0 = not at all, and then the depth estimate and the
#           ControlNet are not run, which is a third faster)
#   look    a prompt of look_tables.py;  seed  the noise (kept the same, so near frames get near inventions)
#   merge   token merging (the tomesd package; try_tome.py): the share of patches folded together before the
#           U-Net's top-level attention, 0 (off, the default) to 0.75. At 0.5 a picture is 11 to 15% quicker on
#           the dev M3 (237 -> 202 ms free, 363 -> 322 held, at 384 x 288); a free picture's inventions change
#
#   .lab-tmp/dream/venv/bin/python docs/dev-notes/2026-11-30-dream-look-test/teacher_server.py .lab-tmp/dream [--port 8765]
#   then open  http://localhost:5173/docs/dev-notes/2026-11-30-dream-look-test/live.html
#
# POST /frame?w=384&h=288&t=550&hold=0.9&look=filth&seed=23[&merge=0.5]   body: w x h RGBA bytes  ->  w x h RGBA bytes
# GET  /info  -> {"kind": "teacher", "looks": [...], "ms": last picture's time}
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

ROOT = sys.argv[1]
PORT = int(sys.argv[sys.argv.index('--port') + 1]) if '--port' in sys.argv else 8765
os.environ['HF_HOME'] = os.path.abspath(os.environ.get('DREAM_HF', f'{ROOT}/hf'))
os.environ.setdefault('HF_HUB_OFFLINE', '1')              # everything it needs is already in the cache
import numpy as np
import tomesd
import torch
from diffusers import (AutoencoderTiny, ControlNetModel, StableDiffusionControlNetImg2ImgPipeline,
                       StableDiffusionImg2ImgPipeline, TCDScheduler)
from huggingface_hub import hf_hub_download
from PIL import Image
from transformers import pipeline

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from look_tables import CN, DEPTH, LOOKS, SD

dev = 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
DT = torch.float32 if dev == 'cpu' else torch.float16
depth_of = pipeline('depth-estimation', model=DEPTH, device=dev)
held = StableDiffusionControlNetImg2ImgPipeline.from_pretrained(
    SD, controlnet=ControlNetModel.from_pretrained(CN, variant='fp16', torch_dtype=DT), variant='fp16', torch_dtype=DT,
    safety_checker=None, feature_extractor=None, requires_safety_checker=False)
held.load_lora_weights(hf_hub_download('ByteDance/Hyper-SD', 'Hyper-SD15-1step-lora.safetensors'))
held.fuse_lora()
held.scheduler = TCDScheduler.from_config(held.scheduler.config)
held.vae = AutoencoderTiny.from_pretrained('madebyollin/taesd', torch_dtype=DT)
held = held.to(dev)
held.set_progress_bar_config(disable=True)
free = StableDiffusionImg2ImgPipeline(vae=held.vae, text_encoder=held.text_encoder, tokenizer=held.tokenizer, unet=held.unet,
                                      scheduler=held.scheduler, safety_checker=None, feature_extractor=None,
                                      requires_safety_checker=False)
free.set_progress_bar_config(disable=True)

# THE ONE STEP STARTS WHERE THE REQUEST SAYS. The pipelines ask the scheduler for "n steps" and then keep the last
# strength x n of them, which with one step leaves only a few noise levels to choose from (1/2, 1/3, 1/4 ...). So the
# scheduler is told the single timestep outright, whatever it is asked for.
T = [550]
plain_set = held.scheduler.set_timesteps
held.scheduler.set_timesteps = lambda *a, device=None, **k: plain_set(timesteps=[T[0]], device=device)

words = {}                                                 # a look's prompt, encoded once


def embeds(look):
    if look not in words:
        words[look] = held.encode_prompt(LOOKS[look][0], dev, 1, False)[0]
    return words[look]


lock = threading.Lock()
last_ms = [0.0]
merged = [0.0]


def answer(rgba, w, h, t, hold, look, seed, merge=0.0):
    src = Image.fromarray(np.frombuffer(rgba, np.uint8).reshape(h, w, 4)[..., :3])
    T[0] = t
    if merge != merged[0]:                                 # patching is a relabelling of the blocks: cheap
        for model in (held.unet, held.controlnet):
            tomesd.apply_patch(model, ratio=merge) if merge > 0 else tomesd.remove_patch(model)
        merged[0] = merge
    common = dict(prompt_embeds=embeds(look), image=src, strength=1.0, num_inference_steps=1, guidance_scale=0.0,
                  generator=torch.Generator('cpu').manual_seed(seed), eta=1.0, output_type='np')
    if hold > 0:
        depth = depth_of(src)['depth'].convert('RGB').resize((w, h))
        img = held(control_image=depth, controlnet_conditioning_scale=hold, **common).images[0]
    else:
        img = free(**common).images[0]
    out = np.full((h, w, 4), 255, np.uint8)
    out[..., :3] = (np.clip(img, 0, 1) * 255).round().astype(np.uint8)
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
        body = json.dumps(dict(kind='teacher', looks=list(LOOKS), ms=last_ms[0], device=dev)).encode()
        self.send_response(200); self.cors(); self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)

    def do_POST(self):
        q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
        data = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        try:
            w, h = int(q.get('w', 384)), int(q.get('h', 288))
            t, hold = min(999, max(1, int(q.get('t', 550)))), min(2.0, max(0.0, float(q.get('hold', 0))))
            look, seed = q.get('look', 'filth'), int(q.get('seed', 23))
            merge = min(0.75, max(0.0, float(q.get('merge', 0))))
            ok = w % 8 == 0 and h % 8 == 0 and 64 <= w <= 768 and 64 <= h <= 768 and len(data) == w * h * 4 and look in LOOKS
        except ValueError:
            ok = False
        if not ok:
            self.send_response(400); self.cors(); self.end_headers(); return
        with lock:
            t0 = time.time()
            body = answer(data, w, h, t, hold, look, seed, merge)
            last_ms[0] = (time.time() - t0) * 1000
        self.send_response(200); self.cors(); self.send_header('Content-Type', 'application/octet-stream')
        self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)

    def log_message(self, *a):
        pass


answer(bytes(384 * 288 * 4), 384, 288, 550, 0.9, 'filth', 23)      # warm up both paths
answer(bytes(384 * 288 * 4), 384, 288, 550, 0.0, 'filth', 23)
print(f'teacher server: {", ".join(LOOKS)} on {dev}, http://localhost:{PORT}', flush=True)
ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
