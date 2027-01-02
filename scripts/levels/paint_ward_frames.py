#!/usr/bin/env python3
"""Paint the Lying-In Ward as horror film frames, to take its palette and wording from (paint_level_scenes.py: ward, womb).

    <venv>/bin/python scripts/levels/paint_ward_frames.py [name ...] [--seeds 1 2] [--out .lab-tmp/ward/frames]

A place, a light, what went wrong. Nothing of these goes in the game: the surfaces are painted from what they teach.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import paint_level_textures as flat  # noqa: E402

FILM = "1980s horror film still, grainy 35mm, practical effects"
NEG = ("text, watermark, person, people, woman, man, baby, child, doll, nude, face, hands, cartoon, anime, 3d render, video game, "
       "daylight, clean, modern, blurry, border")
# Under 77 tokens each, the place first.
FRAMES = {
    "corridor": "abandoned 1930s hospital ward at night, mint green and cream tiled walls, iron beds behind stained hanging curtains, one sick fluorescent light, old brown stains, wet checkered floor",
    # The flesh has to come first and be the subject: named after the room, the model paints only the room.
    "theatre": "huge mass of wet pale pink flesh membrane with purple veins bulging out of a cracked tile wall, old operating theatre, round surgical lamp, cream tiles, slime, body horror creature effects",
    "nursery": "close view of old glass incubator tank full of cloudy yellow fluid lit from inside, dark curled creature shape floating in it, wet cords, hospital tile wall behind, dim red light",
    "canal": "tunnel of wet pink flesh membrane, ribbed fleshy walls with purple veins, hanging cords, red light glowing through the membrane, slime on the floor, inside of a giant creature, body horror",
    "cabinets": "old hospital dispensary, wall of yellowed enamel drawers and glass fronted medicine cabinets, brown bottles, pink wet tissue and cords spilling out of the drawers, bare bulb",
    "doors": "pair of old cream enamel hospital swing doors with round portholes, red light behind the glass, thick wet pink cords pushing out between the doors, mint tile, brown stains, rust",
}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("names", nargs="*")
    ap.add_argument("--seeds", type=int, nargs="+", default=[1])
    ap.add_argument("--steps", type=int, default=26)
    ap.add_argument("--out", default=".lab-tmp/ward/frames")
    a = ap.parse_args()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    torch, pipe = flat.load()
    from diffusers import StableDiffusionPipeline
    from PIL import Image
    parts = {k: v for k, v in pipe.components.items() if k != "controlnet"}
    pipe = StableDiffusionPipeline(**parts, requires_safety_checker=False); pipe.set_progress_bar_config(disable=True)
    for name in a.names or FRAMES:
        for seed in a.seeds:
            lat = pipe(f"{FRAMES[name]}, {FILM}", negative_prompt=NEG, width=768, height=512, num_inference_steps=a.steps, guidance_scale=7.5,
                       generator=torch.Generator("cpu").manual_seed(seed), output_type="latent").images
            px = pipe.vae.decode(lat.to(torch.float32) / pipe.vae.config.scaling_factor).sample[0]
            Image.fromarray(((px.clamp(-1, 1) + 1) * 127.5).round().byte().cpu().permute(1, 2, 0).numpy()).save(out / f"{name}.{seed}.png")
            print(name, seed, flush=True)


if __name__ == "__main__":
    main()
