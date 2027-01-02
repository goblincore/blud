"""tighten_level.py: cutting patches out of a sector map, and keeping part of one."""
import copy
import math
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "levels"))
import tighten_level as t  # noqa: E402


@pytest.fixture()
def two_rooms(monkeypatch):
    """Two 10 m squares side by side sharing x = 10; walked so the front lies on a line's left in x, z."""
    monkeypatch.setattr(t, "FRONT_RIGHT", True)
    sec = {"floor": 0.0, "ceil": 3.0, "light": 1, "zone": 0, "materials": {"floor": "a", "ceil": "b", "wall": "c"}}
    return {"vertices": [[0, 0], [10, 0], [20, 0], [20, 10], [10, 10], [0, 10]], "sectors": [copy.deepcopy(sec), copy.deepcopy(sec)], "doors": [],
            "lines": [{"v": [1, 0], "front": 0}, {"v": [0, 5], "front": 0}, {"v": [5, 4], "front": 0}, {"v": [4, 1], "front": 0, "back": 1, "walls": {"front": {"lower": "x"}, "back": {"lower": "y"}}},
                      {"v": [2, 1], "front": 1}, {"v": [4, 3], "front": 1}, {"v": [3, 2], "front": 1}]}


def size(level, s):
    return round(t.area_of(t.sides(level, s)), 3)


def balanced(level):
    """Every sector's outline is closed: as many of its sides leave a vertex as reach it, fronts one way, backs the other."""
    for s in range(len(level["sectors"])):
        n = {}
        for ln in level["lines"]:
            for a, b, here in ((*ln["v"], ln["front"] == s), (*ln["v"][::-1], ln.get("back") == s)):
                if here:
                    n[a], n[b] = n.get(a, 0) + 1, n.get(b, 0) - 1
        assert not any(n.values()), (s, n)


def test_a_post_leaves_a_hole(two_rooms):
    t.carve(two_rooms, [(4, 4), (6, 4), (6, 6), (4, 6)], [0], None)
    assert (size(two_rooms, 0), size(two_rooms, 1)) == (96, 100)
    balanced(two_rooms)


def test_a_fill_over_the_shared_side_walls_it_off(two_rooms):
    t.carve(two_rooms, [(8, -1), (12, -1), (12, 5), (8, 5)], [0], None)
    assert (size(two_rooms, 0), size(two_rooms, 1)) == (90, 100)
    balanced(two_rooms)
    alone = [ln for ln in two_rooms["lines"] if ln["front"] == 1 and "back" not in ln and {two_rooms["vertices"][v][0] for v in ln["v"]} == {10}]
    assert len(alone) == 1 and alone[0]["walls"] == {"front": {"lower": "y"}}


def test_a_patch_becomes_a_sector(two_rooms):
    t.carve(two_rooms, [(8, -1), (12, -1), (12, 5), (8, 5)], [0], {"floor": 1.0})
    assert [size(two_rooms, s) for s in range(3)] == [90, 100, 10]
    assert two_rooms["sectors"][2]["floor"] == 1.0
    balanced(two_rooms)


def test_a_dropped_sector_becomes_wall(two_rooms):
    assert t.keep(two_rooms, [1]) == {1: 0}
    assert size(two_rooms, 0) == 100 and len(two_rooms["lines"]) == 4 and not any("back" in ln for ln in two_rooms["lines"])
    balanced(two_rooms)


def test_a_cut_through_a_door_face_is_refused(two_rooms):
    two_rooms["doors"] = [{"faces": [3]}]
    with pytest.raises(ValueError, match="door"):
        t.carve(two_rooms, [(8, 2), (12, 2), (12, 5), (8, 5)], [0], None)


def test_walking_notices_a_sector_cut_in_two(two_rooms):
    two_rooms["start"] = {"pos": [1, 0, 5]}
    far = lambda: any(x > 15 for x, _ in t.walk(two_rooms))  # noqa: E731
    assert far()
    t.carve(two_rooms, [(5, -1), (6, -1), (6, 11), (5, 11)], [0], None)
    assert not far()


