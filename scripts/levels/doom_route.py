#!/usr/bin/env python3
"""Is a converted sector level walkable from its start to its exit?

    python3 scripts/levels/doom_route.py public/assets/levels/doom-map28.level.json

Floods the sector graph by the game's own rules (sector-def.ts: step, headroom, body width), door entities taken
as open, one way down a drop. Reads only the level file. Prints what is reached, what stops the flood and whether
an exit trigger's sector is among the reached. Exits 1 if the exit is not reached. A coarse check: sector to sector,
so a line wide enough over a sector the body cannot cross still counts.

Locks count: a door with a `key` stays shut until a key pickup of that colour is reached, a `sealed` door until a
reached sector holds a switch firing its `opensOn` (the switch's line borders the sector: a shot from that sector). So
a key behind its own lock, or a switch behind the door it opens, reads as the exit not reached. Every door taken as
open is the `open_doors` result, for what the locks cost. A closet (`closets`, 2026-11-08) waits for its `opensOn` like a
sealed door; a trigger box (a walk-over line's) gives its event to the sector under its centre.

Teleporters count (`teleports`: from the pad's sector to the destination's), and a secret exit does not: the verdict is
about the normal one.

Lifts count: a lift sector stands at its `top`, and a body within a step of its low position can ride it up; one
marked `down` carries its rider down too.

The exit verdict is a play-through, not the flood: every (sector, things held) state a player can get to, so a key below
a one-way drop with no way back to its door reads as not reached. `dead_ends` lists the places a player can get stuck for
good: states with no way on to the exit from there.
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

SECTOR_STEP_M = 0.75
SECTOR_HEADROOM_M = 1.9
BODY_WIDTH_M = 0.68


PAD_EDGE_M = 0.4  # a pad box this near every side of its sector cannot be walked round
PICKUP_RADIUS_M = 0.9  # pickups.ts PICKUP.radius
SLOT_M = 0.32  # a gap no wider than the player's radius: the walk carries them over it
PLAYER_RADIUS_M = 0.32  # game-player.ts PLAYER.radius


def _seg_dist(p, a, b) -> float:
    dx, dz = b[0] - a[0], b[1] - a[1]
    t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz or 1.0)))
    return math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz)


def sector_of(p, segs_by_sector) -> int | None:
    for s, segs in enumerate(segs_by_sector):
        odd = False
        for (ax, az), (bx, bz) in segs:
            if (az > p[1]) != (bz > p[1]) and p[0] < ax + (p[1] - az) * (bx - ax) / (bz - az):
                odd = not odd
        if odd:
            return s
    return None


def flood(level: dict, locks: bool = True) -> dict:
    vs, lines = level["vertices"], level["lines"]
    lifts = {x["sector"]: x for x in level.get("lifts", [])}
    low = {s: level["sectors"][s]["floor"] for s in lifts}
    secs = [dict(s, floor=lifts[i]["top"]) if i in lifts else s for i, s in enumerate(level["sectors"])]
    segs: list[list] = [[] for _ in secs]
    edges: dict[int, list] = {}
    rails: list[tuple] = []          # impassable two-sided lines: no way across, but a key can be reached over one
    for i, ln in enumerate(lines):
        a, b = vs[ln["v"][0]], vs[ln["v"][1]]
        f, k = ln["front"], ln.get("back")
        if f == k:
            continue
        segs[f].append((a, b))
        if k is None or ln.get("impass"):
            if k is not None:
                segs[k].append((a, b))
                rails.append((f, k, a, b))
            continue
        segs[k].append((a, b))
        w = math.hypot(b[0] - a[0], b[1] - a[1])
        edges.setdefault(f, []).append((k, i, w))
        edges.setdefault(k, []).append((f, i, w))
    # Slots: a gap narrower than the body (E4M1's 0.24 m one before the blue key) is walked over, floor to floor.
    slots = set()                                              # no room for a body to fall in
    for t, around in list(edges.items()):
        for a, i, wa in around:
            for b, j, wb in around:
                if a == b or t in (a, b) or i == j or secs[t]["floor"] >= secs[a]["floor"] or min(wa, wb) < BODY_WIDTH_M:
                    continue
                if min(secs[k]["ceil"] for k in (a, t, b)) - max(secs[a]["floor"], secs[b]["floor"]) < SECTOR_HEADROOM_M:
                    continue
                p, q = [[vs[v] for v in lines[k]["v"]] for k in ((i, j) if wa <= wb else (j, i))]
                if _seg_dist(((p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2), *q) <= SLOT_M:
                    edges[a].append((b, j, min(wa, wb)))
                    if min(max(c) - min(c) for c in zip(*[p for ab in segs[t] for p in ab])) <= SLOT_M:
                        slots.add(t)
    start = sector_of((level["start"]["pos"][0], level["start"]["pos"][2]), segs)
    seen, stack, blocked = {start}, [start], []
    # The locks: door sector -> what it waits for; what each sector gives when reached.
    waits = {}
    for d in level.get("doors", []) if locks else []:
        if d.get("key"):
            waits[d["sector"]] = f"key-{d['key']}"
        elif d.get("sealed"):
            waits[d["sector"]] = d["opensOn"].removeprefix("pickup.")     # a key's own pickup event: as good as the key
    for c in level.get("closets", []) if locks else []:
        waits[c["sector"]] = c["opensOn"].removeprefix("pickup.")
    gives: dict[int, list[str]] = {}
    where: dict[str, list] = {}                                # what a sector gives -> the points it can be had at, for the guide
    mid = lambda i, y: [round((vs[lines[i]["v"][0]][0] + vs[lines[i]["v"][1]][0]) / 2, 3), y, round((vs[lines[i]["v"][0]][1] + vs[lines[i]["v"][1]][1]) / 2, 3)]  # noqa: E731
    centre = lambda t: [round((t["min"][0] + t["max"][0]) / 2, 3), t["min"][1], round((t["min"][2] + t["max"][2]) / 2, 3)]  # noqa: E731
    for p in level.get("pickups", []):
        if p["item"].startswith("key-"):
            home = sector_of((p["pos"][0], p["pos"][2]), segs)
            gives.setdefault(home, []).append(p["item"])
            where.setdefault(p["item"], []).append((home, list(p["pos"])))
            # The game's pickup test is horizontal only (pickups.ts PICKUP.radius), as Doom's reach over a ledge is:
            # a key on a pedestal is taken from the floor beside it when a shared line passes within the radius.
            for o, i, _ in edges.get(home, []):
                a, b = vs[lines[i]["v"][0]], vs[lines[i]["v"][1]]
                held_off = PLAYER_RADIUS_M if secs[home]["floor"] - secs[o]["floor"] > SECTOR_STEP_M else 0.0   # a ledge too high to step up
                near = _seg_dist((p["pos"][0], p["pos"][2]), a, b) + held_off <= PICKUP_RADIUS_M
                if o != home and near and p["item"] not in gives.get(o, []):
                    gives.setdefault(o, []).append(p["item"])
            for f, k, a, b in rails:
                o = k if f == home else f if k == home else None
                if o is not None and _seg_dist((p["pos"][0], p["pos"][2]), a, b) + PLAYER_RADIUS_M <= PICKUP_RADIUS_M and p["item"] not in gives.get(o, []):
                    gives.setdefault(o, []).append(p["item"])
    for sw in level.get("switches", []):
        gives.setdefault(lines[sw["line"]]["front"], []).append(sw["event"])
        where.setdefault(sw["event"], []).append((lines[sw["line"]]["front"], mid(sw["line"], secs[lines[sw["line"]]["front"]]["floor"])))
    # Teleporters: a pad's sector leads to its destination's, whatever the heights. Kill events (Dead Simple) are taken
    # as given from the start: the check asks where the player can go, not whether they win.
    leads = {t["on"]: sector_of((t["pos"][0], t["pos"][2]), segs) for t in level.get("teleports", [])}
    jumps: dict[int, list[int]] = {}
    forced: set[int] = set()         # pad sectors walked into only to be sent on; left on foot only by who arrives by pad
    boxes: dict[tuple, int] = {}
    pad_at: dict[tuple, list] = {}

    def at_box(t: dict) -> int | None:
        """The sector a trigger's box stands in, None when the box is not at its floor (nobody there can set it off)."""
        s = sector_of(((t["min"][0] + t["max"][0]) / 2, (t["min"][2] + t["max"][2]) / 2), segs)
        ok = s is not None and any(t["min"][1] - 0.05 <= f <= t["max"][1] for f in (secs[s]["floor"], low.get(s, secs[s]["floor"])))
        return s if ok else None
    for k in level.get("kills", []):
        gives.setdefault(start, []).append(k["event"])
    for t in level.get("triggers", []):
        if t["event"] in leads:
            s, box = at_box(t), (*t["min"], *t["max"])
            if s is None:
                continue
            if box in boxes:         # two pads in one box: both go off, the last one stands
                jumps[s].remove(boxes[box])
            boxes[box] = leads[t["event"]]
            jumps.setdefault(s, []).append(leads[t["event"]])
            pad_at[(s, leads[t["event"]])] = centre(t)
            pts = [p for ab in segs[s] for p in ab]
            if all(abs(t["min"][c] - min(p[c // 2] for p in pts)) <= PAD_EDGE_M and abs(t["max"][c] - max(p[c // 2] for p in pts)) <= PAD_EDGE_M for c in (0, 2)):
                forced.add(s)
        elif t.get("event") != "level.end":
            if (s := at_box(t)) is not None:
                gives.setdefault(s, []).append(t["event"])
                where.setdefault(t["event"], []).append((s, centre(t)))
    have: set[str] = set()
    # What a trigger waits for: an event, a key (by its pickup, as a door's), or all of a list (`fought` in tighten_level.py).
    needs = {t["event"]: [n.removeprefix("pickup.") for n in ([t["needs"]] if isinstance(t["needs"], str) else t["needs"])] for t in level.get("triggers", []) if t.get("needs")}
    owed: dict[int, list[str]] = {}      # what a reached sector gives, and has not given yet
    order: list[str] = []
    waiting: list[int] = []

    def walkable(n: int, o: int, w: float) -> bool:
        opening = min(secs[n]["ceil"], secs[o]["ceil"]) - max(secs[n]["floor"], secs[o]["floor"])
        # Called down only by someone too far below its top to step up, and boarded under what is over its low position.
        rides = o in lifts and low[o] - secs[n]["floor"] <= SECTOR_STEP_M < secs[o]["floor"] - secs[n]["floor"] \
            and min(secs[n]["ceil"], secs[o]["ceil"]) - max(low[o], secs[n]["floor"]) >= SECTOR_HEADROOM_M
        # A lift marked `down` also carries its rider down: they leave it from the low position.
        if n in lifts and lifts[n].get("down") and w >= BODY_WIDTH_M and secs[o]["floor"] - low[n] <= SECTOR_STEP_M \
                and min(secs[n]["ceil"], secs[o]["ceil"]) - max(low[n], secs[o]["floor"]) >= SECTOR_HEADROOM_M:
            return True
        return (rides or secs[o]["floor"] - secs[n]["floor"] <= SECTOR_STEP_M) and (rides or opening >= SECTOR_HEADROOM_M) and w >= BODY_WIDTH_M

    def reach(n: int) -> None:
        """What sector n gives; a door that was waiting for it joins the flood from the sectors beside it."""
        owed[n] = [g for g in gives.get(n, []) if g not in have]
        while new := [(s, g) for s, gs in owed.items() for g in gs if g not in have and have.issuperset(needs.get(g, ()))]:
            for s, g in new:             # a trigger that waits for another event goes off where the player has already been
                if g not in have:
                    have.add(g)
                    order.append(f"{g} in s{s}")
        for d in [d for d in waiting if waits[d] in have]:
            waiting.remove(d)
            del waits[d]
            stack.extend(s for s in seen if any(o == d for o, _, _ in edges.get(s, [])))
    landed: set[int] = {start}       # arrived at by pad (or at the start): free to walk off
    reach(start)
    while stack:
        n = stack.pop()
        for o in jumps.get(n, []):
            if o not in seen or (o in forced and o not in landed):
                landed.add(o)
                seen.add(o)
                stack.append(o)
                reach(o)
        for o, i, w in edges.get(n, []) if n not in forced or n in landed else []:
            if o in seen:
                continue
            if o in waits:
                if waits[o] not in have:
                    if o not in waiting:
                        waiting.append(o)
                    continue
            if not walkable(n, o, w):
                up = secs[o]["floor"] - secs[n]["floor"]
                opening = min(secs[n]["ceil"], secs[o]["ceil"]) - max(secs[n]["floor"], secs[o]["floor"])
                blocked.append((n, o, i, round(up, 2), round(opening, 2), round(w, 2)))
                continue
            seen.add(o)
            stack.append(o)
            reach(o)
    exits, exit_at = [], []
    for t in level.get("triggers", []):
        if t.get("event") == "level.end" and not t.get("id", "").endswith("-secret"):
            exits.append(sector_of(((t["min"][0] + t["max"][0]) / 2, (t["min"][2] + t["max"][2]) / 2), segs))
            exit_at.append({"sector": exits[-1], "at": centre(t), **({"needs": t["needs"]} if t.get("needs") else {})})
    # Soft locks: reached sectors with no way on to an exit (a drop with no lift back up).
    back = {e for e in exits if e in seen}
    grew = True
    while grew:
        grew = False
        for n in seen - back:
            if any(o in back for o in jumps.get(n, [])) or any(o in back and walkable(n, o, w) for o, _, w in (edges.get(n, []) if n not in forced or n in landed else [])):
                back.add(n)
                grew = True
    # The play-through: (sector, what is held, landed on a pad there) states. Locks are the file's, not the flood's running copy.
    locked = {}
    for d in level.get("doors", []) if locks else []:
        if d.get("key"):
            locked[d["sector"]] = f"key-{d['key']}"
        elif d.get("sealed"):
            locked[d["sector"]] = d["opensOn"].removeprefix("pickup.")
    for c in level.get("closets", []) if locks else []:
        locked[c["sector"]] = c["opensOn"].removeprefix("pickup.")
    def with_gifts(held: frozenset, n: int) -> frozenset:
        got = set(gives.get(n, []))
        while new := {g for g in got - held if held.issuperset(needs.get(g, ()))}:
            held |= new
        return held
    first = (start, with_gifts(frozenset(), start), start in forced)
    states, order_q = {first}, [first]
    succ: dict = {}
    while order_q:
        st = order_q.pop()
        n, held, on_pad = st
        succ[st] = []
        ways = [(o, True, o in forced) for o in jumps.get(n, [])]
        if n not in forced or on_pad:
            ways += [(o, walkable(n, o, w), False) for o, _, w in edges.get(n, [])]
        for o, ok, lands in ways:
            if (o in locked and locked[o] not in held) or not ok:
                continue
            nxt = (o, with_gifts(held, o), lands)
            succ[st].append(nxt)
            if nxt not in states:
                states.add(nxt)
                order_q.append(nxt)
    pred: dict = {}
    for st, nxts in succ.items():
        for x in nxts:
            pred.setdefault(x, []).append(st)
    good = {st for st in states if st[0] in exits}
    todo = list(good)
    while todo:
        for st in pred.get(todo.pop(), []):
            if st not in good:
                good.add(st)
                todo.append(st)
    dead = sorted({(n, tuple(sorted(h))) for n, h, _ in states - good if n not in slots})
    # The same graph for the playtest guide: every way across, what it needs, and where each thing it needs is had.
    ways = [{"from": n, "to": o, "at": mid(i, max(secs[n]["floor"], secs[o]["floor"])), **({"needs": locked[o]} if o in locked else {})}
            for n, outs in edges.items() for o, i, w in outs if walkable(n, o, w)]
    ways += [{"from": n, "to": o, "at": pad_at[(n, o)], "pad": True} for n, outs in jumps.items() for o in dict.fromkeys(outs) if o is not None]
    wanted = set(locked.values())
    while more := {n for w in wanted for n in needs.get(w, ())} - wanted:
        wanted |= more
    guide_map = {"ways": ways, "gives": [{"sector": s, "what": w, "at": at, **({"needs": needs[w]} if w in needs else {})} for w, l in where.items() if w in wanted for s, at in l if s is not None],
                 "exits": [e for e in exit_at if e["sector"] is not None], "forced": sorted(forced), "kills": [k["event"] for k in level.get("kills", [])] + level.get("fought", [])}
    middle = lambda s: [round(sum(p[c] for ab in segs[s] for p in ab) / max(1, 2 * len(segs[s])), 3) for c in (0, 1)]  # noqa: E731
    place = lambda items: sum(1 for it in items if sector_of((it["pos"][0], it["pos"][2]), segs) in seen)  # noqa: E731
    return {"guide": guide_map, "middle": middle, "start": start, "reached": sorted(seen), "unlocked": order, "still_locked": sorted(d for d, w in waits.items() if w not in have), "blocked": [b for b in blocked if b[1] not in seen], "exits": exits,
            "exit_reached": first in good, "dead_ends": dead, "soft_locks": sorted(seen - back - slots), "spawns": (place(level.get("spawns", [])), len(level.get("spawns", []))),
            "pickups": (place(level.get("pickups", [])), len(level.get("pickups", [])))}


def guide(level: dict, secrets: list[int]) -> dict:
    """The level's `guide` (level-guide.ts): the route check's own graph, and the secret sectors."""
    r = flood(level)
    return {**r["guide"], "secrets": [{"sector": s, "at": [r["middle"](s)[0], level["sectors"][s]["floor"], r["middle"](s)[1]]} for s in secrets]}


def main() -> None:
    level = json.loads(Path(sys.argv[1]).read_text())
    r = flood(level)
    print(f"start s{r['start']}; reached {len(r['reached'])} of {len(level['sectors'])} sectors; spawns {r['spawns'][0]}/{r['spawns'][1]}, pickups {r['pickups'][0]}/{r['pickups'][1]} in reach")
    print(f"unreached: {sorted(set(range(len(level['sectors']))) - set(r['reached']))}")
    for n, o, i, up, opening, w in sorted(r["blocked"], key=lambda b: (b[1], b[0])):
        print(f"  s{n} -> s{o} line {i}: up {up} m, opening {opening} m, width {w} m")
    print(f"unlocked in order: {r['unlocked']}; doors still locked: {r['still_locked']}")
    print(f"with every door open: reached {len(flood(level, locks=False)['reached'])} sectors")
    print(f"dead ends (sector, held; no way on to the exit): {len(r['dead_ends'])} {r['dead_ends'][:8]}")
    print(f"soft locks (reached, no way on to the exit): {r['soft_locks']}")
    print(f"exit sectors {sorted(set(r['exits']))}: {'REACHED' if r['exit_reached'] else 'NOT reached'}")
    sys.exit(0 if r["exit_reached"] else 1)


if __name__ == "__main__":
    main()
