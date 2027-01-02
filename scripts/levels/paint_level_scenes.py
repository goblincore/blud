#!/usr/bin/env python3
"""Paint level surfaces IN A LIT ROOM, cut them back out flat, and make them surfaces for real lights (painted-surfaces.ts).

    <venv>/bin/python scripts/levels/paint_level_scenes.py [theme/surface ...] [--seeds 1 2] [--out .lab-tmp/c7/scenes]

The character skins came out well because SD 1.5 painted a whole lit view with its depth, not a loose swatch (owner,
2027-01-01). This does the same for walls: a small ray-caster draws a rough room (relief, colour, a lamp) with its depth,
the model paints that view as one film still, and the known camera takes the wall, floor or ceiling back out square-on.
paint_level_textures.py holds the reliefs.

--publish <theme or theme/surface ...> evens the painted light out of the colour and writes a second map with the normal and the roughness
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

WARD_NEG = "text, watermark, logo, person, people, face, hands, body, doll, cartoon, anime, 3d render, video game, clean, new, blurry, frame, sky, plants"

HOLD_NEG = "text, letters, numbers, sign, watermark, logo, person, people, face, hands, body, blood, flesh, cartoon, anime, 3d render, video game, blurry, frame, sky, plants, wood, hazard stripes"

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
    # The Lying-In Ward (owner, 2027-01-02): a maternity hospital that has itself become pregnant. Wording and palette from
    # paint_ward_frames.py; the colours are drawn (flat.TINTS), so the two below are only for a surface without one.
    "ward": {
        "room": "abandoned 1930s hospital, mint green and cream",
        "film": "1980s horror film still, grainy 35mm photograph, hard lamp from above, grime, damp, rust",
        "neg": WARD_NEG,
        "lamp": (1.0, .98, .88),
        "tile": ("wall", flat.ward_tile, (.3, .4, .3), (.6, .6, .5), "old glazed mint green tile wall, chipped and crazed, dark red dado rail, stained cream plaster above, brown runs"),
        "plaster": ("wall", flat.ward_plaster, (.3, .3, .2), (.6, .6, .5), "peeling paint and crumbling plaster wall, cream above and mint below, curled flakes, bare tile bed, brown water stains"),
        "cabinet": ("wall", flat.ward_cabinet, (.1, .1, .1), (.6, .5, .3), "built-in yellowed enamel medicine cabinets, dusty glass doors with brown bottles, small drawers with steel pulls, chipped, rust"),
        "curtain": ("wall", flat.ward_curtain, (.2, .3, .2), (.6, .6, .5), "heavy pale green cloth hospital curtain hanging in deep folds from a steel rail, old brown stains, dirty wet hem"),
        "door": ("wall", flat.ward_door, (.1, .1, .1), (.6, .5, .4), "pair of old cream enamel steel swing doors, round porthole windows with steel rims, scuffed steel kick plates, rust, chipped paint"),
        "floor": ("floor", flat.ward_hex, (.1, .2, .1), (.6, .5, .4), "looking down at a worn small hexagon tile floor, cream and dark green checker, black grout, iron drain, brown grime, cracked"),
        "ceiling": ("ceiling", flat.ward_panels, (.5, .5, .4), (.7, .7, .6), "looking up at stained cream ceiling boards, brown water damage rings, mould, dead fluorescent tube fittings"),
    },
    "womb": {
        "room": "inside of a giant creature",
        "film": "1980s body horror film still, practical effects, wet latex and gelatin, glistening highlights, grainy 35mm photograph",
        "neg": WARD_NEG,
        "lamp": (1.0, .90, .84),
        "wall": ("wall", flat.womb_wall, (.3, .1, .1), (.7, .4, .4), "wet pink latex membrane stretched tight like a tent over something huge, bulging, taut folds, purple veins under the skin, liver red patches, slime"),
        "cord": ("wall", flat.womb_cord, (.2, .03, .03), (.7, .5, .5), "many wet twisted umbilical cords hanging like cables floor to ceiling, grey pink jelly with dark purple veins wound round, dark liver membrane behind, slime"),
        "floor": ("floor", flat.womb_floor, (.1, .02, .03), (.4, .1, .1), "looking down at glossy wet dark liver red lobes of raw meat, purple blood vessels, slime, clots"),
        "ceiling": ("ceiling", flat.womb_ceiling, (.3, .1, .1), (.7, .4, .4), "wet pink latex membrane stretched over thick tendons, glossy, purple veins, liver red patches, close texture"),
    },
    # Swallowed (owner, 2027-01-02): the lining of a huge body. Its tunnel has the folds in its mesh and lays these on from three
    # sides, so a "skin" is no room: it is painted square-on under a flash, 2.4 m both ways, wrapping both ways (skin_maps).
    "gut": {
        "room": "extreme close-up filling the frame, endoscope photograph, ring flash",
        "film": "1980s body horror practical effects, wet, translucent, glistening, 35mm",
        "neg": WARD_NEG + ", eye, teeth, mouth, flower, fur, hair, yarn, threads, worms, fabric, leaves, plastic, perspective, microscope, histology, cells, bubbles, pebbles",
        "lining": ("skin", flat.gut_lining, (.15, .04, .03), (.3, .1, .06), "raw stomach lining, smooth wet swollen flesh, glistening, tiny pits, fine capillaries under translucent skin, red-brown, purple bruises, pale fat"),
        "membrane": ("skin", flat.gut_membrane, (.5, .2, .1), (.6, .4, .2), "thin stretched translucent membrane lit from behind, amber and rose skin, dark branching blood vessels, fine net of capillaries, caul"),
        "silt": ("skin", flat.gut_silt, (.03, .01, .01), (.15, .04, .03), "thick wet black-brown slime, ragged black clotted blood, rotten sludge, glistening mucus, pools of thin yellow-brown bile, filth on the ground"),
    },
}
THEMES["hold"] = {
    # The Confinement (2027-01-02): a cold, white, well-run holding plant. Clean: whatever is wrong here is not the building.
    "room": "cold storage plant, 1970s, orderly",
    "film": "1979 science fiction film still, 35mm photograph, practical set, hard lamp from above, cold light",
    "neg": HOLD_NEG,
    "lamp": (.94, .98, 1.0),
    "enamel": ("wall", flat.hold_enamel, (.3, .3, .3), (.7, .75, .75), "large white enamelled steel wall panels with rounded corners, black rubber seams, pale blue steel rail, glossy, few small chips, faint scratches"),
    "plate": ("wall", flat.hold_plate, (.1, .1, .12), (.3, .3, .32), "very thick bolted dark steel plate wall, heavy weld seams, rows of large bolts, white hoarfrost crystals creeping from the seams"),
    "crate": ("wall", flat.hold_crate, (.1, .1, .1), (.4, .44, .44), "closed steel shipping container doors, pale grey corrugated steel, steel frame, latch bars, lifting eyes, frost on the edges"),
    "smear": ("wall", flat.hold_smear, (.2, .2, .2), (.6, .65, .7), "steel shipping container doors under thick white frost, long dark brown grimy wiped streaks smeared across, dried dark residue running down in drips"),
    "sheet": ("wall", flat.hold_sheet, (.1, .1, .1), (.6, .65, .65), "milky translucent plastic sheeting hung floor to ceiling in overlapping strips, folds, condensation droplets, grey tape"),
    "pipes": ("wall", flat.hold_pipes, (.05, .05, .06), (.7, .75, .8), "horizontal industrial pipes wrapped in thick white frost, snow crust, icicles, dark wall behind, freezer plant"),
    "melt": ("wall", flat.hold_melt, (.05, .04, .04), (.3, .2, .1), "horizontal old wet rusty iron pipes, blistered peeling pale paint, flanges, bolts, brown rust water running down a dark wall"),
    "door": ("wall", flat.hold_door, (.1, .1, .1), (.65, .7, .7), "thick white enamel insulated cold room doors, rounded corners, black rubber gasket, big steel lever latch, strap hinges, rivets"),
    "floor": ("floor", flat.hold_rubber, (.04, .04, .05), (.1, .1, .11), "looking down at a wet dark grey studded rubber floor, steel drain channel grating, puddles, reflections"),
    "ceiling": ("ceiling", flat.hold_lid, (.3, .3, .3), (.7, .75, .75), "looking up at white enamelled steel ceiling panels, rounded corners, dark rubber seams, round steel air vents, faint yellow stains"),
}
SKIN_PX = 768                 # what a skin is painted at
# skin: relief in metres, the painting's own shapes in metres, how much of the colour is the drawing, how much painted light and dark stays
SKINS = {"gut-lining": (.040, .004, .75, .40), "gut-membrane": (.030, .005, .78, .50), "gut-silt": (.050, .007, .78, .50)}
PICKS: dict[str, int] = {"keep-ceiling": 3, "hive-ceiling": 4,     # the seed that --publish takes, where it is not 1
                         # painted at --strength .62, but curtain .78, the womb's floor .76, the ward's ceiling .55, the womb's .5
                         "ward-tile": 2, "ward-plaster": 2, "ward-cabinet": 2, "ward-door": 2, "ward-floor": 2, "ward-ceiling": 2,
                         "womb-wall": 1, "womb-cord": 3, "womb-floor": 2, "womb-ceiling": 3,
                         # the gut at --strength .55 --control .6. The silt's picture is older than its prompt and its drawing (it was asked for
                         # raw offal under slime): the later ones came back as gravel, and only its texture is used
                         "gut-lining": 1, "gut-membrane": 1, "gut-silt": 2,
                         # the hold, all at --strength .62 --control .75
                         "hold-enamel": 1, "hold-plate": 1, "hold-crate": 1, "hold-smear": 1, "hold-sheet": 1, "hold-pipes": 2, "hold-melt": 1, "hold-door": 2,
                         "hold-floor": 1, "hold-ceiling": 1}
RELIEF_M = .16                # how far a relief stands out
MAP_W = 1024                  # the normal map's width: the reliefs are sharper than the painting
RELIEF_DEPTH, GRAIN_DEPTH = .07, .008    # metres, for the normals
CAST = {"base": (.66, 1.04, 1.02), "keep": (.72, 1.03, .93), "hive": (1.05, .92, .86), "ward": (1, 1, 1), "womb": (1, 1, 1), "gut": (1, 1, 1), "hold": (1, 1, 1)}    # cold walls, so flesh is the warm thing in the room
LOOSE, LOOSE_DEPTH = {"hive-sinew", "hive-ceiling", "base-rib"}, .035    # paintings that left their relief: their own light and dark is the shape
ALBEDO = {"base": .075, "keep": .08, "hive": .12, "ward": .115, "womb": .12, "womb-wall": .095, "womb-ceiling": .10, "womb-cord": .068, "womb-floor": .085,
          "gut-lining": .105, "gut-membrane": .17, "gut-silt": .055,
          "hold": .12, "hold-enamel": .18, "hold-door": .15, "hold-ceiling": .15, "hold-pipes": .13, "hold-crate": .10, "hold-smear": .135, "hold-sheet": .11, "hold-plate": .085, "hold-melt": .06, "hold-floor": .048}    # mean linear colour of every surface: the torch is strong up close
SATURATION = .6               # how much of the painted hue it keeps
HOLD = {"ward": .5, "womb": .55, "womb-cord": .8, "hold": .65}    # how far the hue is pulled back to the drawn one, on a surface that has one (flat.TINTS)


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
    if kind == "skin":
        return draw_skin(theme, surface)
    p, d, cam = rays(kind)
    half = 1.5 * CELL if kind == "wall" else 2.05 * CELL
    planes = [(2, 0.0, "wall"), (0, -half, "side"), (0, half, "side"), (1, 0.0, "floor"), (1, CEIL, "ceiling")]
    planes = [q for q in planes if not (kind == "floor" and q[2] == "ceiling") and not (kind == "ceiling" and q[2] == "floor")]
    best = np.full((H, W), 1e9); rgb = np.zeros((H, W, 3)); t_out = np.full((H, W), 1e9)
    walls = [s for s, v in theme.items() if isinstance(v, tuple) and len(v) == 5 and v[0] == "wall" and s not in ("door", "console")]
    lamp = np.array([0, CEIL - .35, -1.5])
    if kind != "wall" and "film" in theme:      # out in the room: close to a ceiling it leaves most of it black, and the model fills the black with things
        lamp = np.array([0, .7 if kind == "ceiling" else 2.2, -2.6])
    for axis, at, what in planes:
        with np.errstate(divide="ignore", invalid="ignore"):
            t = (at - p[axis]) / d[..., axis]
        ok = (t > .05) & (t < best)
        q = p + d * np.where(ok, t, 0)[..., None]
        name = surface if (what == kind) else walls[0] if what in ("wall", "side") else what
        _, relief, lo, hi, _ = theme[name]
        rel = relief()
        down, across = (k // flat.N for k in rel.shape)
        if what in ("wall", "side"):
            a = q[..., 0] if what == "wall" else q[..., 2]
            uu, vv = (a / CELL) % across / across, 1 - np.clip(q[..., 1] / CEIL, 0, 1)
            n = np.array([0, 0, -1.0]) if what == "wall" else np.array([-np.sign(at), 0, 0])
        else:
            uu, vv = (q[..., 0] / CELL) % across / across, (q[..., 2] / CELL) % down / down
            n = np.array([0, 1.0 if what == "floor" else -1.0, 0])
        h = sample(rel, uu * (rel.shape[1] - 1), vv * (rel.shape[0] - 1))
        gy, gx = np.gradient(rel)
        slope = sample(gy, uu * (rel.shape[1] - 1), vv * (rel.shape[0] - 1)) * flat.N * .22
        k = np.clip((h - .25) / .5, 0, 1)[..., None]
        col = np.array(lo) * (1 - k) + np.array(hi) * k
        if relief in flat.TINTS:
            col = sample(flat.TINTS[relief](), uu * (rel.shape[1] - 1), vv * (rel.shape[0] - 1))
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


def draw_skin(theme: dict, surface: str):
    """A skin's drawing under a flash at the lens, so no side of it is the lit one, and its depth."""
    relief = theme[surface][1]; h = relief(); n = h.shape[0]; gy, gx = flat.slopes(h)
    k = SKINS[f"gut-{surface}"][0] * n / CELL; face = 1 / np.sqrt(1 + (gx * k) ** 2 + (gy * k) ** 2)
    span_ = np.clip((h - np.percentile(h, .5)) / np.ptp(np.percentile(h, (.5, 99.5))), 0, 1)
    lit = face ** 1.5 * (.55 + .7 * span_); shine = np.clip((face - .985) / .015, 0, 1) * np.clip(flat.wet_spots(n), 0, 1)
    c = flat.TINTS[relief]() * (lit / lit.mean())[..., None]; c = c * (.17 / c.mean()) ** .6 + .05 * shine[..., None]
    size = (SKIN_PX, SKIN_PX)
    return (Image.fromarray((np.clip(c, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)).resize(size, Image.LANCZOS),
            Image.fromarray((20 + 230 * span_).astype(np.uint8)).resize(size, Image.LANCZOS).convert("RGB"), None, "skin")


def skin_maps(img: Image.Image, name: str) -> tuple[Image.Image, Image.Image]:
    """surface_maps for a skin: both maps are MAP_W square, one tile. Vessels and colour lie exactly where the relief has them,
    and what the model painted over them (its light and dark as paint, its small shapes as height) lies on top."""
    relief = THEMES["gut"][name.split("-")[1]][1]; deep, own, where, keep = SKINS[name]; lum = np.array([.2126, .7152, .0722]); blur = flat._blur
    a = np.asarray(img); n = a.shape[0]; e = n // 16; E = MAP_W // 16          # enlarged with its neighbours, or the edge would show
    a = np.asarray(Image.fromarray(np.pad(a, ((e, e), (e, e), (0, 0)), "wrap")).resize((MAP_W + 2 * E,) * 2, Image.BICUBIC), float)[E:-E, E:-E]
    a = (np.clip(a, 0, 255) / 255) ** 2.2 + 1e-4; lg = np.log(a @ lum + .003); broad = blur(lg, MAP_W * .05); detail = lg - broad
    drawn = np.clip(flat.TINTS[relief](), 1e-4, 1); dl = np.log(drawn @ lum); dl = dl - blur(dl, MAP_W * .05)
    extra = detail - dl * max(0, (detail * dl).mean() / (dl ** 2).mean())          # not the drawing twice over
    new = drawn * np.exp(keep * np.where(extra > 0, .2 * np.tanh(extra / .2), 1.1 * np.tanh(extra / 1.1)))[..., None]
    glint = np.exp(-np.maximum(detail - .4, 0))[..., None]; old = a * glint * np.exp(-(1 - keep) * detail)[..., None] * np.exp(-.9 * (broad - broad.mean()))[..., None]; old = old * ((new @ lum).mean() / (old @ lum).mean())
    c = old * (1 - where) + new * where
    for place, glaze in flat.MARKS.get(relief, lambda: [])():
        c = c * (1 - np.clip(place, 0, 1)[..., None] * (1 - np.array(glaze)))
    c = c * np.exp(-.5 * (lambda b: b - b.mean())(blur(np.log(c @ lum + 1e-4), MAP_W * .09)))[..., None]     # a dark corner would be seen coming back every 2.4 m
    mean = ALBEDO[name]
    for _ in range(3):
        c = c * (mean / (c @ lum).mean()); l3 = c @ lum; knee = mean * 2.2
        c = c * (np.where(l3 > knee, knee + (1 - np.exp(-(l3 - knee) / knee)) * knee * .5, l3) / np.maximum(l3, 1e-5))[..., None]
    h = relief(); mid = np.tanh((blur(lg, 2) - blur(lg, 16)) * 1.2); fine = np.tanh((blur(lg, .8) - blur(lg, 4)) * 1.2)
    z = blur(h, .9) * deep + mid * own + fine * own * .22
    gy, gx = flat.slopes(z); gx, gy = gx * MAP_W / CELL, gy * MAP_W / CELL
    if relief in flat.STILL:
        calm = 1 - .88 * flat.STILL[relief](); gx, gy = gx * calm, gy * calm
    k = np.hypot(gx, gy); f = np.where(k > 0, 1.7 * np.tanh(k / 1.7) / np.maximum(k, 1e-6), 1); nx, ny = -gx * f, gy * f; nz = 1 / np.sqrt(nx ** 2 + ny ** 2 + 1)
    rough = flat.ROUGH[relief]() - .03 * fine
    m = np.stack([nx * nz * .5 + .5, ny * nz * .5 + .5, np.clip(rough, .1, 1)], -1)
    return Image.fromarray((np.clip(c, 0, 1) ** (1 / 2.2) * 255).round().astype(np.uint8)), Image.fromarray((m * 255).round().astype(np.uint8))


def lap(a: np.ndarray, n: int) -> np.ndarray:
    """Fade the last columns (the overhang) over the first, so the picture repeats after n columns."""
    m = a.shape[1] - n
    k = np.linspace(0, 1, m)[None, :, None]; k = k * k * (3 - 2 * k)
    out = a[:, :n].copy()
    out[:, :m] = a[:, n:] * (1 - k) + a[:, :m] * k
    return out


def cut(img: Image.Image, cam, kind: str) -> Image.Image:
    if kind == "skin":
        return img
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
    return laid(THEMES[t][s][1](), kind)


def laid(rel: np.ndarray, kind: str) -> np.ndarray:
    n = MAP_W // CELLS; down, across = (k // flat.N for k in rel.shape)
    im = np.asarray(Image.fromarray((rel * 65535).astype(np.int32)).convert("F").resize((n * across, n * down if kind != "wall" else MAP_W // 2), Image.LANCZOS)) / 65535
    over = CELLS * CELL * (1 + LAP)
    im = np.roll(im, round(over / 2 / CELL * n), axis=1)
    if kind != "wall":
        im = np.roll(im, round((over + .15) / CELL * n), axis=0)
    return np.tile(im, (1 if kind == "wall" else CELLS // down, CELLS // across))


def fit(a: np.ndarray, like: np.ndarray) -> np.ndarray:
    """A picture at the normal map's size brought to `like`'s."""
    n = a.shape[1] // like.shape[1]
    return a if n == 1 else a.reshape(a.shape[0] // n, n, a.shape[1] // n, n).mean((1, 3))


def replan(even: np.ndarray, grain: np.ndarray, detail: np.ndarray, plan: dict, kind: str) -> tuple[np.ndarray, np.ndarray]:
    """The drawing under the painting's own light and dark (flat.PLANS), at the normal map's size, so that what is drawn in
    the colour lies exactly where the relief has it. Also the grain the stains follow: none of it where the painting went."""
    flat_ = kind != "wall"; up = lambda a: np.asarray(Image.fromarray(a.astype(np.float32)).resize((MAP_W, MAP_W if flat_ else MAP_W // 2), Image.BICUBIC), float)
    drawn = np.stack([laid(np.clip(plan["colour"][..., c], 0, 1), kind) for c in range(3)], -1) + 1e-4; lum = np.array([.2126, .7152, .0722])
    own = fit(np.log(drawn @ lum), even); own = own - own.mean()
    if plan["blur"]:
        detail, own = soft(detail, plan["blur"], flat_), soft(own, plan["blur"], flat_)
    detail = detail - detail.mean(); detail = detail - own * max(0, (detail * own).mean() / (own ** 2).mean())     # not the drawing twice over
    keep, where = (laid(np.broadcast_to(np.asarray(plan[k], float), plan["colour"].shape[:2]), kind) for k in ("keep", "where"))
    new = drawn * np.exp(keep * np.tanh(up(detail) / 1.2) * 1.2)[..., None]; old = np.stack([np.maximum(up(even[..., c]), 0) for c in range(3)], -1)
    old = old * ((new @ lum).mean() / (old @ lum).mean())
    return old * (1 - where[..., None]) + new * where[..., None], 1 + (up(grain) - 1) * laid(plan["grain"], kind)


def surface_maps(img: Image.Image, name: str) -> tuple[Image.Image, Image.Image]:
    """A painted cut as a surface for real lights: its colour with the painted light evened out, and one map holding
    the normal's x and y (red, green; up is +y) and the roughness (blue).

    The large shapes come from the relief the picture was painted over, the cracks and grain from the picture itself."""
    kind = THEMES[name.split("-")[0]][name.split("-")[1]][0]; flat_ = kind != "wall"
    if kind == "skin":
        return skin_maps(img, name)
    a = (np.asarray(img, float) / 255) ** 2.2
    lum = a @ [.2126, .7152, .0722] + .002
    lg = np.log(lum)
    broad = soft(lg, OUT_W * .07, flat_)
    even = a * np.exp(-.9 * (broad - broad.mean()))[..., None]
    l2 = even @ [.2126, .7152, .0722]
    even = l2[..., None] + (even - l2[..., None]) * SATURATION          # the lamps bring the colour
    relief = THEMES[name.split("-")[0]][name.split("-")[1]][1]; drawn = flat.TINTS.get(relief)
    plan = flat.PLANS[relief]() if relief in flat.PLANS else None
    if drawn:
        tint = drawn(); tint = np.stack([laid(np.clip(tint[..., c], 0, 1), kind) for c in range(3)], -1)
        tint = tint.reshape(tint.shape[0] // 2, 2, OUT_W, 2, 3).mean((1, 3)) + 1e-4; l2 = np.maximum(even @ [.2126, .7152, .0722], 1e-5)
        k = HOLD.get(name, HOLD[name.split("-")[0]]); hue = even / l2[..., None] * (1 - k) + tint / (tint @ [.2126, .7152, .0722])[..., None] * k
        even = hue * l2[..., None]
        grain = np.clip(1 - 1.2 * (lg - soft(lg, 5, flat_)), .5, 1.5)                 # a stain sits in the cracks, not over them
        if plan:
            even, grain = replan(even, grain, lg - broad, plan, kind)
        for place, glaze in flat.MARKS[relief]():
            k = np.clip(fit(laid(np.clip(place, 0, 1), kind), even) * grain, 0, 1)
            even *= 1 - k[..., None] * (1 - np.array(glaze))
    even *= np.array(CAST[name.split("-")[0]]); mean = ALBEDO.get(name, ALBEDO[name.split("-")[0]]); even *= mean / even.mean()
    knee = mean * (.9 if name == "keep-ceiling" else 1.3 if name in LOOSE else plan.get("knee", 2.0) if plan else 2.0)                                                 # painted highlights are light, not paint
    l3 = even @ [.2126, .7152, .0722]
    even *= (np.where(l3 > knee, knee + (1 - np.exp(-(l3 - knee) / knee)) * knee * .5, l3) / np.maximum(l3, 1e-5))[..., None]
    colour = Image.fromarray((np.clip(even, 0, 1) ** (1 / 2.2) * 255).round().astype(np.uint8))

    fine = lg - soft(lg, 9, flat_)
    size = (MAP_W, MAP_W if flat_ else MAP_W // 2)
    fine = np.asarray(Image.fromarray(np.tanh(fine * .9).astype(np.float32)).resize(size, Image.BICUBIC), float)
    rel = relief_cut(name, kind)
    if plan:
        fine = fine * laid(plan["grain"], kind)
    h = soft(rel, 1.2, flat_) * RELIEF_DEPTH * (.3 if name in LOOSE else 1) + soft(fine, 1.0, flat_) * GRAIN_DEPTH
    if name in LOOSE:
        mid = np.tanh((soft(lg, 2.5, flat_) - soft(lg, 26, flat_)) * 1.1).astype(np.float32)
        h = h + np.asarray(Image.fromarray(mid).resize(size, Image.BICUBIC), float) * LOOSE_DEPTH
    if plan and "swell" in plan:
        h = h + soft(laid(plan["swell"], kind), 3, flat_)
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
    rough -= {"hive": .16, "keep": .04, "base": .08, "ward": .12, "womb": .24, "hold": .12}[name.split("-")[0]] + (.06 if kind == "floor" else 0)
    if plan:
        rough += laid(plan["rough"], kind)
    m = np.stack([nx * z * .5 + .5, ny * z * .5 + .5, np.clip(rough, .18, 1)], -1)
    return colour, Image.fromarray((m * 255).round().astype(np.uint8))


def save_maps(maps: Image.Image, to: Path, most: int | None) -> None:
    """Lossless; over `most` bytes the values are rounded a little coarser, then the map is made smaller."""
    for size, step in ((1, 1), (1, 2), (1, 3), (.75, 2), (.75, 3), (.625, 3)):
        m = maps if size == 1 else maps.resize((round(maps.width * size), round(maps.height * size)), Image.LANCZOS)
        if step > 1:
            m = Image.fromarray(np.clip(np.round((np.asarray(m, float) - 128) / step) * step + 128, 0, 255).astype(np.uint8))
        m.save(to, quality=90, lossless=True, method=6)
        if not most or to.stat().st_size <= most:
            return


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
    ap.add_argument("--publish", action="store_true", help="write the picked pictures of the named surfaces to public/assets/lab/painted (no model)")
    ap.add_argument("--to", default="public/assets/lab/painted", help="where --publish writes")
    a = ap.parse_args()
    if a.publish and not a.what:
        ap.error("--publish needs the themes or surfaces to write: the ones already in the game are not to be redone by the way")
    if a.publish:
        to = Path(a.to); to.mkdir(parents=True, exist_ok=True)
        for t, th in THEMES.items():
            for s in (s for s, v in th.items() if isinstance(v, tuple) and len(v) == 5 and (t in a.what or f"{t}/{s}" in a.what)):
                src = Path(a.out) / f"{t}-{s}.{PICKS.get(f'{t}-{s}', 1)}.png"
                if src.exists():
                    colour, maps = surface_maps(Image.open(src).convert("RGB"), f"{t}-{s}")
                    colour.save(to / f"{t}-{s}.webp", quality=92, method=6)
                    save_maps(maps, to / f"{t}-{s}.n.webp", 880_000 if "film" in th else None)
                else:
                    print("missing", src)
        return
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    jobs = [(t, s) for t, th in THEMES.items() for s, v in th.items() if isinstance(v, tuple) and len(v) == 5
            and (not a.what or t in a.what or f"{t}/{s}" in a.what)]
    jobs.sort(key=lambda j: THEMES[j[0]][j[1]][0] == "skin")       # last: flat.wrap changes the model for good
    if not a.rough:
        torch, pipe = load(); pipe.set_progress_bar_config(disable=True)
    for t, s in jobs:
        rgb, dep, cam, kind = draw(THEMES[t], s)
        name = f"{t}-{s}"
        if a.rough:
            rgb.save(out / f"{name}.rough.png"); dep.save(out / f"{name}.depth.png"); cut(rgb, cam, kind).save(out / f"{name}.roughcut.png"); continue
        prompt = f"{THEMES[t][s][4]}, {THEMES[t]['room']}, {THEMES[t].get('film', FILM)}"
        if kind == "skin":
            flat.wrap(torch, pipe, True)
        for seed in a.seeds:
            pad = 64 if kind == "skin" else 0                       # the encoder's halving steps pad on one side only: give it the neighbours
            src = np.pad(np.asarray(rgb, np.float32), ((pad, pad), (pad, pad), (0, 0)), "wrap")
            src = torch.from_numpy(src / 127.5 - 1).permute(2, 0, 1)[None].to("mps")
            src = (pipe.vae.encode(src).latent_dist.mean * pipe.vae.config.scaling_factor).to(torch.float16)
            src = src[:, :, pad // 8:src.shape[2] - pad // 8, pad // 8:src.shape[3] - pad // 8]
            lat = pipe(prompt, image=src, control_image=dep, negative_prompt=THEMES[t].get("neg", NEG), strength=a.strength, guidance_scale=7.0,
                       controlnet_conditioning_scale=a.control, num_inference_steps=a.steps,
                       generator=torch.Generator("cpu").manual_seed(seed), output_type="latent").images
            px = pipe.vae.decode(lat.to(torch.float32) / pipe.vae.config.scaling_factor).sample[0]
            img = Image.fromarray(((px.clamp(-1, 1) + 1) * 127.5).round().byte().cpu().permute(1, 2, 0).numpy())
            img.save(out / f"{name}.{seed}.view.png"); cut(img, cam, kind).save(out / f"{name}.{seed}.png")
            print(name, seed, flush=True)


if __name__ == "__main__":
    main()