def test_walking_steps_down_a_ledge_but_not_up_it(two_rooms):
    two_rooms["start"] = {"pos": [1, 0, 5]}
    two_rooms["sectors"][1]["floor"] = -1.0
    assert any(x > 15 for x, _ in t.walk(two_rooms))
    two_rooms["sectors"][1]["floor"] = 1.0
    assert not any(x > 15 for x, _ in t.walk(two_rooms))


def test_nobody_stands_against_a_shut_shutter(two_rooms):
    import random
    two_rooms |= {"closets": [{"sector": 1}], "start": {"pos": [1, 0, 1]}, "pickups": [], "lights": []}
    # the shutter takes the last stretch of a room 1.6 m deep: only its middle is clear of both
    two_rooms["vertices"] = [[8.4, 0], [10, 0], [20, 0], [20, 10], [10, 10], [8.4, 10]]
    areas = {"room": {"h": 3, "lamps": (t.TEAL, 1), "cast": {"homunculus": 3}}}
    t.place(two_rooms, areas, {0: "room", 1: "shutter"}, [t.sides(two_rooms, i) for i in range(2)], random.Random(1), {"health": 0, "barrels": 0})
    assert len(two_rooms["spawns"]) == 3 and all(9.1 <= m["pos"][0] <= 9.3 for m in two_rooms["spawns"])


def test_bays_cut_a_wall_and_take_turns(two_rooms):
    two_rooms |= {"closets": []}
    t.bays(two_rooms, {"room": {"bays": ["panel", "rust"]}, "other": {}}, {0: "room", 1: "other"})
    assert (size(two_rooms, 0), size(two_rooms, 1)) == (100, 100)
    balanced(two_rooms)
    cut = [ln for ln in two_rooms["lines"] if ln["front"] == 0 and "back" not in ln]
    assert len(cut) == 12 and len(two_rooms["lines"]) == 12 + 1 + 3
    assert [ln["walls"]["front"]["mid"] for ln in cut].count("rust") == 6
    assert all(t.BAY / 2 - .01 <= math.dist(*(two_rooms["vertices"][v] for v in ln["v"])) <= t.BAY * 1.5 + .01 for ln in cut)


def test_digging_joins_two_rooms_through_solid(two_rooms):
    two_rooms["vertices"] += [[22, 0], [30, 0], [30, 10], [22, 10]]
    two_rooms["sectors"].append(copy.deepcopy(two_rooms["sectors"][0]))
    two_rooms["lines"] += [{"v": [7, 6], "front": 2}, {"v": [6, 9], "front": 2}, {"v": [9, 8], "front": 2}, {"v": [8, 7], "front": 2}]
    two_rooms["start"] = {"pos": [1, 0, 5]}
    far = lambda: any(x > 25 for x, _ in t.walk(two_rooms))  # noqa: E731
    assert not far()
    new = t.dig(two_rooms, [(20, 4), (22.01, 4), (22.01, 6), (20, 6)], 0, {"floor": 0.1})     # a hair out: it snaps to the wall
    assert [size(two_rooms, s) for s in range(4)] == [100, 100, 80, 4] and two_rooms["sectors"][new]["floor"] == 0.1
    balanced(two_rooms)
    assert sum(new in (ln["front"], ln.get("back")) and "back" in ln for ln in two_rooms["lines"]) == 2
    assert far()


def test_a_renamed_room_keeps_its_door(two_rooms):
    two_rooms["doors"] = [{"faces": [3]}]
    t.carve(two_rooms, [(9, -1), (12, -1), (12, 11), (9, 11)], [0], {"floor": 0.0})
    face = two_rooms["lines"][two_rooms["doors"][0]["faces"][0]]
    assert {face["front"], face["back"]} == {2, 1}
    balanced(two_rooms)
