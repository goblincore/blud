#!/usr/bin/env python3
"""Cut a converted Doom level down to a tight one (owner, 2027-01-01: the Doom maps work as raw material, not whole).

    python3 scripts/levels/tighten_level.py            # every recipe in TIGHT, into public/assets/levels

Reads a level doom_sequence.sh wrote and, by its recipe: keeps only the named sectors (a way into a dropped one becomes
wall), fills or re-floors convex patches (`carve`), lowers ceilings, rewires doors, and replaces the cast, the lamps and
the surfaces. Enemies and lamps are placed by area, so a recipe says "two imps in the hub", never coordinates. The light
is the mazes' (c7_map.py): hardly any ambient, a few lamps against walls, the torch on. Output is generated from id's
data: gitignored, never committed.
"""
from __future__ import annotations

import argparse
import json
import math
import random
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import doom_route  # noqa: E402
from doom_map import _door_entities, _zones  # noqa: E402

LEVELS = Path("public/assets/levels")
AMBIENT, TINT, FOG = .5, [.7, 1.1, 1.1], {"near": 5.0, "far": 32.0, "color": [.002, .005, .005]}
TEAL, GREEN, RED, FIRE, WHITE = ((.13, .80, .74), "glow", 7), ((.45, .95, .30), "glow", 7), ((1, .10, .06), "glow", 9), ((1, .50, .18), "fire", 7), ((.75, .9, 1), "glow", 6)
# A bright room (owner, 2027-01-01: some, mixed in among the dark ones): its own ambient level and colour over the lamps.
# Its lamps are bulbs hung over the floor: bright enough to light the walls from the room, so their relief still shows.
CLEAN, AMBER, COLD = (1, [1.7, 1.8, 1.8]), (1, [2.5, 1.35, .65]), (1, [1.3, 1.65, 1.9])
EMBER = (1, [2.6, 1.3, .8])        # the rock tunnel: dark stone, so a strong warm fill and no bulbs
BULB_CLEAN, BULB_AMBER, BULB_COLD = ((.92, 1, 1), "bulb", 45), ((1, .50, .16), "bulb", 95), ((.68, .9, 1), "bulb", 80)
BULB_WHITE = ((.90, .97, 1), "bulb", 38)     # over white enamel, which throws more of it back
BLACK = (0, [1.0, .5, .4])                    # nothing but the torch, until its lamps come up
DIM_RED = (AMBIENT, [1.9, .45, .35])     # what a room of red lamps has between them
PALE = ([.56, .74, 1.0], "steady")
WARM = ((1, .40, .26), "glow")                # what the cell lights: lamps of `glows`
OLD, FLESH = (1, [2.1, 1.75, 1.15]), (.8, [1.9, .75, .65])     # a yellowed ward under old bulbs; a dark room that is alive
BULB_OLD, PINK = ((1, .80, .46), "bulb", 60), ((1, .34, .24), "glow", 8)
LIT = {"light-panel", "fluorescent", "viewscreen", "screen-bank", "exit-sign"}   # self-lit walls stay as they are
POWER = 1.8                       # these rooms are wider than a maze's: brighter lamps, further apart
ZONE_LAMPS = 8                    # the cheap tier's limit (level-tier.ts)
CLEAR = {"mauler-iron": 1.1}      # m from a wall or a ledge; everything else .7
BASE = ("paint-base-floor", "paint-base-ceiling")

BAY = 2.4                         # m: half a painted picture, so its panel seams fall on the cuts
PAINTED = ("panel", "rib", "console")


def family(name: str) -> str:
    """A recipe's surface name as the game's: the SD-painted ones by their short names, the rest as they are."""
    return f"paint-base-{name}" if name in PAINTED else f"paint-{name}" if name.startswith(("hive-", "hold-", "ward-", "womb-")) else name


# `bays` are the walls in turn, one every BAY; `floor` and `ceil` are the painted base's unless named.
# An area: the sectors it takes in, its ceiling height over each floor, its wall, its lamp and how many, its cast; `bright`
# lights the room itself.
# A recipe may also say: `start` (x, z, yaw) and `exit` (the box); `drop`, the keys to take out; `apart`, areas whose light stays
# in; `posts` (kind, x, z, yaw), who stands where; `kills` {event: areas whose cast must die}; `glows` (event, x, y, z, power),
# lamps that come up on it. An event is (sector, box) or (sector, box, the event it waits for), or a list of them; a closet's `face` is
# what it shows. A post can go on to say True, for an imp who hangs from the ceiling there until he sees you, or the event he waits
# for. `health_at` and `barrels_at` (x, z) are added to the scattered ones. `seam`: a bulb this far from where its light stops (m);
# `gap`: a lamp this far from every wall.
# carve: (corners, sectors it may cut, what the patch becomes: None is solid, else changes to the sector it was).
N, E, S, W = 0.0, math.pi / 2, math.pi, -math.pi / 2
# The box that stops a body: half its width, and how far it reaches behind and in front of the piece's point.
SOLID = {"tank": (1.2, 1.2, 1.2), "specimen": (.5, .5, .5), "specimen-broken": (.5, .5, .5), "mother": (1.2, 1.2, 1.2), "incubator": (.45, .3, .3),
         "incubator-broken": (.45, .3, .3), "bed": (.5, 1.03, 1.03), "curtain": (.07, 0, 1.9), "trolley": (.4, .25, .25),
         "held": (2.6, 2.5, 2.5), "harness": (1.0, 2.0, 2.0), "box": (.4, .65, .65), "bigbox": (.8, 1.35, 1.35), "desk": (.75, .4, .4)}
LOW = {"held": 3.4, "bed": 1.0, "trolley": .95, "incubator": 1.35, "incubator-broken": 1.35, "harness": 1.1, "box": .7, "bigbox": 1.35, "desk": 1.2}     # m: seen and shot over
SHINES = {"tank": (1.9, [.50, .95, .16], 16), "mother": (1.9, [1.0, .36, .16], 24)}     # a landmark lights the floor in front of it: how far off, colour, power


def R(x0, z0, x1, z1) -> list:
    return [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]


def room(area: str, cut: list[int], x0, z0, x1, z1, name: str | None = None) -> tuple:
    """A carve that makes a rectangular room of `area`."""
    return R(x0, z0, x1, z1), cut, {"area": area, **({"name": name} if name else {})}


def solid(cut: list[int], x0, z0, x1, z1) -> tuple:
    return R(x0, z0, x1, z1), cut, None


def lifts(sector, event: str, speed: float, shut: float = -.2424, **more) -> dict:
    """A wall that lifts on an event."""
    return {"id": sector, "sector": sector, "opensOn": event, "moves": "ceil", "shut": shut, "speed": speed, **more}


