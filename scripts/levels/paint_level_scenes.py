#!/usr/bin/env python3
"""Paint level surfaces IN A LIT ROOM, cut them back out flat, and make them surfaces for real lights (painted-surfaces.ts).

    <venv>/bin/python scripts/levels/paint_level_scenes.py [theme/surface ...] [--seeds 1 2] [--out .lab-tmp/c7/scenes]

The character skins came out well because SD 1.5 painted a whole lit view with its depth, not a loose swatch (owner,
2027-01-01). This does the same for walls: a small ray-caster draws a rough room (relief, colour, a lamp) with its depth,
the model paints that view as one film still, and the known camera takes the wall, floor or ceiling back out square-on.
paint_level_textures.py holds the reliefs.

--publish evens the painted light out of the colour and writes a second map with the normal and the roughness
(surface_maps): the game's own lamps and torch light the result.

Every cut is TWO maze cells wide (4.8 m). A wall is floor to ceiling and repeats sideways; a floor or ceiling repeats both
ways. The repeat is made by cutting a little more than needed and fading the overhang over the other edge.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

import paint_level_textures as flat  # noqa: E402

CELL, CEIL, CELLS = 2.4, 2.6, 2
W, H = 896, 576
LAP = .16                     # the overhang faded over the far edge, as a share of the cut
OUT_W = 512
# CLIP reads 77 tokens: surface, room and this together must stay under it.
FILM = "underexposed 1990s horror film still, grainy 35mm photograph, single hard lamp, deep black shadows, damp"
NEG = ("text, watermark, logo, person, people, face, monster, cartoon, anime, 3d render, video game, bright daylight, "
       "clean, blurry, frame, border, window, sky")

# theme: the room (one sentence shared by every view), its lamp colour and its surfaces.
# surface: kind, relief, base colour, accent (colour where the relief stands high), what this view looks at
THEMES = {
    "base": {
        "room": "corridor of an underground military base, scuffed painted steel, pipes",
        "lamp": (1.0, .97, .88),
        "panel": ("wall", flat.panels, (.50, .52, .52), (.72, .73, .70), "riveted white steel wall panels, grime in the seams"),
        "rib": ("wall", flat.ribs, (.42, .42, .41), (.62, .36, .16), "ribbed steel wall with a worn orange stripe, pipes, conduit"),
        "console": ("wall", flat.console, (.34, .35, .34), (.62, .62, .58), "wall of old computer consoles, small amber and green lights, dark crt screens"),
        "door": ("wall", flat.door, (.40, .41, .40), (.66, .58, .22), "closed heavy steel blast doors with yellow and black hazard stripes"),
        "floor": ("floor", flat.plates, (.22, .22, .26), (.34, .34, .38), "looking down at dark steel and rubber deck plates, wet reflections"),
        "ceiling": ("ceiling", flat.coffer, (.55, .55, .53), (.9, .9, .85), "looking up at a low ceiling of grey panels with glowing fluorescent light fixtures"),
    },
    "keep": {
        "room": "low medieval dungeon corridor, rough stone, timber, cobwebs",
        "lamp": (1.0, .68, .36),
        "rubble": ("wall", flat.rubble, (.16, .16, .17), (.46, .45, .44), "wall of grey fieldstones and dark mortar"),
        "block": ("wall", flat.blocks, (.20, .15, .10), (.56, .45, .30), "wall of old brown sandstone blocks, chipped, mossy"),
        "door": ("wall", flat.planks, (.24, .15, .08), (.30, .30, .30), "closed heavy oak door planks with black iron bands and studs"),
        "floor": ("floor", flat.flags, (.18, .16, .10), (.46, .40, .26), "looking down at cracked mossy flagstones, dirt in the gaps"),
        "ceiling": ("ceiling", flat.planks, (.30, .26, .20), (.34, .23, .13), "looking up at a plaster ceiling with heavy old timber beams"),
    },
    "hive": {
        "room": "alien hive tunnel, biomechanical, glistening latex, black resin, oily cables",
        "lamp": (1.0, .42, .30),
        "sinew": ("wall", flat.sinew, (.16, .04, .04), (.58, .18, .13), "wall of wet muscle and stretched sinew, veins, tendons"),
        "rib": ("wall", flat.ribcage, (.12, .07, .06), (.56, .44, .32), "wall of bone ribs and vertebrae sunk in black resin"),
        "floor": ("floor", flat.rubble, (.12, .04, .04), (.38, .14, .10), "looking down at a wet organic floor, scales and slime"),
        "ceiling": ("ceiling", flat.sinew, (.10, .04, .04), (.40, .14, .10), "looking up at a ribbed membrane ceiling, hanging strands"),
    },
}
PICKS: dict[str, int] = {"keep-ceiling": 3, "hive-ceiling": 4}     # the seed that --publish takes, where it is not 1
RELIEF_M = .16                # how far a relief stands out
MAP_W = 1024                  # the normal map's width: the reliefs are sharper than the painting
RELIEF_DEPTH, GRAIN_DEPTH = .07, .008    # metres, for the normals
CAST = {"base": (.66, 1.04, 1.02), "keep": (.72, 1.03, .93), "hive": (1.05, .92, .86)}    # cold walls, so flesh is the warm thing in the room
LOOSE, LOOSE_DEPTH = {"hive-sinew", "hive-ceiling", "base-rib"}, .035    # paintings that left their relief: their own light and dark is the shape
ALBEDO = {"base": .075, "keep": .08, "hive": .12}    # mean linear colour of every surface: the torch is strong up close
SATURATION = .6               # how much of the painted hue it keeps


def camera(kind: str):
    """Position, forward, up, focal length in pixels. A wall is seen square-on from a room; flats from a steep slant."""
    if kind == "wall":
        return np.array([0, 1.3, -4.0]), np.array([0, 0, 1.0]), np.array([0, 1.0, 0]), 520.0
    a = np.radians(68)
    s = -1 if kind == "floor" else 1
    y = 4.3 if kind == "floor" else CEIL - 4.3
    f = np.array([0, s * np.sin(a), np.cos(a)])
    return np.array([0, y, -4.3 / np.tan(a) - 2.9]), f, np.array([0, -s * np.cos(a) * -1 if s < 0 else -np.cos(a) * 1, np.sin(a)]), 430.0


def rays(kind: str):
    p, f, u, fl = camera(kind)
    u = u - f * (u @ f); u /= np.linalg.norm(u)
    r = np.cross(u, f)
    j, i = np.mgrid[0:H, 0:W]
    d = f[None, None] * fl + r[None, None] * (i - W / 2 + .5)[..., None] - u[None, None] * (j - H / 2 + .5)[..., None]
    return p, d / fl, (p, f, u, r, fl)


def project(cam, q):
    p, f, u, r, fl = cam
    v = q - p
    z = v @ f
    return W / 2 - .5 + fl * (v @ r) / z, H / 2 - .5 - fl * (v @ u) / z


def sample(im, x, y):
    """Bilinear, clamped."""
    h, w = im.shape[:2]
    x = np.clip(x, 0, w - 1.001); y = np.clip(y, 0, h - 1.001)
    i, j = x.astype(int), y.astype(int); a, b = x - i, y - j
    if im.ndim == 3:
        a, b = a[..., None], b[..., None]
    return (im[j, i] * (1 - a) + im[j, i + 1] * a) * (1 - b) + (im[j + 1, i] * (1 - a) + im[j + 1, i + 1] * a) * b


def draw(theme: dict, surface: str):
    """The rough room: sRGB picture and inverse depth. The back wall is z=0, the cut's own surface is the one named."""
    kind = theme[surface][0]
    p, d, cam = rays(kind)
    half = 1.5 * CELL if kind == "wall" else 2.05 * CELL
    planes = [(2, 0.0, "wall"), (0, -half, "side"), (0, half, "side"), (1, 0.0, "floor"), (1, CEIL, "ceiling")]
    planes = [q for q in planes if not (kind == "floor" and q[2] == "ceiling") and not (kind == "ceiling" and q[2] == "floor")]
    best = np.full((H, W), 1e9); rgb = np.zeros((H, W, 3)); t_out = np.full((H, W), 1e9)
    walls = [s for s, v in theme.items() if isinstance(v, tuple) and len(v) == 5 and v[0] == "wall" and s not in ("door", "console")]
    lamp = np.array([0, CEIL - .35, -1.5])
    for axis, at, what in planes:
        with np.errstate(divide="ignore", invalid="ignore"):
            t = (at - p[axis]) / d[..., axis]
        ok = (t > .05) & (t < best)
        q = p + d * np.where(ok, t, 0)[..., None]
        name = surface if (what == kind) else walls[0] if what in ("wall", "side") else what
        _, relief, lo, hi, _ = theme[name]
        rel = relief()
        if what in ("wall", "side"):
            a = q[..., 0] if what == "wall" else q[..., 2]
            uu, vv = (a / CELL) % 1, 1 - np.clip(q[..., 1] / CEIL, 0, 1)
            n = np.array([0, 0, -1.0]) if what == "wall" else np.array([-np.sign(at), 0, 0])
        else:
            uu, vv = (q[..., 0] / CELL) % 1, (q[..., 2] / CELL) % 1
            n = np.array([0, 1.0 if what == "floor" else -1.0, 0])
        h = sample(rel, uu * (flat.N - 1), vv * (flat.N - 1))
        gy, gx = np.gradient(rel)
        slope = sample(gy, uu * (flat.N - 1), vv * (flat.N - 1)) * flat.N * .22
        k = np.clip((h - .25) / .5, 0, 1)[..., None]
        col = np.array(lo) * (1 - k) + np.array(hi) * k
        to = lamp - q; dist = np.linalg.norm(to, axis=-1)
        lit = np.clip((to @ n) / dist, .12, 1) / (.5 + .42 * dist ** 2) * 1.75
        lit = lit * np.clip(1 + slope, .35, 1.7) * (.45 + .75 * h)          # the lamp is above: upper faces catch it
        c = col * (lit[..., None] * np.array(theme["lamp"]) + .03)
        best = np.where(ok, t, best); rgb = np.where(ok[..., None], c, rgb)
        t_out = np.where(ok, t - (h - .3) * RELIEF_M * (2.2 if what == kind else 1.2), t_out)
    px = (np.clip(rgb, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)
    inv = 1 / np.clip(t_out, .3, 30)
    lo, hi = np.percentile(inv, 2), np.percentile(inv, 99.5)
    dep = np.clip(25 + 225 * (inv - lo) / (hi - lo), 0, 255).astype(np.uint8)
    return Image.fromarray(px), Image.fromarray(dep).convert("RGB"), cam, kind


def lap(a: np.ndarray, n: int) -> np.ndarray:
    """Fade the last columns (the overhang) over the first, so the picture repeats after n columns."""
    m = a.shape[1] - n
    k = np.linspace(0, 1, m)[None, :, None]; k = k * k * (3 - 2 * k)
    out = a[:, :n].copy()
    out[:, :m] = a[:, n:] * (1 - k) + a[:, :m] * k
    return out


def cut(img: Image.Image, cam, kind: str) -> Image.Image:
    im = np.asarray(img, float)
    span = CELLS * CELL; over = span * (1 + LAP)
    nw = round(OUT_W * (1 + LAP)); s = (np.arange(nw) + .5) / nw * over - over / 2
    if kind == "wall":
        v = (1 - (np.arange(OUT_W // 2) + .5) / (OUT_W // 2)) * CEIL
        x, y = np.meshgrid(s, v); q = np.stack([x, y, np.zeros_like(x)], -1)
        return Image.fromarray(lap(sample(im, *project(cam, q)), OUT_W).round().astype(np.uint8))
    x, z = np.meshgrid(s, -(over - (s + over / 2)) - .15)
    q = np.stack([x, np.full_like(x, 0 if kind == "floor" else CEIL), z], -1)
    a = lap(sample(im, *project(cam, q)), OUT_W)
    # A flat repeats both ways, so the lamp's own falloff must go: keep the detail, level the broad light.
    a = lap(a.transpose(1, 0, 2), OUT_W).transpose(1, 0, 2)
    return Image.fromarray(level(a).round().astype(np.uint8))


def level(a: np.ndarray, keep=.35) -> np.ndarray:
    """Even out the broad brightness of a picture that wraps both ways (what is left is the painted detail)."""
    lum = a.mean(-1) + 4
    f = np.fft.rfft2(np.log(lum)); ky = np.fft.fftfreq(lum.shape[0])[:, None] * lum.shape[0]; kx = np.fft.rfftfreq(lum.shape[1])[None] * lum.shape[1]
    low = np.exp(-(kx ** 2 + ky ** 2) / 3.0); low[0, 0] = 0
    broad = np.fft.irfft2(f * low, lum.shape)
    return np.clip(a * np.exp(-(1 - keep) * broad)[..., None], 0, 255)


def soft(a: np.ndarray, r: float, wrap_y: bool) -> np.ndarray:
    """Gaussian blur of a picture that wraps sideways, and downwards too on a flat."""
    pad = min(int(3 * r) + 1, min(a.shape))
    q = np.pad(np.pad(a, ((0, 0), (pad, pad)), "wrap"), ((pad, pad), (0, 0)), "wrap" if wrap_y else "symmetric")
    k = np.exp(-.5 * (np.arange(-pad, pad + 1) / r) ** 2); k /= k.sum()
    q = np.apply_along_axis(np.convolve, 1, q, k, "same"); q = np.apply_along_axis(np.convolve, 0, q, k, "same")
    return q[pad:-pad, pad:-pad]


def relief_cut(name: str, kind: str) -> np.ndarray:
    """The relief the picture was painted over, laid out as cut() lays the picture: two cells across."""
    t, s = name.split("-")
    rel = THEMES[t][s][1](); n = MAP_W // CELLS
    im = np.asarray(Image.fromarray((rel * 65535).astype(np.int32)).convert("F").resize((n, n if kind != "wall" else MAP_W // 2), Image.LANCZOS)) / 65535
    over = CELLS * CELL * (1 + LAP)
    im = np.roll(im, round(over / 2 / CELL * n) % n, axis=1)
    if kind != "wall":
        im = np.roll(im, round((over + .15) / CELL * n) % n, axis=0)
    return np.tile(im, (1, CELLS) if kind == "wall" else (CELLS, CELLS))


def surface_maps(img: Image.Image, name: str) -> tuple[Image.Image, Image.Image]:
    """A painted cut as a surface for real lights: its colour with the painted light evened out, and one map holding
    the normal's x and y (red, green; up is +y) and the roughness (blue).

    The large shapes come from the relief the picture was painted over, the cracks and grain from the picture itself."""
    kind = THEMES[name.split("-")[0]][name.split("-")[1]][0]; flat_ = kind != "wall"
    a = (np.asarray(img, float) / 255) ** 2.2
    lum = a @ [.2126, .7152, .0722] + .002
    lg = np.log(lum)
    broad = soft(lg, OUT_W * .07, flat_)
    even = a * np.exp(-.9 * (broad - broad.mean()))[..., None]
    l2 = even @ [.2126, .7152, .0722]
    even = l2[..., None] + (even - l2[..., None]) * SATURATION          # the lamps bring the colour
    even *= np.array(CAST[name.split("-")[0]]); mean = ALBEDO[name.split("-")[0]]; even *= mean / even.mean()
    knee = mean * (.9 if name == "keep-ceiling" else 1.3 if name in LOOSE else 2.0)                                                 # painted highlights are light, not paint
    l3 = even @ [.2126, .7152, .0722]
    even *= (np.where(l3 > knee, knee + (1 - np.exp(-(l3 - knee) / knee)) * knee * .5, l3) / np.maximum(l3, 1e-5))[..., None]
    colour = Image.fromarray((np.clip(even, 0, 1) ** (1 / 2.2) * 255).round().astype(np.uint8))

    fine = lg - soft(lg, 9, flat_)
    size = (MAP_W, MAP_W if flat_ else MAP_W // 2)
    fine = np.asarray(Image.fromarray(np.tanh(fine * .9).astype(np.float32)).resize(size, Image.BICUBIC), float)
    rel = relief_cut(name, kind)
    h = soft(rel, 1.2, flat_) * RELIEF_DEPTH * (.3 if name in LOOSE else 1) + soft(fine, 1.0, flat_) * GRAIN_DEPTH
    if name in LOOSE:
        mid = np.tanh((soft(lg, 2.5, flat_) - soft(lg, 26, flat_)) * 1.1).astype(np.float32)
        h = h + np.asarray(Image.fromarray(mid).resize(size, Image.BICUBIC), float) * LOOSE_DEPTH
    px = CELLS * CELL / MAP_W
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * px)
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / (2 * px)
    if not flat_:
        gy[0] = gy[1]; gy[-1] = gy[-2]
    # A cliff in the relief would be a one-pixel black line: no slope is steeper than about 65 degrees.
    k = np.hypot(gx, gy); f = np.where(k > 0, 2.1 * np.tanh(k / 2.1) / np.maximum(k, 1e-6), 1)
    nx, ny = -gx * f, gy * f
    z = 1 / np.sqrt(nx ** 2 + ny ** 2 + 1)
    # Wet where the surface lies low and in broad patches; dry on the worn high parts.
    r = np.random.default_rng(sum(map(ord, name)))
    patch = soft(r.standard_normal(h.shape), MAP_W * .035, flat_); patch /= patch.std()
    rough = .54 + .20 * np.tanh(patch * 1.3) + .22 * (rel - rel.mean()) - .10 * fine
    rough -= {"hive": .16, "keep": .04, "base": .08}[name.split("-")[0]] + (.06 if kind == "floor" else 0)
    m = np.stack([nx * z * .5 + .5, ny * z * .5 + .5, np.clip(rough, .18, 1)], -1)
    return colour, Image.fromarray((m * 255).round().astype(np.uint8))


def load():
    torch, pipe = flat.load()
    from diffusers import StableDiffusionControlNetImg2ImgPipeline
    return torch, StableDiffusionControlNetImg2ImgPipeline(**pipe.components, requires_safety_checker=False)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("what", nargs="*", help="theme or theme/surface (default: everything)")
    ap.add_argument("--seeds", type=int, nargs="+", default=[1])
    ap.add_argument("--strength", type=float, default=.78)
    ap.add_argument("--control", type=float, default=.75)
    ap.add_argument("--steps", type=int, default=24)
    ap.add_argument("--out", default=".lab-tmp/c7/scenes")
    ap.add_argument("--rough", action="store_true", help="write only the rough room and its depth (no model)")
    ap.add_argument("--publish", action="store_true", help="write the picked pictures to public/assets/lab/painted (no model)")
    a = ap.parse_args()
    if a.publish:
        to = Path("public/assets/lab/painted"); to.mkdir(parents=True, exist_ok=True)
        for t, th in THEMES.items():
            for s in (s for s, v in th.items() if isinstance(v, tuple) and len(v) == 5):
                src = Path(a.out) / f"{t}-{s}.{PICKS.get(f'{t}-{s}', 1)}.png"
                if src.exists():
                    colour, maps = surface_maps(Image.open(src).convert("RGB"), f"{t}-{s}")
                    colour.save(to / f"{t}-{s}.webp", quality=92, method=6)
                    maps.save(to / f"{t}-{s}.n.webp", quality=90, lossless=True, method=6)
                else:
                    print("missing", src)
        return
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    jobs = [(t, s) for t, th in THEMES.items() for s, v in th.items() if isinstance(v, tuple) and len(v) == 5
            and (not a.what or t in a.what or f"{t}/{s}" in a.what)]
    if not a.rough:
        torch, pipe = load(); pipe.set_progress_bar_config(disable=True)
    for t, s in jobs:
        rgb, dep, cam, kind = draw(THEMES[t], s)
        name = f"{t}-{s}"
        if a.rough:
            rgb.save(out / f"{name}.rough.png"); dep.save(out / f"{name}.depth.png"); cut(rgb, cam, kind).save(out / f"{name}.roughcut.png"); continue
        prompt = f"{THEMES[t][s][4]}, {THEMES[t]['room']}, {FILM}"
        for seed in a.seeds:
            src = torch.from_numpy(np.asarray(rgb, np.float32) / 127.5 - 1).permute(2, 0, 1)[None].to("mps")
            src = (pipe.vae.encode(src).latent_dist.mean * pipe.vae.config.scaling_factor).to(torch.float16)
            lat = pipe(prompt, image=src, control_image=dep, negative_prompt=NEG, strength=a.strength, guidance_scale=7.0,
                       controlnet_conditioning_scale=a.control, num_inference_steps=a.steps,
                       generator=torch.Generator("cpu").manual_seed(seed), output_type="latent").images
            px = pipe.vae.decode(lat.to(torch.float32) / pipe.vae.config.scaling_factor).sample[0]
            img = Image.fromarray(((px.clamp(-1, 1) + 1) * 127.5).round().byte().cpu().permute(1, 2, 0).numpy())
            img.save(out / f"{name}.{seed}.view.png"); cut(img, cam, kind).save(out / f"{name}.{seed}.png")
            print(name, seed, flush=True)


if __name__ == "__main__":
    main()
