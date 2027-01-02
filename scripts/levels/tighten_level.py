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
from doom_map import _zones  # noqa: E402

LEVELS = Path("public/assets/levels")
AMBIENT, TINT, FOG = .5, [.7, 1.1, 1.1], {"near": 5.0, "far": 32.0, "color": [.002, .005, .005]}
TEAL, GREEN, RED, FIRE, WHITE = ((.13, .80, .74), "glow", 7), ((.45, .95, .30), "glow", 7), ((1, .10, .06), "glow", 9), ((1, .50, .18), "fire", 7), ((.75, .9, 1), "glow", 6)
# A bright room (owner, 2027-01-01: some, mixed in among the dark ones): its own ambient level and colour over the lamps.
# Its lamps are bulbs hung over the floor: bright enough to light the walls from the room, so their relief still shows.
CLEAN, AMBER, COLD = (1, [1.7, 1.8, 1.8]), (1, [2.5, 1.35, .65]), (1, [1.3, 1.65, 1.9])
EMBER = (1, [2.6, 1.3, .8])        # the rock tunnel: dark stone, so a strong warm fill and no bulbs
BULB_CLEAN, BULB_AMBER, BULB_COLD = ((.92, 1, 1), "bulb", 45), ((1, .50, .16), "bulb", 95), ((.68, .9, 1), "bulb", 80)
LIT = {"light-panel", "fluorescent", "viewscreen", "screen-bank", "exit-sign"}   # self-lit walls stay as they are
POWER = 1.8                       # these rooms are wider than a maze's: brighter lamps, further apart
ZONE_LAMPS = 8                    # the cheap tier's limit (level-tier.ts)
CLEAR = {"mauler-iron": 1.1}      # m from a wall or a ledge; everything else .7
BASE = ("paint-base-floor", "paint-base-ceiling")

BAY = 2.4                         # m: half a painted picture, so its panel seams fall on the cuts
PAINTED = ("panel", "rib", "console")


def family(name: str) -> str:
    """A recipe's surface name as the game's: the SD-painted ones by their short names, the rest as they are."""
    return f"paint-base-{name}" if name in PAINTED else f"paint-{name}" if name.startswith("hive-") else name