BLENDER = "/Applications/Blender.app/Contents/MacOS/Blender"
TIGHT = {
    "toxic-gestation": {
        "from": "doom-seq-e1m3", "name": "Toxic Gestation", "seed": "doom-tight-toxin",   # its first name: the owner liked this cast
        # start > hub > west passage > acid bridge > blue key; the key opens the shutter off the bridge, home through the
        # arena to the hub's blue door > exit. Gone: the west maze, the yellow key's wing, the exit cavern's two halves.
        # Three parts to tell apart (owner, 2027-01-01: "lacks visual interest"): a clean white plant round the start, the key and
        # the exit; rusted machinery in the middle; and rock and growths that have broken in round the sump.
        "areas": {
            "start": {"sectors": [52, 53], "h": 2.4, "wall": "panel", "bays": ["panel", "fluorescent"], "bright": CLEAN, "lamps": (BULB_CLEAN, 2)},
            "hub": {"sectors": [47, 155, 68, 70], "h": 2.5, "wall": "rust", "bays": ["rust", "rib", "rust", "metal"], "floor": "metal-plate", "lamps": (TEAL, 4), "cast": {"imp": 3, "soldier": 1}},
            "pit": {"sectors": [48, 50, 56, 49, 51, 54, 55, 58, 154], "top": 3.2, "wall": "metal", "floor": "metal-plate", "ceil": "concrete", "lamps": (GREEN, 2)},
            "spine": {"sectors": [57], "h": 2.4, "wall": "rib", "floor": "metal-plate", "lamps": (TEAL, 1)},
            "west": {"sectors": [159, 130], "h": 2.7, "wall": "panel", "bays": ["panel", "console", "panel", "screen-bank"], "bright": CLEAN, "lamps": (BULB_CLEAN, 3), "cast": {"soldier": 2, "zombie": 1}},
            "passage": {"sectors": [156, 112, 113], "h": 2.4, "wall": "rib", "bays": ["rib", "rib", "fluorescent"], "lamps": (TEAL, 2), "cast": {"imp": 1}},
            "long": {"sectors": [1, 4], "h": 2.4, "wall": "console", "bays": ["console", "screen-bank", "console", "tech"], "lamps": (TEAL, 3), "cast": {"imp": 3, "soldier": 1, "homunculus": 2}},
            "bridge": {"sectors": [0, 2, 3], "top": 5.0, "wall": "concrete", "bays": ["concrete", "concrete", "metal"], "floor": "metal-plate", "ceil": "concrete", "lamps": (GREEN, 4), "cast": {"teratoma": 3}},
            "gate": {"sectors": [23, 21], "h": 2.5, "wall": "metal", "bays": ["metal", "fluorescent", "metal", "rib"], "floor": "metal-plate", "bright": COLD, "lamps": (BULB_COLD, 3), "cast": {"imp": 2, "soldier": 1}},
            "back": {"sectors": [22, 18], "h": 2.4, "wall": "tech", "bays": ["tech", "rib"], "lamps": (TEAL, 2), "cast": {"soldier": 1, "zombie": 1, "imp": 1, "homunculus": 1}},
            "key": {"sectors": [15, 16, 17], "h": 2.9, "wall": "console", "bays": ["console", "screen-bank", "panel"], "bright": CLEAN, "lamps": (BULB_CLEAN, 5)},
            "ambush": {"sectors": [19, 20], "h": 2.4, "wall": "flesh", "floor": "redrock", "ceil": "redrock", "lamps": (RED, 1), "cast": {"mauler-iron": 1}},
            "shortcut": {"sectors": [9, 8, 5, 7, 11], "h": 2.5, "wall": "redrock", "bays": ["redrock", "redrock", "rust"], "floor": "redrock", "ceil": "redrock", "bright": EMBER, "lamps": (FIRE, 2), "cast": {"imp": 1, "soldier": 1, "homunculus": 2}},
            "arena": {"sectors": [10, 26, 27, 25, 63, 60], "h": 3.0, "wall": "rust", "bays": ["rust", "rib", "rust", "fluorescent"], "floor": "metal-plate", "ceil": "concrete", "bright": AMBER, "lamps": (BULB_AMBER, 7), "cast": {"mauler-iron": 1, "soldier": 2, "imp": 2, "teratoma": 2}},
            "cell": {"sectors": [61, 62], "h": 2.4, "wall": "flesh", "lamps": (RED, 1), "cast": {"zombie": 1}},
            "sump": {"sectors": [65, 64, 66, 67, 69, 71], "top": 2.9, "wall": "hive-sinew", "bays": ["hive-sinew", "hive-rib"], "floor": "hive-floor", "ceil": "hive-ceiling", "lamps": (GREEN, 3), "cast": {"imp": 2, "teratoma": 1}},
            "link": {"sectors": [59, 72, 24], "h": 2.4, "wall": "rib", "bays": ["rib", "hive-sinew", "rust"], "floor": "metal-plate", "lamps": (TEAL, 3), "cast": {"soldier": 1}},
            "foot": {"sectors": [12, 34], "top": 3.0, "wall": "concrete", "bays": ["concrete", "metal"], "floor": "concrete", "lamps": (TEAL, 2), "cast": {"teratoma": 1, "imp": 1}},
            "stair": {"sectors": [28, 29, 30, 31, 32, 33, 37, 38, 39, 40, 41], "h": 2.7, "wall": "concrete", "floor": "metal-plate", "lamps": (TEAL, 1)},
            "top": {"sectors": [13], "h": 2.9, "wall": "tech", "bays": ["tech", "screen-bank", "tech", "metal"], "floor": "metal-plate", "lamps": (RED, 3), "cast": {"mauler-iron": 1, "soldier": 2}},
            "exit": {"sectors": [46, 45, 42, 43, 44], "h": 2.4, "wall": "panel", "bays": ["panel", "fluorescent"], "bright": CLEAN, "lamps": (BULB_CLEAN, 2)},
        },
        "carve": [
            ([(-20, -19), (-12.9, -19), (-12.9, 0), (-20, 0)], [47], None),              # the hub's outer lanes, 5.8 m to 3.2
            ([(11, -30), (20, -30), (20, 0), (11, 0)], [47], None),
            ([(-20, -95), (40, -95), (40, -85), (-20, -85)], [2], None),              # the bridge's far acid
            ([(-6, -69.6), (9.69, -69.6), (9.69, -60), (-6, -60)], [3], None),
            ([(15.63, -69.6), (26, -69.6), (26, -60), (15.63, -60)], [3], None),
            ([(10.6, -74), (14.8, -74), (14.8, -60), (10.6, -60)], [3], {"floor": .4849, "plain": True}),   # the way off it
            ([(37.5, -70), (54, -70), (54, -54.6), (37.5, -54.6)], [12], None),           # the exit cavern's wings
            ([(37.5, -50.2), (54, -50.2), (54, -35), (37.5, -35)], [12], None),
            ([(28, -70), (40, -70), (40, -57.5), (28, -57.5)], [12], None),
            ([(28, -47.4), (40, -47.4), (40, -35), (28, -35)], [12], None),
            ([(-5.2, -46.6), (-3.6, -46.6), (-3.6, -45.6), (-5.2, -45.6)], [25], None),   # posts: no room seen whole
            ([(2, -46.6), (3.6, -46.6), (3.6, -45.6), (2, -45.6)], [25], None),
            ([(-16.8, -27.9), (-15.4, -27.9), (-15.4, -26.5), (-16.8, -26.5)], [130], None),
            ([(42.2, -79.4), (43.6, -79.4), (43.6, -77.2), (42.2, -77.2)], [15], None),
            ([(57.2, -56.3), (58.4, -56.3), (58.4, -54), (57.2, -54)], [13], None),
            ([(57.2, -50.8), (58.4, -50.8), (58.4, -48.4), (57.2, -48.4)], [13], None),
        ],
        "floors": {48: -.5, 50: -.5, 9: .4849, 8: .2424, 66: 0.0, 71: 0.0, 64: -.5},
        "plain": [56],                                                               # the hub's bridge: floor, not acid
        "hurt": 5,
        # The ways that open by themselves: the shutter and the ambush when the key is taken, the spine from the arena side.
        "doors": {"door-20": {"opensOn": "pickup.key-blue"}, "door-57": {"opensOn": "arena.reached"}, "door-63": {"opensOn": None}},
        "closets": [{"id": "shutter", "sector": 9, "opensOn": "pickup.key-blue", "moves": "ceil", "shut": .4849, "speed": 2.0}],
        "events": {"arena.reached": [25, (-7, -45.4, 5, -42.6)], "line.tag-77": [60, (-4.2, -40.9, 2.3, -37.6)]},
        "health": 9, "barrels": 7,
        # What you remember each place by (assets-source/refinery-kit): piece, x, z, the way it faces (0 is -z, pi/2 is +x).
        "pieces": [
            ("tank", -1.0, -48.5, S),                                                # the arena stands round the split vessel
            ("specimen", 35.75, -78.5, E), ("specimen", 35.75, -76.0, E), ("specimen", 43.85, -82.3, W), ("specimen-broken", 43.85, -75.3, W),
            ("burst", 24.5, -40.9, W), ("burst", 16.7, -46.5, S), ("burst", 10.95, -24.8, W),      # the growth coming through: the link twice, and one early in the hub
            ("pipes", -2.4, -34.8, E), ("pipes", -2.4, -32.4, E), ("pipes", -13.5, -68.9, E), ("pipes", -8.7, -38.8, W), ("pipes", -8.7, -36.4, W), ("pipes", 34.7, -57.5, S),
        ],
    },
    "lying-in-ward": {
        "from": "doom-seq-e2m6", "name": "The Lying-In Ward", "kit": "ward-kit", "zone_m2": 130.0,
        # start > admissions > the ring corridor's bed bays > twin wards, or through the nursery > the delivery theatre's key. Taking it
        # opens four walls round the theatre and a way from the west corridor to the start; out by the yellow door, through three
        # rooms the building has grown over. Gone: the caves, the north hall, two keys, and twelve sealed rooms with doors that
        # never answered (owner, 2027-01-02: "i couldnt open any doors"). The ambush is behind walls, not doors.
        # Tile and enamel by the start, yellowed wards after it, flesh from the theatre on.
        "areas": {
            "start": {"sectors": [74, 75, 76, 90], "h": 2.5, "wall": "ward-tile", "floor": "ward-floor", "ceil": "ward-ceiling", "bright": CLEAN, "lamps": (BULB_CLEAN, 2)},
            "reception": {"sectors": [30, 83, 84, 85, 80], "h": 2.7, "wall": "ward-tile", "bays": ["ward-tile", "ward-cabinet", "ward-tile", "ward-plaster"], "floor": "ward-floor", "ceil": "ward-ceiling", "bright": CLEAN, "lamps": (BULB_CLEAN, 5), "cast": {"zombie": 2, "imp": 2, "soldier": 1}},
            "passage": {"sectors": [29], "h": 2.4, "wall": "ward-plaster", "bays": ["ward-plaster", "ward-plaster", "ward-tile"], "floor": "ward-floor", "ceil": "ward-ceiling", "lamps": (TEAL, 3), "cast": {"imp": 2, "homunculus": 1}},
            "admissions": {"sectors": [28, 31, 14], "h": 2.6, "wall": "ward-tile", "bays": ["ward-tile", "ward-plaster", "ward-cabinet"], "floor": "ward-floor", "ceil": "ward-ceiling", "bright": OLD, "lamps": (BULB_OLD, 5), "cast": {"soldier": 2, "imp": 2, "zombie": 1}},
            "lobby": {"sectors": [13, 20, 19, 15, 16, 17], "h": 2.5, "wall": "ward-plaster", "bays": ["ward-plaster", "womb-cord", "ward-plaster"], "floor": "ward-floor", "ceil": "ward-ceiling", "lamps": (RED, 2), "cast": {"soldier": 1}},
            "east": {"sectors": [18], "h": 2.5, "wall": "ward-plaster", "bays": ["ward-plaster", "ward-tile", "ward-curtain"], "floor": "ward-floor", "ceil": "ward-ceiling", "lamps": (TEAL, 4), "cast": {"imp": 2, "soldier": 1, "homunculus": 1}},
            "dispensary": {"sectors": [9, 21], "h": 2.4, "wall": "ward-cabinet", "floor": "ward-floor", "ceil": "ward-ceiling", "bright": COLD, "lamps": (BULB_COLD, 2), "cast": {"soldier": 1, "zombie": 1}},
            "bays": {"sectors": [], "h": 2.6, "wall": "ward-tile", "bays": ["ward-tile", "ward-tile", "ward-plaster"], "floor": "ward-floor", "ceil": "ward-ceiling", "bright": OLD, "lamps": (BULB_OLD, 4), "cast": {"zombie": 2, "imp": 2, "soldier": 1}},
            "isolation": {"sectors": [88, 89], "h": 2.4, "wall": "womb-wall", "bays": ["womb-wall", "womb-cord"], "floor": "womb-floor", "ceil": "womb-ceiling", "bright": FLESH, "lamps": (PINK, 2), "cast": {"mauler-iron": 1}},
            "turn": {"sectors": [], "h": 2.4, "wall": "ward-plaster", "bays": ["ward-plaster", "ward-curtain"], "floor": "ward-floor", "ceil": "ward-ceiling", "lamps": (RED, 2), "cast": {"imp": 1, "homunculus": 1}},
            "west": {"sectors": [], "h": 2.5, "wall": "ward-plaster", "bays": ["ward-plaster", "ward-tile", "ward-plaster", "womb-cord"], "floor": "ward-floor", "ceil": "ward-ceiling", "lamps": (TEAL, 4), "cast": {"soldier": 2, "imp": 2, "homunculus": 1}},
            "nursery": {"sectors": [52, 59, 72, 73], "h": 2.9, "wall": "ward-tile", "bays": ["ward-tile", "ward-cabinet"], "floor": "ward-floor", "ceil": "ward-ceiling", "bright": AMBER, "lamps": (BULB_AMBER, 4), "cast": {"homunculus": 4, "zombie": 1}},
            "ward-a": {"sectors": [54, 55, 56], "h": 2.5, "wall": "ward-tile", "bays": ["ward-tile", "ward-curtain", "ward-plaster"], "floor": "ward-floor", "ceil": "ward-ceiling", "bright": OLD, "lamps": (BULB_OLD, 3), "cast": {"zombie": 1, "imp": 2}},
            "ward-b": {"sectors": [49, 50, 51, 57], "h": 2.5, "wall": "ward-plaster", "bays": ["ward-plaster", "womb-cord", "ward-curtain"], "floor": "ward-floor", "ceil": "womb-ceiling", "lamps": (RED, 3), "cast": {"soldier": 1, "imp": 1, "teratoma": 1}},
            "landing": {"sectors": [42, 58, 43, 44, 45], "h": 2.4, "wall": "womb-cord", "bays": ["womb-cord", "ward-tile", "womb-wall"], "floor": "ward-floor", "ceil": "womb-ceiling", "lamps": (PINK, 3), "cast": {"imp": 2}},
            "theatre": {"sectors": [32, 34], "top": 6.0, "wall": "ward-tile", "lit": False, "floor": "ward-floor", "ceil": "womb-ceiling", "bright": FLESH, "lamps": (PINK, 2), "cast": {"teratoma": 3}},
            "niches": {"sectors": [33, 35, 38], "h": 2.5, "wall": "womb-cord", "floor": "womb-floor", "ceil": "womb-ceiling", "bright": FLESH, "lamps": (PINK, 1)},
            "hatches": {"sectors": [37, 40, 47, 48], "h": 2.4, "wall": "womb-wall", "floor": "womb-floor", "ceil": "womb-ceiling", "bright": FLESH, "lamps": (PINK, 0)},
            "cells": {"sectors": [36, 39, 41, 46], "h": 2.5, "wall": "womb-wall", "floor": "womb-floor", "ceil": "womb-ceiling", "bright": FLESH, "lamps": (RED, 2), "cast": {"mauler-iron": 1, "imp": 2, "homunculus": 1}},
            "canal": {"sectors": [0, 1, 2, 3, 4, 5, 6, 8], "h": 2.3, "wall": "womb-cord", "bays": ["womb-cord", "womb-wall"], "floor": "womb-floor", "ceil": "womb-ceiling", "bright": FLESH, "lamps": (PINK, 2)},
            "exit": {"sectors": [7], "h": 2.9, "wall": "womb-wall", "bays": ["womb-wall", "womb-cord"], "floor": "womb-floor", "ceil": "womb-ceiling", "bright": FLESH, "lamps": (PINK, 3), "cast": {"imp": 1, "teratoma": 1}},
        },
        "undoor": ["door-93", "door-37", "door-40", "door-47", "door-48"],
        "dig": [
            ("way-north", [(5.1, -17.94), (7.04, -17.94), (7.04, -17.5), (5.1, -17.5)], "admissions", 31, None, {"floor": -.2424}),
            ("door-north", [(5.1, -17.5), (7.04, -17.5), (7.04, -16.97), (5.1, -16.97)], "reception", 30, "door", {"floor": -.2424}),
            ("shortcut", [(-10.18, -9.6), (-9.21, -9.6), (-9.21, -7.4), (-10.18, -7.4)], "west", 29, "shutter", {}),
            ("way-nursery", [(-31.2, -13.09), (-29.26, -13.09), (-29.26, -14.6), (-31.2, -14.6)], "nursery", 52, None, {"floor": -.2424}),
            ("door-nursery", [(-31.2, -14.6), (-29.26, -14.6), (-29.26, -14.9), (-31.2, -14.9)], "nursery", 54, "door", {}),
            ("way-ward", [(-31.2, -14.9), (-29.26, -14.9), (-29.26, -16.0), (-31.2, -16.0)], "ward-a", 54, None, {}),
        ],
        "carve": [
            ([(-30, -60), (30, -60), (30, -21.9), (-30, -21.9)], [28], None),                        # the acid hall, to a 4 m strip
            ([(15.1, 12.5), (25.2, 2.4), (60, 2.4), (60, 40), (15.1, 40)], [18], None),               # the south-east caves' way in
            ([(-20, -2.3), (-4.9, 12.8), (-20, 12.8)], [18], None),                                    # the ring's wide corner
            ([(-20, -3.2), (-14.06, -3.2), (-14.06, 5), (-20, 5)], [18], None),
            ([(-4.6, 8), (13.3, 8), (15.1, 9.8), (15.1, 12.8), (-4.6, 12.8)], [18], {"area": "bays", "name": "bays"}),
            ([(-20, -2.6), (-4.6, -2.6), (-4.6, 13), (-20, 13)], [18], {"area": "turn", "name": "turn"}),
            ([(-20, -30), (-9.9, -30), (-9.9, -2.6), (-20, -2.6)], [18], {"area": "west", "name": "west"}),
            ([(-.1, -13.6), (2.4, -13.6), (2.4, -13.2), (-.1, -13.2)], [30], None),                    # reception: a counter's ends and two posts
            ([(5.4, -12.2), (9.3, -12.2), (9.3, -11.8), (5.4, -11.8)], [30], None),
            ([(-1.8, -9.3), (1.6, -9.3), (1.6, -8.9), (-1.8, -8.9)], [30], None),
            ([(-4.4, -22), (-4.0, -22), (-4.0, -19.6), (-4.4, -19.6)], [28], None),                    # admissions: stub walls, so the strip is never seen whole
            ([(9.6, -22), (10.0, -22), (10.0, -19.6), (9.6, -19.6)], [28], None),
            ([(14.2, -14.9), (15.6, -14.9), (15.6, -13.5), (14.2, -13.5)], [31], None),
        ],
        "floors": {28: -.2424, 13: -.2424, 15: -.2424, 52: -.2424, 7: -.2424}, "plain": [28], "hurt": 5,
        "doors": {"door-17": {"key": "yellow"}, "door-4": {"key": None}, "door-8": {"key": None}, "door-21": {"opensOn": None}, "door-89": {"opensOn": None}},
        "closets": [{"id": f"hatch-{s}", "sector": s, "opensOn": "pickup.key-yellow", "moves": "ceil", "shut": 0.0, "speed": 2.5} for s in (37, 40, 47, 48)]
        + [{"id": "shortcut", "sector": "shortcut", "opensOn": "pickup.key-yellow", "moves": "ceil", "shut": -.2424, "speed": 2.0}],
        "keys": {"key-yellow": (-40.24, -30.68)},
        "events": {}, "health": 9, "barrels": 1, "quiet": ("start", "passage", "hatches", "cells", "canal", "exit", "niches", "theatre"),
        "pieces": [
            ("mother", -40.24, -32.24, S),
            ("incubator", -40.24, -40.7, S), ("incubator-broken", -32.0, -32.24, W), ("incubator", -48.3, -32.24, E),
            ("bed", -2.0, 11.5, N), ("bed", .8, 11.5, N), ("bed", 3.6, 11.5, N), ("bed", 6.4, 11.5, N),      # the bed bays
            ("curtain", -3.4, 12.61, N), ("curtain", -.6, 12.61, N), ("curtain", 2.2, 12.61, N), ("curtain", 5.0, 12.61, N), ("curtain", 7.8, 12.61, N),
            ("bed", -19.6, -17.1, N), ("curtain", -21.0, -16.0, N), ("bed", -24.2, -18.8, S), ("curtain", -25.8, -19.88, S),      # ward a
            ("bed", -20.0, -26.5, N + S), ("curtain", -21.6, -27.64, S), ("bed", -28.2, -24.9, N),      # ward b
            ("incubator", -33.05, -10.6, E), ("incubator", -33.05, -8.6, E), ("incubator-broken", -33.05, -6.6, E), ("incubator", -25.0, -4.0, N), ("incubator-broken", -23.2, -4.0, N),
            ("trolley", 7.6, -2.2, W), ("trolley", -36.4, -29.0, W), ("trolley", 29.6, -5.9, N), ("bed", 7.0, .9, N),
            ("cords", 25.21, -8.0 + 5.0, W), ("cords", -12.3, -28.61, S), ("cords", -37.0, -20.12, N), ("cords", 22.3, -17.94, S), ("cords", -9.21, -14.0, E), ("cords", 35.6, -20.85, S),
        ],
    },
    "the-confinement": {
        "from": "doom-seq-e2m2", "name": "The Confinement", "kit": "confinement-kit", "zone_m2": 130.0, "flats": ("hold-floor", "hold-ceiling"),
        # It grew (docs/superpowers/specs/2027-01-02-the-confinement-design.md): a white, well-run building made to hold something
        # small, and on the way round it the things that held it, each bigger than the last. start > gallery > round three sides of a
        # shut steel cell > spine > receiving > plastic passage > crate aisle > the blue key > by the shortcut to the blue door >
        # stair > watch room > washing floor > the black corridor, where the cell is opened > the ring again > the drain.
        # The big rooms of the original (48, 60, 61 and the rest) are in no area: rooms are cut out of them and what is left is solid.
        # Solid blocks first, then rooms; where two rooms meet, the second overlaps the first by 3-5 cm and is wider.
        "start": (55.0, 74.2, W), "exit": ([2.2, -.8, 69.4], [5.0, 1.5, 70.6]), "drop": ("key-red", "key-yellow"),
        "areas": {
            "Intake": {"sectors": [100, 101, 102, 103, 104], "top": 2.65, "wall": "hold-enamel", "lit": False, "bright": CLEAN, "lamps": (BULB_WHITE, 2)},
            "Gallery": {"sectors": [94, 97, 98, 126], "h": 2.5, "wall": "hold-enamel", "bays": ["hold-enamel", "hold-plate", "hold-enamel"], "lamps": (TEAL, 3), "cast": {"soldier": 2, "zombie": 1}},
            "Bulge": {"sectors": [95, 96], "h": 2.5, "wall": "hold-enamel", "bright": CLEAN, "lamps": (BULB_WHITE, 2)},          # nobody: a shot here would turn the two guards round
            "Throats": {"sectors": [], "h": 2.4, "wall": "hold-plate", "lamps": (TEAL, 2)},
            "Ring": {"sectors": [], "top": 6.0, "wall": "hold-plate", "lamps": ((*BULB_COLD[:2], 35), 4), "cast": {"imp": 2}},
            "Cell": {"sectors": [], "h": 3.4, "wall": "hold-plate", "bright": FLESH, "lamps": (PINK, 0)},
            "Pockets": {"sectors": [], "h": 2.5, "wall": "hold-plate", "lamps": (RED, 0), "cast": {"kiln": 2}},
            "Spine": {"sectors": [62], "h": 2.4, "wall": "hold-pipes", "bays": ["hold-pipes", "hold-pipes", "hold-melt", "hold-pipes"], "lamps": (TEAL, 2), "cast": {"soldier": 1, "imp": 1}},
            "Receiving": {"sectors": [], "h": 2.8, "wall": "hold-enamel", "bays": ["hold-crate", "hold-enamel", "hold-crate"], "bright": CLEAN, "lamps": (BULB_WHITE, 4), "cast": {"soldier": 1, "imp": 4, "zombie": 1}},
            "Sheeting": {"sectors": [], "h": 2.4, "wall": "hold-sheet", "ceil": "hold-sheet", "lamps": (TEAL, 3)},
            "Aisle": {"sectors": [], "h": 2.5, "wall": "hold-crate", "bays": ["hold-crate", "hold-crate", "hold-plate"], "bright": DIM_RED, "lamps": (RED, 4), "cast": {"imp": 2, "soldier": 1}},
            "Pens": {"sectors": [], "h": 2.3, "wall": "hold-smear", "bright": DIM_RED, "lamps": (RED, 0), "cast": {"imp": 2}},
            "Key office": {"sectors": [], "h": 2.7, "wall": "hold-enamel", "bays": ["hold-enamel", "hold-crate", "hold-enamel"], "bright": AMBER, "lamps": (BULB_AMBER, 3), "cast": {"soldier": 1, "zombie": 1}},
            "Strap store": {"sectors": [], "h": 2.4, "wall": "hold-crate", "bays": ["hold-crate", "hold-sheet", "hold-crate"], "lamps": (TEAL, 3), "cast": {"imp": 1, "soldier": 1}},
            "Measuring stair": {"sectors": [125, 118, 119, 120], "h": 2.5, "wall": "hold-enamel", "lamps": (TEAL, 2), "cast": {"imp": 2, "soldier": 1}},
            "Upper flight": {"sectors": [121, 122, 124], "h": 2.5, "wall": "hold-enamel", "lamps": (TEAL, 1), "cast": {"imp": 1}},
            "Watch room": {"sectors": [], "h": 2.5, "wall": "hold-enamel", "bays": ["hold-enamel", "hold-plate"], "bright": COLD, "lamps": ((*BULB_COLD[:2], 42), 3), "cast": {"soldier": 2, "imp": 2}},
            "Washing floor": {"sectors": [], "top": 3.9, "wall": "hold-enamel", "bays": ["hold-enamel", "hold-enamel", "hold-sheet"], "bright": CLEAN, "lamps": ((*BULB_WHITE[:2], 95), 7), "cast": {"imp": 5, "soldier": 2}},
            "Niche": {"sectors": [], "h": 2.2, "wall": "hold-enamel", "lamps": (RED, 0), "cast": {"imp": 1}},
            "Return": {"sectors": [], "h": 2.4, "wall": "hold-melt", "bays": ["hold-melt", "hold-plate", "hold-melt"], "bright": DIM_RED, "lamps": (RED, 4), "cast": {"imp": 3, "soldier": 1}},
            "Steps": {"sectors": [29, 28, 27, 26, 22, 21, 19], "h": 2.5, "wall": "hold-plate", "lamps": (TEAL, 0)},
            "Lock": {"sectors": [24, 25, 20], "h": 2.9, "wall": "hold-plate", "bright": BLACK, "lamps": (TEAL, 0)},
            "South throat": {"sectors": [], "h": 2.9, "wall": "hold-plate", "bright": BLACK, "lamps": (TEAL, 0)},
            "Drain": {"sectors": [], "h": 2.4, "wall": "rust", "bays": ["hold-plate", "rust", "rust"], "floor": "metal-plate", "ceil": "concrete", "lamps": (GREEN, 3), "cast": {"imp": 2}},
        },
        "undoor": ["door-25"],
        "dig": [
            ("west-way", R(31.5152, 40.3, 33.4545, 42.1), "Receiving", 48, None, {}),
            ("homeway", R(44.2, 69.3333, 46.2, 71.2727), "Key office", 48, "shutter", {}),
            ("drain", R(8.0, 72.8, 12.1212, 75.6), "Drain", 60, None, {"floor": -.5}),
            ("outfall", R(2.0, 69.2, 8.0, 75.6), "Drain", 60, None, {"floor": -.8}),
        ],
        "carve": [
            # the cell: a solid north wall and two posts, three shutters, the inside
            solid([60], 19.7, 71.1, 25.9, 71.7), solid([60], 19.7, 76.1, 20.9, 77.3), solid([60], 24.7, 76.1, 25.9, 77.3),
            room("Cell", [60], 20.85, 76.9, 24.75, 77.27, "cell-s"), room("Cell", [60], 19.73, 71.65, 20.1, 76.15, "cell-w"), room("Cell", [60], 25.5, 71.65, 25.87, 76.15, "cell-e"),
            room("Cell", [60], 20.05, 71.65, 25.55, 76.95, "cell-in"),
            # the ring: two pockets and the way out behind its west wall, and a wall across the short way round until the cell opens
            room("Pockets", [60], 12.05, 69.4, 15.63, 72.1, "pocket-n"), room("Pockets", [60], 15.6, 69.36, 16.1, 72.14, "lid-n"),
            room("Pockets", [60], 12.05, 76.3, 15.63, 78.97, "pocket-s"), room("Pockets", [60], 15.6, 76.26, 16.1, 79.01, "lid-s"),
            room("Drain", [60], 12.05, 72.8, 15.63, 75.6, "mouth"), room("Drain", [60], 15.6, 72.76, 16.1, 75.64, "breach"),
            room("Throats", [60], 19.9, 63.4, 25.7, 67.47, "throat-n"), room("Throats", [60], 29.5, 71.2, 33.5, 77.15, "throat-e"),
            room("South throat", [60], 19.9, 80.9, 25.7, 81.3, "south-gate"), room("South throat", [60], 19.86, 81.27, 25.74, 84.9, "throat-s"),
            room("Throats", [60], 25.75, 67.4, 26.05, 71.14, "ring-wall"),
            room("Ring", [60], 16.05, 67.45, 29.52, 80.92, "ring"),
            # the spine: three half walls, so it is never seen whole
            solid([61], 21.0, 54.4, 23.0, 54.8), solid([61], 22.6, 57.6, 24.6, 58.0), solid([61], 21.0, 60.8, 23.0, 61.2),
            room("Spine", [61], 21.2, 51.8, 24.4, 63.56, "spine"),
            # the crate hall: blocks of crates, then the rooms between them
            solid([48], 22.0, 42.6, 24.0, 46.4), solid([48], 27.6, 45.9, 31.0, 48.1),
            solid([48], 52.7, 48.6, 54.7, 50.6), solid([48], 54.8, 54.2, 56.8, 56.2), solid([48], 52.7, 58.6, 54.7, 60.6), solid([48], 54.8, 63.2, 56.8, 65.0),
            solid([48], 44.3, 61.6, 46.2, 65.4), solid([48], 30.0, 50.0, 32.0, 53.0),
            room("Pens", [48], 56.68, 50.4, 57.0, 52.8, "penlid-a"), room("Pens", [48], 56.97, 50.36, 58.68, 52.84, "pen-a"),      # a crate wide, and on the
            room("Pens", [48], 56.68, 57.6, 57.0, 60.0, "penlid-b"), room("Pens", [48], 56.97, 57.56, 58.68, 60.04, "pen-b"),      # picture's own 2.4 m grid
            room("Receiving", [48], 19.8, 40.19, 33.5, 48.05), room("Receiving", [48], 19.76, 47.95, 25.75, 50.95),
            room("Sheeting", [48], 33.4, 36.3, 39.25, 42.25), room("Sheeting", [48], 36.8, 42.2, 39.25, 44.7), room("Sheeting", [48], 39.2, 40.3, 48.95, 46.2), room("Sheeting", [48], 37.3, 46.15, 48.95, 49.9),
            room("Aisle", [48], 48.9, 46.15, 51.05, 51.6), room("Aisle", [48], 51.0, 44.0, 56.7, 69.4, "aisle"),
            room("Key office", [48], 41.2, 54.4, 42.0, 57.0, "crate-lid"),
            room("Key office", [48], 41.97, 51.8, 47.1, 57.75), room("Key office", [48], 43.0, 57.65, 49.1, 69.4, "office"), room("Key office", [48], 49.0, 65.4, 51.05, 69.4),
            room("Strap store", [48], 27.5, 47.95, 35.45, 55.8), room("Strap store", [48], 33.0, 53.7, 41.25, 57.75),
            # half walls: the gallery, the bulge, the watch room and its bank of screens
            solid([94], 39.9, 71.1, 40.3, 74.4), solid([94], 44.2, 73.9, 44.6, 77.2), solid([94], 48.6, 71.1, 49.0, 73.6), solid([95], 34.2, 74.2, 34.6, 77.2),
            solid([123], 44.6, 82.8, 45.0, 85.1), solid([123], 40.6, 79.4, 41.0, 83.4), solid([111], 43.6, 89.0, 46.8, 89.4),
            room("Watch room", [123], 37.4, 77.7, 49.05, 86.85), room("Watch room", [111], 42.0, 86.7, 49.05, 90.75),
            # the washing floor
            solid([113], 45.4, 96.9, 48.6, 97.3), solid([113], 45.3, 106.0, 48.7, 106.4),
            room("Niche", [112], 50.8, 90.35, 52.9, 90.75, "niche-lid"), room("Niche", [112], 50.8, 88.6, 52.9, 90.4, "niche"),
            room("Washing floor", [109, 110], 44.0, 90.6, 52.9, 96.55), room("Washing floor", [113, 114, 115], 43.0, 96.4, 51.0, 108.2, "pit"),
            room("Washing floor", [116], 39.2, 108.05, 50.0, 111.0),
            # the return and the black corridor
            solid([31], 36.0, 107.9, 36.4, 109.6), solid([31], 31.5, 109.4, 31.9, 111.1), solid([30], 20.9, 101.2, 22.9, 101.6), solid([30], 22.7, 104.2, 24.7, 104.6),
            room("Return", [30, 32], 21.0, 98.6, 24.6, 109.5, "return-n"), room("Return", [30, 31, 32], 22.9, 108.05, 39.35, 111.0),
            solid([19, 21, 22, 26, 27, 28, 29], 19.5, 93.5, 21.0, 98.75), solid([19, 21, 22, 26, 27, 28, 29], 24.6, 93.5, 26.0, 98.75),
            room("Lock", [23], 21.0, 84.8, 24.6, 92.45, "lock"),
        ],
        "floors": {101: -.2424, 62: -.2424}, "plain": [113], "hurt": 5,
        "doors": {"door-104": {"key": None}},
        "closets": [
            lifts(25, "back.reached", 2.0, id="back-wall"), lifts("south-gate", "gate.reached", 1.2),
            *(lifts(c, "cell.open", 1.5) for c in ("cell-s", "cell-w", "cell-e", "ring-wall")), *(lifts(c, "ring.in", 1.2) for c in ("lid-n", "lid-s")),
            lifts("breach", "pockets.dead", 1.2), lifts("homeway", "pickup.key-blue", 2.5), lifts("crate-lid", "office.in", 5.0),
            lifts("penlid-a", "aisle.a", 2.5, face="hold-smear"), lifts("penlid-b", "aisle.b", 2.5, face="hold-smear"), lifts("niche-lid", "pit.in", 2.5, shut=1.4545),
        ],
        "keys": {"key-blue": (46.0, 59.6)},
        "events": {
            "aisle.a": ("aisle", (51, 52.9, 56.7, 54.2)), "aisle.b": ("aisle", (51, 60.6, 56.7, 61.8)), "office.in": ("aisle", (51.1, 65.4, 52.5, 69.3)), "pit.in": ("pit", (43, 97.5, 51, 99)),
            "back.reached": ("return-n", (21, 99.0, 24.6, 100.4)), "gate.reached": (21, (21, 94.3, 24.6, 95.8)), "cell.open": (20, (20.9, 93.1, 24.7, 93.55)),
            "ring.in": [("ring", (25.9, 71.1, 29.5, 77.3), "cell.open"), ("ring", (16.1, 71.1, 19.7, 77.3), "cell.open")],   # past a corner: they come round both ends
        },
        "kills": {"pockets.dead": ("Pockets",)},
        "apart": ("Cell", "Pockets", "Ring", "Upper flight", "Washing floor"), "seam": 2.0, "gap": .45,
        # Two guards with their backs to the way in, watching it.
        "posts": [("soldier", 27.6, 72.6, W), ("soldier", 27.2, 76.3, W),
                  ("imp", 36.0, 39.0, W, True), ("imp", 41.3, 43.8, W, True), ("imp", 45.0, 48.7, W, True), ("imp", 47.3, 45.4, W, True),     # overhead, in the plastic
                  ("imp", 44.8, 67.4, N, "pickup.key-blue"), ("imp", 47.2, 68.0, N, "pickup.key-blue"),                                         # and over the way out with the key
                  ("butcher", 40.2, 55.7, E), ("mauler-iron", 44.5, 104.0, N)],
        # The cell's light, as far as it would reach: a lamp lights only its own zone.
        "glows": [("cell.open", 22.8, 1.2, 78.6, 40), ("cell.open", 27.2, 1.2, 74.2, 40), ("cell.open", 18.4, 1.2, 74.2, 40), ("cell.open", 22.8, .5, 77.1, 14), ("cell.open", 22.8, .5, 82.2, 14), ("cell.open", 22.8, .4, 87.0, 9),
                  # And cold from above along each open side of it, in its own zone: its back is seen from the far end, and this is what wakes it.
                  ("cell.open", 23.6, 3.0, 77.1, 9, PALE), ("cell.open", 19.8, 3.0, 75.6, 6, PALE), ("cell.open", 25.8, 3.0, 72.4, 6, PALE)],
        "health": 7, "health_at": [(48.0, 87.6), (41.5, 109.5)], "barrels": 3, "barrels_at": [(50.0, 101.0)], "quiet": ("Intake", "Cell", "Pockets", "Pens", "Niche", "Throats", "South throat", "Lock", "Steps", "Drain"),
        "pieces": [
            ("held", 22.8, 74.3, S), ("harness", 47.0, 102.0, N), ("box", 29.4, 44.4, S), ("bigbox", 36.5, 56.9, N),
            ("desk", 39.3, 81.4, E), ("desk", 42.6, 80.6, W), ("desk", 45.0, 58.4, N), ("suits", 54.4, 71.3, S), ("marks", 52.85, 78.3, S),
            ("strips", 33.43, 41.2, W), ("strips", 48.93, 47.15, E),     # into the plastic, and out of it
            ("pipes", 24.38, 56.0, W), ("pipes", 24.38, 60.0, W), ("pipes", 21.22, 58.8, E),
            ("gutter", 15.6, 74.2, W),                                                                # what ran off the cell, out to the drain: behind the wall
        ],
    },
}


