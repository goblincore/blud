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
import functools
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


# The reliefs of the ward and the womb may be wider than one cell, so that a stain or a vein does not come back every 2.4 m:
# @span(down, across) gives the cells, _field() their places (still one unit to a cell) and everything wraps at the far edge.
SPAN = (1, 1)


def span(down, across):
    def deco(fn):
        @functools.lru_cache(None)
        def run():
            global SPAN
            was, SPAN = SPAN, (down, across)
            try:
                return fn()
            finally:
                SPAN = was
        return run
    return deco


def _field():
    y, x = np.mgrid[0:N * SPAN[0], 0:N * SPAN[1]] / N
    return x, y


def _slab(h, x0, y0, x1, y1, v, bevel=6):
    """A raised box at the same place in every cell."""
    a = np.zeros((N, N), np.uint8); a[int(y0 * N):int(y1 * N), int(x0 * N):int(x1 * N)] = 255
    k = np.tile(np.asarray(Image.fromarray(a).filter(ImageFilter.GaussianBlur(bevel / 2)), float) / 255, SPAN)
    return h * (1 - k) + v * k


def _noise(seed, lo, hi):
    """Soft noise that wraps: detail between lo and hi waves a cell, unit spread."""
    r = np.random.default_rng(seed); ny, nx = N * SPAN[0], N * SPAN[1]
    f = np.hypot(np.fft.fftfreq(nx)[None] * N, np.fft.fftfreq(ny)[:, None] * N)
    a = np.fft.ifft2(np.fft.fft2(r.standard_normal((ny, nx))) * np.exp(-(f / hi) ** 2) * (1 - np.exp(-(f / lo) ** 2))).real
    return a / a.std()


def _ring(h, cx, cy, r0, r1, v, inner=None, aspect=1.0):
    """A disc rim at a cell place; aspect is the height of the picture over its width on the real wall."""
    x, y = _field()
    d = np.hypot(x % 1 - cx, (y - cy) * aspect)
    e = .006
    if inner is not None:
        k = np.clip((r0 - d) / e, 0, 1); h = h * (1 - k) + inner * k
    k = np.clip((d - r0) / e, 0, 1) * np.clip((r1 - d) / e, 0, 1)
    return h * (1 - k) + v * k


def _wrapped(d, across):
    return (d + across / 2) % across - across / 2


@span(1, 2)
def _tiles():
    """The ward's tile band, one layout for the colour and the relief alike: glazed 15 by 7.5 cm tile in running bond, from the
    dado rail (1.5 m) to the skirting. Where each pixel is in its tile, the tile's own random numbers, grout, and what is broken."""
    x, y = _field(); n, rows, top, foot = 16, 18, .42, .93
    v = (y - top) / (foot - top) * rows; j = np.clip(np.floor(v), 0, rows - 1).astype(int); u = x * n + .5 * (j % 2)
    i = np.floor(u).astype(int) % (n * SPAN[1]); fu, fv = u % 1, np.clip(v - j, 0, 1)
    edge = np.minimum(np.minimum(fu, 1 - fu) * CELL_M / n, np.minimum(fv, 1 - fv) * (foot - top) * WALL_M / rows)     # metres to the tile's edge
    edge = edge + .0007 * _noise(37, 20, 60)                                                                       # old glaze: nibbled edges
    r = np.random.default_rng(31); t = r.random((6, rows, n * SPAN[1]))[:, j, i]
    near = _noise(30, .8, 2.5)[np.clip(((j + .5) / rows * (foot - top) + top) * N, 0, N - 1).astype(int), (((i + .5 - .5 * (j % 2)) / n * N) % (N * SPAN[1])).astype(int)]
    gone = ((near + 1.1 * (t[0] - .5) > 1.95) | (t[0] < .006)) & (y > top)
    bend = .10 * np.sin(fu * 9 + t[1] * 6) + .05 * np.sin(fu * 23 + t[2] * 6)
    crack = np.where(((t[3] < .07) | (near > 1.15) & (t[3] < .5)) & ~gone, np.exp(-((fv - .5 - (t[4] - .5) * 1.6 * (fu - .5) - bend) / .05) ** 2), 0)
    return dict(x=x, y=y, j=j, fu=fu, fv=fv, t=t, near=near, gone=gone, crack=crack, grout=np.clip((.0046 - edge) / .0032, 0, 1), band=(y > top) & (y < foot), edge=edge)


# The ward (a cell is 2.4 m wide and 2.6 m tall).
@span(1, 2)
def ward_tile():
    """Glazed tile to the shoulder (1.5 m), a rounded dado rail, plaster above, a skirting."""
    k = _tiles(); t = k["t"]
    tile = .58 + .05 * t[5] + .07 * ((t[1] - .5) * (k["fu"] - .5) + .6 * (t[2] - .5) * (k["fv"] - .5)) - .07 * k["crack"]      # no two lie quite flat
    tile = np.where(k["gone"], .36 + .02 * np.sin(k["fv"] * 40), tile * (1 - k["grout"]) + .49 * k["grout"])
    h = np.where(k["y"] > .42, tile, .46 + .012 * _noise(32, 2, 8))
    h = _slab(h, 0, .42 - .035, 1, .42 + .012, .85, 6)
    return np.clip(_slab(h, 0, .93, 1, 1, .78, 6), 0, 1)


@span(1, 2)
def _fallen():
    """Where the plaster has come down: two big falls off the ceiling, one at the foot, a few chips. The coat that is gone (paint,
    then plaster down to the old tile bed a hand further in), and the bed's own tiles: most fell with it, a few hold."""
    x, y = _field(); k = np.full(x.shape, -9.0)
    for cx, cy, rx, ry in ((.34, .10, .40, .30), (1.47, .02, .30, .46), (1.02, .95, .44, .24), (1.86, .90, .16, .12)):
        k = np.maximum(k, 1 - np.hypot(_wrapped(x - cx, SPAN[1]) / rx, (y - cy) / ry))
    r = np.random.default_rng(45)
    for _ in range(9):
        q = r.uniform(.012, .035); k = np.maximum(k, (1 - np.hypot(_wrapped(x - r.random() * 2, SPAN[1]) / q, (y - r.uniform(.1, .9)) / q)) * .22)
    k = k + .17 * _noise(41, 1.5, 6) + .05 * _noise(42, 9, 30) + .016 * _noise(48, 30, 90)
    paint, bare = np.clip((k - .07) / .012, 0, 1), np.clip((k - .15) / .02, 0, 1)
    n = 16; i, j = np.floor(x * n).astype(int), np.floor(y * n * WALL_M / CELL_M).astype(int); t = np.random.default_rng(49).random((2, 40, n * SPAN[1]))[:, j, i]
    fx, fy = np.abs(x * n % 1 - .5) * 2, np.abs(y * n * WALL_M / CELL_M % 1 - .5) * 2
    grout = np.clip((np.maximum(fx, fy) + .02 * _noise(40, 20, 60) - .86) / .06, 0, 1)
    held = (t[0] < .2) & (_noise(50, 1, 3) > -.6)
    return dict(x=x, y=y, k=k, paint=paint, bare=bare, grout=grout, held=held, t=t)


@span(1, 2)
def ward_plaster():
    """Plaster that has let go, with the tile bed showing where it is gone."""
    f = _fallen(); bed = np.where(f["held"], .47 - .13 * f["grout"], .33 + .05 * f["grout"] + .012 * _noise(51, 12, 50))
    h = .64 + .025 * _noise(43, 2, 6) - .05 * f["paint"]
    h = h * (1 - f["bare"]) + bed * f["bare"] + .07 * np.exp(-((f["k"] - .05) / .018) ** 2)                  # the lip that curls off
    h = _slab(h, 0, 0, 1, .05, .8, 6)
    return np.clip(_slab(h, 0, .92, 1, 1, .85, 6), 0, 1)


@span(1, 2)
def ward_cabinet():
    """Glass-fronted cupboards over a counter edge over small drawers with cup pulls."""
    h = np.full(_field()[0].shape, .5)
    for x0 in (.02, .51):
        h = _slab(h, x0, .06, x0 + .47, .50, .66)
        h = _slab(h, x0 + .035, .095, x0 + .435, .465, .22)
        for sy in (.21, .33):
            h = _slab(h, x0 + .035, sy, x0 + .435, sy + .014, .42, 3)
        r = np.random.default_rng(int(x0 * 100) + 51)
        for sy in (.21, .33, .465):                                        # bottles on the shelves
            px = x0 + .05
            while px < x0 + .39:
                w, t = r.uniform(.022, .045), r.uniform(.045, .09)
                if r.random() < .7:
                    h = _slab(h, px, sy - t, px + w, sy, .38, 4)
                px += w + r.uniform(.008, .03)
    h = _slab(h, 0, .525, 1, .565, .95, 5)
    for i in range(4):
        for j in range(3):
            x0, y0 = i / 4 + .012, .585 + j * .115
            h = _slab(h, x0, y0, x0 + .226, y0 + .102, .68, 5)
            h = _slab(h, x0 + .075, y0 + .038, x0 + .151, y0 + .062, .95, 5)
    h = _slab(h, 0, 0, 1, .045, .85)
    return _slab(h, 0, .94, 1, 1, .4)


