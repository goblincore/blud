"""The Corridor 7 converter (scripts/levels/c7_map.py) on a small made-up map: no original data."""
import struct
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "levels"))
import c7_map  # noqa: E402
import doom_route  # noqa: E402

# '.' open, '+' door, 'B' blue door, '@' start. The start is cell (1, 1).
PLAN = [
    "##############",
    "#@....#...####",
    "#####.+...B..#",
    "#...#.#...##.#",
    "#...+.#####..#",
    "#...#......###",
    "##############",
]


def wad(tmp_path: Path, plan: list[str], name="MAP08") -> Path:
    """One square sector a cell, a line for every side of it: the same shape read_cells sees in the real files."""
    text, verts, lines, sides, sectors = [], {}, [], [], {}
    at = lambda x, y: verts.setdefault((x * 64, -y * 64), len(verts))  # noqa: E731
    cell = lambda x, y: plan[y][x] if 0 <= y < len(plan) and 0 <= x < len(plan[0]) else "#"  # noqa: E731
    for y, row in enumerate(plan):
        for x, c in enumerate(row):
            if c != "#":
                sectors[(x, y)] = len(sectors)
    for (x, y), s in sectors.items():
        for (ax, ay), (bx, by), n in (((x, y), (x + 1, y), (x, y - 1)), ((x + 1, y), (x + 1, y + 1), (x + 1, y)),
                                      ((x + 1, y + 1), (x, y + 1), (x, y + 1)), ((x, y + 1), (x, y), (x - 1, y))):
            if n in sectors and sectors[n] < s:
                continue
            sides.append(s)
            ln = {"v1": at(ax, ay), "v2": at(bx, by), "sidefront": len(sides) - 1}
            if n in sectors:
                sides.append(sectors[n])
                ln["sideback"] = len(sides) - 1
            if "B" in (cell(x, y), cell(*n)):
                ln |= {"special": 13, "arg3": 101}
            lines.append(ln)
    block = lambda kind, d: f"{kind} {{ " + " ".join(f"{k} = {v};" for k, v in d.items()) + " }"  # noqa: E731
    text += [block("vertex", {"x": f"{x}.0", "y": f"{y}.0"}) for x, y in verts]
    text += [block("sidedef", {"sector": s}) for s in sides]
    text += [block("linedef", ln) for ln in lines]
    text += [block("sector", {"heightfloor": 0, "heightceiling": 64 if cell(*c) in ".@" else 0}) for c in sectors]
    text += [block("thing", {"x": "96.0", "y": "-96.0", "type": 1})]
    body = "\n".join(text).encode()
    (tmp_path / f"{name}.wad").write_bytes(struct.pack("<4sii", b"PWAD", 1, 12 + len(body)) + body + struct.pack("<ii8s", 12, len(body), b"TEXTMAP"))
    return tmp_path


@pytest.fixture
def level(tmp_path, monkeypatch):
    monkeypatch.setitem(c7_map.LEVELS, "c7-test", {"map": "MAP08", "name": "Test", "window": (0, 0, 64, 64), "start": None, "theme": "base"})
    return c7_map.build("c7-test", wad(tmp_path, PLAN))


def test_reads_cells_doors_and_locks(tmp_path):
    opened, doors, start = c7_map.read_cells(c7_map.read_udmf(wad(tmp_path, PLAN) / "MAP08.wad"))
    assert opened == {(x, y) for y, r in enumerate(PLAN) for x, c in enumerate(r) if c in ".@"}
    assert doors == {(6, 2): None, (10, 2): "blue", (4, 4): None}
    assert start == (1, 1)


def test_every_line_closes_and_the_way_through_is_whole(level):
    assert c7_map.check(level)
    for s in range(len(level["sectors"])):
        ends: dict[int, int] = {}
        for ln in level["lines"]:
            a, b = ln["v"]
            if ln["front"] == s:
                ends[a], ends[b] = ends.get(a, 0) + 1, ends.get(b, 0) - 1
            if ln.get("back") == s:
                ends[a], ends[b] = ends.get(a, 0) - 1, ends.get(b, 0) + 1
        assert not any(ends.values()), s


def test_the_key_is_on_the_near_side_of_its_door(level):
    assert [p["item"] for p in level["pickups"] if p["item"].startswith("key")] == ["key-blue"]
    assert doom_route.flood(level)["unlocked"]
    assert sum(d.get("key") == "blue" for d in level["doors"]) == 1 and len(level["doors"]) == 3


def test_the_exit_is_behind_the_lock(level):
    import copy
    shut = copy.deepcopy(level)
    shut["pickups"] = [p for p in shut["pickups"] if not p["item"].startswith("key")]
    assert not doom_route.flood(shut)["exit_reached"]


def test_rooms_are_higher_than_corridors_and_wear_painted_surfaces(level):
    assert {s["ceil"] for s in level["sectors"]} >= {c7_map.DOOR_H, c7_map.HALL_H, c7_map.ROOM_H}
    assert all(m.startswith("paint-base-") for s in level["sectors"] for m in s["materials"].values())
    assert max(s["zone"] for s in level["sectors"]) < 30


def test_lamps_hug_a_wall_and_the_sectors_stay_dark(level):
    solid = [[level["vertices"][v] for v in ln["v"]] for ln in level["lines"] if "back" not in ln]
    near = lambda x, z: min(abs(x - a[0]) if a[0] == b[0] else abs(z - a[1]) for a, b in solid  # noqa: E731
                            if (min(a[1], b[1]) <= z <= max(a[1], b[1]) if a[0] == b[0] else min(a[0], b[0]) <= x <= max(a[0], b[0])))
    assert len(level["lights"]) > 1
    assert all(near(lt["pos"][0], lt["pos"][2]) < .6 for lt in level["lights"][:-1])      # the last one marks the exit
    assert all(s["light"] == c7_map.AMBIENT for s in level["sectors"])


def test_rectangles_cover_the_cells_once():
    cells = {(x, y) for y, r in enumerate(PLAN) for x, c in enumerate(r) if c == "."}
    got = [(x + i, y + j) for x, y, w, h in c7_map.rects(cells) for i in range(w) for j in range(h)]
    assert sorted(got) == sorted(cells)