# ---- geometry on the line soup ----------------------------------------------------------------------------------------
def sides(level: dict, s: int):
    V = level["vertices"]
    return [(V[ln["v"][0]], V[ln["v"][1]]) for ln in level["lines"] if (ln["front"] == s) != (ln.get("back") == s)]


def inside(p, segs) -> bool:
    odd = False
    for (ax, az), (bx, bz) in segs:
        if (az > p[1]) != (bz > p[1]) and p[0] < ax + (p[1] - az) * (bx - ax) / (bz - az):
            odd = not odd
    return odd


def area_of(segs) -> float:
    """Crossing-rule area of a loop soup whose sides may run either way: strips between the vertices' rows."""
    zs = sorted({p[1] for ab in segs for p in ab})
    total = 0.0
    for z0, z1 in zip(zs, zs[1:]):
        m = (z0 + z1) / 2
        xs = sorted(a[0] + (m - a[1]) * (b[0] - a[0]) / (b[1] - a[1]) for a, b in segs if (a[1] > m) != (b[1] > m))
        total += (z1 - z0) * sum(q - p for p, q in zip(xs[::2], xs[1::2]))
    return total


def turned(ln: dict) -> dict:
    """The same line seen from its back side, which becomes the front."""
    out = {**{k: v for k, v in ln.items() if k not in ("back", "walls")}, "v": ln["v"][::-1], "front": ln["back"]}
    walls = ln.get("walls", {})
    if "back" in walls:
        out["walls"] = {"front": walls["back"]}
    return out


