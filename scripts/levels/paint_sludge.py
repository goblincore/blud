#!/usr/bin/env python3
"""Paint the toxic sludge as a horror film frame, for the surface to be rebuilt from (sector-glow.wgsl.ts).

    <venv>/bin/python scripts/levels/paint_sludge.py frames [--seeds 1 2 3] [--only NAME]   # the scene, as the camera sees it
    <venv>/bin/python scripts/levels/paint_sludge.py above [--seeds 1 2 3]                 # the same slime from above, cut square
    <venv>/bin/python scripts/levels/paint_sludge.py publish --seeds 1                     # the picked one, as the game's surface
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import paint_level_textures as flat  # noqa: E402

FILM = "1980s horror film still, grainy 35mm, practical effects, deep black shadows"
NEG = "text, watermark, person, face, cartoon, anime, 3d render, video game, daylight, sky, grass, plants, clean, blurry, border"
# Under 77 tokens each, the scene first.
FRAMES = {
    "flood": "low camera over a flooded refinery basement, thick glowing green toxic slime covers the floor, black scum skin floating in torn rafts, fat bubbles, lit from below, rusty pipes behind",
    "vat": "close view into a rusted vat of thick toxic ooze, glossy yellow green slime, blisters and bubbles swelling, dark clotted crust cracking open over glowing liquid, wet highlights, steam",
    "sunk": "toxic sludge pit in a dark concrete cellar, viscous acid green goo with oily black swirls, pale foam along the wall, bones half sunk in it, sickly light from under the surface",
    "above": "looking straight down at thick toxic sludge, glowing green liquid under a torn black oily skin, stringy slime, clusters of bubbles, foam, glossy wet highlights",
}


# The vat frames are the ones to rebuild: opaque, glossy, olive going to black where it is deep, a clotted rust crust.
THEME = {
    "room": "rusted refinery vat, practical effects",
    "lamp": (1.0, .97, .80),
    "sludge": ("floor", None, (.05, .05, .01), (.46, .50, .05), ""),
    "wall": ("wall", flat.ribs, (.16, .08, .04), (.34, .16, .07), ""),
    "ceiling": ("ceiling", flat.coffer, (.1, .1, .1), (.2, .2, .2), ""),
}
ABOVE = ("looking down at thick toxic ooze filling the frame, glossy olive yellow green slime, folds and blisters, "
         "fat bubbles, black oily deep pools, clotted rust brown crust, wet highlights, 1980s horror film still, 35mm, practical effects")


def folds():
    """Slime drawn out in folds round black deeps, with blisters. Wraps both ways."""
    import numpy as np
    n = flat.N; r = np.random.default_rng(21)
    fx, fy = np.fft.fftfreq(n)[None] * n, np.fft.fftfreq(n)[:, None] * n
    def noise(lo, hi):
        f = np.hypot(fx, fy); a = np.fft.ifft2(np.fft.fft2(r.standard_normal((n, n))) * np.exp(-(f / hi) ** 2) * (1 - np.exp(-(f / lo) ** 2))).real
        return a / a.std()
    y, x = np.mgrid[0:n, 0:n]
    wx, wy = noise(1, 3) * 34, noise(1, 3) * 34
    def warped(a, k=1.0):
        return a[(y + k * wy).round().astype(int) % n, (x + k * wx).round().astype(int) % n]
    fold = 1 - np.abs(np.tanh(warped(noise(3, 9), 1.6) * 1.2))
    h = .34 + .16 * np.tanh(warped(noise(1, 3))) + .30 * fold ** 2
    for px, py, s in zip(r.random(46) * n, r.random(46) * n, 6 + 26 * r.random(46) ** 2.5):
        dx = np.minimum(np.abs(x - px), n - np.abs(x - px)); dy = np.minimum(np.abs(y - py), n - np.abs(y - py))
        d = np.hypot(dx, dy) / s
        h = np.where(d < 1, np.maximum(h, h * .4 + .25 + .45 * np.sqrt(np.clip(1 - d ** 2, 0, 1))), h)
    return np.clip(h, 0, 1)


def publish(src: Path) -> None:
    """The picked painting as a surface for real lights: colour with its own light evened out, and normal + roughness."""
    import numpy as np
    from PIL import Image
    import paint_level_scenes as scenes
    a = (np.asarray(Image.open(src).convert("RGB"), float) / 255) ** 2.2
    lum = a @ [.2126, .7152, .0722] + .002; lg = np.log(lum)
    broad = scenes.soft(lg, 46, True)
    even = a * np.exp(-.6 * (broad - broad.mean()))[..., None]; even *= .075 / even.mean()
    l = even @ [.2126, .7152, .0722]; knee = .16                          # glints are light, not slime
    even *= (np.where(l > knee, knee + (1 - np.exp(-(l - knee) / knee)) * knee * .5, l) / np.maximum(l, 1e-5))[..., None]
    size = 1024
    up = lambda q: np.asarray(Image.fromarray(q.astype(np.float32)).resize((size, size), Image.BICUBIC), float)
    mid = np.tanh((scenes.soft(lg, 3, True) - scenes.soft(lg, 24, True)) * 1.1); fine = np.tanh(scenes.soft(lg, 1, True) - scenes.soft(lg, 6, True))
    h = up(mid) * .030 + up(fine) * .008
    px = 3.6 / size
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * px); gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / (2 * px)
    k = np.hypot(gx, gy); f = np.where(k > 0, 1.6 * np.tanh(k / 1.6) / np.maximum(k, 1e-6), 1)
    nx, ny = -gx * f, gy * f; z = 1 / np.sqrt(nx ** 2 + ny ** 2 + 1)
    rough = np.clip(.24 - .08 * up(mid), .14, .5)
    to = Path("public/assets/lab/painted"); to.mkdir(parents=True, exist_ok=True)
    Image.fromarray((np.clip(even, 0, 1) ** (1 / 2.2) * 255).round().astype(np.uint8)).save(to / "sludge.webp", quality=93, method=6)
    Image.fromarray((np.stack([nx * z * .5 + .5, ny * z * .5 + .5, rough], -1) * 255).round().astype(np.uint8)).save(to / "sludge.n.webp", lossless=True, method=6)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["frames", "above", "publish"])
    ap.add_argument("--seeds", type=int, nargs="+", default=[1, 2, 3])
    ap.add_argument("--only", nargs="*")
    ap.add_argument("--steps", type=int, default=26)
    ap.add_argument("--out", default=".lab-tmp/sludge")
    a = ap.parse_args()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    if a.what == "publish":
        publish(out / f"above.{a.seeds[0]}.cut.png")
        return
    torch, pipe = flat.load()
    from diffusers import StableDiffusionPipeline
    from PIL import Image
    if a.what == "above":
        import numpy as np
        import paint_level_scenes as scenes
        from diffusers import StableDiffusionControlNetImg2ImgPipeline
        THEME["sludge"] = ("floor", folds, *THEME["sludge"][2:])
        rough, depth, cam, kind = scenes.draw(THEME, "sludge")
        rough.save(out / "rough.png"); depth.save(out / "depth.png")
        pipe = StableDiffusionControlNetImg2ImgPipeline(**pipe.components, requires_safety_checker=False); pipe.set_progress_bar_config(disable=True)
        for seed in a.seeds:
            src = torch.from_numpy(np.asarray(rough, np.float32) / 127.5 - 1).permute(2, 0, 1)[None].to("mps")
            src = (pipe.vae.encode(src).latent_dist.mean * pipe.vae.config.scaling_factor).to(torch.float16)
            lat = pipe(ABOVE, image=src, control_image=depth, negative_prompt=NEG + ", black and white", strength=.86, guidance_scale=7.5,
                       controlnet_conditioning_scale=.5, num_inference_steps=a.steps, generator=torch.Generator("cpu").manual_seed(seed), output_type="latent").images
            px = pipe.vae.decode(lat.to(torch.float32) / pipe.vae.config.scaling_factor).sample[0]
            img = Image.fromarray(((px.clamp(-1, 1) + 1) * 127.5).round().byte().cpu().permute(1, 2, 0).numpy())
            img.save(out / f"above.{seed}.view.png"); scenes.cut(img, cam, kind).save(out / f"above.{seed}.cut.png")
            print("above", seed, flush=True)
        return
    parts = {k: v for k, v in pipe.components.items() if k != "controlnet"}
    pipe = StableDiffusionPipeline(**parts, requires_safety_checker=False); pipe.set_progress_bar_config(disable=True)
    for name, scene in FRAMES.items():
        if a.only and name not in a.only:
            continue
        for seed in a.seeds:
            lat = pipe(f"{scene}, {FILM}", negative_prompt=NEG, width=768, height=512, num_inference_steps=a.steps, guidance_scale=7.5,
                       generator=torch.Generator("cpu").manual_seed(seed), output_type="latent").images
            px = pipe.vae.decode(lat.to(torch.float32) / pipe.vae.config.scaling_factor).sample[0]
            Image.fromarray(((px.clamp(-1, 1) + 1) * 127.5).round().byte().cpu().permute(1, 2, 0).numpy()).save(out / f"{name}.{seed}.png")
            print(name, seed, flush=True)


if __name__ == "__main__":
    main()
