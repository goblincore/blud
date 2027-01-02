#!/usr/bin/env python3
"""Turn a piece of a Corridor 7 floor (the Corridoom GZDoom port's maps) into a Blud sector level.

    python3 scripts/levels/c7_map.py <pack>/maps --out public/assets/levels [--only c7-base] [--svg <dir>]

Corridor 7 (Capstone, 1994) is a Wolfenstein-style grid: 64 x 64 cells, one height, doors a cell wide. The layout is all
this takes: where the walls and doors are. Heights, materials, light, monsters, keys, start and exit are ours (LEVELS
below), because the experiment is how a tight maze plays here, not the original game. Output is derived from a commercial
game's maps: gitignored, a local placeholder like the Doom conversions.

A cell is 2.4 m. Everything sits on a 0.48 m lattice (five units a cell), so a door is a slab one unit deep in the middle
of its cell and the painted 4.8 m textures always break on a cell edge.
"""
from __future__ import annotations

import argparse
import json
import random
import re
import struct
import sys
from collections import deque
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import doom_route  # noqa: E402
from doom_map import _zones, write_svg  # noqa: E402

GRID, UNIT, CELL_U = 64, 0.48, 5
CELL = UNIT * CELL_U
DOOR_H = 2.3
SIDES = ((1, 0), (-1, 0), (0, 1), (0, -1))
MAX_RECT = 6                      # cells: a sector's longest side

# window: x, y, w, h in cells. start: cell in the source grid (None = the map's own player start).
LEVELS = {
    "c7-base": {"map": "MAP08", "name": "Corridor 7: Base", "window": (26, 4, 32, 26), "start": (26, 20), "theme": "base", "next": "c7-junctions"},
    "c7-junctions": {"map": "MAP15", "name": "Corridor 7: Junctions", "window": (26, 14, 26, 32), "start": None, "theme": "keep", "next": "c7-hive"},
    "c7-hive": {"map": "MAP29", "name": "Corridor 7: Hive", "window": (14, 26, 28, 28), "start": (14, 33), "theme": "hive"},
    "c7-floor1": {"map": "MAP01", "name": "Corridor 7: Whole floor", "window": (0, 0, 64, 64), "start": None, "theme": "base"},
}
# A theme's surfaces (painted-surfaces.ts families), lamps (weight, colour, flicker kind, power) and cast (weight by place).
# The light is the Rooms' (owner, 2027-01-01): next to no ambient, one cold colour for nearly everything, and a few low
# lamps close to a wall, so they rake its relief. The torch does the rest. A warm or red room is the exception.
THEMES = {
    "base": {
        "hall": ("paint-base-rib", "paint-base-floor", "paint-base-ceiling"),
        "rooms": [("paint-base-panel", 5), ("paint-base-console", 2)],
        "moods": [(6, (.13, .80, .74), "glow", 7), (2, (.55, .95, .62), "glow", 6), (1, (1, .10, .06), "glow", 9), (1, (1, .55, .20), "fire", 7)],
        "corridor": [("zombie", 3), ("soldier", 4), ("butcher", 2), ("flayer", 2)],
        "room": [("soldier", 4), ("imp", 3), ("butcher", 2), ("zombie", 2)],
        "ambient": (.55, 1.1, 1.1), "fog": (.002, .005, .005),
    },
    "keep": {
        "hall": ("paint-keep-rubble", "paint-keep-floor", "paint-keep-ceiling"),
        "rooms": [("paint-keep-block", 3), ("paint-keep-rubble", 2)],
        "moods": [(5, (.12, .74, .68), "glow", 7), (3, (1, .46, .14), "fire", 7), (1, (.40, .95, .45), "glow", 6)],
        "corridor": [("zombie", 3), ("butcher", 3), ("flayer", 3), ("cultist", 1)],
        "room": [("imp", 4), ("butcher", 2), ("flayer", 2), ("zombie", 2)],
        "ambient": (.6, 1.05, .95), "fog": (.002, .005, .004),
    },
    "hive": {
        "hall": ("paint-hive-sinew", "paint-hive-floor", "paint-hive-ceiling"),
        "rooms": [("paint-hive-rib", 3), ("paint-hive-sinew", 1)],
        "moods": [(4, (.12, .78, .64), "glow", 7), (3, (1, .13, .07), "glow", 9), (1, (.50, .95, .30), "glow", 6)],
        "corridor": [("zombie", 2), ("flayer", 3), ("butcher", 2), ("imp", 2)],
        "room": [("imp", 6), ("flayer", 2), ("zombie", 1)],
        "ambient": (.8, .95, .85), "fog": (.004, .004, .004),
    },
}
CELLS_PER_MONSTER, FREE_STEPS, MAULERS = 11, 7, 3
HALL_H, ROOM_H, HIGH_H = 2.4, 2.6, 2.9    # low everywhere (owner): only a big room (over 16 cells) opens up a little
AMBIENT = .17                 # the sectors' own light: enough to tell a wall from a hole, no more