def one_sided(ln: dict, gone) -> dict | None:
    """A line once the sectors `gone(s)` names are solid: None when nothing is left to see it."""
    f, b = gone(ln["front"]), "back" not in ln or gone(ln["back"])
    if f and b:
        return None
    if f:
        return turned(ln)
    if "back" in ln and b:
        ln = {k: v for k, v in ln.items() if k != "back"}
        if "walls" in ln:
            ln["walls"] = {k: v for k, v in ln["walls"].items() if k == "front"}
        ln.pop("impass", None)
    return ln


def carve(level: dict, patch, only, into: dict | None) -> None:
    """Take the convex `patch` out of the sectors `only`: solid, or a new sector (`into`: what changes from the first)."""
    V, lines, secs = level["vertices"], level["lines"], level["sectors"]
    new = None
    if into is not None:
        secs.append({**{k: v for k, v in secs[only[0]].items() if not into.get("plain") or k not in ("special", "hurtPerSec", "glow")},
                     **{k: v for k, v in into.items() if k != "plain"}})
        new = len(secs) - 1
    if sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(patch, patch[1:] + patch[:1])) < 0:
        patch = patch[::-1]
    edges = list(zip(patch, patch[1:] + patch[:1]))
    before = {s: sides(level, s) for s in only}
    index = {(round(x, 4), round(z, 4)): i for i, (x, z) in reversed(list(enumerate(V)))}

    def vert(p) -> int:
        k = (round(p[0], 4), round(p[1], 4))
        if k not in index:
            index[k] = len(V)
            V.append(list(k))
        return index[k]
    out, doors = [], {i for d in level.get("doors", []) for i in d["faces"]}
    moved = {}
    for i, ln in enumerate(lines):
        mine = [s for s in (ln["front"], ln.get("back")) if s in only]
        a, b = V[ln["v"][0]], V[ln["v"][1]]
        t0, t1 = 0.0, 1.0
        for (px, pz), (qx, qz) in edges if mine else []:           # Cyrus-Beck: the part of the line in the patch
            nx, nz = -(qz - pz), qx - px
            d0, d1 = (a[0] - px) * nx + (a[1] - pz) * nz, (b[0] - px) * nx + (b[1] - pz) * nz
            if d0 < 0 and d1 < 0:
                t0, t1 = 1.0, 0.0
            elif d0 < 0:
                t0 = max(t0, d0 / (d0 - d1))
            elif d1 < 0:
                t1 = min(t1, d0 / (d0 - d1))
        if not mine or t1 - t0 < 1e-6:
            moved[i] = len(out)
            out.append(ln)
            continue
        if i in doors and new is not None and t0 <= 0 and t1 >= 1:      # a door's whole face: the room behind it only changes its name
            moved[i] = len(out)
        elif i in doors:
            raise ValueError(f"carve {patch[0]}: cuts a door's face (line {i})")
        at = lambda t: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]  # noqa: E731
        ends = [ln["v"][0], *(vert(at(t)) if 0 < t < 1 else ln["v"][t > 0] for t in (t0, t1)), ln["v"][1]]
        for k in range(3):
            if ends[k] == ends[k + 1]:
                continue
            piece = {**ln, "v": [ends[k], ends[k + 1]]}
            if k == 1 and new is not None:
                piece.update({f: new for f in ("front", "back") if piece.get(f) in only})
                if piece["front"] == piece.get("back"):
                    continue
            elif k == 1:
                piece = one_sided(piece, lambda s: s in only)
            if piece:
                out.append(piece)
    for d in level.get("doors", []):
        d["faces"] = [moved[i] for i in d["faces"]]
    # The patch's own outline, wherever it runs through one of the sectors. Its interior is on the left of an edge.
    for s, segs in before.items():
        for (px, pz), (qx, qz) in edges:
            dx, dz = qx - px, qz - pz
            ts = [0.0, 1.0]
            for (ax, az), (bx, bz) in segs:
                ex, ez = bx - ax, bz - az
                den = dx * ez - dz * ex
                if abs(den) > 1e-9:
                    t, u = ((ax - px) * ez - (az - pz) * ex) / den, ((ax - px) * dz - (az - pz) * dx) / den
                    if 0 < t < 1 and -1e-9 <= u <= 1 + 1e-9:
                        ts.append(t)
            ts.sort()
            for t, u in zip(ts, ts[1:]):
                if u - t < 1e-6 or not inside((px + dx * (t + u) / 2, pz + dz * (t + u) / 2), segs):
                    continue
                v = [vert((px + dx * k, pz + dz * k)) for k in (t, u)]
                if v[0] != v[1]:
                    out.append({"v": v if FRONT_RIGHT else v[::-1], "front": s, **({} if new is None else {"back": new})})
    level["lines"] = out