@span(1, 2)
def ward_curtain():
    """Heavy cloth from a rail: folds gathered tight at the rings and wandering on the way down."""
    x, y = _field(); r = np.random.default_rng(61); h = np.zeros(x.shape)
    for k, a in ((5, .8), (9, 1.0), (14, .55)):
        sway = .02 * np.sin(2 * np.pi * (x + r.random())) * y + .012 * np.sin(2 * np.pi * (2 * x + .6 * y + r.random())) * y
        h += a * np.cos(2 * np.pi * (k * (x + sway + .012 * _noise(65 + k, .7, 1.6)[:1]) + r.random())) * (1 if k != 5 else .4 + .6 * y)
    h = (h - h.min()) / (h.max() - h.min())
    h = .22 + .6 * h
    h = _slab(h, 0, 0, 1, .03, .3); h = _slab(h, 0, .03, 1, .055, .95, 4)     # the rail
    return np.where(y > .965, h * np.clip((1 - y) / .035, .35, 1), h)        # the hem clears the floor


@span(1, 2)
def ward_door():
    """Two swing doors: a round porthole in each, a push plate, a kick plate."""
    h = np.full(_field()[0].shape, .30)
    for x0, s in ((.02, 1), (.505, -1)):
        h = _slab(h, x0, .03, x0 + .475, .985, .6, 5)
        h = _slab(h, x0 + .03, .80, x0 + .445, .965, .70, 4)
        mid = x0 + .2375; h = _ring(h, mid, .30, .105, .145, .92, .2, CEIL_RATIO)
        px = x0 + (.38 if s > 0 else .02)
        h = _slab(h, px, .47, px + .075, .62, .74, 4)
    return h


CEIL_RATIO = 2.6 / 2.4


@span(2, 2)
def _hexes():
    """The floor's layout, one for the colour and the relief: hexagon tile 8 cm across. Each pixel's tile: its centre, its own
    random numbers, how near the joint is, and the drain."""
    x, y = _field(); nx, ny = 30, 36                                        # near enough regular, and it wraps
    u, v = x * nx, y * ny; best = np.full((2, *x.shape), 9.0); ci = np.zeros(x.shape); cj = np.zeros(x.shape)
    for j0 in (-1, 0, 1, 2):
        j = np.floor(v) + j0
        for i0 in (-1, 0, 1, 2):
            i = np.floor(u) + i0; d = np.hypot(u - i - .5 * (j % 2), (v - j) * .8660 * .962)
            near = d < best[0]; ci = np.where(near, i, ci); cj = np.where(near, j, cj)
            best[1] = np.where(near, best[0], np.minimum(best[1], d)); best[0] = np.where(near, d, best[0])
    i, j = ci.astype(int) % (nx * SPAN[1]), cj.astype(int) % (ny * SPAN[0])
    t = np.random.default_rng(71).random((6, ny * SPAN[0], nx * SPAN[1]))[:, j, i]
    d = np.hypot(x - .5, y - .5); slots = np.abs(((x - .5) * 46) % 1 - .5) * 2
    du, dv = u - ci - .5 * (cj % 2), v - cj
    split = t[4] < .05
    return dict(x=x, y=y, d=d, t=t, i=i, j=j, du=du, dv=dv, grout=np.clip((.17 - (best[1] - best[0])) / .07, 0, 1),
                gone=(t[0] < .006) & (d > .1), plate=np.clip((.075 - d) / .006, 0, 1), slot=(d < .06) & (slots < .45),
                crack=np.where(split, np.exp(-((du * np.cos(t[5] * 6.28) + dv * np.sin(t[5] * 6.28) + .06 * np.sin(du * 11)) / .035) ** 2), 0))


@span(2, 2)
def ward_hex():
    """Small hexagon tile, sunk a little round a drain."""
    k = _hexes(); t = k["t"]
    h = .55 + .045 * t[1] + .10 * ((t[2] - .5) * k["du"] + (t[3] - .5) * k["dv"]) - .07 * k["crack"]
    h = np.where(k["gone"], .40, h) * (1 - k["grout"]) + .42 * k["grout"]
    h = h * (1 - .25 * np.exp(-(k["d"] / .2) ** 2))
    return np.clip(h * (1 - k["plate"]) + k["plate"] * np.where(k["slot"], .08, .7), 0, 1)


@span(2, 2)
def _tray():
    """The dead light fittings: where the tray, its tubes (one fitting has lost one) and their blackened ends are."""
    x, y = _field(); on = (x < 1) == (y < 1); fx, fy = x % 1, y % 1
    tray = on & (fx > .535) & (fx < .965) & (fy > .165) & (fy < .335); tube = np.zeros(x.shape); end = np.zeros(x.shape)
    for k, cy in enumerate((.208, .292)):
        d = (fy - cy) / .019; here = on & (fx > .562) & (fx < .938) & (np.abs(d) < 1) & ((k == 0) | (x < 1))
        tube = np.where(here, np.sqrt(np.clip(1 - d ** 2, 0, 1)), tube)
        end = np.maximum(end, here * np.clip(1.25 - np.minimum(fx - .562, .938 - fx) / .05, 0, 1))
    cap = on & (np.minimum(np.abs(fx - .553), np.abs(fx - .947)) < .011) & ((np.abs(fy - .208) < .026) | (np.abs(fy - .292) < .026))
    return tray, tube, end, cap


@span(2, 2)
def ward_panels():
    """Ceiling boards on a batten grid, one sagged, dead tubes in their trays."""
    x, y = _field(); h = np.full(x.shape, .55)
    for i in range(2):
        for j in range(2):
            h = _slab(h, i / 2 + .012, j / 2 + .012, i / 2 + .488, j / 2 + .488, .42, 5)
    h += .1 * np.exp(-(((x % 1 - .25) / .13) ** 2 + ((y % 1 - .75) / .13) ** 2))
    tray, tube, _, cap = _tray()
    lip = _slab(np.zeros(x.shape), .525, .155, .975, .345, 1, 4) * ((x < 1) == (y < 1))
    h = h * (1 - lip) + .70 * lip
    h = np.where(tray, .48, h); h = np.where(tube > 0, .52 + .24 * tube, h)
    return np.where(cap, .78, h)