# ---- the source map -------------------------------------------------------------------------------------------------
def read_udmf(path: Path) -> dict[str, list[dict[str, str]]]:
    data = path.read_bytes()
    count, at = struct.unpack("<ii", data[4:12])
    text = None
    for k in range(count):
        a, n, name = struct.unpack("<ii8s", data[at + 16 * k:at + 16 * k + 16])
        if name.rstrip(b"\0") == b"TEXTMAP":
            text = data[a:a + n].decode("utf-8", "replace")
    if text is None:
        raise ValueError(f"{path}: no TEXTMAP (not a UDMF map)")
    out: dict[str, list[dict[str, str]]] = {}
    for kind, body in re.findall(r"(\w+)[^{};]*\{([^}]*)\}", re.sub(r"//[^\n]*", "", text)):
        out.setdefault(kind, []).append({k: v.strip().strip('"') for k, v in re.findall(r'(\w+)\s*=\s*("[^"]*"|[^;]+);', body)})
    return out


def read_cells(m: dict) -> tuple[set, dict, tuple | None]:
    """Open cells, door cells ({cell: None | 'blue' | 'red'}) and the player start. y runs down the page."""
    V = [(float(v["x"]), float(v["y"])) for v in m["vertex"]]
    S, D = m["sector"], m["sidedef"]
    rows: dict[int, list] = {}
    for ln in m["linedef"]:
        a, b = V[int(ln["v1"])], V[int(ln["v2"])]
        front = int(D[int(ln["sidefront"])]["sector"])
        back = int(D[int(ln["sideback"])]["sector"]) if "sideback" in ln else None
        if front == back or a[1] == b[1]:
            continue
        for y in range(GRID):
            cy = -(y * 64 + 32) + .37
            if (a[1] > cy) != (b[1] > cy):
                x = a[0] + (cy - a[1]) * (b[0] - a[0]) / (b[1] - a[1])
                rows.setdefault(y, []).append((x, front if a[1] < b[1] else back))   # what lies to the right of the line
    opened, doors = set(), {}
    for y, hits in rows.items():
        hits.sort(key=lambda h: h[0])
        for x in range(GRID):
            s = None
            for hx, right in hits:
                if hx < x * 64 + 31.5:
                    s = right
            if s is None:
                continue
            if float(S[s].get("heightceiling", 0)) == float(S[s].get("heightfloor", 0)):
                doors[(x, y)] = None
            else:
                opened.add((x, y))
    for ln in m["linedef"]:
        if ln.get("special") == "13":
            a, b = V[int(ln["v1"])], V[int(ln["v2"])]
            mid = ((a[0] + b[0]) / 2, -(a[1] + b[1]) / 2)
            for c in ((int((mid[0] + dx) // 64), int((mid[1] + dy) // 64)) for dx, dy in ((9, 9), (-9, -9), (9, -9), (-9, 9), (0, 0))):
                if c in doors:
                    doors[c] = {"101": "blue", "102": "red"}.get(ln.get("arg3"), doors[c])
    start = next(((int(float(t["x"]) // 64), int(-float(t["y"]) // 64)) for t in m["thing"] if t["type"] == "1"), None)
    return opened, doors, start


# ---- the plan: what each cell is ------------------------------------------------------------------------------------
def near(c, cells):
    return [(c[0] + dx, c[1] + dy) for dx, dy in SIDES if (c[0] + dx, c[1] + dy) in cells]


def steps(start, cells, shut=frozenset()) -> dict:
    seen, q = {start: 0}, deque([start])
    while q:
        c = q.popleft()
        for n in near(c, cells):
            if n not in seen and n not in shut:
                seen[n] = seen[c] + 1
                q.append(n)
    return seen


def plan(opened: set, doors: dict, window, start) -> dict:
    """Crop to the window, drop what the start cannot reach and doors that lead nowhere, and tell rooms from corridors."""
    x0, y0, w, h = window
    inside = lambda c: x0 <= c[0] < x0 + w and y0 <= c[1] < y0 + h  # noqa: E731
    opened = {c for c in opened if inside(c)}
    doors = {c: k for c, k in doors.items() if inside(c)}
    while True:
        # A door joins two open cells across it and has wall on its other two sides.
        ways = {}
        for c in doors:
            e, n = ((c[0] - 1, c[1]), (c[0] + 1, c[1])), ((c[0], c[1] - 1), (c[0], c[1] + 1))
            if all(p in opened for p in e) and not any(p in opened or p in doors for p in n):
                ways[c] = "x"
            elif all(p in opened for p in n) and not any(p in opened or p in doors for p in e):
                ways[c] = "y"
        odd = [c for c in doors if c not in ways]
        for c in odd:                                         # a cut or doubled door: an opening if it joins things, else rock
            del doors[c]
            if len(near(c, opened)) >= 2:
                opened.add(c)
        if not odd:
            break
    seen = steps(start, opened | doors.keys())
    opened &= seen.keys()
    doors = {c: k for c, k in doors.items() if c in seen}
    roomy = set()
    for (x, y) in opened:
        block = {(x + i, y + j) for i in range(3) for j in range(3)}
        if block <= opened:
            roomy |= block
    spaces, left = [], set(opened)
    for kind, cells in (("room", roomy), ("hall", opened - roomy)):
        left = set(cells)
        while left:
            s = set(steps(min(left), left))
            left -= s
            spaces.append({"kind": kind, "cells": s})
    return {"open": opened, "doors": doors, "ways": ways, "spaces": spaces, "from_start": seen}


def rects(cells: set) -> list[tuple[int, int, int, int]]:
    """Cover a set of cells with rectangles (x, y, w, h), the largest from each corner first, none over MAX_RECT long."""
    left, out = set(cells), []
    while left:
        x, y = min(left, key=lambda c: (c[1], c[0]))
        best = (0, 1, 1)
        w = MAX_RECT
        for h in range(1, MAX_RECT + 1):
            run = 0
            while run < w and (x + run, y + h - 1) in left:
                run += 1
            if run == 0:
                break
            w = run
            best = max(best, (w * h, w, h))
        _, w, h = best
        out.append((x, y, w, h))
        left -= {(x + i, y + j) for i in range(w) for j in range(h)}
    return out


# ---- the level file -------------------------------------------------------------------------------------------------
class Mesh:
    """Rectangles on the lattice to shared vertices and merged lines (sector on the LEFT, as sector-edges.ts wants)."""

    def __init__(self):
        self.edges: dict[tuple, int] = {}

    def rect(self, s: int, x0: int, z0: int, x1: int, z1: int) -> None:
        ring = [(x, z0) for x in range(x0, x1)] + [(x1, z) for z in range(z0, z1)] + [(x, z1) for x in range(x1, x0, -1)] + [(x0, z) for z in range(z1, z0, -1)]
        for a, b in zip(ring, ring[1:] + ring[:1]):
            self.edges[(a, b)] = s

    def lines(self) -> tuple[list, list[dict]]:
        step = {}
        for (a, b), s in self.edges.items():
            o = self.edges.get((b, a))
            if o is None or s < o:
                step[a, (b[0] - a[0], b[1] - a[1]), s, o] = b
        heads = {(b, d, s, o) for (a, d, s, o), b in step.items()}
        vid, verts, out = {}, [], []

        def v(p):
            if p not in vid:
                vid[p] = len(verts)
                verts.append([round(p[0] * UNIT, 4), round(p[1] * UNIT, 4)])
            return vid[p]
        for (a, d, s, o) in sorted((k for k in step if k not in heads), key=lambda k: (k[2], k[0], k[1])):
            b = a
            while (b, d, s, o) in step:
                b = step[b, d, s, o]
            out.append({"v": [v(a), v(b)], "front": s, **({"back": o} if o is not None else {})})
        return verts, out


def pick(rng: random.Random, weighted):
    return rng.choices([w[0] for w in weighted], [w[1] for w in weighted])[0]


def build(level_id: str, maps: Path) -> dict:
    spec = LEVELS[level_id]
    theme = THEMES[spec["theme"]]
    rng = random.Random(level_id)
    opened, doors, own_start = read_cells(read_udmf(maps / f"{spec['map']}.wad"))
    start = spec["start"] or own_start
    if start not in opened:
        raise ValueError(f"{level_id}: start {start} is not an open cell")
    p = plan(opened, doors, spec["window"], start)
    opened, doors, ways = p["open"], p["doors"], p["ways"]
    everywhere = opened | doors.keys()
    x0, y0 = min(c[0] for c in everywhere), min(c[1] for c in everywhere)
    x0, y0 = x0 - x0 % 2, y0 - y0 % 2                       # even: the two-cell textures start on a whole tile
    at = lambda c: (round((c[0] - x0 + .5) * CELL, 4), round((c[1] - y0 + .5) * CELL, 4))  # noqa: E731

    # Spaces: each room its own height, wall and colour; corridors low and plain, in the room colours now and then.
    sectors, mesh, area, bbox, home = [], Mesh(), [], [], {}

    def add(rx, rz, rw, rh, sec) -> int:
        i = len(sectors)
        sectors.append(sec)
        mesh.rect(i, rx, rz, rx + rw, rz + rh)
        area.append(rw * rh * UNIT * UNIT)
        bbox.append((rx * UNIT, rz * UNIT, (rx + rw) * UNIT, (rz + rh) * UNIT))
        return i
    hall_wall, floor, ceil = theme["hall"]
    for sp in sorted(p["spaces"], key=lambda s: min(s["cells"])):
        room = sp["kind"] == "room"
        n = len(sp["cells"])
        sp["ceil"] = HALL_H if not room else ROOM_H if n <= 16 else HIGH_H
        sp["lamp"] = pick(rng, [(m, m[0]) for m in theme["moods"]]) if room or rng.random() < .25 else theme["moods"][0]
        look = {"light": AMBIENT, "tint": list(theme["ambient"])}
        wall = pick(rng, theme["rooms"]) if room else hall_wall
        for x, y, w, h in rects(sp["cells"]):
            i = add((x - x0) * 5, (y - y0) * 5, w * 5, h * 5, {"floor": 0.0, "ceil": sp["ceil"], "zone": 0, **look,
                    "materials": {"floor": floor, "ceil": ceil, "wall": wall}})
            for a in range(w):
                for b in range(h):
                    home[(x + a, y + b)] = i
    slabs = {}
    for c in sorted(doors):
        ux, uz = (c[0] - x0) * 5, (c[1] - y0) * 5
        dx, dy = (1, 0) if ways[c] == "x" else (0, 1)
        sides = [home[(c[0] - dx, c[1] - dy)], home[(c[0] + dx, c[1] + dy)]]
        box = lambda a, b: (ux + a, uz, b - a, 5) if dx else (ux, uz + a, 5, b - a)  # noqa: E731
        jambs = [add(*box(a, b), {**sectors[s], "ceil": HALL_H, "materials": {**sectors[s]["materials"], "wall": hall_wall}}) for (a, b), s in zip(((0, 2), (3, 5)), sides)]
        slab = add(*box(2, 3), {**sectors[sides[0]], "ceil": DOOR_H})
        slabs[c] = (slab, jambs)
    verts, lines = mesh.lines()
    pairs = [(ln["front"], ln["back"]) for ln in lines if "back" in ln]
    split = 300.0
    while True:
        zones = _zones(len(sectors), pairs, {s for s, _ in slabs.values()}, area, bbox, split)
        if max(zones) < 29:
            break
        split *= 1.3
    for s, z in zip(sectors, zones):
        s["zone"] = z

    # The way through: the exit at the far end, and a key for each colour where the way without it ends.
    far = lambda reach, cells: max((c for c in cells if c in reach), key=lambda c: (reach[c] + (4 if len(near(c, everywhere)) == 1 else 0), c))  # noqa: E731
    # The exit lies behind a lock wherever a lock shuts anything worth entering; a lock that does not is just a door.
    locked = opened - set(steps(start, everywhere, {c for c, k in doors.items() if k}))
    if len(locked) < 3:
        doors, locked = {c: None for c in doors}, set()
    exit_cell = far(steps(start, everywhere), locked or opened)
    keys, taken = [], {start, exit_cell}
    while True:
        shut = {c for c, k in doors.items() if k and k not in [k for k, _ in keys]}
        reach = steps(start, everywhere, shut)
        waiting = {doors[c] for c in shut if near(c, reach.keys())}
        if not waiting:
            break
        colour = min(waiting)
        spot = far(reach, opened - taken)
        taken.add(spot)
        keys.append((colour, spot))
    out_doors = []
    for c in sorted(doors):
        slab, jambs = slabs[c]
        x, z = at(c)
        faces = []
        for j in jambs:
            faces.append(next(i for i, ln in enumerate(lines) if {ln["front"], ln.get("back")} == {slab, j}))
        a, b = ([x, round(z - CELL / 2, 4)], [x, round(z + CELL / 2, 4)]) if ways[c] == "x" else ([round(x - CELL / 2, 4), z], [round(x + CELL / 2, 4), z])
        out_doors.append({"id": f"door-{len(out_doors)}", "sector": slab, "faces": faces, "a": a, "b": b, "width": CELL, "depth": UNIT, "height": DOOR_H,
                          "zones": [sectors[j]["zone"] for j in jambs], "style": "split", "speed": 3.4, "wait": 3.0, **({"key": doors[c]} if doors[c] else {})})

    pos = lambda c: [at(c)[0], 0.0, at(c)[1]]  # noqa: E731
    spawns, pickups = [], [{"id": f"key-{k}", "item": f"key-{k}", "pos": pos(c)} for k, c in keys]
    # Monsters: more the further in, never in the first steps, and the charging Mauler alone in the roomiest places.
    far_from = steps(start, everywhere)
    where = {c: sp["kind"] for sp in p["spaces"] for c in sp["cells"]}
    free = [c for c in sorted(opened) if far_from[c] >= FREE_STEPS and c not in taken]
    rooms = [sp for sp in p["spaces"] if sp["kind"] == "room" and far_from[min(sp["cells"])] > FREE_STEPS + 4]

    def spawn(kind, c):
        taken.add(c)
        spawns.append({"id": f"m{len(spawns)}", "kind": kind, "pos": pos(c), "yaw": 0.0})
    for sp in sorted(rooms, key=lambda s: (-len(s["cells"]), min(s["cells"])))[:MAULERS]:
        spawn("mauler-iron", sorted(sp["cells"])[len(sp["cells"]) // 2])
    rng.shuffle(free)
    for c in free:
        if len(spawns) >= len(opened) // CELLS_PER_MONSTER:
            break
        if c in taken or any((c[0] + i, c[1] + j) in taken for i in (-1, 0, 1) for j in (-1, 0, 1)) and rng.random() < .75:
            continue
        spawn(pick(rng, theme[where[c] if where[c] == "room" else "corridor"]), c)
    for c in rng.sample(free, len(free)):
        if len(pickups) - len(keys) >= max(3, len(opened) // 70):
            break
        if c not in taken and len(near(c, everywhere)) <= 2:
            taken.add(c)
            pickups.append({"id": f"health-{len(pickups)}", "item": "health", "pos": pos(c)})
    # No flashlight pickup: a level with one starts with the torch off (game-dynamic-light.ts), and these start with it on.
    lights = []
    for sp in sorted(p["spaces"], key=lambda s: min(s["cells"])):
        if len(sp["cells"]) < 3:
            continue
        cells, spots = set(sp["cells"]), []
        # Against a wall, never in the open: cells with a side that is neither this space nor a way out of it.
        walled = {c: [d for d in SIDES if (c[0] + d[0], c[1] + d[1]) not in everywhere] for c in cells}
        # A lamp lights only its own zone, so none stands where open floor runs on into another (a straight cut in the light).
        zone = lambda c: sectors[home[c]]["zone"] if c in home else None  # noqa: E731
        cut_off = {c for c in cells if any(zone(n) not in (None, zone(c)) for d in SIDES for n in [(c[0] + d[0], c[1] + d[1])] if n in cells)}
        cut_off |= {n for c in cut_off for n in near(c, cells)}
        for c in sorted((c for c in cells - cut_off if walled[c]), key=lambda c: (-len(walled[c]) if sp["kind"] == "room" else 0, (c[0] * 7 + c[1] * 13) % 11)):
            if all(abs(c[0] - o[0]) + abs(c[1] - o[1]) >= (5 if sp["kind"] == "room" else 7) for o in spots):
                spots.append(c)
        _, colour, flicker, power = sp["lamp"]
        for c in spots:
            dx, dz = walled[c][(c[0] * 3 + c[1]) % len(walled[c])]
            x, z = at(c); off = CELL / 2 - .5
            y = .55 if (c[0] + c[1]) % 3 == 0 else sp["ceil"] - .45
            lights.append({"pos": [round(x + dx * off, 3), round(y, 3), round(z + dz * off, 3)], "color": list(colour), "power": power, "fixture": "none", "mood": flicker})
    ex, ez = at(exit_cell)
    lights.append({"pos": [ex, 1.5, ez], "color": [.2, 1, .35], "power": 16, "fixture": "none", "mood": "glow"})
    nxt = near(start, everywhere)
    ahead = max(nxt, key=lambda n: sum((start[0] + (n[0] - start[0]) * k, start[1] + (n[1] - start[1]) * k) in everywhere for k in range(1, 6)))
    yaw = {(1, 0): 1.5708, (-1, 0): -1.5708, (0, 1): 3.1416, (0, -1): 0.0}[(ahead[0] - start[0], ahead[1] - start[1])]
    level = {
        "version": 1, "id": level_id, "name": spec["name"], "geometry": "sectors", "ammo": "infinite",
        "loadout": ["melee", "shotgun", "dynamite", "flare"], "completeOn": "level.end", **({"next": spec["next"]} if "next" in spec else {}),
        "start": {"pos": pos(start), "yaw": yaw},
        "fog": {"near": 3.0, "far": 17.0, "color": list(theme["fog"])},
        "vertices": verts, "sectors": sectors, "lines": lines, "doors": out_doors, "lights": lights, "spawns": spawns, "pickups": pickups,
        "triggers": [{"id": "exit", "event": "level.end", "once": True, "min": [round(ex - .8, 3), 0.0, round(ez - .8, 3)], "max": [round(ex + .8, 3), 2.0, round(ez + .8, 3)]}],
    }
    level["guide"] = doom_route.guide(level, [])
    return level


def check(level: dict) -> str:
    r = doom_route.flood(level)
    bad = [k for k, v in {"exit": not r["exit_reached"], "dead ends": r["dead_ends"], "locked": r["still_locked"],
                          "spawns": r["spawns"][0] != r["spawns"][1], "pickups": r["pickups"][0] != r["pickups"][1]}.items() if v]
    if bad:
        raise ValueError(f"{level['id']}: route check failed: {bad} {r['blocked'][:5]}")
    area = sum(abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in
               ((level["vertices"][ln["v"][0]], level["vertices"][ln["v"][1]]) if ln["front"] == s else (level["vertices"][ln["v"][1]], level["vertices"][ln["v"][0]])
                for ln in level["lines"] if s in (ln["front"], ln.get("back"))))) / 2 for s in range(len(level["sectors"])))
    return (f"{level['id']}: {area:.0f} m2, {len(level['sectors'])} sectors, {len(level['lines'])} lines, {max(s['zone'] for s in level['sectors']) + 1} zones, "
            f"{len(level['doors'])} doors, {len(level['spawns'])} monsters, {len(level['lights'])} lamps, unlocked {r['unlocked']}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("maps", type=Path, help="the pack's maps/ folder (MAPxx.wad)")
    ap.add_argument("--out", type=Path, default=Path("public/assets/levels"))
    ap.add_argument("--only", nargs="+", choices=LEVELS, default=list(LEVELS))
    ap.add_argument("--svg", type=Path, help="also draw each plan here")
    a = ap.parse_args()
    for i in a.only:
        level = build(i, a.maps)
        print(check(level))
        (a.out / f"{i}.level.json").write_text(json.dumps(level, separators=(",", ":")))
        if a.svg:
            a.svg.mkdir(parents=True, exist_ok=True)
            write_svg(level, a.svg / f"{i}.svg")


if __name__ == "__main__":
    main()