def dig(level: dict, patch, like: int, change: dict) -> int:
    """Open the convex `patch`, which is solid, as a new sector like `like`: a way in wherever its outline lies along a wall."""
    V, lines, secs = level["vertices"], level["lines"], level["sectors"]
    close = lambda v, axis: min((p[axis] for p in V), key=lambda q: abs(q - v))  # noqa: E731
    patch = [tuple(close(c, k) if abs(close(c, k) - c) < .02 else c for k, c in enumerate(p)) for p in patch]
    if sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(patch, patch[1:] + patch[:1])) < 0:
        patch = patch[::-1]
    secs.append({**json.loads(json.dumps({k: v for k, v in secs[like].items() if k not in ("special", "hurtPerSec", "glow")})), **change})
    new = len(secs) - 1

    def vert(p) -> int:
        i = next((i for i, v in enumerate(V) if math.dist(v, p) < 1e-3), None)
        if i is None:
            V.append([round(p[0], 4), round(p[1], 4)])
        return len(V) - 1 if i is None else i
    for p, q in zip(patch, patch[1:] + patch[:1]):
        n = math.dist(p, q)
        ux, uz = (q[0] - p[0]) / n, (q[1] - p[1]) / n
        along = lambda v: (v[0] - p[0]) * ux + (v[1] - p[1]) * uz  # noqa: E731
        met = []
        for i, ln in enumerate(list(lines)):
            a, b = V[ln["v"][0]], V[ln["v"][1]]
            if "back" in ln or ln["front"] == new or any(abs((v[0] - p[0]) * uz - (v[1] - p[1]) * ux) > 5e-3 for v in (a, b)):
                continue
            t0, t1 = along(a), along(b)
            lo, hi = max(0.0, min(t0, t1)), min(n, max(t0, t1))
            if hi - lo < 1e-3:
                continue
            met.append((lo, hi))
            cut = sorted((lo, hi), reverse=t0 > t1)
            ends = [ln["v"][0], *(vert((p[0] + ux * t, p[1] + uz * t)) for t in cut), ln["v"][1]]
            lines += [{**ln, "v": [x, y]} for x, y in (ends[:2], ends[2:]) if x != y]
            lines[i] = {**ln, "v": ends[1:3], "back": new}
        at = 0.0
        for lo, hi in sorted(met) + [(n, n)]:
            if lo - at > 1e-3:
                v = [vert((p[0] + ux * t, p[1] + uz * t)) for t in (at, lo)]
                lines.append({"v": v[::-1] if FRONT_RIGHT else v, "front": new})
            at = max(at, hi)
    return new


