"""Local SD1.5 world renderer. Only one in-flight render across all tabs."""
import os
os.environ.update(HF_HUB_OFFLINE='1', HF_HUB_DISABLE_PROGRESS_BARS='1')
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from time import perf_counter
import traceback
import numpy as np
from PIL import Image
from huggingface_hub import hf_hub_download
import torch
from diffusers import AutoencoderTiny, ControlNetModel, StableDiffusionControlNetImg2ImgPipeline, UniPCMultistepScheduler
from diffusers.models.attention_processor import AttnProcessor2_0

W, H = 448, 336
PROMPT = ('close up of a mob of decaying zombies, rotting latex prosthetic makeup, torn skin, blood and sweat, '
          'dim underexposed 1990s horror film still, grain, dread, live action, practical special effects, '
          'damp surfaces catching the light, dirty red light, deep black shadows, grimy 35mm film photograph')
NEG = 'text, watermark, logo, cartoon, anime, bright daylight, clean, cheerful, frame, border'
torch.set_num_threads(3)
torch.set_grad_enabled(False)
if not torch.backends.mps.is_available():
    raise RuntimeError('The local skin generator requires PyTorch MPS on macOS.')
if Path('paths').is_file():
    sd, cn = Path('paths').read_text().splitlines()
else:
    # Only the fp16 weights and configuration files need to be cached.
    def snapshot(repo, filename, revision):
        return str(Path(hf_hub_download(repo, filename, revision=revision, local_files_only=True)).parent)

    sd = snapshot('stable-diffusion-v1-5/stable-diffusion-v1-5', 'model_index.json',
                  '451f4fe16113bff5a5d2269ed5ad43b0592e9a14')
    cn = snapshot('lllyasviel/control_v11f1p_sd15_depth', 'config.json',
                  '539f99181d33db39cf1af2e517cd8056785f0a87')
args = dict(use_safetensors=True, variant='fp16', torch_dtype=torch.float16, local_files_only=True)
control = ControlNetModel.from_pretrained(cn, **args)
tiny = AutoencoderTiny.from_pretrained('madebyollin/taesd', revision='614f76814bbe30edbe2e627ace1c2234c81a2c0e',
                                      use_safetensors=True, torch_dtype=torch.float16, local_files_only=True)
pipe = StableDiffusionControlNetImg2ImgPipeline.from_pretrained(
    sd, controlnet=control, vae=tiny, safety_checker=None, feature_extractor=None, requires_safety_checker=False, **args)
pipe.to('mps')
pipe.set_progress_bar_config(disable=True)
for model in (pipe.unet, control):
    model.set_attn_processor(AttnProcessor2_0())
scheduler = pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config)
positive, negative = pipe.encode_prompt(PROMPT, 'mps', 1, True, negative_prompt=NEG)
original = pipe.get_timesteps


def two_steps(count, strength, device):
    # Match the 24-step img2img noise level, then shorten only the denoising tail.
    ticks, n = original(count, strength, device)
    assert n == 13 and int(ticks[0]) == 541
    start = count - n
    times = torch.tensor([541, 270])
    a = scheduler.alphas_cumprod.cpu()
    sigmas = ((1 - a) / a).sqrt()[times]
    scheduler.timesteps = torch.cat([scheduler.timesteps[:start], times.to(device)])
    scheduler.sigmas = torch.cat([scheduler.sigmas[:start], sigmas, scheduler.sigmas[-1:]])
    scheduler.num_inference_steps = len(scheduler.timesteps)
    scheduler.set_begin_index(start)
    return scheduler.timesteps[start:], 2


pipe.get_timesteps = two_steps


@torch.inference_mode()
def render(rgb, depth):
    gen = torch.Generator('cpu').manual_seed(37)
    # Same noise as the reference experiment, including its discarded posterior sample.
    torch.randn((1, 4, H // 8, W // 8), dtype=torch.float16, generator=gen)
    return pipe(prompt_embeds=positive, negative_prompt_embeds=negative, image=rgb, control_image=depth,
                strength=0.55, controlnet_conditioning_scale=0.9, num_inference_steps=24,
                guidance_scale=7., generator=gen).images[0]


def from_game(body):
    # Each pixel carries sRGB and a float inverse view distance, in metres^-1.
    rows = np.frombuffer(body, dtype=[('rgba','u1',4), ('inv','<f4')]).reshape(H,W)
    z = rows['inv']
    near = max(float(np.percentile(z, 99.5)), .12)
    depth = Image.fromarray(np.clip(z * (245 / near), 0, 255).astype('uint8')).convert('RGB')
    rgb = Image.fromarray(rows['rgba'][:, :, :3])
    result = render(rgb, depth)
    return result.convert('RGBA').tobytes()


gate = Lock()
origin = 'http://127.0.0.1:5581'


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body=b''):
        self.send_response(status)
        self.send_header('Access-Control-Allow-Origin', origin)
        self.send_header('Access-Control-Allow-Methods', 'POST')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Content-Type', 'application/octet-stream')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.reply(204 if self.headers.get('Origin') == origin else 403)

    def do_POST(self):
        if (self.path != '/world' or self.headers.get('Origin') != origin or
                self.headers.get('Host') != '127.0.0.1:5582' or
                self.headers.get('Content-Type') != 'application/octet-stream' or
                self.headers.get('Content-Length') != str(W * H * 8)):
            return self.reply(403)
        if not gate.acquire(False):
            return self.reply(429)
        try:
            self.connection.settimeout(5)
            data = self.rfile.read(W * H * 8)
            start = perf_counter()
            pixels = from_game(data)
            print('render ms', round(1000 * (perf_counter() - start)), flush=True)
            self.reply(200, pixels)
        except Exception:
            traceback.print_exc()
            self.reply(500)
        finally:
            gate.release()


if __name__ == '__main__':
    # Reuse the original reference check when the optional study is installed.
    def sample(key, resample):
        return Image.open(f'separate/06-{key}.png').convert('RGB').resize((W,H), resample)
    if Path('short/448-2-06-world.png').is_file():
        image = render(sample('world', Image.Resampling.LANCZOS), sample('depth', Image.Resampling.BICUBIC))
        ref = Image.open('short/448-2-06-world.png').convert('RGB')
        error = np.abs(np.asarray(image, dtype=float) - np.asarray(ref)).mean()
        print('Reference MAE', error, flush=True)
        assert error < .5
    else:
        blank = Image.new('RGB', (W, H), (96, 96, 96))
        render(blank, blank)
    server = ThreadingHTTPServer(('127.0.0.1', 5582), Handler)
    print('Ready at 127.0.0.1:5582', flush=True)
    server.serve_forever()