# `bays` are the walls in turn, one every BAY; `floor` and `ceil` are the painted base's unless named.
# An area: the sectors it takes in, its ceiling height over each floor, its wall, its lamp and how many, its cast; `bright`
# lights the room itself.
# carve: (corners, sectors it may cut, what the patch becomes: None is solid, else changes to the sector it was).
N, E, S, W = 0.0, math.pi / 2, math.pi, -math.pi / 2
SOLID = {"tank": 1.2, "specimen": .5, "specimen-broken": .5}     # half a side of the box that stops a body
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
        if i in doors:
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
    areas = {k: {**v, "sectors": list(v["sectors"])} for k, v in spec["areas"].items()}
    for s, f in spec["floors"].items():
        level["sectors"][s]["floor"] = f
    for s in spec["plain"]:
        for k in ("special", "hurtPerSec", "glow"):
            level["sectors"][s].pop(k, None)
        level["sectors"][s]["materials"]["floor"] = "plain"
    for patch, only, into in spec["carve"]:
        count = len(level["sectors"])
        carve(level, patch, only, into)
        if len(level["sectors"]) > count:
            next(x for x in areas.values() if only[0] in x["sectors"])["sectors"].append(count)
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
        elif s.get("special") == "flicker":
            del s["special"]
        s["materials"] = {"floor": "acid" if acid else family(x["floor"]) if "floor" in x else BASE[0], "ceil": family(x["ceil"]) if "ceil" in x else BASE[1],
                          "wall": s["materials"]["wall"] if s["materials"]["wall"] in LIT else family(x["wall"])}
    for ln in level["lines"]:
        walls = {side: {k: v for k, v in w.items() if v in LIT} for side, w in ln.pop("walls", {}).items()}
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
        rooms = [o for ln in level["lines"] if d["sector"] in (ln["front"], ln.get("back")) for o in (ln["front"], ln.get("back")) if o not in (None, d["sector"])]
        s = secs[d["sector"]]
        d["height"] = round(min(2.3, *(secs[o]["ceil"] - s["floor"] for o in rooms)), 4)
        s["ceil"] = round(s["floor"] + d["height"], 4)
    level["closets"] = [{**c, "sector": to[c["sector"]]} for c in spec["closets"]]
    level["lifts"] = []
    exit_box = [t for t in level["triggers"] if t["id"] == "exit"]
    level["triggers"] = exit_box + [{"id": e, "event": e, "once": True, "min": [x0, secs[to[s]]["floor"], z0], "max": [x1, round(secs[to[s]]["floor"] + 2, 4), z1]}
                                    for e, (s, (x0, z0, x1, z1)) in spec["events"].items()]
    soup = [sides(level, i) for i in range(len(secs))]
    # Zones, as the converter draws them: a closed door or shutter parts two.
    shut = {d["sector"] for d in level["doors"]} | {c["sector"] for c in level["closets"]}
    box = [(min(p[0] for ab in s for p in ab), min(p[1] for ab in s for p in ab), max(p[0] for ab in s for p in ab), max(p[1] for ab in s for p in ab)) for s in soup]
    split = 300.0
    while True:
        zones = _zones(len(secs), [(ln["front"], ln["back"]) for ln in level["lines"] if "back" in ln], shut, [area_of(s) for s in soup], box, split)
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
            k = SOLID[piece]
            level["solids"].append({"min": [round(x - k, 4), y, round(z - k, 4)], "max": [round(x + k, 4), round(min(y + 2.6, secs[i]["ceil"]), 4), round(z + k, 4)]})
    place(level, areas, of, soup, rng, spec)
    for p in stood:                                       # the burst tank's sludge lights the floor in front of it, in place of the nearest lamp nobody can see
        if p["piece"] == "tank":
            (x, y, z), yaw = p["pos"], p["yaw"]
            at = lambda l: next(i for i, sg in enumerate(soup) if inside(l["pos"][::2], sg))
            fill = [l for l in level["lights"] if l["fixture"] == "none" and zones[at(l)] + 1 == p["room"]]
            if fill:
                level["lights"].remove(min(fill, key=lambda l: math.dist(l["pos"], p["pos"])))
            level["lights"].append({"pos": [round(x + 1.9 * math.sin(yaw), 3), round(y + 1.0, 3), round(z - 1.9 * math.cos(yaw), 3)], "color": [.50, .95, .16], "power": 16, "fixture": "none", "mood": "glow"})
    for k in ("next", "svg", "palette"):
        level.pop(k, None)
    for z in set(zones):
        lit = [x for x in level["lights"] if zones[next(i for i, s in enumerate(soup) if inside(x["pos"][::2], s))] == z]
        if len(lit) > ZONE_LAMPS:
            raise ValueError(f"zone {z}: {len(lit)} lamps, over {ZONE_LAMPS}")
    level.update(id=level_id, name=spec["name"], fog=FOG)
    level["guide"] = doom_route.guide(level, [])
    level["wear"] = True                                  # acid beside the pools, rust runs, growth (sector-wear.ts)
    bays(level, areas, of)
    return level, stood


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
    for name, x in areas.items():
        for kind, count in x.get("cast", {}).items():
            for _ in range(count):
                pos = spot(name, CLEAR.get(kind, .7), 1.8)
                if pos is None:
                    raise ValueError(f"no room for a {kind} in {name}")
                level["spawns"].append({"id": f"m{len(level['spawns'])}", "kind": kind, "pos": pos, "yaw": 0.0})
    level["pickups"] = [p for p in level["pickups"] if p["item"].startswith("key") and floor(p["pos"][::2]) is not None]
    rooms = [k for k in areas if k not in ("start", "ambush", "cell", "pit", "stair", "exit")]
    for i in range(spec["health"]):
        if pos := spot(rooms[(i * 5 + 3) % len(rooms)], .5, 1.5):
            level["pickups"].append({"id": f"health-{i}", "item": "health", "pos": pos})
    level["barrels"] = []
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
                        if inside(p, soup[i]) and far(p, [(V[ln["v"][0]], V[ln["v"][1]]) for ln in walls]) > .9:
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
                    if all(far(p, [(a, b)]) > 3 for f, g, a, b in seams if f not in shut and g not in shut and secs[j]["zone"] in (secs[f]["zone"], secs[g]["zone"])):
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


def walk(level: dict, grid: float = .25) -> set:
    """Grid points a body can get to from the start, every door open. doom_route.flood goes sector by sector, so a cut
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

    def free(p, q) -> bool:
        for a, b, ln in near.get((int(p[0]), int(p[1])), []):
            side = turn(a, b, p)
            if (side > 0) == (turn(a, b, q) > 0) or (turn(p, q, a) > 0) == (turn(p, q, b) > 0):
                continue
            if "back" not in ln or ln.get("impass"):
                return False
            here, there = (ln["front"], ln["back"]) if (side < 0) == FRONT_RIGHT else (ln["back"], ln["front"])
            f, g = secs[here], secs[there]
            if g["floor"] - f["floor"] > doom_route.SECTOR_STEP_M or min(f["ceil"], g["ceil"]) - max(f["floor"], g["floor"]) < doom_route.SECTOR_HEADROOM_M:
                return False
        return True
    boxes = [(b["min"][0] - .3, b["min"][2] - .3, b["max"][0] + .3, b["max"][2] + .3) for b in level.get("solids", [])]
    blocked = lambda p: any(x0 < p[0] < x1 and z0 < p[1] < z1 for x0, z0, x1, z1 in boxes)  # noqa: E731
    sx, _, sz = level["start"]["pos"]
    seen, todo = {(0, 0)}, [(0, 0)]
    while todo:
        c = todo.pop()
        for d in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            n = (c[0] + d[0], c[1] + d[1])
            if n not in seen and not blocked(at(n)) and free(at(c), at(n)):
                seen.add(n)
                todo.append(n)
    return {at(c) for c in seen}


def check(level: dict) -> str:
    r = doom_route.flood(level)
    bad = [k for k, v in {"exit": not r["exit_reached"], "dead ends": r["dead_ends"], "locked": r["still_locked"], "spawns": r["spawns"][0] != r["spawns"][1]}.items() if v]
    floor = walk(level)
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
                subprocess.run([BLENDER, "--background", "--factory-startup", "--python-exit-code", "1", "--python", "assets-source/refinery-kit/build.py", "--",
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