FRONT_RIGHT = True    # set from the level: which side of v[0] > v[1] a front sector lies on


def keep(level: dict, kept: list[int]) -> dict[int, int]:
    """Drop every sector not in `kept` and renumber what is left: {old: new}."""
    to = {s: i for i, s in enumerate(kept)}
    lines, moved = [], {}
    for i, ln in enumerate(level["lines"]):
        ln = one_sided(ln, lambda s: s not in to)
        if ln is None:
            continue
        ln = {**ln, "front": to[ln["front"]], **({"back": to[ln["back"]]} if "back" in ln else {})}
        if ln.get("back") == ln["front"]:
            continue
        moved[i] = len(lines)
        lines.append(ln)
    used = sorted({v for ln in lines for v in ln["v"]})
    at = {v: i for i, v in enumerate(used)}
    for ln in lines:
        ln["v"] = [at[v] for v in ln["v"]]
    level["vertices"] = [level["vertices"][v] for v in used]
    level["sectors"] = [level["sectors"][s] for s in kept]
    level["doors"] = [{**d, "sector": to[d["sector"]], "faces": [moved[i] for i in d["faces"]]} for d in level["doors"] if d["sector"] in to]
    level["lines"] = lines
    return to


# ---- a recipe ---------------------------------------------------------------------------------------------------------
def tighten(level_id: str, source: dict) -> dict:
    global FRONT_RIGHT
    spec, level = TIGHT[level_id], json.loads(json.dumps(source))
    rng = random.Random(spec.get("seed", level_id))
    a, b = (level["vertices"][v] for v in next(ln for ln in level["lines"] if "back" not in ln)["v"])
    front = next(ln for ln in level["lines"] if "back" not in ln)["front"]
    n = math.dist(a, b)
    FRONT_RIGHT = inside(((a[0] + b[0]) / 2 + .01 * (b[1] - a[1]) / n, (a[1] + b[1]) / 2 - .01 * (b[0] - a[0]) / n), sides(level, front))
    if "start" in spec:
        x, z, yaw = spec["start"]
        level["start"] = {"pos": [x, 0, z], "yaw": yaw}
    for t in level["triggers"]:
        if t["id"] == "exit" and "exit" in spec:
            t["min"], t["max"] = (list(p) for p in spec["exit"])
    level["pickups"] = [p for p in level["pickups"] if p["item"] not in spec.get("drop", ())]
    areas = {k: {**v, "sectors": list(v["sectors"])} for k, v in spec["areas"].items()}
    for s, f in spec["floors"].items():
        level["sectors"][s]["floor"] = f
    for s in spec["plain"]:
        for k in ("special", "hurtPerSec", "glow"):
            level["sectors"][s].pop(k, None)
        level["sectors"][s]["materials"]["floor"] = "plain"
    level["doors"] = [d for d in level["doors"] if d["id"] not in spec.get("undoor", [])]
    # Ways through solid wall: (name, corners, the area it joins, a sector it is like, what it is: None, "door" or "shutter").
    named: dict[str, int] = {}
    for name, patch, area, like, what, change in spec.get("dig", []):
        named[name] = dig(level, patch, like, change)
        areas[area]["sectors"].append(named[name])
    for name, *_, what, _ in spec.get("dig", []):
        if what == "door":                                 # once both its sides are open
            made, _ = _door_entities({named[name]}, {}, {}, level["lines"], level["vertices"], level["sectors"])
            if not made:
                raise ValueError(f"{name} is no doorway")
            level["doors"].append({**made[0], "id": name})
    number = lambda s: named[s] if isinstance(s, str) else s  # noqa: E731
    for patch, only, into in spec["carve"]:
        count, only = len(level["sectors"]), [number(s) for s in only]
        into = dict(into) if into is not None else None
        area, name = (into.pop("area", None), into.pop("name", None)) if into is not None else (None, None)
        carve(level, patch, only, into)
        if len(level["sectors"]) > count:
            (areas[area] if area else next(x for x in areas.values() if only[0] in x["sectors"]))["sectors"].append(count)
            if name:
                named[name] = count
            if into.get("plain"):
                level["sectors"][count]["materials"] = {**level["sectors"][count]["materials"], "floor": "plain"}
    of = {s: k for k, x in areas.items() for s in x["sectors"]}
    to = keep(level, sorted(of))
    of = {to[s]: k for s, k in of.items()}
    secs = level["sectors"]
    for i, s in enumerate(secs):
        x = areas[of[i]]
        s["ceil"] = round(x["top"] if "top" in x else s["floor"] + x["h"], 4)
        light, tint = x.get("bright", (AMBIENT, TINT))
        s.update(light=light, tint=list(tint))
        acid = s.get("glow") == "acid"
        if acid:
            s["hurtPerSec"] = spec["hurt"]
        elif s.get("special") in ("flicker", "strobe"):
            del s["special"]
        s["materials"] = {"floor": "acid" if acid else family(x.get("floor") or spec.get("flats", BASE)[0]), "ceil": family(x.get("ceil") or spec.get("flats", BASE)[1]),
                          "wall": s["materials"]["wall"] if x.get("lit", True) and s["materials"]["wall"] in LIT else family(x["wall"])}
    for ln in level["lines"]:
        lit = LIT if areas[of[ln["front"]]].get("lit", True) else ()               # an area can lose its light panels
        walls = {side: {k: v for k, v in w.items() if v in lit} for side, w in ln.pop("walls", {}).items()}
        if any(walls.values()):
            ln["walls"] = {k: v for k, v in walls.items() if v}
    # Doors: a leaf no taller than its own opening, and the recipe's wiring.
    for d in level["doors"]:
        change = spec["doors"].get(d["id"], {})
        if "opensOn" in change:
            for k in ("opensOn", "sealed"):
                d.pop(k, None)
            if change["opensOn"]:
                d.update(opensOn=change["opensOn"], sealed=True)
        if "key" in change:
            d.pop("key", None)
            if change["key"]:
                d["key"] = change["key"]
        rooms = [o for ln in level["lines"] if d["sector"] in (ln["front"], ln.get("back")) for o in (ln["front"], ln.get("back")) if o not in (None, d["sector"])]
        s = secs[d["sector"]]
        d["height"] = round(min(2.3, *(secs[o]["ceil"] - s["floor"] for o in rooms)), 4)
        s["ceil"] = round(s["floor"] + d["height"], 4)
    if "start" in spec:
        level["start"]["pos"][1] = secs[next(i for i in range(len(secs)) if inside(level["start"]["pos"][::2], sides(level, i)))]["floor"]
    level["closets"] = [{**{k: v for k, v in c.items() if k != "face"}, "sector": to[number(c["sector"])]} for c in spec["closets"]]
    for c, made in zip(spec["closets"], level["closets"]):        # what it shows, to whoever stands outside it
        for ln in level["lines"] if "face" in c else []:
            if made["sector"] in (ln["front"], ln.get("back")) and "back" in ln:
                side = "back" if ln["front"] == made["sector"] else "front"
                ln.setdefault("walls", {}).setdefault(side, {})["mid"] = family(c["face"])
    level["lifts"] = []
    exit_box = [t for t in level["triggers"] if t["id"] == "exit"]
    level["triggers"] = exit_box + [{"id": f"{e}-{n}" if n else e, "event": e, "once": True, "min": [x0, secs[to[number(s)]]["floor"], z0], "max": [x1, round(secs[to[number(s)]]["floor"] + 2, 4), z1], **({"needs": needs[0]} if needs else {})}
                                    for e, x in spec["events"].items() for n, (s, (x0, z0, x1, z1), *needs) in enumerate(x if isinstance(x, list) else [x])]
    soup = [sides(level, i) for i in range(len(secs))]
    # Zones, as the converter draws them: a closed door or shutter parts two.
    shut = {d["sector"] for d in level["doors"]} | {c["sector"] for c in level["closets"]}
    box = [(min(p[0] for ab in s for p in ab), min(p[1] for ab in s for p in ab), max(p[0] for ab in s for p in ab), max(p[1] for ab in s for p in ab)) for s in soup]
    split, apart = spec.get("zone_m2", 300.0), {i: k for i, k in of.items() if k in spec.get("apart", ())}
    while True:
        zones = _zones(len(secs), [(ln["front"], ln["back"]) for ln in level["lines"] if "back" in ln], shut, [area_of(s) for s in soup], box, split, apart)
        if max(zones) < 29:
            break
        split *= 1.3
    for s, z in zip(secs, zones):
        s["zone"] = z
    for d in level["doors"]:
        d["zones"] = [zones[next(o for o in (level["lines"][i]["front"], level["lines"][i]["back"]) if o != d["sector"])] for i in d["faces"]]
    level["solids"], stood = [], []
    for piece, x, z, yaw in spec.get("pieces", []):
        # A wall piece stands on its wall's line, so its floor is the one just in front of it.
        i = next(i for i, sg in enumerate(soup) if inside((x + .3 * math.sin(yaw), z - .3 * math.cos(yaw)), sg))
        y = secs[i]["floor"]
        stood.append({"piece": piece, "pos": [x, y, z], "yaw": yaw, "room": zones[i] + 1})
        if piece in SOLID:
            half, behind, ahead = SOLID[piece]
            fx, fz = math.sin(yaw), -math.cos(yaw)
            xs, zs = zip(*((x + fx * f - fz * r, z + fz * f + fx * r) for f in (-behind, ahead) for r in (-half, half)))
            level["solids"].append({"min": [round(min(xs), 4), y, round(min(zs), 4)], "max": [round(max(xs), 4), round(min(y + LOW.get(piece, 2.6), secs[i]["ceil"]), 4), round(max(zs), 4)]})
    for p in level["pickups"]:
        if p["item"] in spec.get("keys", {}):
            x, z = spec["keys"][p["item"]]
            p["pos"] = [x, secs[next(i for i, sg in enumerate(soup) if inside((x, z), sg))]["floor"], z]
    place(level, areas, of, soup, rng, spec)
    here = lambda p: next(i for i, sg in enumerate(soup) if inside(p, sg))  # noqa: E731
    for event, x, y, z, power, *tint in spec.get("glows", []):
        level["lights"].append({"pos": [x, round(secs[here((x, z))]["floor"] + y, 3), z], "color": list((tint or [WARM])[0][0]), "power": power, "fixture": "none", "mood": (tint or [WARM])[0][1], "on": event})
    if "kills" in spec:
        level["kills"] = [{"event": e, "spawns": [m["id"] for m in level["spawns"] if of[here(m["pos"][::2])] in names]} for e, names in spec["kills"].items()]
    for p in stood:                                       # the burst tank's sludge lights the floor in front of it, in place of the nearest lamp nobody can see
        if p["piece"] in SHINES:
            (x, y, z), yaw, (off, glow, power) = p["pos"], p["yaw"], SHINES[p["piece"]]
            at = lambda l: next(i for i, sg in enumerate(soup) if inside(l["pos"][::2], sg))
            fill = [l for l in level["lights"] if l["fixture"] == "none" and zones[at(l)] + 1 == p["room"]]
            if fill:
                level["lights"].remove(min(fill, key=lambda l: math.dist(l["pos"], p["pos"])))
            level["lights"].append({"pos": [round(x + off * math.sin(yaw), 3), round(y + 1.0, 3), round(z - off * math.cos(yaw), 3)], "color": glow, "power": power, "fixture": "none", "mood": "glow"})
    for k in ("next", "svg", "palette"):
        level.pop(k, None)
    for z in set(zones):
        lit = [x for x in level["lights"] if zones[next(i for i, s in enumerate(soup) if inside(x["pos"][::2], s))] == z]
        if len(lit) > ZONE_LAMPS:
            names = sorted({of[i] for i in range(len(secs)) if zones[i] == z})
            raise ValueError(f"zone {z} ({', '.join(names)}): {len(lit)} lamps, over {ZONE_LAMPS}")
    level.update(id=level_id, name=spec["name"], fog=FOG)
    level["guide"] = doom_route.guide(fought(level), [])
    level["wear"] = True                                  # acid beside the pools, rust runs, growth (sector-wear.ts)
    bays(level, areas, of)
    return level, stood


