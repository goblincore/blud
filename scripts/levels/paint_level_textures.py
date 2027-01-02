#!/usr/bin/env python3
"""The reliefs and the SD 1.5 loader for paint_level_scenes.py, and a painter of loose swatches (an experiment: the game uses none).

    <venv>/bin/python scripts/levels/paint_level_textures.py [name ...] [--seeds 1 2 3] [--out .lab-tmp/c7/paint]

The old corridor shooters drew walls as pictures: light and shadow are in the picture, the engine only fades it with
distance. This makes such pictures with the local SD 1.5 the character skins use (scripts/character-skin-lab): each
texture starts as a RELIEF drawn here (panels, ribs, courses of stone), the depth ControlNet holds the painting to it,
and the convolutions wrap, so a wall repeats sideways and a floor both ways without a seam. Nothing is downloaded, and
nothing from any game's own art goes in.

A wall picture is one cell wide and floor to ceiling tall; floors and ceilings are one cell square.
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path

os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_PROGRESS_BARS="1")
import numpy as np  # noqa: E402
from PIL import Image, ImageFilter  # noqa: E402

N = 512
SD = ("stable-diffusion-v1-5/stable-diffusion-v1-5", "model_index.json", "451f4fe16113bff5a5d2269ed5ad43b0592e9a14")
CONTROL = ("lllyasviel/control_v11f1p_sd15_depth", "config.json", "539f99181d33db39cf1af2e517cd8056785f0a87")
NEG = ("text, letters, watermark, logo, person, face, perspective, vanishing point, corridor, room, furniture, blurry, "
       "cartoon, 3d render, flat vector, white background, border")
SHOT = "straight-on photograph, flat frontal view filling the frame, grainy 1990s science fiction horror film still, 35mm"


# Reliefs: 0 far .. 1 near, x wrapping; y runs down from the ceiling.
def _grid():
    y, x = np.mgrid[0:N, 0:N] / N
    return x, y


def _box(h, x0, y0, x1, y1, v, bevel=6):
    m = Image.new("L", (N, N), 0)
    a = np.zeros((N, N), np.uint8)
    a[int(y0 * N):int(y1 * N), int(x0 * N):int(x1 * N)] = 255
    m = Image.fromarray(a).filter(ImageFilter.GaussianBlur(bevel / 2))
    k = np.asarray(m, float) / 255
    return h * (1 - k) + v * k


def panels():
    h = np.full((N, N), .35)
    for x0 in (.04, .54):
        h = _box(h, x0, .12, x0 + .42, .5, .62)
        h = _box(h, x0, .56, x0 + .42, .84, .62)
    h = _box(h, 0, .0, 1, .07, .85)
    h = _box(h, 0, .9, 1, 1, .8)
    return h


def ribs():
    x, y = _grid()
    h = .45 + .2 * np.cos(x * 2 * np.pi * 8) ** 2
    h = _box(h, 0, .0, 1, .08, .85)
    h = _box(h, 0, .46, 1, .54, .8)
    return _box(h, 0, .9, 1, 1, .8)


def console():
    h = np.full((N, N), .4)
    h = _box(h, .03, .1, .97, .92, .6)
    for x0 in (.08, .53):
        h = _box(h, x0, .16, x0 + .39, .48, .3)
    h = _box(h, .05, .56, .95, .7, .85)
    h = _box(h, .1, .74, .9, .88, .45)
    return _box(h, 0, 0, 1, .06, .85)


def door():
    h = np.full((N, N), .5)
    for x0 in (.02, .51):
        h = _box(h, x0, .03, x0 + .47, .97, .65)
        h = _box(h, x0 + .08, .12, x0 + .39, .42, .4)
        h = _box(h, x0 + .08, .55, x0 + .39, .88, .4)
    return h


def _cells(seed, count, stretch=1.0, wrap_y=True):
    r = np.random.default_rng(seed)
    p = r.random((count, 2))
    x, y = _grid()
    d = np.full((2, N, N), 9.0)
    for px, py in p:
        dx = np.abs(x - px); dx = np.minimum(dx, 1 - dx)
        dy = np.abs(y - py)
        if wrap_y:
            dy = np.minimum(dy, 1 - dy)
        q = np.hypot(dx, dy * stretch)
        near = q < d[0]
        d[1] = np.where(near, d[0], np.minimum(d[1], q)); d[0] = np.where(near, q, d[0])
    return np.clip((d[1] - d[0]) * np.sqrt(count) * 1.6, 0, 1)


def rubble():
    return .2 + .6 * _cells(3, 60, 1.5) ** .5


def flags():
    return .3 + .5 * _cells(8, 14) ** .35


def blocks():
    x, y = _grid(); h = np.full((N, N), .2); r = np.random.default_rng(5); rows = 7
    for j in range(rows):
        off = .5 * (j % 2) / 3
        for i in range(4):
            x0 = i / 3 + off
            v = .55 + .3 * r.random(); r.random()      # one height a brick, also for one that wraps
            for s in (0, -1):
                a, b = x0 + s + .008, x0 + s + 1 / 3 - .008
                if b > 0 and a < 1:
                    h = _box(h, max(0, a), j / rows + .008, min(1, b), (j + 1) / rows - .008, v, 8)
    return h


def planks():
    h = np.full((N, N), .3)
    for i in range(6):
        h = _box(h, i / 6 + .006, 0, (i + 1) / 6 - .006, 1, .5, 4)
    return _box(h, 0, .38, 1, .62, .9, 10)


def grate():
    h = np.full((N, N), .12)
    for i in range(8):
        h = _box(h, i / 8 + .02, 0, i / 8 + .055, 1, .6, 3); h = _box(h, 0, i / 8 + .02, 1, i / 8 + .055, .6, 3)
    for i in (0, .5):
        h = _box(h, i + .0, 0, i + .07, 1, .85, 4)
    return h


def plates():
    h = np.full((N, N), .3)
    for i in (0, .5):
        for j in (0, .5):
            h = _box(h, i + .012, j + .012, i + .488, j + .488, .6, 5)
    return h


def coffer():
    h = np.full((N, N), .7)
    return _box(_box(h, .1, .1, .9, .9, .4, 10), .36, .14, .64, .86, .55, 4)


def sinew():
    x, y = _grid(); r = np.random.default_rng(11); h = np.zeros((N, N))
    for k in range(1, 7):
        h += np.sin(2 * np.pi * (k * x + .35 * np.sin(2 * np.pi * (y * (k % 3 + 1) + r.random())) + r.random())) / k
    h = (h - h.min()) / (h.max() - h.min())
    return .15 + .75 * h * (.6 + .4 * np.sin(np.pi * y))


def ribcage():
    x, y = _grid(); arch = np.abs(((y * 6 + .5 * np.cos(2 * np.pi * x)) % 1) - .5) * 2
    h = .25 + .5 * (1 - arch) ** .6
    spine = np.minimum(x, 1 - x)
    return np.maximum(h, .95 * np.exp(-(spine / .05) ** 2))


# name: relief, wraps down as well, prompt, control strength
TEXTURES = {
    # the clean base
    "base-panel": (panels, False, f"white and grey painted steel bulkhead wall panels, spacecraft corridor, scuffed paint, rivets, grime in the seams, lit from above by a fluorescent strip, soft shadow toward the floor, {SHOT}", .9),
    "base-rib": (ribs, False, f"corrugated ribbed steel wall with a burnt orange painted stripe, industrial military base, scratched paint, oil stains, lit from above, dark at the floor, {SHOT}", .85),
    "base-console": (console, False, f"wall of old computer consoles, rows of small glowing amber and green indicator lights, black crt screens, grey metal housing, lit from above, {SHOT}", .8),
    "base-door": (door, False, f"heavy sliding blast door, two steel leaves, yellow and black hazard stripes, worn edges, military bunker, lit from above, {SHOT}", .9),
    "base-floor": (plates, True, f"dark rubber and steel deck plates, scuffed, damp reflections, top down view, {SHOT}", .8),
    "base-ceiling": (coffer, True, f"white ceiling tile with one glowing fluorescent light fixture in the middle, grey metal frame, bright lamp, office ceiling seen from below, {SHOT}", .8),
    # the stone keep
    "keep-rubble": (rubble, False, f"grey rubble stone dungeon wall, fieldstones in dark mortar, wet, hard light from above, deep black gaps, {SHOT}", .8),
    "keep-block": (blocks, False, f"old brown sandstone block wall, castle dungeon, chipped edges, moss and damp, warm torch light from above, black joints, {SHOT}", .8),
    "keep-wood": (planks, False, f"heavy oak dungeon door planks with black iron bands and studs, warm torch light, {SHOT}", .9),
    "keep-floor": (flags, True, f"cracked flagstone floor, brown and mossy green stones, dirt in the gaps, damp, top down view, {SHOT}", .8),
    "keep-grate": (grate, True, f"rusted riveted iron grating floor over black darkness, top down view, {SHOT}", .9),
    "keep-ceiling": (planks, True, f"dirty plaster ceiling with a heavy timber beam, cobwebs, dim warm light, {SHOT}", .7),
    # the hive
    "hive-sinew": (sinew, False, f"alien hive wall of glistening dark red muscle and sinew, wet tendons, biomechanical tubes, practical effects latex, red light from above, black crevices, {SHOT}", .8),
    "hive-rib": (ribcage, False, f"biomechanical wall of bone ribs and spine, black resin, oily cables, glistening, giger style sculpture, dim red and green light from above, {SHOT}", .8),
    "hive-floor": (rubble, True, f"wet dark red organic membrane floor, veins, slime, scales, top down view, glistening highlights, {SHOT}", .6),
    "hive-ceiling": (sinew, True, f"dark alien ribbed membrane ceiling, resin strands, black and crimson, glistening, {SHOT}", .7),
}


def load():
    import torch
    from diffusers import ControlNetModel, StableDiffusionControlNetPipeline, UniPCMultistepScheduler
    from huggingface_hub import hf_hub_download
    torch.set_grad_enabled(False)
    here = lambda s: str(Path(hf_hub_download(s[0], s[1], revision=s[2], local_files_only=True)).parent)
    args = dict(use_safetensors=True, variant="fp16", torch_dtype=torch.float16, local_files_only=True)
    pipe = StableDiffusionControlNetPipeline.from_pretrained(
        here(SD), controlnet=ControlNetModel.from_pretrained(here(CONTROL), **args), safety_checker=None,
        feature_extractor=None, requires_safety_checker=False, **args)
    pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config)
    pipe.to("mps"); pipe.set_progress_bar_config(disable=True)
    pipe.vae.to(torch.float32)
    return torch, pipe


def wrap(torch, pipe, down: bool):
    """Make every convolution see its picture repeated sideways (and down as well)."""
    import torch.nn.functional as F
    for model in (pipe.unet, pipe.controlnet, pipe.vae):
        for m in model.modules():
            if isinstance(m, torch.nn.Conv2d):
                def fwd(x, w, b, m=m):
                    py, px = m._reversed_padding_repeated_twice[2], m._reversed_padding_repeated_twice[0]
                    if px:
                        x = F.pad(x, (px, px, 0, 0), mode="circular")
                    if py:
                        x = F.pad(x, (0, 0, py, py), mode="circular" if down else "constant")
                    return F.conv2d(x, w, b, m.stride, 0, m.dilation, m.groups)
                m._conv_forward = fwd


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("names", nargs="*")
    ap.add_argument("--seeds", type=int, nargs="+", default=[1])
    ap.add_argument("--steps", type=int, default=22)
    ap.add_argument("--out", default=".lab-tmp/c7/paint")
    ap.add_argument("--reliefs", action="store_true", help="write the relief maps only (no model)")
    a = ap.parse_args()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    names = a.names or list(TEXTURES)
    if a.reliefs:
        for n in names:
            Image.fromarray((np.clip(TEXTURES[n][0](), 0, 1) * 255).astype(np.uint8)).save(out / f"{n}.relief.png")
        return
    torch, pipe = load()
    for n in names:
        relief, down, prompt, strength = TEXTURES[n]
        wrap(torch, pipe, down)
        depth = Image.fromarray((np.clip(relief(), 0, 1) * 255).astype(np.uint8)).convert("RGB")
        for s in a.seeds:
            lat = pipe(prompt, image=depth, negative_prompt=NEG, num_inference_steps=a.steps, guidance_scale=7.0,
                       controlnet_conditioning_scale=strength, generator=torch.Generator("cpu").manual_seed(s), output_type="latent").images
            img = pipe.vae.decode(lat.to(torch.float32) / pipe.vae.config.scaling_factor).sample[0]
            px = ((img.clamp(-1, 1) + 1) * 127.5).round().byte().cpu().permute(1, 2, 0).numpy()
            Image.fromarray(px).save(out / f"{n}.{s}.png")
            print(n, s, "mean", int(px.mean()), flush=True)


if __name__ == "__main__":
    main()
