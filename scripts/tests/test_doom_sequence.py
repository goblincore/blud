"""Tests for what the curated Doom sequence added to the converter and the route check (2026-12-30): UDMF maps, teleporters,
impassable lines, lifts that ride down, platforms that never stop. No id data."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "levels"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import doom_map  # noqa: E402
import doom_route  # noqa: E402
import doom_udmf  # noqa: E402
from test_doom_map import _convert_pair, build_row, convert_row, route_level  # noqa: E402


def udmf(line: str = "", sector: str = "", thing: str = "") -> str:
    """One 128-unit room in two halves (sectors 0 and 1, split at x 64); line 0 (the split) carries `line`."""
    vs = [(0, 0), (64, 0), (128, 0), (128, 128), (64, 128), (0, 128)]
    pairs = [(4, 1, 0, 1), (1, 0, 0, None), (0, 5, 0, None), (5, 4, 0, None), (2, 1, 1, None), (3, 2, 1, None), (4, 3, 1, None)]
    text, sides = 'namespace = "zdoom"; // a comment\n', []
    text += "".join(f"vertex {{ x = {x}.0; y = {y}.0; }}\n" for x, y in vs)
    for k, (a, b, f, back) in enumerate(pairs):
        sides.append(f)
        front, bk = len(sides) - 1, ""
        if back is not None:
            sides.append(back)
            bk = f"sideback = {len(sides) - 1}; twosided = true;"
        text += f"linedef // {k}\n{{ v1 = {a}; v2 = {b}; sidefront = {front}; {bk} {line if k == 0 else ''} }}\n"
    text += "".join(f'sidedef {{ sector = {s}; texturemiddle = "STARTAN3"; }}\n' for s in sides)
    text += f'sector {{ heightceiling = 128; texturefloor = "FLOOR4_8"; textureceiling = "CEIL3_5"; }}\nsector {{ heightceiling = 128; texturefloor = "FLOOR4_8"; textureceiling = "CEIL3_5"; {sector} }}\n'
    return text + f"thing {{ x = 32.0; y = 64.0; type = 1; skill3 = true; single = true; }}\n{thing}"


def test_udmf_reads_as_the_binary_format_does():
    verts, sectors, sides, lines, things = doom_udmf.parse_udmf(udmf("blocking = true;", "lightcolor = 0xFF8040; special = 1024; id = 7;"))
    assert len(verts) == 6 and len(lines) == 7 and lines[1]["left"] is None
    assert sectors[1]["color"] == (255, 128, 64) and sectors[1]["tag"] == 7 and sectors[1]["special"] == 0   # secret bit dropped
    assert "color" not in sectors[0]
    assert lines[0]["impass"] is True and lines[1]["impass"] is False
    assert things[0]["type"] == 1 and things[0]["flags"] == 2


@pytest.mark.parametrize("text, vanilla", [
    ("special = 12; arg2 = 150; playeruse = true; repeatspecial = true;", 1),
    ("special = 13; arg2 = 150; arg3 = 1; playeruse = true; repeatspecial = true;", 28),
    ("special = 11; arg0 = 6; playercross = true;", 2),
    ("special = 11; arg0 = 6; playeruse = true;", 103),
    ("special = 62; arg0 = 4; playeruse = true; repeatspecial = true;", 62),
    ("special = 243; playeruse = true;", 11),
    ("special = 13; arg2 = 150; arg3 = 130; playeruse = true; repeatspecial = true;", 26),   # any blue key
    ("special = 103; arg0 = 32;", 0),                                                      # a scrolling texture
])
def test_udmf_specials_come_back_as_dooms(text, vanilla):
    assert doom_udmf.parse_udmf(udmf(text))[3][0]["special"] == vanilla


def test_an_unknown_udmf_special_is_refused():
    with pytest.raises(ValueError, match="no vanilla counterpart"):
        doom_udmf.parse_udmf(udmf("special = 199; playeruse = true;"))


def test_a_doom_teleporter_becomes_a_pad_trigger_and_a_destination():
    verts, sectors, sides, lines, things = doom_udmf.parse_udmf(udmf("special = 70; arg0 = 5; playercross = true; repeatspecial = true;",
                                                                     thing="thing { x = 32.0; y = 32.0; angle = 90; type = 14; id = 5; skill3 = true; single = true; }"))
    out = [{"floor": 0.0, "ceil": 4.0}, {"floor": 0.0, "ceil": 4.0}]
    tel, trig = doom_map._teleports(things, lines, verts, sides, sectors, lambda x, y: 0 if x < 64 else 1, lambda x: x / 32, lambda y: -y / 32, out)
    assert tel == [{"id": "teleport-0", "on": "teleport.0", "pos": [1.0, 0.0, -1.0], "yaw": 0.0}]
    assert trig[0]["event"] == "teleport.0" and trig[0]["once"] is False
    assert trig[0]["min"][0] > 2 and trig[0]["max"][0] < 4                                  # inside the far half
    with pytest.raises(ValueError, match="no destination"):
        doom_map._teleports(things[:1], lines, verts, sides, sectors, lambda x, y: 0, lambda x: x, lambda y: y, out)


def test_a_monster_only_teleporter_is_no_player_pad():
    monsters = doom_udmf.vanilla_special({"special": 70, "arg1": 5, "monstercross": True, "repeatspecial": True})
    assert monsters == 126 and monsters not in doom_map.TELEPORT_SPECIALS
    assert doom_udmf.vanilla_special({"special": 70, "arg1": 5, "playercross": True, "monstercross": True}) == 97


def test_zdoom_damage_bits_are_dooms_hurt_floors():
    kind = lambda n: doom_udmf.parse_udmf(udmf(sector=f"special = {n};"))[1][-1]["special"]  # noqa: E731
    assert [doom_map.sector_special(kind(n)) for n in (256, 512, 768, 256 + 1024)] == [("hurt", 5), ("hurt", 10), ("hurt", 20), ("hurt", 5)]
    assert kind(65) == 1 and kind(1024) == 0


def test_a_pad_with_two_destinations_is_shared_out_between_its_lines():
    # The pad is the 64-unit square sector 1; its left edge and half its top lead to A, its right edge and the rest to B.
    verts = [(0, 0), (0, 64), (32, 64), (64, 64), (64, 0)]
    sides = [{"sector": 0}, {"sector": 1}]
    ln = lambda a, b, tag, sp=97: {"v1": a, "v2": b, "special": sp, "tag": tag, "right": 0, "left": 1}  # noqa: E731
    lines = [ln(0, 1, 1), ln(1, 2, 1), ln(2, 3, 2), ln(3, 4, 2), ln(4, 0, 0, 0)]
    things = [{"x": 500, "y": 0, "angle": 0, "type": 14}, {"x": 900, "y": 0, "angle": 0, "type": 14}]
    sectors = [{"tag": 0}, {"tag": 0}, {"tag": 1}, {"tag": 2}]
    out = [{"floor": 0.0}] * 4
    tel, trig = doom_map._teleports(things, lines, verts, sides, sectors, lambda x, y: 2 if x == 500 else 3, lambda x: x / 32, lambda y: -y / 32, out)
    assert [t["pos"][0] for t in tel] == [500 / 32, 900 / 32]
    assert trig[0]["max"][0] < 1 < trig[1]["min"][0]


def test_a_platform_that_never_stops_is_written_at_the_top_of_its_travel(tmp_path):
    out, _ = _convert_pair(tmp_path, (-32, 128, "FLOOR4_8", "CEIL3_5", 160, 0), 87)
    assert out["sectors"][1]["floor"] == 0.0


def test_stairs_are_built_wherever_their_line_comes(tmp_path):
    out, _ = _convert_pair(tmp_path, (-32, 128, "FLOOR4_8", "CEIL3_5", 160, 0), 8)
    assert out["sectors"][1]["floor"] == -0.75                                 # one 8-unit step up from -32


def test_a_door_free_from_one_side_has_no_key(tmp_path):
    out, _ = convert_row(tmp_path, (0, 0, "FLOOR4_8", "CEIL3_5", 160, 0), 1, 2)
    door = lambda by: doom_map._door_entities({1}, {1: by}, {}, out["lines"], out["vertices"], out["sectors"])[0][0]  # noqa: E731
    assert door({28}).get("key") == "red"
    assert "key" not in door({28, 1})                                                     # a plain door line on the other face


def test_rides_down_only_where_the_top_has_no_way_into_a_room():
    floor, ceil = {0: 0, 1: 0, 2: 96}, {0: 72, 1: 200, 2: 200}
    assert doom_map._rides_down(1, 96, {0, 2}, floor, ceil, 33)          # s0's 72 ceiling is under the top
    assert not doom_map._rides_down(1, 96, {2}, floor, ceil, 33)
    assert not doom_map._rides_down(1, 96, {0, 2}, floor, {**ceil, 0: 200}, 33)


def test_openings_doom_fits_get_our_headroom_and_lower_ones_stay():
    floor, ceil = {0: 0, 1: 0, 2: 32}, {0: 128, 1: 56, 2: 56}
    doom_map._fit_openings([(0, 1), (0, 2)], floor, ceil, {}, 33)
    assert ceil[1] >= doom_map.SECTOR_HEADROOM_M * 33 and ceil[2] == 56 and ceil[0] == 128


# The route check.

def with_line(level, i, **kw):
    level["lines"][i] = {**level["lines"][i], **kw}
    return level


def test_route_does_not_cross_an_impassable_line():
    assert not doom_route.flood(with_line(route_level(0, 3), 7, impass=True))["exit_reached"]


def test_route_takes_a_key_over_a_railing_only_within_reach():
    def level(x):
        lv = with_line(route_level(0, 3), 7, impass=True)
        lv["pickups"] = [{"item": "key-red", "pos": [x, 0, 2]}]
        return lv
    assert doom_route.flood(level(4.5))["unlocked"] == ["key-red in s0"]
    assert doom_route.flood(level(4.7))["unlocked"] == []                                 # 0.7 + the body's 0.32 is past 0.9


def test_route_follows_a_teleporter():
    lv = with_line(route_level(0, 3), 7, impass=True)
    lv["triggers"].append({"id": "pad-0", "event": "teleport.0", "min": [1, 0, 1], "max": [3, 2, 3]})
    lv["teleports"] = [{"id": "teleport-0", "on": "teleport.0", "pos": [10, 0, 2], "yaw": 0}]
    assert doom_route.flood(lv)["exit_reached"]


def test_route_is_sent_on_by_a_pad_that_fills_its_sector():
    lv = route_level(0, 3)                       # the pad M lies between A and B, and leads back to A
    m = next(i for i in range(len(lv["sectors"])) if i not in (doom_route.flood(lv)["start"], doom_route.flood(lv)["exits"][0]))
    pts = [lv["vertices"][v] for ln in lv["lines"] if m in (ln["front"], ln.get("back")) for v in ln["v"]]
    lo, hi = [min(p[c] for p in pts) for c in (0, 1)], [max(p[c] for p in pts) for c in (0, 1)]
    f = lv["sectors"][m]["floor"]
    lv["teleports"] = [{"id": "teleport-0", "on": "teleport.0", "pos": lv["start"]["pos"], "yaw": 0}]
    pad = {"id": "pad-0", "event": "teleport.0", "min": [lo[0] + .15, f, lo[1] + .15], "max": [hi[0] - .15, f + 2, hi[1] - .15]}
    assert not doom_route.flood({**lv, "triggers": [*lv["triggers"], pad]})["exit_reached"]
    pad = {**pad, "max": [hi[0] - .15, f + 2, lo[1] + (hi[1] - lo[1]) / 3]}      # one that can be walked round
    assert doom_route.flood({**lv, "triggers": [*lv["triggers"], pad]})["exit_reached"]


def test_route_rides_a_lift_down_only_when_it_says_so():
    lv = route_level(0, 8)                      # A at 4 m, the lift M rests level with it, B below it under a 3 m ceiling
    lv["sectors"][0] = {"floor": 4, "ceil": 8}
    lv["start"]["pos"][1] = 4
    lv["lifts"] = [{"id": "l", "sector": 1, "top": 4}]
    assert not doom_route.flood(lv)["exit_reached"]
    lv["lifts"][0]["down"] = True
    assert doom_route.flood(lv)["exit_reached"]


def slot_level(width):
    """A, then a deep slot `width` m wide, then B a step up from A."""
    lv = route_level(-5, 6)
    for k, v in enumerate(lv["vertices"]):
        if v[0] >= 8:
            v[0] = v[0] - 4 + width
    lv["triggers"][0].update(min=[5 + width, 0, 1], max=[7 + width, 2, 3])
    return lv


def test_route_walks_over_a_slot_narrower_than_the_body_but_not_a_gap():
    assert doom_route.flood(slot_level(0.24))["exit_reached"]
    assert not doom_route.flood(slot_level(1.0))["exit_reached"]


def test_a_secret_exit_is_not_the_exit():
    lv = route_level(0, 3)
    lv["triggers"][0]["id"] = "exit-secret"
    assert doom_route.flood(lv)["exits"] == []


def test_monsters_only_lines_and_secret_sectors_are_kept_apart_from_the_players():
    line = "special = 70; arg0 = 0; arg1 = 7; monstercross = true;"
    _, sectors, _, lines, _ = doom_udmf.parse_udmf(udmf(line + " repeatspecial = true;", "special = 1024;"))
    assert (lines[0]["special"], lines[0]["tag"]) == (126, 7) and sectors[1]["secret"] is True
    assert doom_udmf.parse_udmf(udmf(line))[3][0]["special"] == 125
    assert doom_udmf.parse_udmf(udmf(line + " playercross = true;"))[3][0]["special"] == 97


def _sealed(reached: set[int]) -> list[dict]:
    """Two rooms with a monsters-only line between them, a monster in the second, the pad in a third."""
    room = {"floor": 0.0, "ceil": 4.0}
    line = {"special": 126, "tag": 7, "left": 1, "right": 0}
    things = [{"type": 3001, "x": 1, "y": 0, "angle": 0}, {"type": 14, "x": 2, "y": 0, "angle": 90}]
    return doom_map._arrivals([{"id": "s0"}], things, [line], [{"sector": 0}, {"sector": 1}], [{"tag": 0}, {"tag": 0}, {"tag": 7}],
                              lambda x, y: int(x), float, float, [room, room, {**room, "floor": 1.5}], set(), reached)


def test_a_sealed_monster_arrives_at_the_lines_pad_and_one_in_reach_does_not():
    assert _sealed({2}) == [{"spawn": "s0", "group": "room-0", "pos": [2.0, 1.5, 0.0], "yaw": 0.0}]
    assert _sealed({0, 1, 2}) == []


def test_the_guide_says_what_each_way_needs_and_where_it_is_had():
    lv = route_level(0, 3)                       # M is a blue door, its key in A at (1, 1)
    lv["doors"], lv["pickups"] = [{"sector": 1, "key": "blue"}], [{"item": "key-blue", "pos": [1, 0, 1]}]
    g = doom_route.guide(lv, [2])
    assert {(w["from"], w["to"], w.get("needs")) for w in g["ways"]} == {(0, 1, "key-blue"), (1, 0, None), (1, 2, None), (2, 1, "key-blue")}
    assert next(w for w in g["ways"] if w["from"] == 0)["at"] == [4, 0, 2]
    assert g["gives"] == [{"sector": 0, "what": "key-blue", "at": [1, 0, 1]}] and [e["sector"] for e in g["exits"]] == [2]
    assert g["secrets"] == [{"sector": 2, "at": [10, 0, 2]}]