def fought(level: dict) -> dict:
    """The level as the route check should read it: everyone who must die has to be reached first, where the check would take the kill as given."""
    at, boxes = {m["id"]: m["pos"] for m in level["spawns"]}, []
    for k in level.get("kills", []):
        if not k["spawns"]:
            raise ValueError(f"nobody has to die for {k['event']}: the game would fire it at once")
        box = lambda p: {"once": True, "min": [p[0] - .1, p[1], p[2] - .1], "max": [p[0] + .1, p[1] + 2, p[2] + .1]}  # noqa: E731
        each = [f"{k['event']}#{m}" for m in k["spawns"]]
        boxes += [{"id": e, "event": e, **box(at[m])} for e, m in zip(each, k["spawns"])]
        boxes += [{"id": f"{e}-all", "event": k["event"], "needs": each, **box(at[m])} for e, m in zip(each, k["spawns"])]      # whoever falls last
    return {**level, "kills": [], "fought": [k["event"] for k in level["kills"]], "triggers": level["triggers"] + boxes} if boxes else level


def bays(level: dict, areas: dict, of: dict) -> None:
    """Cut the long outer walls every BAY and hang each area's surfaces along them in turn. Run last: it adds lines."""
    V, turn = level["vertices"], dict.fromkeys(areas, 0)
    shut = {d["sector"] for d in level["doors"]} | {c["sector"] for c in level["closets"]}
    faces = {f for d in level["doors"] for f in d.get("faces", [])}
    for n_line, ln in enumerate(list(level["lines"])):
        name = of[ln["front"]]
        row = areas[name].get("bays")
        if not row or n_line in faces or "back" in ln or ln["front"] in shut or ln.get("walls") or level["sectors"][ln["front"]]["materials"]["wall"] in LIT:
            continue
        a, b = ln["v"]
        (ax, az), (bx, bz) = V[a], V[b]
        n = math.hypot(bx - ax, bz - az)
        if n < BAY / 2:
            continue
        at = (ax * (bx - ax) + az * (bz - az)) / n                 # the game lays a wall's picture from here
        cuts = [c for c in (k * BAY - at for k in range(math.ceil(at / BAY), math.ceil((at + n) / BAY))) if BAY / 2 <= c <= n - BAY / 2]
        stops = [a]
        for c in cuts:
            V.append([round(ax + (bx - ax) * c / n, 4), round(az + (bz - az) * c / n, 4)])
            stops.append(len(V) - 1)
        stops.append(b)
        for k, v in enumerate(zip(stops, stops[1:])):
            piece = ln if k == 0 else {**ln}
            piece["v"] = list(v)
            if k:
                level["lines"].append(piece)
            piece["walls"] = {"front": {"mid": family(row[turn[name] % len(row)])}}
            turn[name] += 1


def place(level: dict, areas: dict, of: dict, soup: list, rng, spec: dict) -> None:
    """The cast, the lamps, the health and the barrels, by area."""
    V, secs = level["vertices"], level["sectors"]
    floor = lambda p: next((i for i, s in enumerate(soup) if inside(p, s)), None)  # noqa: E731
    # A shut shutter is a wall until it opens: a flyer whose body reached under one could not move at all.
    shut = {d["sector"] for d in level["doors"]} | {c["sector"] for c in level["closets"]}
    solid = [(V[ln["v"][0]], V[ln["v"][1]]) for ln in level["lines"]
             if "back" not in ln or ln.get("impass") or (ln["front"] in shut) != (ln["back"] in shut) or abs(secs[ln["front"]]["floor"] - secs[ln["back"]]["floor"]) > .3
             or "acid" in {secs[ln["front"]].get("glow"), secs[ln["back"]].get("glow")}]
    for b in level.get("solids", []):                             # a set piece is four walls, and its diagonals so that nothing stands inside
        (x0, _, z0), (x1, _, z1) = b["min"], b["max"]
        solid += [((x0, z0), (x1, z0)), ((x1, z0), (x1, z1)), ((x1, z1), (x0, z1)), ((x0, z1), (x0, z0)), ((x0, z0), (x1, z1)), ((x1, z0), (x0, z1))]
    walls = [ln for ln in level["lines"] if "back" not in ln]
    doorways = [(d["a"], d["b"]) for d in level["doors"]]
    seams = [(ln["front"], ln["back"], V[ln["v"][0]], V[ln["v"][1]]) for ln in level["lines"]
             if "back" in ln and secs[ln["front"]]["zone"] != secs[ln["back"]]["zone"]]
    start, taken = level["start"]["pos"][::2], [level["start"]["pos"][::2]] + [p["pos"][::2] for p in level["pickups"] if p["item"].startswith("key")]
    far = lambda p, segs: min((doom_route._seg_dist(p, *s) for s in segs), default=99)  # noqa: E731

    def spot(name: str, clear: float, apart: float):
        """The point of an area's dry floor with most room round it and furthest from what is already placed."""
        ids = [i for i, k in of.items() if k == name and not secs[i].get("glow") and i not in shut]
        pts = []
        for i in ids:
            xs, zs = [p[0] for ab in soup[i] for p in ab], [p[1] for ab in soup[i] for p in ab]
            for _ in range(160):
                p = (rng.uniform(min(xs), max(xs)), rng.uniform(min(zs), max(zs)))
                if inside(p, soup[i]) and far(p, solid) >= clear and far(p, doorways) >= 1.6 and min(math.dist(p, t) for t in taken) >= apart:
                    pts.append((min(4, far(p, solid)) + .5 * min(8, min(math.dist(p, t) for t in taken)) + rng.random(), p, i))
        if not pts:
            return None
        _, p, i = max(pts)
        taken.append(p)
        return [round(p[0], 3), secs[i]["floor"], round(p[1], 3)]
    level["spawns"] = []
    for kind, x, z, yaw, *perch in spec.get("posts", []):
        if floor((x, z)) is None:
            raise ValueError(f"a {kind} posted in a wall at {x}, {z}")
        level["spawns"].append({"id": f"m{len(level['spawns'])}", "kind": kind, "pos": [x, secs[floor((x, z))]["floor"], z], "yaw": yaw,
                                "face": round(math.pi - yaw, 4), **({"perch": perch[0]} if perch else {})})
        taken.append((x, z))
    for name, x in areas.items():
        for kind, count in x.get("cast", {}).items():
            for _ in range(count):
                pos = spot(name, CLEAR.get(kind, .7), 1.8)
                if pos is None:
                    raise ValueError(f"no room for a {kind} in {name}")
                level["spawns"].append({"id": f"m{len(level['spawns'])}", "kind": kind, "pos": pos, "yaw": 0.0})
    level["pickups"] = [p for p in level["pickups"] if p["item"].startswith("key") and floor(p["pos"][::2]) is not None]
    rooms = [k for k in areas if k not in spec.get("quiet", ("start", "ambush", "cell", "pit", "stair", "exit"))]
    for i, (x, z) in enumerate(spec.get("health_at", [])):
        level["pickups"].append({"id": f"health-at-{i}", "item": "health", "pos": [x, secs[floor((x, z))]["floor"], z]})
        taken.append((x, z))
    for i in range(spec["health"]):
        if pos := spot(rooms[(i * 5 + 3) % len(rooms)], .5, 1.5):
            level["pickups"].append({"id": f"health-{i}", "item": "health", "pos": pos})
    level["barrels"] = []
    for i, (x, z) in enumerate(spec.get("barrels_at", [])):
        level["barrels"].append({"id": f"b-at-{i}", "pos": [x, secs[floor((x, z))]["floor"], z]})
        taken.append((x, z))
    for i in range(spec["barrels"]):
        if pos := spot(rooms[(i * 7 + 1) % len(rooms)], .55, 2.2):
            level["barrels"].append({"id": f"b{i}", "pos": pos})
    # Lamps: half a metre off a wall, low or under the ceiling. One lights only its own zone, so none near an open seam.
    level["lights"] = []
    for name, x in areas.items():
        (colour, mood, power), count = x["lamps"]
        if mood == "bulb":
            hung: list = []
            for _ in range(count):
                best = None
                for i in (i for i, k in of.items() if k == name and i not in shut):
                    xs, zs = [p[0] for ab in soup[i] for p in ab], [p[1] for ab in soup[i] for p in ab]
                    for _ in range(120):
                        p = (rng.uniform(min(xs), max(xs)), rng.uniform(min(zs), max(zs)))
                        if inside(p, soup[i]) and far(p, [(V[ln["v"][0]], V[ln["v"][1]]) for ln in walls]) > .9 and far(p, [(a, b) for f, g, a, b in seams if f not in shut and g not in shut]) >= spec.get("seam", 0):
                            score = min([math.dist(p, o) for o in hung] or [far(p, solid)])
                            best = max(best or (score, p, i), (score, p, i))
                if best is None or (hung and best[0] < 2.5):
                    break
                _, p, i = best
                hung.append(p)
                level["lights"].append({"pos": [round(p[0], 3), round(secs[i]["ceil"] - .3, 3), round(p[1], 3)], "color": list(colour), "power": power, "fixture": "bulb", "mood": "glow"})
            continue
        at = []
        for ln in walls:
            i = ln["front"]
            if of[i] != name or i in shut:
                continue
            (ax, az), (bx, bz) = V[ln["v"][0]], V[ln["v"][1]]
            n = math.hypot(bx - ax, bz - az)
            for k in range(1, int(n) + 1):
                t = (k - .5) / int(n) if int(n) else .5
                for side in (1, -1):
                    p = (ax + (bx - ax) * t + side * .5 * (bz - az) / n, az + (bz - az) * t - side * .5 * (bx - ax) / n)
                    j = floor(p)
                    if j is None or of[j] != name or j in shut:
                        continue
                    if far(p, [(V[w["v"][0]], V[w["v"][1]]) for w in walls]) >= spec.get("gap", 0) and all(far(p, [(a, b)]) > 3 for f, g, a, b in seams if f not in shut and g not in shut and secs[j]["zone"] in (secs[f]["zone"], secs[g]["zone"])):
                        at.append((p, j))
        mine: list = []
        for i in (i for i, k in of.items() if k == name and secs[i].get("glow") == "acid"):   # the acid lights its own room
            xs, zs = [p[0] for ab in soup[i] for p in ab], [p[1] for ab in soup[i] for p in ab]
            pts = [p for p in ((rng.uniform(min(xs), max(xs)), rng.uniform(min(zs), max(zs))) for _ in range(200)) if inside(p, soup[i])]
            if pts:
                p = max(pts, key=lambda p: far(p, soup[i]))
                level["lights"].append({"pos": [round(p[0], 3), round(secs[i]["floor"] + .9, 3), round(p[1], 3)], "color": [.50, .95, .16], "power": 12, "fixture": "none", "mood": "glow"})
        for _ in range(count):
            if not at:
                break
            p, j = max(at, key=lambda q: (min([math.dist(q[0], o) for o in mine] or [0]), q[0]))
            if mine and min(math.dist(p, o) for o in mine) < 3.5:
                break
            mine.append(p)
            y = secs[j]["floor"] + .55 if len(level["lights"]) % 3 == 0 else min(secs[j]["ceil"] - .45, secs[j]["floor"] + 2.6)
            level["lights"].append({"pos": [round(p[0], 3), round(y, 3), round(p[1], 3)], "color": list(colour), "power": round(power * POWER, 1), "fixture": "none", "mood": mood})