# The womb.
def _branches(seed, count, depth=4, y_roots=True, thin=1.0):
    """Veins: lines that fork and thin out (below 1, `thin` tapers every branch further, to a hair), drawn wrapping both ways.
    1 on a vein's spine, 0 away from it."""
    from PIL import ImageDraw
    r = np.random.default_rng(seed); S = 2; hh, ww = N * S * SPAN[0], N * S * SPAN[1]; count *= SPAN[1] if y_roots else SPAN[0] * SPAN[1]
    m = Image.new("L", (ww, hh), 0); d = ImageDraw.Draw(m)

    def line(a, b, w, v):
        for ox in (-ww, 0, ww):
            for oy in (-hh, 0, hh):
                d.line([a[0] + ox, a[1] + oy, b[0] + ox, b[1] + oy], fill=v, width=max(1, round(w)))
                q = w / 2; d.ellipse([b[0] + ox - q, b[1] + oy - q, b[0] + ox + q, b[1] + oy + q], fill=v)

    def grow(p, ang, w, left):
        step = 9 * S; n = int(r.integers(7, 15))
        for _ in range(n):
            ang += r.normal(0, .22)
            q = (p[0] + np.cos(ang) * step, p[1] + np.sin(ang) * step)
            line(p, q, w, int(110 + 145 * min(1, w / (9 * S)))); p = q; w *= .975 * thin
            p = (p[0] % ww, p[1] % hh)
        if left and w > 1.5:
            s = r.uniform(.35, .75); grow(p, ang - s, w * .72, left - 1); grow(p, ang + s * r.uniform(.6, 1.2), w * .62, left - 1)

    for i in range(count):
        p = ((i + r.random()) / count * ww, (0 if y_roots and i % 2 == 0 else hh - 1 if y_roots else r.random() * hh))
        ang = (np.pi / 2 if i % 2 == 0 else -np.pi / 2) + r.normal(0, .25) if y_roots else r.random() * 6.28
        grow(p, ang, r.uniform(7, 11) * S, depth)
    return np.asarray(m.resize((ww // S, hh // S), Image.LANCZOS).filter(ImageFilter.GaussianBlur(1.6)), float) / 255


@span(1, 2)
def _skin_veins():
    return _branches(83, 4, 5, thin=.975)


@span(1, 2)
def _bulges():
    """Three places where something behind the skin pushes it out, and the blurred dark of what that is: coiled, ringed,
    many-legged things and a clutch of eggs. Shapes of vermin; never a body like ours."""
    from PIL import ImageDraw
    x, y = _field(); out = np.zeros(x.shape); m = Image.new("L", (N * SPAN[1], N), 0); d = ImageDraw.Draw(m)

    def dot(px, py, q, v):
        d.ellipse([px * N - q * N, py * N - q * N, px * N + q * N, py * N + q * N], fill=v)

    def coil(cx, cy, size, turn, way, seed):
        r = np.random.default_rng(seed); wob = r.uniform(-.12, .12, 6)
        for k in range(360):
            s = k / 359; a = turn + way * s * 8.2; rad = size * ((.74 - .62 * s ** .9) * (1 + np.interp(s * 5, range(6), wob)))
            w = size * (.05 + .17 * np.sin(np.pi * min(1, s * .9 + .1)) ** .8 * (1 - .5 * s)) * .82 * (1 + .16 * np.sin(k * .52))      # ringed, like a grub
            px, py = cx + np.cos(a) * rad * 1.12, cy + np.sin(a) * rad * .9; dot(px, py, w, int(240 - 60 * s))
            if k % 15 == 0 and s < .72:                                      # long thin legs, trailing
                b, qx, qy = a + way * r.uniform(-.2, .5), px, py; long = size * r.uniform(.5, .95)
                for q in range(24):
                    b -= way * .03 * (1 + 3 * (q > 11)); qx += np.cos(b) * long / 24; qy += np.sin(b) * long / 24; dot(qx, qy, .0115 - .0003 * q, 235)

    coil(.46, .55, .27, 1.1, 1, 5); coil(1.62, .46, .215, 3.9, -1, 8)
    r = np.random.default_rng(12); laid_eggs = []                             # a clutch, something small curled in each
    while len(laid_eggs) < 11:
        q = r.uniform(.026, .046); a, far = r.random() * 6.28, .125 * r.random() ** .5; px, py = 1.09 + np.cos(a) * far, .66 + np.sin(a) * far * 1.1
        if all(np.hypot(px - ex, py - ey) > .92 * (q + eq) for ex, ey, eq in laid_eggs):
            laid_eggs.append((px, py, q)); dot(px, py, q, 120); dot(px - q * .08, py - q * .08, q * .84, 45); t = r.random() * 6.28
            for n in range(40):
                f = n / 39; dot(px + np.cos(t + 4.2 * f) * q * .46, py + np.sin(t + 4.2 * f) * q * .46, q * (.24 - .17 * f), 225)
    for bx, by, rx, ry in ((.46, .56, .36, .37), (1.62, .46, .29, .31), (1.09, .66, .19, .21)):
        q = np.hypot(_wrapped(x - bx, SPAN[1]) / rx, (y - by) / ry) + .05 * _noise(89, 1, 3)
        out = np.maximum(out, np.clip(1 - q ** 2, 0, 1) ** 1.25 * (rx / .36) ** .5)
    a = np.asarray(m.filter(ImageFilter.GaussianBlur(5)), float) / 255 * .8 + np.asarray(m.filter(ImageFilter.GaussianBlur(13)), float) / 255 * .35
    return out, np.clip(a, 0, 1)


@span(1, 2)
def _pull():
    """Skin pulled tight between the places it is pinned: long soft ridges, steepest where they meet, none where it bulges."""
    x, y = _field(); wx, wy = .10 * _noise(86, .8, 2.5), .10 * _noise(87, .8, 2.5); pull = np.zeros(x.shape)
    for k, a in ((1, .5), (2, 1.2), (2, -1.0), (3, .35), (4, -.5)):
        t = k * (x + wx) + a * (y + wy) + .17 * k * k
        pull = np.maximum(pull, (1 - np.abs(t % 1 - .5) * 2) ** 5 * (.55 + .45 * np.tanh(_noise(88 + k, .8, 2))))
    return pull * (1 - .85 * np.clip(_bulges()[0] * 2, 0, 1))


@span(1, 2)
def womb_wall():
    """A membrane stretched over something: big swells with a shape in them, taut folds running off, veins standing proud."""
    bulge, _ = _bulges()
    return np.clip(.24 + .10 * np.tanh(_noise(81, .7, 1.8) * .9) + .42 * bulge + .30 * _pull() + .15 * _skin_veins() ** 1.5, 0, 1)


@span(1, 2)
def _cords():
    """Cords as they are: a rope of grey jelly with one fat dark vein and a thin artery wound round inside it, swollen in places,
    some running together, a few thin ones crossing over. Drawn from the back forward.
    The relief, where a cord is, where its vein and artery are, how near its edge, the shade a cord throws, and how dark a cord it is,
    and its roundness in metres."""
    x, y = _field(); r = np.random.default_rng(91); across = SPAN[1]; ys = y[:, :1]
    h = .16 + .07 * np.cos(2 * np.pi * (5 * x + .5 * np.sin(2 * np.pi * (.8 * y + .2)))) + .03 * _noise(92, 3, 9)
    cord, vein, art, rim, shade = (np.zeros(x.shape) for _ in range(5)); rope = []
    for i in range(9):                                                      # the hanging ones, thick and thin by turns
        rope.append([(i + r.uniform(.2, .8)) / 9 * across, (.036, .019, .030, .013, .024)[i % 5] * r.uniform(.9, 1.1), (.022, .06, .035, .05)[i % 4] * r.uniform(.8, 1.3), r.uniform(.5, 1.0), r.uniform(.04, .16), 0])
    rope.append([rope[2][0] + .10, .022, .03, .8, .10, -.085]); rope.append([rope[5][0] - .12, .019, .03, .7, .12, .10])    # two that join a neighbour at the top
    for cx, lean, w in ((.35, .55, .014), (1.25, -.70, .018), (1.75, .42, .010), (.95, -.3, .009)):                          # and thin ones thrown across
        rope.append([cx, w, .05, .9, .26, lean])
    rope.sort(key=lambda q: q[4])
    fade = _noise(99, 2, 8); round_ = np.zeros(x.shape); tone = np.zeros(x.shape); hue = (.15, .8, .35, .0, .95, .45, .1, .6)
    for rope_no, (cx, w, amp, bend, front, lean) in enumerate(rope):
        p = r.random() * 6.28; cross = abs(lean) > .2
        mid = cx + amp * np.sin(2 * np.pi * ys * bend + p) + .012 * np.sin(2 * np.pi * ys * 3.1 * bend + 2 * p) + lean * ((ys - .5) if cross else np.clip(1 - ys / .55, 0, 1) ** 1.5)
        q = w * (1 + .13 * np.sin(2 * np.pi * ys * 2.3 + p))
        for _ in range(int(r.integers(2, 5))):                               # swollen knots
            q = q * (1 + r.uniform(.15, .30) * np.exp(-((ys - r.uniform(.1, .9)) / (1.3 * w)) ** 2))
        slope = np.gradient(mid[:, 0]) * N; d = _wrapped(x - mid, across) / np.sqrt(1 + slope[:, None] ** 2)
        turn = 2 * np.pi * np.cumsum(1 / (7.2 * q), 0) / N + p + .8 * np.sin(2 * np.pi * ys * 1.3 + 2 * p) + .4 * np.sin(2 * np.pi * ys * 3.7 + p)     # wound by nothing that counts
        q = q * (1 + .07 * np.cos(2 * turn + 1.5 * d / q)); e = np.clip(np.abs(d) / q, 0, 1.0001); inside = np.abs(d) < q
        body = np.sqrt(np.clip(1 - e ** 2, 0, 1))
        on = np.arcsin(np.clip(d / q, -1, 1)); wound = lambda off, wide: np.clip(1 - (((on - turn - off + np.pi) % (2 * np.pi) - np.pi) / wide) ** 2, 0, 1)
        v, a = wound(0, 1.15), wound(np.pi, .45)                             # bands round the cord, seen where they pass the front
        z = .22 + front + .07 + (body * .9 + .42 * np.sqrt(v) * body + .20 * np.sqrt(a) * body) * min(.40, 10 * w)
        fall = np.exp(-(np.clip(np.abs(_wrapped(x - mid - .010, across)) - q, 0, 9) / (.011 + .09 * front)) ** 2)      # the lamp is high: shade to one side
        shade = np.where(inside, 0, np.maximum(shade, .75 * fall))
        round_ = np.where(inside, (body + .30 * np.sqrt(v) * body + .14 * np.sqrt(a) * body) * q * CELL_M * .6, round_)      # metres: as round as it is wide
        h = np.where(inside, z, h); cord = np.where(inside, 1, cord); vein = np.where(inside, np.clip(1.7 * v, 0, 1) * np.clip(.9 + .25 * fade, .6, 1), vein); art = np.where(inside, a * np.clip(.6 - .5 * fade, 0, 1), art); tone = np.where(inside, hue[rope_no % len(hue)], tone); rim = np.where(inside, e, rim)
    for _ in range(3):                                                       # no stair along an edge
        h = (np.roll(h, 1, 1) + 2 * h + np.roll(h, -1, 1)) / 4; h[1:-1] = (h[:-2] + 2 * h[1:-1] + h[2:]) / 4
    return np.clip(h, 0, 1), cord, vein, art, rim, shade, tone, round_


def womb_cord():
    return _cords()[0]


def _warped(a, seed, reach):
    """A wrapping picture pulled about by soft noise, so that no edge in it is straight."""
    y, x = np.mgrid[0:N * SPAN[0], 0:N * SPAN[1]]; a = np.tile(a, (x.shape[0] // a.shape[0], x.shape[1] // a.shape[1]))
    return a[(y + reach * _noise(seed, 1.5, 5)).round().astype(int) % a.shape[0], (x + reach * _noise(seed + 1, 1.5, 5)).round().astype(int) % a.shape[1]]


@span(2, 2)
def womb_floor():
    """Lobes packed like the face of a placenta, vessels running between them, ridges over all."""
    lobe = _warped(_cells(101, 22), 104, 13) ** .5
    ridge = 1 - np.abs(np.tanh(_noise(102, 5, 13) * 1.3))
    return np.clip(.14 + .44 * lobe + .16 * ridge ** 2 * lobe + .22 * _branches(103, 5, y_roots=False), 0, 1)


@span(2, 2)
def _roof_veins():
    return _branches(113, 4, 5, y_roots=False, thin=.975)


@span(2, 2)
def womb_ceiling():
    """A vault of membrane: ribs crossing like a groin, skin sagging between them, veins."""
    return np.clip(.24 + .48 * _vault() + .05 * np.tanh(_noise(112, 2, 5)) + .12 * _roof_veins(), 0, 1)


def _sway(a, seed, reach):
    """A wrapping picture bent in long curves: no two of its cells keep the same shape."""
    y, x = np.mgrid[0:N * SPAN[0], 0:N * SPAN[1]]
    return a[(y + reach * _noise(seed, .4, 1.1)).round().astype(int) % a.shape[0], (x + reach * _noise(seed + 1, .4, 1.1)).round().astype(int) % a.shape[1]]


def _vault():
    """The ribs: round tendons crossing in a groin vault that has grown, not been built: bent, thick here and thin there."""
    x, y = _field(); a = np.abs(((x + y) % 1) - .5) * 2; b = np.abs(((x - y) % 1) - .5) * 2; fat = np.clip(.15 + .035 * _noise(117, .5, 2), .09, .21)
    a, b = np.exp(-((1 - a) / fat) ** 2), np.exp(-((1 - b) / (.75 * fat)) ** 2) * np.clip(.8 + .35 * _noise(118, .5, 1.5), .62, 1)
    return np.clip(_warped(_sway(np.maximum(a, b) + .35 * a * b, 119, 46), 114, 5), 0, 1.3) / 1.3


# The gut: the inside of a huge body. One tile is 2.4 m both ways, laid on a tunnel from three sides, so nothing here has an up or a
# down, and the folds are the tunnel's own. @span(2, 2): a cell of _noise is 1.2 m, a pixel 2.3 mm.
@functools.lru_cache(None)
def _creases(seed, waves, spread=.28, rounds=14):
    """Wrinkles as skin makes them: noise held to one width and pushed until it buckles. -1 in a crease .. 1 on a ridge."""
    r = np.random.default_rng(seed); ny, nx = N * SPAN[0], N * SPAN[1]
    f = np.hypot(np.fft.fftfreq(nx)[None] * N, np.fft.fftfreq(ny)[:, None] * N)
    band = np.exp(-(np.log(np.maximum(f, 1e-3) / waves) / spread) ** 2); u = r.standard_normal((ny, nx))
    for _ in range(rounds):
        u = np.fft.ifft2(np.fft.fft2(u) * band).real; u = np.tanh(1.6 * u / u.std())
    return u


@functools.lru_cache(None)
def _vessels(seed, roots, food, step=5.0, kill=9.0, power=2.6, run=0, clear=40):
    """Blood vessels grown toward the tissue that lacks them, wrapping both ways. Returns every stretch as x0, y0, x1, y1 and how many
    tips it feeds (to the 1/power), 1 for the thickest: what makes a trunk thick and its last twig a hair."""
    from scipy.spatial import cKDTree
    r = np.random.default_rng(seed); size = float(N * SPAN[0]); eat = r.random((food, 2)) * size
    pos, up, buds = [], [], []
    apart = lambda a, b: np.linalg.norm((np.asarray(a) - b + size / 2) % size - size / 2, axis=-1); begin = [r.random(2) * size]
    while len(begin) < roots:                      # spread out: an empty quarter of the tile would be seen coming back
        c = r.random((40, 2)) * size; begin.append(c[np.argmax(np.min([apart(c, b) for b in begin], 0))])
    for p in begin:                                # each begins as a vessel passing through, not as a star
        first = len(pos); pos.append(tuple(p)); up.append(-1); buds.append(True); way = r.random() * 6.28
        for turn in (0, np.pi):
            at, a, last = p, way + turn, first
            for k in range(int(run / step)):
                a += r.normal(0, .09); at = at + np.array((np.cos(a), np.sin(a))) * step
                if first and apart(np.array(pos[:first]), at).min() < clear:          # two that met would close a ring
                    break
                buds.append(r.random() < .075); pos.append(tuple(at)); up.append(last); last = len(pos) - 1
    for _ in range(400):
        if not len(eat):
            break
        at = np.array(pos) % size; can = np.flatnonzero(buds); near, who = cKDTree(at[can], boxsize=size).query(eat); who = can[who]     # a trunk buds only here and there, or it grows a comb
        keep = (near > kill) & (cKDTree(at, boxsize=size).query(eat)[0] > kill * .8); eat, who = eat[keep], who[keep]
        if not len(eat):
            break
        d = (eat - at[who] + size / 2) % size - size / 2; d /= np.linalg.norm(d, axis=1)[:, None] + 1e-9
        pull = np.zeros_like(at); np.add.at(pull, who, d)
        for i in np.unique(who):
            v = pull[i] + r.normal(0, .35, 2); v /= np.linalg.norm(v) + 1e-9
            if up[i] >= 0:
                b = np.subtract(pos[i], pos[up[i]]); v = v + .55 * b / (np.linalg.norm(b) + 1e-9); v /= np.linalg.norm(v) + 1e-9
            pos.append((pos[i][0] + v[0] * step, pos[i][1] + v[1] * step)); up.append(int(i)); buds.append(True)
    feeds = np.ones(len(pos))
    for i in range(len(pos) - 1, -1, -1):
        if up[i] >= 0:
            feeds[up[i]] += feeds[i]
    w = (feeds / feeds.max()) ** (1 / power)
    return [(*pos[up[i]], *pos[i], w[i]) for i in range(len(pos)) if up[i] >= 0]


@functools.lru_cache(None)
def _plumbing(seed, roots, food, wide, least=1.0, thin=0.0, kill=9.0, sway=7, run=0, clear=40):
    """_vessels drawn: 1 on the spine, 0 away. `wide` and `least` are widths in pixels; stretches thinner than `thin` are left out."""
    from PIL import ImageDraw
    S = 2; n = N * SPAN[0]; m = Image.new("L", (n * S, n * S), 0); d = ImageDraw.Draw(m)
    for x0, y0, x1, y1, w in sorted(_vessels(seed, roots, food, kill=kill, run=run, clear=clear), key=lambda q: q[4]):
        if w < thin:
            continue
        wd = max(least, wide * w) * S; bx, by = (x0 // n) * n, (y0 // n) * n; v = int(255 * min(1, .35 + .9 * w))
        for ox in (-n, 0, n):
            for oy in (-n, 0, n):
                a, b, c, e = ((x0 - bx + ox) * S, (y0 - by + oy) * S, (x1 - bx + ox) * S, (y1 - by + oy) * S)
                if max(a, c) > -40 and max(b, e) > -40 and min(a, c) < n * S + 40 and min(b, e) < n * S + 40:
                    d.line([a, b, c, e], fill=v, width=max(1, round(wd))); q = wd / 2; d.ellipse([c - q, e - q, c + q, e + q], fill=v)
    a = np.asarray(m.resize((n, n), Image.LANCZOS), float) / 255
    return np.clip(_blur(_warped(a, seed + 50, sway), .8), 0, 1)


def _blur(a, r):
    from scipy.ndimage import gaussian_filter
    return gaussian_filter(a, r, mode="wrap")


def slopes(a):
    """Down and across, per pixel, wrapping."""
    return (np.roll(a, -1, 0) - np.roll(a, 1, 0)) / 2, (np.roll(a, -1, 1) - np.roll(a, 1, 1)) / 2


@span(2, 2)
def _wet():
    return _noise(290, 2, 9)


def wet_spots(n):
    return _wet()[:n, :n]


@functools.lru_cache(None)
def _glands(seed, nests, small, large):
    """Little mounds with a pit in the middle, crowded into nests a few centimetres wide, with a few strays: (mound, pit)."""
    r = np.random.default_rng(seed); n = N * SPAN[0]; thick = _noise(seed + 1, .6, 2.5); mound = np.zeros((n, n)); pit = mound.copy()
    p = r.integers(0, n, (nests * 4, 2)); p = p[thick[p[:, 0], p[:, 1]] > r.normal(.1, .5, len(p))][:nests]
    for cy, cx in p:
        wide = r.uniform(6, 24); had = []
        for _ in range(int(r.integers(2, 5) + wide ** 2 / 14)):
            q = r.uniform(small, large); y, x = r.normal(0, wide * .55, 2)
            if any(np.hypot(y - b, x - a) < .8 * (q + o) for b, a, o in had):
                continue
            had.append((y, x, q)); y, x = int(cy + y), int(cx + x); m = int(q * 3); j, i = np.mgrid[-m:m + 1, -m:m + 1]; t = r.random() * 3.14; e = r.uniform(.7, 1)
            a, b = i * np.cos(t) + j * np.sin(t), (j * np.cos(t) - i * np.sin(t)) / e; d = np.hypot(a, b) / q
            ix = np.ix_((y + j[:, 0]) % n, (x + i[0]) % n); mound[ix] = np.maximum(mound[ix], np.exp(-d ** 4)); pit[ix] = np.maximum(pit[ix], np.exp(-(d / .38) ** 2))
    return mound, pit


@functools.lru_cache(None)
def _domes(seed, count, small, large):
    """Round lumps, each a bent oval, heaped where the noise is thick."""
    r = np.random.default_rng(seed); n = N * SPAN[0]; thick = _noise(seed + 1, .7, 3); out = np.zeros((n, n)); p = r.integers(0, n, (count * 3, 2))
    for y, x in p[thick[p[:, 0], p[:, 1]] > r.normal(0, .7, len(p))][:count]:
        q = r.uniform(small, large); m = int(q * 1.3); j, i = np.mgrid[-m:m + 1, -m:m + 1]; t = r.random() * 3.14; e = r.uniform(.5, 1)
        d = np.hypot(i * np.cos(t) + j * np.sin(t), (j * np.cos(t) - i * np.sin(t)) / e) / q; ix = np.ix_((y + j[:, 0]) % n, (x + i[0]) % n)
        out[ix] = np.maximum(out[ix], np.sqrt(np.clip(1 - d ** 2, 0, 1)) * r.uniform(.55, 1))
    return out


@functools.lru_cache(None)
def _lining():
    """Mucosa: smooth swollen tissue, with round wrinkles only here and there, nests of glands, vessels under it all."""
    k = np.clip(.5 + .5 * _noise(203, .7, 2.6), 0, 1); v = _noise(208, .9, 3.4); rough = np.clip((v - np.percentile(v, 28)) / 1.5, 0, 1); rough = rough * rough * (3 - 2 * rough)
    wide, fine = _warped(_blur(_creases(201, 9, .55, 5), 4), 204, 8), _warped(_blur(_creases(202, 24, .5, 5), 1.8), 206, 4)
    pillow = lambda u, n: 1 - (.5 - .5 * np.clip(u / (2.2 * u.std()), -1, 1)) ** n          # round on top, and no sharp edge
    fold = _blur(.62 * pillow(wide, 1.7) + .38 * pillow(fine, 1.8) * (1 - .6 * k), 1.6)
    return dict(k=k, rough=rough, fold=rough * fold + (1 - rough) * .78, swell=np.tanh(_noise(217, 3, 8) * .8), glands=_glands(210, 190, 2.4, 6.5),
                deep=_plumbing(212, 9, 1700, 9, 1.4, .05, 14, run=190, clear=90) * np.clip(.55 + .32 * _noise(219, 1.5, 5), .1, 1), skin=_plumbing(214, 16, 4600, 5.5, 1.5, .0, 8, run=160))


@span(2, 2)
def gut_lining():
    g = _lining(); mound, pit = g["glands"]
    return np.clip(.34 + .24 * g["fold"] + .10 * g["swell"] + .15 * _blur(mound, 1.8) - .20 * _blur(pit, .9) + .12 * _blur(g["deep"], 2.5) + .05 * _blur(g["skin"], 1), 0, 1)


@functools.lru_cache(None)
def _sheet():
    """A stretched membrane: many slim trunks, their branches, a hair net between, and the fine pleats it is pulled into."""
    net = np.exp(-(_warped(_cells(231, 420), 232, 5) / .12) ** 2) * np.clip(.55 + .45 * _noise(234, 1, 4), 0, 1)
    big = _plumbing(305, 9, 1500, 11, 2.0, .07, 17, 6, run=300, clear=90)
    return dict(big=big, dark=np.clip(.66 + .30 * _noise(237, 1.5, 6), .2, 1), mid=_plumbing(223, 14, 4600, 7.5, 1.2, .0, 9, run=170), net=_blur(net, .7),
                pleat=_warped(.6 * _noise(226, 5, 16) + .4 * _noise(228, 14, 40), 227, 7) * .55 * np.clip(.5 + .4 * _noise(229, .8, 3), 0, 1))


@span(2, 2)
def gut_membrane():
    g = _sheet()
    return np.clip(.30 + .26 * _blur(g["big"], 1.6) + .17 * _blur(g["mid"], 1) + .06 * g["net"] + .13 * g["pleat"] + .05 * np.tanh(_noise(236, 2, 7)), 0, 1)


@functools.lru_cache(None)
def _mire():
    """Slime: clots and lumps of every size sunk in it, and a wet film that has run together wherever it lies low."""
    bed = .16 * _noise(241, 1, 3.5); lumps = np.zeros(bed.shape)
    for seed, count, small, large, tall in ((246, 34, 20, 46, .8), (248, 260, 7, 22, .6), (249, 700, 3, 8, .3)):
        lumps = np.maximum(lumps, tall * _warped(_warped(_domes(seed, count, small, large), seed + 3, 7), seed + 5, 3))
    curd = _warped(.6 * _noise(257, 1.2, 6) + .42 * _noise(258, 5, 18) + .12 * _noise(259, 14, 40), 254, 7)          # matter that has clotted together, with ragged edges
    mass = _blur(_blur(lumps, 2.5) + .26 * curd, 2); lo, hi = np.percentile(mass, (48, 88)); clot = np.clip((mass - lo) / (hi - lo), 0, 1); clot = clot * clot * (3 - 2 * clot)
    h = bed + .17 * _blur(clot, 2.5) + .20 * _blur(clot, 9) * (.7 + .3 * np.tanh(_noise(256, 3, 12))) + .26 * _blur(lumps, 4) + .05 * _blur(curd, 2.5) + .035 * _warped(_blur(_creases(255, 13, .5, 5), 3), 256, 12) + .010 * _noise(242, 12, 50)
    wet = _blur(bed + .30 * clot, 6) + .035 * _warped(_noise(243, 4, 14), 244, 10); a, b = np.percentile(wet, (9, 36)); pool = np.clip((b - wet) / (b - a), 0, 1); pool = pool * pool * (3 - 2 * pool); clot = clot * (1 - .9 * pool)
    rest = np.percentile(h[pool > .5], 50); h = h * (1 - .8 * pool) + rest * .8 * pool
    return dict(pool=pool, clot=clot, h=(h - h.min()) / np.ptp(h), strings=np.exp(-(_warped(_noise(250, 2, 6), 251, 10) / .07) ** 2) * np.clip(_noise(253, 1, 4), 0, 1))


@span(2, 2)
def gut_silt():
    g = _mire()
    return np.clip(.10 + .82 * g["h"] + .05 * g["strings"], 0, 1)


@span(2, 2)
def gut_lining_tint():
    g = _lining(); mound, pit = g["glands"]; lo = np.clip(1 - 1.3 * g["fold"], 0, 1)
    c = _mix((.275, .068, .044), (.165, .036, .028), np.clip(.5 + .5 * _noise(260, 1, 4), 0, 1))
    c = _mix(c, (.120, .036, .058), np.clip(.55 * _noise(261, .6, 2.4) + .08 * _noise(262, 4, 12) - .18, 0, .8))
    c = _mix(c, (.33, .175, .105), np.clip(.26 * _noise(263, .5, 1.9) + .10 * _noise(264, 2, 7) - .17, 0, .36))      # fat, seen through the skin: no edge to it
    c = c * (1 - .20 * lo)[..., None]; c = _mix(c, (.33, .12, .08), .35 * mound); c = _mix(c, (.08, .014, .014), .6 * pit)
    c = _mix(c, (.095, .028, .055), .46 * _halo(g["deep"], 4)); return _mix(c, (.17, .012, .016), .85 * np.clip(1.25 * g["skin"], 0, 1) * np.clip(.68 + .3 * _noise(218, 1.5, 6), .25, 1))


@span(2, 2)
def gut_membrane_tint():
    g = _sheet(); k = np.clip(.5 + .42 * _noise(265, .7, 2.6) + .1 * _noise(266, 4, 14), 0, 1)
    c = _mix((.60, .30, .135), (.52, .175, .145), k); c = _mix(c, (.66, .38, .20), np.clip(.30 * _noise(267, .5, 2) - .1, 0, .45)) * (1 + .13 * g["pleat"])[..., None]
    c = _mix(c, (.34, .075, .055), .50 * g["net"]); c = _mix(c, (.24, .030, .032), .85 * g["mid"]); return _mix(c, (.14, .025, .035), .80 * np.clip(_halo(g["big"], 2), 0, 1) * g["dark"])


@span(2, 2)
def gut_silt_tint():
    g = _mire(); c = _mix((.080, .036, .023), (.046, .020, .014), np.clip(.5 + .5 * _noise(270, 1.5, 7), 0, 1)); c = _mix(c, (.098, .032, .022), np.clip(.5 * _noise(271, 1, 5) - .1, 0, .6))
    c = c * (.8 + .4 * g["h"])[..., None]; c = _mix(c, (.066, .016, .012), np.clip(2.6 * g["clot"] * (1 - g["clot"]), 0, .7)); c = _mix(c, (.018, .0075, .0075), .95 * np.clip(1.35 * g["clot"] - .2, 0, 1) * np.clip(.82 + .25 * _noise(276, 2, 9), .3, 1))
    return _mix(_mix(c, (.068, .032, .009), g["pool"] * np.clip(.66 + .2 * _noise(273, 1, 4), .2, .85)), (.10, .060, .034), .25 * g["strings"])


# What colour each of those is before the model paints it (linear, a cell like the relief). The colour of the named things
# (mint tile, a brown run, a purple vein) has to be drawn: a relief alone comes back as one colour all over.
CREAM, MINT, JADE, LIVER, BROWN = (.66, .58, .40), (.36, .56, .44), (.12, .215, .165), (.20, .05, .04), (.20, .10, .035)
PINK, VEIN = (.58, .40, .36), (.15, .062, .095)
CELL_M, WALL_M = 2.4, 2.6


def _mix(a, b, k):
    k = np.clip(k, 0, 1)[..., None]
    return np.asarray(a) * (1 - k) + np.asarray(b) * k


def _runs(seed, start=0.0):
    """Old brown runs: narrow streaks that begin somewhere high and thin out downward."""
    x, y = _field(); r = np.random.default_rng(seed); k = np.zeros(x.shape); w = .004 * _noise(seed + 1, 2, 9)
    across = SPAN[1]
    for _ in range(13 * across):
        cx, top, long, wide = r.random() * across, start + r.uniform(0, .35), r.uniform(.2, .6), r.uniform(.006, .03)
        d = np.abs((x + w - cx + across / 2) % across - across / 2); t = (y - top) / long
        k = np.maximum(k, np.exp(-(d / (wide * (1 - .5 * np.clip(t, 0, 1)))) ** 2) * np.clip(t * 25, 0, 1) * np.clip(1 - t, 0, 1) * r.uniform(.5, 1))
    return k


def _tide(seed, cut=.6):
    """A water stain: pale brown inside, a dark line where it dried."""
    k = _noise(seed, 1, 4) + .15 * _noise(seed + 1, 8, 30)
    return .4 * np.clip((k - cut) / .9, 0, 1) + .55 * np.exp(-((k - cut) / .07) ** 2)


def _strong_runs(seed, places, top=.0):
    """A leak that has run for years: several drips side by side, hard-edged, darkest where each dried at its sides."""
    x, y = _field(); r = np.random.default_rng(seed); k = np.zeros(x.shape); w = .003 * _noise(seed + 1, 2, 6)
    for cx in places:
        k = np.maximum(k, .34 * np.exp(-(_wrapped(x + 3 * w - cx, SPAN[1]) / .05) ** 2) * np.clip((y - top) * 9, 0, 1) * np.clip((1.02 - y) * 2, 0, 1) * np.clip(.7 + .5 * _noise(seed + 2, 4, 18), 0, 1.3))
        for _ in range(15):
            c, long, wide, t0 = cx + r.normal(0, .034), r.uniform(.25, 1.0), r.uniform(.0022, .0085), top + r.uniform(0, .09); t = np.clip((y - t0) / long, -1, 2)
            d = np.abs(_wrapped(x + w - c, SPAN[1])) / (wide * np.clip(1.15 - .8 * t, .12, 1.2)); on = np.clip(t * 14, 0, 1) * np.clip((1 - t) * 3, 0, 1) * np.clip((1.15 - d) / .3, 0, 1)
            k = np.maximum(k, on * r.uniform(.5, .98) * (.8 + .2 * np.clip(d, 0, 1) ** 3))
    return k


@span(1, 2)
def tile_plain():
    """The tile band's colour before it is stained: whole tiles, each a little its own, joints black with old dirt."""
    k = _tiles(); y, t = k["y"], k["t"]
    c = np.array(MINT) * (.84 + .30 * t[1])[..., None]; c = np.where((t[2] < .05)[..., None], np.array((.40, .50, .34)) * (.9 + .2 * t[1])[..., None], c)     # a few replaced from another batch
    c = np.where((k["j"] == 2)[..., None], np.array(CREAM) * (.88 + .2 * t[1])[..., None], c)
    worn = np.clip(1 - k["edge"] / .009, 0, 1) * np.clip(.5 + .6 * _noise(29, 4, 16), 0, 1)
    c = _mix(c, (.10, .075, .045), .6 * worn + .28 * np.clip(_noise(28, 6, 40) * .7 - .2, 0, 1))
    c = _mix(c, (.05, .04, .03), .75 * k["crack"])
    c = _mix(c, _mix((.060, .048, .034), (.17, .13, .085), .5 + .5 * _noise(27, 2, 9)), k["grout"])
    c = np.where(k["gone"][..., None], np.array((.085, .068, .050)) * (1 + .25 * np.sin(k["fv"] * 40) + .2 * _noise(26, 20, 60))[..., None] * np.clip(.4 + k["fv"] * 3, 0, 1)[..., None], c)
    c = np.where((y < .42)[..., None], np.array(CREAM) * 1.05, c)
    return np.where((np.abs(y - .408) < .024)[..., None] | (y > .93)[..., None], np.array(LIVER) * 1.2, c)


@span(1, 2)
def tile_tint():
    x, y = _field()
    c = _mix(tile_plain(), BROWN, .8 * _runs(34) + .5 * _tide(36, 1.0) * (y < .42) + .8 * _strong_runs(35, TILE_LEAKS))
    return _mix(c, BROWN, .7 * np.clip((y - .78) / .2, 0, 1) * (.5 + .3 * _noise(38, 3, 9)))


TILE_LEAKS = (.30, 1.13, 1.58)


@span(1, 2)
def plaster_plain():
    f = _fallen(); y, k = f["y"], f["k"]
    c = _mix(np.array(CREAM) * 1.05, MINT, np.clip((y - .44) / .004, 0, 1) * .9)          # two coats: cream over, mint under the line
    c = _mix(c, (.40, .36, .28), f["paint"] * (.85 + .15 * np.tanh(_noise(52, 6, 30))))       # raw plaster where the paint went
    bed = _mix(np.array((.20, .165, .12)) * (1 + .22 * np.clip(_noise(51, 12, 50), -2, 2))[..., None], (.085, .066, .045), f["grout"])
    held = _mix(np.array(MINT) * (.62 + .25 * f["t"][1])[..., None], (.07, .055, .04), f["grout"])
    bed = np.where(f["held"][..., None], held, bed) * (1 - .62 * np.exp(-((k - .15) / .035) ** 2))[..., None]     # the broken edge shades it
    c = _mix(c, bed, f["bare"])
    return np.where((y > .92)[..., None], np.array(LIVER) * 1.2, c)


@span(1, 2)
def plaster_tint():
    return _mix(plaster_plain(), BROWN, .8 * _runs(44) + .5 * _tide(46, 1.1) + .6 * _strong_runs(53, (.62, 1.70), .2))


@span(1, 2)
def cabinet_tint():
    x, y = _field(); h = ward_cabinet(); c = np.broadcast_to(np.array((.68, .57, .32)), (*x.shape, 3))
    glass = (y > .09) & (y < .47) & (h < .47); c = np.where(glass[..., None], np.array((.03, .05, .04)), c)
    r = np.random.default_rng(52); hue = np.array([(.30, .12, .02), (.12, .05, .01), (.05, .16, .09), (.50, .42, .26)])
    which = r.integers(0, 4, 24 * SPAN[1])[(x * 24).astype(int)]
    c = np.where((glass & (h > .30))[..., None], hue[which], c)
    c = np.where((np.abs(y - .545) < .02)[..., None] | (h > .88)[..., None], np.array((.42, .44, .42)), c)
    c = np.where((y > .94)[..., None], np.array((.04, .03, .03)), c)
    return _mix(c, (.26, .09, .03), .75 * _runs(53, .05) * ~glass + .4 * _tide(55, 1.1) * ~glass)


@span(1, 2)
def curtain_tint():
    x, y = _field(); h = ward_curtain()
    c = _mix((.26, .33, .26), (.60, .64, .50), (h - .25) / .4)
    c = np.where((np.abs(y - .042) < .014)[..., None], np.array((.40, .41, .40)), c)
    low = np.clip((y - .70 - .07 * _noise(63, 1, 5)) / .16, 0, 1)
    return _mix(c, (.24, .09, .045), (.72 * low + .5 * _tide(64, 1.3) + .6 * _runs(66)) * (y > .06))


@span(1, 2)
def door_tint():
    x, y = _field(); h = ward_door(); c = np.broadcast_to(np.array((.64, .57, .38)), (*x.shape, 3))
    c = np.where((h < .45)[..., None], np.array((.03, .02, .02)), c)
    c = np.where((h < .25)[..., None], np.array((.16, .015, .01)), c)                      # red behind the glass
    c = np.where((h > .66)[..., None], np.array((.38, .40, .39)), c)
    return _mix(c, (.24, .085, .03), (.8 * _runs(54, .2) + .6 * np.clip((y - .72 - .05 * _noise(56, 2, 7)) / .2, 0, 1)) * (h > .45))


@span(2, 2)
def hex_plain():
    """The floor before it is dirty: whole tiles, cream or jade by where each one's centre lies, joints black."""
    k = _hexes(); t = k["t"]; jade = ((k["i"] // 5) + (k["j"] // 6)) % 2
    c = np.where((jade == 1)[..., None], np.array(JADE) * (.72 + .60 * t[1])[..., None], np.array(CREAM) * (.80 + .22 * t[1])[..., None] * np.stack([np.ones_like(t[2]), .97 + .05 * t[2], .9 + .16 * t[2]], -1))
    wear = np.clip(.5 + .5 * _noise(72, 2, 8), 0, 1)
    c = _mix(c, (.12, .085, .05), .30 * wear + .35 * k["grout"] + .30 * np.clip(_noise(77, 8, 40) * .7 - .25, 0, 1))
    c = _mix(c, (.04, .032, .025), .8 * k["crack"])
    c = np.where(k["gone"][..., None], np.array((.07, .055, .04)), c)
    c = _mix(c, (.045, .036, .027), k["grout"])
    return _mix(c, np.where(k["slot"][..., None], .008, np.array((.17, .14, .11))), k["plate"])


@span(2, 2)
def hex_tint():
    k = _hexes(); d = k["d"]
    return _mix(hex_plain(), (.15, .075, .03), (.8 * np.exp(-(d / .17) ** 2) + .35 * np.clip(_noise(73, 1, 5) * .8, 0, 1) + .5 * _tide(74, 1.0)) * (d > .06))


def _dried(seed, cuts, ragged=.10):
    """Water that came through and dried, more than once: pale inside, a thin dark line at each old edge, sharp outward."""
    k = _noise(seed, .8, 2.6) + ragged * _noise(seed + 1, 7, 26) + .5 * ragged * _noise(seed + 2, 26, 80); out = np.zeros(k.shape); wet = np.zeros(k.shape)
    for n, cut in enumerate(cuts):
        q = k - cut; line = np.where(q > 0, np.exp(-q / .11), np.exp(-(q / .014) ** 2)); out = np.maximum(out, line * (.95 - .15 * n)); wet = np.maximum(wet, .30 * np.clip(q / .05, 0, 1))
    return np.clip(out + wet * (1 - out), 0, 1)


@span(2, 2)
def panels_plain():
    x, y = _field(); tray, tube, end, cap = _tray(); on = (x < 1) == (y < 1); fx, fy = x % 1, y % 1
    c = np.array(CREAM) * (1.08 + .05 * _noise(127, 3, 20))[..., None]
    batten = 1 - np.minimum(np.minimum(x * 2 % 1, 1 - x * 2 % 1), np.minimum(y * 2 % 1, 1 - y * 2 % 1)) * 2; c = _mix(c, (.10, .07, .045), .55 * np.clip((batten - .955) / .012, 0, 1) * np.clip((.985 - batten) / .008, 0, 1))
    lip = on & (fx > .525) & (fx < .975) & (fy > .155) & (fy < .345); rust = np.clip(.45 + .5 * _noise(126, 4, 22), 0, 1)
    c = np.where(lip[..., None], _mix((.40, .38, .30), (.17, .065, .022), rust), c)
    c = np.where(tray[..., None], _mix((.20, .19, .16), (.11, .042, .016), rust), c)
    glass = _mix(np.array((.36, .38, .36)) * (.35 + .75 * tube)[..., None], (.022, .018, .016), end); c = np.where((tube > 0)[..., None], glass, c)
    return np.where(cap[..., None], np.array((.045, .04, .035)), c)


@span(2, 2)
def panels_tint():
    return _mix(panels_plain(), BROWN, .9 * _dried(121, (.75, 1.25)) * (1 - .6 * _tray()[0]))


@span(1, 2)
def membrane_tint():
    """Liver in the hollows, thin grey-pink skin where it is pushed out, the thing behind it a dark blur."""
    bulge, thing = _bulges(); veins = _skin_veins(); low = np.clip(.60 + .32 * _noise(84, .6, 2.6) + .14 * _noise(85, 4, 12), 0, 1)
    c = _mix((.42, .185, .165), (.105, .014, .016), low); c = _mix(c, (.60, .33, .24), np.clip(bulge * 1.3, 0, 1) * (1 - .45 * low))
    c = _mix(c, (.52, .33, .29), .45 * _pull()); c = c * (1 - .82 * (thing * np.clip(bulge * 3, 0, 1))[..., None] * np.array((.92, 1.04, 1.0)))
    return _mix(c, np.array(VEIN) * 1.15, .62 * _halo(veins, 5))


@span(1, 2)
def cord_tint():
    """Grey-pink jelly, going liver and then purple at both edges, with a dark violet vein and a red artery showing through."""
    h, cord, vein, art, rim, shade, tone, _ = _cords(); blood = np.clip(.5 + .5 * _noise(96, 1, 6), 0, 1)
    jelly = _mix(_mix((.30, .205, .195), (.21, .105, .11), blood), (.135, .050, .062), tone); c = _mix(jelly, (.048, .014, .034), .92 * vein ** .8); c = _mix(c, (.15, .03, .033), .7 * art)
    c = _mix(c, (.23, .070, .085), np.clip((rim - .35) / .45, 0, 1) * .85); c = _mix(c, (.060, .016, .036), np.clip((rim - .78) / .2, 0, 1))
    back = _mix((.125, .018, .018), (.04, .008, .012), .5 + .3 * _noise(98, 1, 5) + .12 * _noise(100, 6, 30)) * (.55 + 2.2 * np.clip(h, 0, .3))[..., None]
    return np.where((cord > 0)[..., None], c, back) * (1 - shade)[..., None]


@span(2, 2)
def placenta_tint():
    lobe = _warped(_cells(101, 22), 104, 13) ** .5
    meat = _mix((.44, .085, .075), (.24, .03, .05), .5 + .5 * np.tanh(_noise(105, .8, 2.6)))
    return _mix((.07, .01, .02), _mix(meat, (.17, .05, .09), _halo(_branches(103, 5, y_roots=False))), lobe * 1.4)


@span(2, 2)
def vault_tint():
    """Ribs of pale tendon; the skin between goes from grey-pink at a rib to dark liver where it hangs deepest."""
    rib = _vault(); x, y = _field(); deep = _warped(_sway((np.cos(2 * np.pi * x) - np.cos(2 * np.pi * y)) ** 2 / 4, 119, 46), 114, 5)
    low = np.clip(.42 + .65 * deep + .20 * _noise(115, 1, 5) + .10 * _noise(116, 5, 20), 0, 1)
    c = _mix((.44, .20, .18), (.11, .018, .020), low); side = np.exp(-((rib - .28) / .13) ** 2)
    c = _mix(c * (1 - .45 * side)[..., None], _mix((.52, .36, .31), (.36, .17, .155), .5 + .4 * _noise(120, 2, 9)), np.clip((rib - .35) / .35, 0, 1) * .9)
    return _mix(c, np.array(VEIN) * 1.1, .6 * _halo(_roof_veins(), 5))


TINTS = {ward_tile: tile_tint, ward_plaster: plaster_tint, ward_cabinet: cabinet_tint, ward_curtain: curtain_tint, ward_door: door_tint,
         ward_hex: hex_tint, ward_panels: panels_tint, womb_wall: membrane_tint, womb_cord: cord_tint, womb_floor: placenta_tint,
         womb_ceiling: vault_tint, gut_lining: gut_lining_tint, gut_membrane: gut_membrane_tint, gut_silt: gut_silt_tint}


# What the model washes out however it is asked: it paints a clean room. So these are laid on the finished colour once more, as
# glazes (a place, and what it multiplies the colour by): old brown runs and spatter on the ward, vessels under the womb's skin.
STAIN, BRUISE, RAW = (.36, .20, .10), (.52, .30, .38), (.50, .15, .14)


def _spatter(seed, pools, size=.16):
    """Old drops, thrown from a few places: thick near the middle, fine at the edge."""
    x, y = _field(); r = np.random.default_rng(seed); down, across = SPAN; k = np.zeros(x.shape)
    for _ in range(pools):
        cx, cy = r.random() * across, r.uniform(.2, .8) if down == 1 else r.random() * down
        for _ in range(46):
            a, d = r.random() * 6.28, size * r.exponential(.8); rad = r.uniform(.002, .011) * np.exp(-d / size * .5)
            px, py = (cx + np.cos(a) * d) % across, cy + np.sin(a) * d
            i0, j0 = int((px - .03) * N), int((py - .03) * N); w = int(.06 * N)
            if i0 < 0 or j0 < 0 or i0 + w >= across * N or j0 + w >= down * N:
                continue
            s = np.s_[j0:j0 + w, i0:i0 + w]
            k[s] = np.maximum(k[s], np.clip((rad - np.hypot(x[s] - px, (y[s] - py) * r.uniform(.6, 1))) / .003 + .5, 0, 1))
    return k


@span(1, 2)
def tile_marks():
    x, y = _field(); foot = np.clip((y - .74) / .2, 0, 1) * np.clip(.6 + .4 * _noise(38, 3, 12), 0, 1); near = np.clip(1 - _tiles()["edge"] / .016, 0, 1) * _tiles()["band"]
    return [(.75 * _runs(34, .05) + .6 * _dried(36, (1.1,)) * (y < .39) + .7 * foot + .8 * _spatter(39, 3), STAIN),
            (.95 * _strong_runs(35, TILE_LEAKS), (.15, .065, .028)),
            (near * np.clip(.15 + .9 * foot + .5 * _noise(25, 2, 8), 0, 1), (.28, .20, .12))]


@span(1, 2)
def plaster_marks():
    return [(.8 * _runs(44) + .7 * _dried(46, (1.15,)) + .5 * _spatter(47, 2), STAIN), (.85 * _strong_runs(53, (.62, 1.70), .2), (.17, .08, .036))]


@span(1, 2)
def cabinet_marks():
    x, y = _field(); wood = (ward_cabinet() > .45) | (y > .5)
    return [((.85 * _runs(53, .05) + .6 * _tide(55, 1.1) + .8 * _spatter(57, 2)) * wood + .35 * np.clip(_noise(58, 4, 14) * .6, 0, 1), STAIN)]


@span(1, 2)
def curtain_marks():
    x, y = _field(); low = np.clip((y - .70 - .07 * _noise(63, 1, 5)) / .22, 0, 1)
    return [((.85 * low + .6 * _tide(64, 1.3) + .7 * _runs(66, .1) + .9 * _spatter(67, 4, .2)) * (y > .06), STAIN)]


@span(1, 2)
def door_marks():
    x, y = _field()
    return [((.9 * _runs(54, .2) + .6 * np.clip((y - .70 - .05 * _noise(56, 2, 7)) / .25, 0, 1) + .8 * _spatter(59, 3)) * (ward_door() > .45), STAIN)]


@span(2, 2)
def hex_marks():
    k = _hexes(); x, y, d = k["x"], k["y"], k["d"]; off = y - .5 - .05 * np.sin(5 * x) - .12 * (x - .5)
    strand = _noise(78, 5, 60)[0]; hair = np.clip(.62 + .5 * strand[np.clip(((off + .2) * 1400).astype(int), 0, strand.size - 1)] + .25 * _noise(75, 6, 30), 0, 1)
    drag = np.exp(-(np.abs(off) / .075) ** 4) * np.clip((x - .5) * 6, 0, 1) * np.clip((1.75 - x) * 3, 0, 1) * hair       # something was dragged to the drain
    joint = np.clip(k["grout"] + .35, 0, 1)
    return [(.85 * np.exp(-(d / .2) ** 2) + .7 * _dried(74, (1.1,)) + .7 * _spatter(76, 6), STAIN), (.95 * drag, (.25, .085, .05)),
            (.85 * np.clip(.18 + .5 * _noise(79, .8, 4) + .30 * _noise(80, 8, 40), 0, 1) * np.clip(joint + .3, 0, 1), (.20, .13, .075))]


@span(2, 2)
def panels_marks():
    x, y = _field(); rot = np.clip(_noise(128, 1, 3) - 1.1, 0, 1) * (np.clip(_noise(129, 14, 60), 0, 2))
    return [(_dried(121, (.75, 1.25)) * (1 - .6 * _tray()[0]), (.30, .15, .065)), (np.clip(.9 * rot, 0, .9), (.16, .15, .12))]


@span(1, 2)
def membrane_marks():
    return [(.5 * _halo(_skin_veins(), 5), BRUISE)]


@span(1, 2)
def cord_marks():
    x, y = _field(); raw = np.clip(.15 + .4 * _noise(97, 2, 9), 0, 1) + .8 * np.clip((y - .80) / .2, 0, 1) + .8 * np.clip((.14 - y) / .14, 0, 1)
    return [(.8 * np.clip(raw, 0, 1), (.55, .24, .22))]


@span(2, 2)
def placenta_marks():
    return [(np.clip(.5 + .8 * _noise(105, .8, 2.6), 0, 1) * .5, RAW), (_halo(_branches(103, 5, y_roots=False)), BRUISE)]


@span(2, 2)
def vault_marks():
    return [(.5 * _halo(_roof_veins(), 5), BRUISE)]


def _halo(veins, under=0):
    """A vessel under skin: a dark line with a soft bruise round it. `under` blurs the line itself: it lies deeper."""
    if under:
        im = Image.fromarray((np.pad(veins, 32, "wrap") * 255).astype(np.uint8)); veins = np.asarray(im.filter(ImageFilter.GaussianBlur(under / 2)), float)[32:-32, 32:-32] / 255
    im = Image.fromarray((np.pad(veins, 32, "wrap") * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(8))
    return np.clip(1.5 * veins + 1.1 * np.asarray(im, float)[32:-32, 32:-32] / 255, 0, 1)


MARKS = {ward_tile: tile_marks, ward_plaster: plaster_marks, ward_cabinet: cabinet_marks, ward_curtain: curtain_marks, ward_door: door_marks,
         ward_hex: hex_marks, ward_panels: panels_marks, womb_wall: membrane_marks, womb_cord: cord_marks, womb_floor: placenta_marks,
         womb_ceiling: vault_marks}

# name: relief, wraps down as well, prompt, control strength
# Surfaces whose drawing is laid down again under the painting's own light and dark when it is published (paint_level_scenes.py):
# the model paints tile of its own, somewhere else than the relief has it, and flattens whatever should be round.
#   colour  the drawing, unstained (MARKS stains the result)
#   where   how much of the finished colour is the drawing (0..1)
#   blur    only painting broader than this is kept there, in pixels of a 512 wide picture (0: all of it), and keep: how much
#   grain   how much of the painting's fine height stays in the normal map
#   swell   broad height in metres, more than a relief can hold; rough: added to the roughness
#   knee    how many times the mean a colour may be before it is taken for painted light (2)
@span(1, 2)
def tile_plan():
    k = _tiles(); on = k["band"] * 1.0
    return dict(colour=tile_plain(), where=on, blur=26, keep=.55, grain=1 - on, rough=on * (.30 * k["grout"] + .35 * k["gone"] - .10))


@span(1, 2)
def plaster_plan():
    f = _fallen(); on = np.clip(.45 + f["paint"], 0, 1)
    return dict(colour=plaster_plain(), where=on, blur=0, keep=.5 * (1 - .6 * f["bare"]), grain=1 - .8 * f["bare"], rough=.16 * f["paint"] - .2 * f["bare"] * f["held"] * (1 - f["grout"]))


@span(2, 2)
def hex_plan():
    k = _hexes(); on = np.ones(k["x"].shape)
    return dict(colour=hex_plain(), where=on, blur=30, keep=.5, grain=0 * on, rough=.30 * k["grout"] + .3 * k["gone"] - .08)


@span(2, 2)
def panels_plan():
    x, y = _field(); tray, tube, _, _ = _tray(); lip = ((x < 1) == (y < 1)) & (x % 1 > .52) & (x % 1 < .98) & (y % 1 > .15) & (y % 1 < .35)
    return dict(colour=panels_plain(), where=np.where(lip, 1, .7), blur=0, keep=np.where(lip, .15, .5), grain=np.where(lip, .1, .7), rough=np.where(tube > 0, -.25, 0))


@span(1, 2)
def membrane_plan():
    bulge, thing = _bulges(); on = np.ones(bulge.shape)
    return dict(colour=membrane_tint(), where=.9 * on, blur=0, keep=.5 * on, grain=.55 * on, swell=.17 * bulge, rough=-.05 * bulge, knee=3)


@span(1, 2)
def cord_plan():
    h, cord, *_ = _cords()
    return dict(colour=cord_tint(), where=.65 + .28 * cord, blur=0, keep=.45 + 0 * h, grain=.35 + 0 * h, rough=-.10 * cord + .06 * (1 - cord), knee=4.5, swell=_cords()[7])


@span(2, 2)
def vault_plan():
    rib = _vault()
    return dict(colour=vault_tint(), where=.75 + 0 * rib, blur=0, keep=.5 + 0 * rib, grain=.45 + 0 * rib, swell=.09 * rib, rough=-.06 * rib, knee=3)


PLANS = {ward_tile: tile_plan, ward_plaster: plaster_plan, ward_hex: hex_plan, ward_panels: panels_plan, womb_wall: membrane_plan,
         womb_cord: cord_plan, womb_ceiling: vault_plan}


@span(2, 2)
def gut_lining_rough():
    g = _lining(); return .36 + .10 * np.tanh(_noise(280, 1, 5)) + .12 * (g["fold"] - g["fold"].mean()) + .08 * g["glands"][0]


@span(2, 2)
def gut_membrane_rough():
    return .34 + .09 * np.tanh(_noise(281, 1, 5)) - .05 * _sheet()["big"]


@span(2, 2)
def gut_silt_rough():
    g = _mire(); return (.42 + .05 * np.tanh(_noise(282, 2, 8)) + .14 * g["clot"]) * (1 - g["pool"]) + (.15 + .02 * np.tanh(_noise(283, 1, 5))) * g["pool"]


@span(2, 2)
def gut_silt_still():
    return _mire()["pool"]


STILL = {gut_silt: gut_silt_still}     # where a skin is a liquid lying level


@span(2, 2)
def gut_lining_marks():
    g = _lining(); return [(.40 * _halo(g["deep"], 4), BRUISE), (.85 * np.clip(1.3 * g["skin"], 0, 1), (.42, .12, .14)), (.5 * g["glands"][1], RAW)]


@span(2, 2)
def gut_membrane_marks():
    g = _sheet(); return [(.45 * g["big"] * g["dark"], (.42, .18, .22)), (.45 * g["mid"], (.42, .16, .18)), (.28 * g["net"], RAW)]


ROUGH = {gut_lining: gut_lining_rough, gut_membrane: gut_membrane_rough, gut_silt: gut_silt_rough}     # a skin's roughness, drawn


@span(2, 2)
def gut_silt_marks():
    g = _mire(); return [(.55 * g["clot"], (.45, .34, .36))]


MARKS |= {gut_lining: gut_lining_marks, gut_membrane: gut_membrane_marks, gut_silt: gut_silt_marks}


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