BODY_M = .3                       # the player is .32 round, and a grid point is not quite where they would stand


def walk(level: dict, grid: float = .25, shut=frozenset()) -> set:
    """Grid points a body can get to from the start, every door open but the sectors `shut`. doom_route.flood goes sector by sector, so a cut
    that parts one sector in two is invisible to it; here a step is refused by the line it crosses."""
    V, secs = level["vertices"], level["sectors"]
    near: dict[tuple, list] = {}
    for ln in level["lines"]:
        a, b = V[ln["v"][0]], V[ln["v"][1]]
        for i in range(int(min(a[0], b[0]) - 1), int(max(a[0], b[0]) + 1) + 1):
            for j in range(int(min(a[1], b[1]) - 1), int(max(a[1], b[1]) + 1) + 1):
                near.setdefault((i, j), []).append((a, b, ln))
    turn = lambda a, b, p: (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])  # noqa: E731
    at = lambda c: (sx + c[0] * grid + .003, sz + c[1] * grid + .0017)  # noqa: E731

    solid = lambda ln: "back" not in ln or ln.get("impass") or ln["front"] in shut or ln["back"] in shut  # noqa: E731
    fits = lambda ln: min(secs[ln["front"]]["ceil"], secs[ln["back"]]["ceil"]) - max(secs[ln["front"]]["floor"], secs[ln["back"]]["floor"]) >= doom_route.SECTOR_HEADROOM_M  # noqa: E731

    def stops(ln, a, b, p, q) -> bool:
        """Whether the game keeps a body, going from q to p, clear of this line: a wall, too low an opening, or a ledge up from p's
        side (but whoever has just dropped off it is let go)."""
        if solid(ln) or not fits(ln):
            return True
        if doom_route._seg_dist(q, a, b) < BODY_M or (turn(a, b, p) > 0) != (turn(a, b, q) > 0):
            return False
        here, there = (ln["front"], ln["back"]) if (turn(a, b, p) < 0) == FRONT_RIGHT else (ln["back"], ln["front"])
        return secs[there]["floor"] - secs[here]["floor"] > doom_route.SECTOR_STEP_M

    def free(p, q) -> bool:
        for a, b, ln in near.get((int(p[0]), int(p[1])), []):
            side = turn(a, b, p)
            if (side > 0) == (turn(a, b, q) > 0) or (turn(p, q, a) > 0) == (turn(p, q, b) > 0):
                continue
            if solid(ln):
                return False
            here, there = (ln["front"], ln["back"]) if (side < 0) == FRONT_RIGHT else (ln["back"], ln["front"])
            f, g = secs[here], secs[there]
            if g["floor"] - f["floor"] > doom_route.SECTOR_STEP_M or min(f["ceil"], g["ceil"]) - max(f["floor"], g["floor"]) < doom_route.SECTOR_HEADROOM_M:
                return False
        return True
    boxes = [(b["min"][0] - .3, b["min"][2] - .3, b["max"][0] + .3, b["max"][2] + .3) for b in level.get("solids", [])]
    # A body, not a point: two rooms that only touch through a crack between two walls are not joined.
    narrow = lambda p, q: any(doom_route._seg_dist(p, a, b) < BODY_M and stops(ln, a, b, p, q) for a, b, ln in near.get((int(p[0]), int(p[1])), []))  # noqa: E731
    blocked = lambda p, q: any(x0 < p[0] < x1 and z0 < p[1] < z1 for x0, z0, x1, z1 in boxes) or narrow(p, q)  # noqa: E731
    sx, _, sz = level["start"]["pos"]
    (x0, z0), (x1, z1) = ([f(v[i] for v in V) + pad for i in (0, 1)] for f, pad in ((min, -1), (max, 1)))
    seen, todo = {(0, 0)}, [(0, 0)]
    while todo:
        c = todo.pop()
        for d in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            n = (c[0] + d[0], c[1] + d[1])
            if n not in seen and not blocked(at(n), at(c)) and free(at(c), at(n)):
                if not (x0 < at(n)[0] < x1 and z0 < at(n)[1] < z1):
                    raise ValueError(f"a sector's outline is open: walked out of the map at {at(n)}")
                seen.add(n)
                todo.append(n)
    return {at(c) for c in seen}


def walk_through(level: dict) -> set:
    """walk(), with the locks: from the start with everything shut, open what has been reached, and go again. The flood opens the
    locks too but cannot see a wall that parts one sector, and walk() alone sees it and takes it as open."""
    locks = {d["sector"]: f"key-{d['key']}" for d in level.get("doors", []) if d.get("key")}
    locks |= {c["sector"]: c["opensOn"].removeprefix("pickup.") for c in level.get("closets", [])}
    gives = [(p["item"], p["pos"][0], p["pos"][0], p["pos"][2], p["pos"][2], []) for p in level["pickups"] if p["item"].startswith("key-")]
    for t in level["triggers"]:
        needs = t.get("needs") or []
        gives.append((t["event"], t["min"][0], t["max"][0], t["min"][2], t["max"][2], [n.removeprefix("pickup.") for n in ([needs] if isinstance(needs, str) else needs)]))
    have: set = set()
    while True:
        floor = walk(level, shut=frozenset(s for s, w in locks.items() if w not in have))
        before = set(have)
        near = {g: any(x0 - .4 < x < x1 + .4 and z0 - .4 < z < z1 + .4 for x, z in floor) for g in range(len(gives)) for _, x0, x1, z0, z1, _ in [gives[g]] if gives[g][0] not in have}
        while new := {gives[g][0] for g, ok in near.items() if ok and have.issuperset(gives[g][5])} - have:
            have |= new
        if have == before:
            return floor


def check(level: dict) -> str:
    level = fought(level)
    r = doom_route.flood(level)
    bad = [k for k, v in {"exit": not r["exit_reached"], "dead ends": r["dead_ends"], "locked": r["still_locked"], "spawns": r["spawns"][0] != r["spawns"][1]}.items() if v]
    floor = walk_through(level)
    for t in level["spawns"] + level["pickups"] + [{"id": t["id"], "pos": [(t["min"][0] + t["max"][0]) / 2, 0, (t["min"][2] + t["max"][2]) / 2]} for t in level["triggers"]]:
        if not any(abs(x - t["pos"][0]) < .6 and abs(z - t["pos"][2]) < .6 for x, z in floor):
            bad.append(f"no way on foot to {t['id']}")
    bare = json.loads(json.dumps(level))
    bare["pickups"] = []
    if doom_route.flood(bare)["exit_reached"]:
        bad.append("the exit needs no key")
    text = (f"{level['id']}: {sum(area_of(sides(level, i)) for i in range(len(level['sectors']))):.0f} m2, {len(level['sectors'])} sectors, "
            f"{max(s['zone'] for s in level['sectors']) + 1} zones, {len(level['doors'])} doors, {len(level['spawns'])} monsters, {len(level['lights'])} lamps, unlocked {r['unlocked']}")
    if bad:
        raise ValueError(f"{text}\nroute check failed: {bad} dead {r['dead_ends'][:5]} locked {r['still_locked']} spawns {r['spawns']} blocked {r['blocked'][:12]}")
    return text


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--only", nargs="+", choices=TIGHT, default=list(TIGHT))
    ap.add_argument("--no-art", action="store_true", help="leave the set pieces' file as it is (it takes Blender)")
    a = ap.parse_args()
    for i in a.only:
        level, stood = tighten(i, json.loads((LEVELS / f"{TIGHT[i]['from']}.level.json").read_text()))
        text = check(level)
        art = LEVELS / f"{i}.art.glb"
        if stood and not a.no_art:
            with tempfile.TemporaryDirectory() as tmp:
                (Path(tmp) / "place.json").write_text(json.dumps(stood))
                subprocess.run([BLENDER, "--background", "--factory-startup", "--python-exit-code", "1", "--python", f"assets-source/{TIGHT[i].get('kit', 'refinery-kit')}/build.py", "--",
                                "--place", f"{tmp}/place.json", "--out", str(art)], check=True, stdout=subprocess.DEVNULL)
        # The game will not start on a level that names a file it does not have, and boxes nobody can see are worse than none.
        if stood and art.exists():
            level["art"] = art.name
        else:
            level["solids"] = []
        (LEVELS / f"{i}.level.json").write_text(json.dumps(level, separators=(",", ":")))
        print(text)


if __name__ == "__main__":
    main()
