"""Tests for scripts/levels/doom_map.py on a WAD built in the test (no id data)."""
from __future__ import annotations

import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "levels"))
import doom_map  # noqa: E402
import doom_route  # noqa: E402
import doom_tables  # noqa: E402


def name8(s: str) -> bytes:
    return s.encode("ascii").ljust(8, b"\0")


def pack_wad(verts, sectors, sides, lines, things) -> bytes:
    lumps = [
        ("E1M1", b""),
        ("THINGS", b"".join(struct.pack("<hhhhh", *t) for t in things)),
        ("LINEDEFS", b"".join(struct.pack("<HHhhhHH", *l) for l in lines)),
        ("SIDEDEFS", b"".join(struct.pack("<hh8s8s8sH", x, y, name8(u), name8(lo), name8(m), s) for x, y, u, lo, m, s in sides)),
        ("VERTEXES", b"".join(struct.pack("<hh", *v) for v in verts)),
        ("SEGS", b""), ("SSECTORS", b""), ("NODES", b""),
        ("SECTORS", b"".join(struct.pack("<hh8s8shhh", f, c, name8(ft), name8(ct), li, sp, tg) for f, c, ft, ct, li, sp, tg in sectors)),
        ("REJECT", b""), ("BLOCKMAP", b""),
    ]
    body = b""
    directory = b""
    offset = 12
    for name, data in lumps:
        directory += struct.pack("<ii8s", offset, len(data), name8(name))
        body += data
        offset += len(data)
    return struct.pack("<4sii", b"PWAD", len(lumps), offset) + body + directory


def build_wad(extra_things=()) -> bytes:
    # A: x 0..256, y 0..256 floor 0 ceil 128; B: x 256..384, y 0..256 floor 16 ceil 128 (F_SKY1 ceiling).
    verts = [(0, 0), (256, 0), (256, 256), (0, 256), (384, 0), (384, 256)]
    sectors = [(0, 128, "FLOOR4_8", "CEIL3_5", 160, 0, 0), (16, 128, "NUKAGE1", "F_SKY1", 255, 7, 0)]
    sides = [(0, 0, "-", "-", "STARTAN3", 0),   # 0 A walls
             (0, 0, "-", "STEP6", "-", 0),      # 1 A side of the step line
             (0, 0, "-", "-", "-", 1),          # 2 B side of the step line
             (0, 0, "-", "-", "BROWN1", 1)]     # 3 B walls
    # (v1, v2, flags, special, tag, right, left)
    # Doom: the RIGHT sidedef's sector is on the right of v1 -> v2, so these run clockwise around A and B.
    # Line 0 (A's south wall, x 256 -> 0 at y 0) is an exit switch (special 11).
    lines = [(1, 0, 1, 11, 0, 0, 0xFFFF), (2, 1, 4, 0, 0, 1, 2), (3, 2, 1, 0, 0, 0, 0xFFFF), (0, 3, 1, 0, 0, 0, 0xFFFF),
             (4, 1, 1, 0, 0, 3, 0xFFFF), (5, 4, 1, 0, 0, 3, 0xFFFF), (2, 5, 1, 0, 0, 3, 0xFFFF)]
    # (x, y, angle, type, flags): flags bit 1 easy, 2 medium, 4 hard, 16 multiplayer only.
    things = [(64, 128, 0, 1, 7),          # 0 player 1 start facing east
              (128, 64, 90, 3004, 7),      # 1 zombieman in A, facing north, every skill
              (192, 64, 180, 9, 4),        # 2 shotgun guy in A, hard only
              (128, 192, 0, 3001, 1),      # 3 imp in A, easy only
              (320, 128, 0, 2007, 7),      # 4 clip in B
              (192, 192, 0, 2001, 23),     # 5 shotgun in A, multiplayer only
              (32, 32, 0, 2035, 7),        # 6 barrel in A
              (900, 900, 0, 2011, 7),      # 7 stimpack in no sector
              (64, 64, 0, 2035, 1),        # 8 barrel in A, easy only (barrels ignore skill: plan 3b)
              (96, 96, 0, 2035, 23)]       # 9 barrel in A, multiplayer only (skipped)
    return pack_wad(verts, sectors, sides, lines, things + list(extra_things))


def build_row(mid_sector, mid_tag, special, extra_lines=()) -> bytes:
    """Three 128-unit squares in a row (A, M, B), clockwise, one sidedef per sector; line 0 carries `special`/tag 1."""
    xs = [0, 128, 256, 384]
    verts = [(x, 0) for x in xs] + [(x, 256) for x in xs]
    sectors = [(0, 128, "FLOOR4_8", "CEIL3_5", 160, 0, 0), mid_sector + (mid_tag,), (0, 96, "FLOOR4_8", "CEIL3_5", 160, 0, 0)]
    sides = [(0, 0, "-", "-", "STARTAN3", k) for k in range(3)]
    lines = []
    for k in range(3):
        lines.append((k + 1, k, 1, special if k == 0 else 0, 1 if k == 0 else 0, k, 0xFFFF))   # bottom, heading west
        lines.append((4 + k, 5 + k, 1, 0, 0, k, 0xFFFF))                                      # top, heading east
    lines.append((0, 4, 1, 0, 0, 0, 0xFFFF))                                                  # A's west edge, north
    for k in range(1, 4):                                                                     # shared edges, south
        lines.append((4 + k, k, 4, 0, 0, k - 1, k if k < 3 else 0xFFFF))
    lines.extend(extra_lines)
    return pack_wad(verts, sectors, sides, lines, [(64, 128, 0, 1, 7)])


def convert_row(tmp_path, *a, **kw):
    wad = tmp_path / "r.wad"
    wad.write_bytes(build_row(*a, **kw))
    return doom_map.convert(wad, "E1M1", units_per_m=32)


def convert(tmp_path, units_per_m=32, **kw) -> dict:
    return convert_stats(tmp_path, units_per_m, **kw)[0]


def convert_stats(tmp_path, units_per_m=32, **kw) -> tuple[dict, dict]:
    wad = tmp_path / "t.wad"
    wad.write_bytes(build_wad())
    out, stats = doom_map.convert(wad, "E1M1", units_per_m=units_per_m, **kw)
    json.dumps(out)                                     # serialisable
    return out, stats


def test_scale_and_origin_at_the_start(tmp_path):
    out = convert(tmp_path)
    assert out["geometry"] == "sectors" and out["id"] == "doom-e1m1"
    assert out["start"]["pos"] == [0.0, 0.0, 0.0]
    xs = [v[0] for v in out["vertices"]]
    zs = [v[1] for v in out["vertices"]]
    assert min(xs) == -2.0 and max(xs) == 10.0          # (0 - 64) / 32, (384 - 64) / 32
    assert min(zs) == -4.0 and max(zs) == 4.0           # Doom +y is our -z: -(256 - 128) / 32 .. (128 - 0) / 32


def test_heights_light_specials_materials(tmp_path):
    a, b = convert(tmp_path)["sectors"]
    assert (a["floor"], a["ceil"]) == (0.0, 4.0)
    assert (b["floor"], b["ceil"]) == (0.5, 4.0)
    assert a["light"] == round(160 / 255, 3)
    assert b["special"] == "hurt" and b["hurtPerSec"] == 5
    assert b["glow"] == "nukage" and b["materials"]["ceil"] == "sky"
    assert a["materials"] == {"floor": "metal-plate", "ceil": "concrete", "wall": "tech"}


def test_per_side_wall_materials(tmp_path):
    out = convert(tmp_path)
    step = next(l for l in out["lines"] if l.get("back") is not None)
    # The riser on the step line faces A (the lower floor): A's sidedef lower texture STEP6, not A's tech walls.
    assert step["walls"] == {"front": {"lower": "metal-plate"}}
    # One-sided lines whose middle matches their sector's wall family carry nothing (the fallback).
    walls = [l for l in out["lines"] if l.get("back") is None]
    assert all("walls" not in l for l in walls)


def test_emitter_families_longest_prefix_wins():
    from doom_tables import EMITTER_FAMILIES, material_for_flat, material_for_texture
    assert material_for_texture("COMPUTE2") == "screen-bank" and material_for_texture("COMPUTE3") == "screen-bank"
    assert material_for_texture("COMPTALL") == "screen-bank"
    assert material_for_texture("COMPSPAN") == "tech" and material_for_texture("COMPTILE") == "tech"   # trim
    assert material_for_texture("PLANET1") == "viewscreen"
    assert material_for_texture("EXITSIGN") == "exit-sign" and material_for_texture("EXITDOOR") == "door"
    assert material_for_texture("LITE3") == "fluorescent" and material_for_texture("lite5") == "fluorescent"
    assert material_for_flat("TLITE6_5") == "fluorescent" and material_for_flat("GRNLITE1") == "light-panel"
    assert material_for_texture("DOORTRAK") == "metal" and material_for_texture("STARTAN3") == "tech"
    assert {"screen-bank", "viewscreen", "fluorescent", "exit-sign"} == EMITTER_FAMILIES


def test_emitter_wall_sides_are_written_per_side(tmp_path):
    # The riser on the step line (A's side, lower part) wears a computer bank instead of STEP6.
    wad = tmp_path / "e.wad"
    data = build_wad()
    wad.write_bytes(data.replace(name8("STEP6"), name8("COMPUTE2")))
    out, _ = doom_map.convert(wad, "E1M1", units_per_m=32)
    step = next(l for l in out["lines"] if l.get("back") is not None)
    assert step["walls"] == {"front": {"lower": "screen-bank"}}


def test_lines_and_zones(tmp_path):
    out = convert(tmp_path)
    step = [l for l in out["lines"] if l.get("back") is not None]
    assert len(step) == 1 and {step[0]["front"], step[0]["back"]} == {0, 1}
    assert len(out["lines"]) == 7
    assert [s["zone"] for s in out["sectors"]] == [0, 0]   # joined by a non-door line
    assert [li for li in out["lights"] if "mood" not in li] == []                            # 96 m2: under the light threshold


def test_yaw_east_is_plus_x(tmp_path):
    import math
    yaw = convert(tmp_path)["start"]["yaw"]
    assert math.isclose(math.sin(yaw), 1.0, abs_tol=1e-9)  # forward = [sin yaw, 0, -cos yaw]


def test_every_sector_is_left_of_its_lines_with_positive_area(tmp_path):
    out = convert(tmp_path)
    vs = out["vertices"]
    area = [0.0] * len(out["sectors"])
    for ln in out["lines"]:
        (x0, z0), (x1, z1) = vs[ln["v"][0]], vs[ln["v"][1]]
        cross = (x0 * z1 - x1 * z0) / 2
        area[ln["front"]] += cross              # front is left of v0 -> v1
        if ln.get("back") is not None and ln["back"] != ln["front"]:
            area[ln["back"]] -= cross           # back is left of v1 -> v0
    assert all(a > 0 for a in area), area


def test_a_big_zone_gets_a_light_inside_its_sector(tmp_path, monkeypatch):
    monkeypatch.setattr(doom_map, "LIGHT_MIN_ZONE_M2", 90.0)   # A + B is 96 m2 (the threshold is map structure: no scale makes it bigger)
    out = convert(tmp_path)
    fill = [li for li in out["lights"] if "mood" not in li]
    assert len(fill) == 1
    px, py, pz = fill[0]["pos"]
    assert -2 < px < 10 and -4 < pz < 4                   # inside the 8 x 8 m box of A + B
    a = out["sectors"][0]
    assert a["floor"] < py < a["ceil"]
    assert px < 6                                         # A is x -2..6: the biggest sector holds the light


def test_the_world_scale_moves_things_but_keeps_the_structure(tmp_path, monkeypatch):
    """--units-per-m shrinks every Doom length; zones and which lights exist do not change (their
    thresholds are metres at REFERENCE_UNITS_PER_M); a body-sized length (the exit box depth) stays."""
    monkeypatch.setattr(doom_map, "LIGHT_MIN_ZONE_M2", 90.0)
    a = convert(tmp_path, units_per_m=32)
    b = convert(tmp_path, units_per_m=40)
    k = 32 / 40
    assert b["unitsPerM"] == 40 and a["unitsPerM"] == 32
    assert b["vertices"] == [[round(x * k, 4), round(z * k, 4)] for x, z in a["vertices"]]
    assert [s["zone"] for s in b["sectors"]] == [s["zone"] for s in a["sectors"]]
    assert [s["floor"] for s in b["sectors"]] == [round(s["floor"] * k, 4) for s in a["sectors"]]
    assert len(b["lights"]) == len(a["lights"]) and [li.get("mood") for li in b["lights"]] == [li.get("mood") for li in a["lights"]]
    assert [s["pos"] for s in b["spawns"]] == [[round(v * k, 4) for v in s["pos"]] for s in a["spawns"]]


def test_the_default_world_scale_is_the_converters(tmp_path):
    wad = tmp_path / "t.wad"
    wad.write_bytes(build_wad())
    out, _ = doom_map.convert(wad, "E1M1")
    assert out["unitsPerM"] == doom_map.UNITS_PER_M == 35
    import pytest
    with pytest.raises(ValueError, match="units_per_m"):
        doom_map.convert(wad, "E1M1", units_per_m=0)


def test_remote_door_target_is_opened_and_joins_a_zone(tmp_path):
    out, stats = convert_row(tmp_path, (0, 0, "FLOOR4_8", "CEIL3_5", 160, 0), 1, 63)
    a, mid, b = out["sectors"]
    assert mid["ceil"] == round((96 - 4) / 32, 4) and mid["ceil"] > mid["floor"]   # lowest neighbour ceiling - 4
    assert mid["zone"] == a["zone"]
    assert stats["doors_opened"] == [1]


def test_a_doorway_shaped_door_sector_becomes_a_door_entity(tmp_path):
    out, stats = convert_row(tmp_path, (0, 0, "FLOOR4_8", "CEIL3_5", 160, 0), 1, 63)
    assert stats["doors_left_open"] == []
    [door] = out["doors"]
    assert door["id"] == "door-1" and door["sector"] == 1 and door["style"] == "split"
    # M is x 128..256 (the start at x 64): its faces are its shared edges with A and B.
    faces = [out["lines"][f] for f in door["faces"]]
    assert all({ln["front"], ln["back"]} in ({0, 1}, {1, 2}) for ln in faces)
    assert door["width"] == 8.0 and door["depth"] == 4.0
    assert door["height"] == round(out["sectors"][1]["ceil"] - out["sectors"][1]["floor"], 4)
    assert door["a"][0] == door["b"][0] == 4.0              # the centre line: x = (192 - 64) / 32
    assert abs(door["a"][1] - door["b"][1]) == 8.0
    zones = [out["sectors"][ln["back"] if ln["front"] == 1 else ln["front"]]["zone"] for ln in faces]
    assert door["zones"] == zones
    assert door["speed"] == doom_map.DOOR_SPEED_M_S and door["wait"] == doom_map.DOOR_WAIT_S and "key" not in door
    assert all("door" not in ln for ln in out["lines"])   # the entity replaces the old per-line marker


def test_a_fast_door_is_faster(tmp_path):
    out, _ = convert_row(tmp_path, (0, 0, "FLOOR4_8", "CEIL3_5", 160, 0), 1, 109)   # W1 door open stay (blazing)
    assert out["doors"][0]["speed"] == doom_map.DOOR_BLAZE_SPEED_M_S


def test_a_keyed_door_writes_its_key_and_a_misshapen_one_stays_open():
    # Unit square doorway between sectors 0 and 2 (faces lines 0 and 1), opened by a blue-key special.
    verts = [[0.0, 0.0], [0.0, 2.0], [0.5, 2.0], [0.5, 0.0]]
    lines = [{"v": [0, 1], "front": 1, "back": 0}, {"v": [2, 3], "front": 1, "back": 2},
             {"v": [1, 2], "front": 1}, {"v": [3, 0], "front": 1}]
    sectors = [{"floor": 0, "ceil": 3, "zone": 0}, {"floor": 0, "ceil": 2, "zone": 0}, {"floor": 0, "ceil": 3, "zone": 1}]
    doors, left = doom_map._door_entities({1}, {1: {26}}, {}, lines, verts, sectors)
    assert left == [] and doors[0]["key"] == "blue" and doors[0]["zones"] == [0, 1] and doors[0]["width"] == 2.0
    verts[2] = [0.5, 2.6]                                   # one face longer: not a doorway
    doors, left = doom_map._door_entities({1}, {1: {26}}, {}, lines, verts, sectors)
    assert doors == [] and left == [1]


def test_a_gun_switch_target_is_sealed_unless_a_line_of_its_own_opens_it():
    verts = [[0.0, 0.0], [0.0, 2.0], [0.5, 2.0], [0.5, 0.0]]
    lines = [{"v": [0, 1], "front": 1, "back": 0}, {"v": [2, 3], "front": 1, "back": 2},
             {"v": [1, 2], "front": 1}, {"v": [3, 0], "front": 1}]
    sectors = [{"floor": 0, "ceil": 3, "zone": 0}, {"floor": 0, "ceil": 2, "zone": 0}, {"floor": 0, "ceil": 3, "zone": 1}]
    doors, _ = doom_map._door_entities({1}, {1: {46}}, {1: 7}, lines, verts, sectors)
    assert doors[0]["opensOn"] == "switch.tag-7" and doors[0]["sealed"] is True
    doors, _ = doom_map._door_entities({1}, {1: {46, 31}}, {1: 7}, lines, verts, sectors)
    assert doors[0]["opensOn"] == "switch.tag-7" and "sealed" not in doors[0]


def test_a_door_set_into_a_room_takes_its_long_faces():
    # MAP28's s16: faces into rooms 0 and 2, the short jambs open onto room 2 as well.
    verts = [[0.0, 0.0], [2.0, 0.0], [2.0, 0.5], [0.0, 0.5]]
    lines = [{"v": [1, 0], "front": 1, "back": 0}, {"v": [3, 2], "front": 1, "back": 2},
             {"v": [0, 3], "front": 1, "back": 2}, {"v": [2, 1], "front": 1, "back": 2}]
    sectors = [{"floor": 0, "ceil": 3, "zone": 0}, {"floor": 0, "ceil": 2, "zone": 0}, {"floor": 0, "ceil": 3, "zone": 1}]
    doors, left = doom_map._door_entities({1}, {1: {33}}, {}, lines, verts, sectors)
    assert left == [] and doors[0]["faces"] == [0, 1] and doors[0]["key"] == "red" and doors[0]["width"] == 2.0


def test_parallel_faces_a_little_out_of_square_make_a_door_and_far_out_do_not():
    verts = [[0.0, 0.0], [0.0, 2.0], [1.0, 2.2], [1.0, 0.0]]
    lines = [{"v": [0, 1], "front": 1, "back": 0}, {"v": [2, 3], "front": 1, "back": 2},
             {"v": [1, 2], "front": 1}, {"v": [3, 0], "front": 1}]
    sectors = [{"floor": 0, "ceil": 3, "zone": 0}, {"floor": 0, "ceil": 2, "zone": 0}, {"floor": 0, "ceil": 3, "zone": 1}]
    doors, left = doom_map._door_entities({1}, {1: {1}}, {}, lines, verts, sectors)
    assert left == [] and doors[0]["depth"] == 1.0 and doors[0]["width"] == 2.1
    verts[2] = [1.0, 2.5]
    assert doom_map._door_entities({1}, {1: {1}}, {}, lines, verts, sectors) == ([], [1])


def _locked_row(door):
    """Rooms 0 | door 1 | room 2, square; a key pickup and a switch can sit in any of them."""
    return {"vertices": [[0, 0], [0, 4], [4, 4], [4, 0], [5, 0], [5, 4], [9, 4], [9, 0]],
            "sectors": [{"floor": 0, "ceil": 3} for _ in range(3)],
            "lines": [{"v": [0, 3], "front": 0}, {"v": [3, 2], "front": 0, "back": 1}, {"v": [2, 1], "front": 0}, {"v": [1, 0], "front": 0},
                      {"v": [3, 4], "front": 1}, {"v": [4, 5], "front": 1, "back": 2}, {"v": [5, 2], "front": 1},
                      {"v": [4, 7], "front": 2}, {"v": [7, 6], "front": 2}, {"v": [6, 5], "front": 2}],
            "start": {"pos": [2, 0, 2]}, "doors": [{"sector": 1, **door}],
            "triggers": [{"event": "level.end", "min": [7, 0, 2], "max": [8, 2, 3]}], "pickups": []}


def test_the_route_needs_the_key_on_the_near_side():
    lvl = _locked_row({"key": "red"})
    assert not doom_route.flood(lvl)["exit_reached"]
    assert doom_route.flood(lvl, locks=False)["exit_reached"]
    lvl["pickups"] = [{"item": "key-red", "pos": [6, 0, 2]}]    # behind its own lock
    assert not doom_route.flood(lvl)["exit_reached"]
    lvl["pickups"] = [{"item": "key-red", "pos": [1, 0, 1]}]
    r = doom_route.flood(lvl)
    assert r["exit_reached"] and r["still_locked"] == []


def test_the_route_needs_the_switch_of_a_sealed_door():
    lvl = _locked_row({"sealed": True, "opensOn": "switch.a"})
    assert not doom_route.flood(lvl)["exit_reached"]
    lvl["switches"] = [{"id": "s", "line": 9, "event": "switch.a"}]   # in the far room
    assert not doom_route.flood(lvl)["exit_reached"]
    lvl["switches"] = [{"id": "s", "line": 2, "event": "switch.a"}]
    assert doom_route.flood(lvl)["exit_reached"]


def test_a_key_below_a_one_way_drop_with_its_door_back_up_is_a_dead_end():
    # Start room 0 (high) | locked door 1 | room 2 holds the exit; room 3, down a drop from 0, holds the key.
    lvl = _locked_row({"key": "red"})
    lvl["vertices"] += [[0, -4], [4, -4]]
    lvl["sectors"].append({"floor": -3, "ceil": 3})
    lvl["lines"][0] = {"v": [0, 3], "front": 0, "back": 3}
    lvl["lines"] += [{"v": [0, 8], "front": 3}, {"v": [8, 9], "front": 3}, {"v": [9, 3], "front": 3}]
    lvl["pickups"] = [{"item": "key-red", "pos": [2, 0, -2]}]
    r = doom_route.flood(lvl)
    assert not r["exit_reached"] and (3, ("key-red",)) in r["dead_ends"]
    # A lift in the way back makes it a play-through: the drop room rides up.
    lvl["sectors"][3]["floor"] = -3
    lvl["lifts"] = [{"sector": 3, "top": 0.0}]
    assert doom_route.flood(lvl)["exit_reached"]


def test_a_moving_lift_writes_its_low_floor_and_top():
    assert 62 in doom_tables.MOVING_LIFT_SPECIALS and 88 not in doom_tables.MOVING_LIFT_SPECIALS   # E1M1's stays static


def test_key_things_become_key_pickups():
    assert {doom_tables.THING_PICKUPS[t] for t in (5, 40)} == {"key-blue"}
    assert {doom_tables.THING_PICKUPS[t] for t in (6, 39)} == {"key-yellow"}
    assert {doom_tables.THING_PICKUPS[t] for t in (13, 38)} == {"key-red"}


def test_floor_lower_target_is_lowered(tmp_path):
    out, stats = convert_row(tmp_path, (64, 128, "FLOOR4_8", "CEIL3_5", 160, 0), 1, 36)
    assert out["sectors"][1]["floor"] == 0.0              # from 64 units to the neighbours' 0
    assert stats["floors_lowered"] == [1]


def test_closed_sector_nothing_opens_is_sealed(tmp_path):
    # Freedoom fences sky yards off with closed sectors nothing opens: they become solid, the shared line a wall.
    out, _ = convert_row(tmp_path, (0, 0, "FLOOR4_8", "CEIL3_5", 160, 0), 0, 0)
    assert len(out["sectors"]) == 2                          # A and B; M is gone, B renumbered 2 -> 1
    assert all("back" not in ln or ln["front"] == ln["back"] for ln in out["lines"])
    assert {ln["front"] for ln in out["lines"]} == {0, 1}
    assert out["sectors"][1]["ceil"] - out["sectors"][1]["floor"] == 3.0   # B: 96 units at 32


def test_closed_sector_a_line_targets_but_nothing_opens_is_an_error(tmp_path):
    import pytest
    with pytest.raises(ValueError, match="sector 1"):
        convert_row(tmp_path, (0, 0, "FLOOR4_8", "CEIL3_5", 160, 0), 1, 13)   # a W1 light special tags it


def test_zero_length_line_is_dropped(tmp_path):
    out, stats = convert_row(tmp_path, (0, 128, "FLOOR4_8", "CEIL3_5", 160, 0), 0, 0, extra_lines=[(0, 0, 1, 0, 0, 0, 0xFFFF)])
    assert stats["dropped_zero_length_lines"] == 1
    assert all(ln["v"][0] != ln["v"][1] for ln in out["lines"])


def _inside(level, px, pz, sector):
    vs = level["vertices"]
    segs = [(tuple(vs[ln["v"][0]]), tuple(vs[ln["v"][1]])) for ln in level["lines"]
            if ln["front"] != ln.get("back") and sector in (ln["front"], ln.get("back"))]
    return doom_map._inside(px, pz, segs)


def test_pool_gets_a_green_fire_light_inside_it(tmp_path):
    out = convert(tmp_path)
    pools = [li for li in out["lights"] if li.get("mood") == "fire"]
    assert len(pools) == 1
    li = pools[0]
    r, g, b = li["color"]
    assert g > r and g > b and li["fixture"] == "none"
    assert _inside(out, li["pos"][0], li["pos"][2], 1)
    assert li["pos"][1] == round(out["sectors"][1]["floor"] + 0.6, 3)
    assert li["power"] == round(min(14, 4 + 0.15 * 32), 2)


def test_pool_lights_do_not_use_the_fill_light_cap(tmp_path):
    # 11 separate 256 m2 rooms (512 units square at 32 units/m); the last is nukage.
    verts, sectors, sides, lines = [], [], [], []
    for k in range(11):
        x = k * 1200
        v = len(verts)
        verts += [(x, 0), (x + 512, 0), (x + 512, 512), (x, 512)]
        floor_tex = "NUKAGE1" if k == 10 else "FLOOR4_8"
        sectors.append((0, 128, floor_tex, "CEIL3_5", 160, 0, 0))
        sides.append((0, 0, "-", "-", "STARTAN3", k))
        for a, b in ((1, 0), (2, 1), (3, 2), (0, 3)):
            lines.append((v + a, v + b, 1, 0, 0, k, 0xFFFF))
    wad = tmp_path / "m.wad"
    wad.write_bytes(pack_wad(verts, sectors, sides, lines, [(64, 128, 0, 1, 7)]))
    out, _ = doom_map.convert(wad, "E1M1", units_per_m=32)
    fire = [li for li in out["lights"] if li.get("mood") == "fire"]
    assert len(fire) == 1
    assert len(out["lights"]) - len(fire) == doom_map.MAX_LIGHTS


# --- things (plan 3a task 1) -------------------------------------------------------------------

def test_default_skill_is_hard_spawns(tmp_path):
    spawns = {s["id"]: s for s in convert(tmp_path)["spawns"]}
    assert sorted(spawns) == ["s1", "s2"]                  # the imp (easy only) is absent
    assert spawns["s1"]["kind"] in doom_map.ZOMBIEMAN_VARIANTS
    assert spawns["s2"]["kind"] == "soldier"
    assert spawns["s1"]["pos"] == [2.0, 0.0, 2.0]          # ((128 - 64) / 32, A's floor, -(64 - 128) / 32)


def test_skill_1_keeps_the_imp_and_drops_the_shotgun_guy(tmp_path):
    spawns = {s["id"]: s["kind"] for s in convert(tmp_path, skill=1)["spawns"]}
    assert set(spawns) == {"s1", "s3"}
    assert spawns["s3"] == doom_map.IMP_VARIANTS[doom_map.fnv1a32("s3") % 2]   # the default mix


def test_imp_choice(tmp_path):
    for kind in doom_map.IMP_VARIANTS:
        assert {s["id"]: s["kind"] for s in convert(tmp_path, skill=1, imp=kind)["spawns"]}["s3"] == kind


def test_pickups_skip_multiplayer_and_stand_on_their_floor(tmp_path):
    out = convert(tmp_path)
    assert out["pickups"] == [{"id": "p4", "item": "shells", "pos": [8.0, out["sectors"][1]["floor"], 0.0]}]
    assert out["pickups"][0]["pos"][1] == 0.5


def test_spawn_yaw_uses_the_start_rule(tmp_path):
    import math
    spawns = {s["id"]: s for s in convert(tmp_path)["spawns"]}
    assert spawns["s1"]["yaw"] == round(math.radians(90 - 90), 6)
    assert spawns["s2"]["yaw"] == round(math.radians(90 - 180), 6)


def test_zombieman_variant_choice(tmp_path):
    assert {s["id"]: s["kind"] for s in convert(tmp_path, zombieman="butcher")["spawns"]}["s1"] == "butcher"
    a = convert(tmp_path, zombieman="mix")
    b = convert(tmp_path)
    assert a["spawns"] == b["spawns"]                      # mix is the default and deterministic
    assert doom_map.fnv1a32("a") == 0xE40C292C            # FNV-1a 32 reference value
    want = doom_map.ZOMBIEMAN_VARIANTS[doom_map.fnv1a32("s1") % 3]
    assert {s["id"]: s["kind"] for s in a["spawns"]}["s1"] == want


def test_demons_and_lost_souls_keep_the_old_cast_unless_asked(tmp_path, monkeypatch):
    real = doom_map.parse_map
    def swap(kind):                                         # the shotgun guy s2 becomes `kind`
        def parse(*a, **k):
            v, se, sd, li, th = real(*a, **k)
            return v, se, sd, li, [{**t, "type": kind} if i == 2 else t for i, t in enumerate(th)]
        monkeypatch.setattr(doom_map, "parse_map", parse)
    kinds = lambda **k: {s["id"]: s["kind"] for s in convert(tmp_path, **k)["spawns"]}
    for demon in (3002, 58):
        swap(demon)
        assert kinds()["s2"] == "butcher"
        assert kinds(demon="mauler-iron")["s2"] == "mauler-iron"
        assert kinds(demon="mix")["s2"] == doom_map.DEMON_VARIANTS[doom_map.fnv1a32("s2") % 2]
    swap(3006)
    assert "s2" not in kinds()
    assert kinds(lost_souls=True)["s2"] == "teratoma"
    monkeypatch.setattr(doom_map, "parse_map", lambda *a, **k: (lambda v, se, sd, li, th: (v, se, sd, li, th + [{**th[2], "type": 3006}] * 7))(*real(*a, **k)))
    assert list(kinds(lost_souls=True).values()).count("teratoma") == 3     # seven souls: the 1st, 4th and 7th


def test_exit_switch_writes_a_trigger_on_its_front_side(tmp_path):
    out = convert(tmp_path)
    assert out["completeOn"] == "level.end"
    assert len(out["triggers"]) == 1
    t = out["triggers"][0]
    assert {k: t[k] for k in ("id", "event", "once")} == {"id": "exit", "event": "level.end", "once": True}
    # Line 0 runs (6, 4) -> (-2, 4) in our x/z; A (its front) lies at z < 4.
    assert t["min"] == [-2.0, 0.0, 3.2] and t["max"] == [6.0, 2.0, 4.0]
    cx, cz = (t["min"][0] + t["max"][0]) / 2, (t["min"][2] + t["max"][2]) / 2
    assert _inside(out, cx, cz, 0)


def test_summary_counts_kinds_and_skipped_things(tmp_path):
    _, stats = convert_stats(tmp_path)
    want = doom_map.ZOMBIEMAN_VARIANTS[doom_map.fnv1a32("s1") % 3]
    assert stats["spawns_by_kind"] == {"soldier": 1, want: 1}
    assert stats["pickups_by_item"] == {"shells": 1}
    assert stats["skipped_types"] == {}
    assert stats["barrels"] == 2
    assert stats["in_no_sector"] == 1
    assert stats["not_this_skill"] == 1 and stats["multiplayer_only"] == 2   # the imp only; barrels never count there


# --- barrels (plan 3b task 10) -----------------------------------------------------------------

BARRELS = [{"id": "b6", "pos": [-1.0, 0.0, 3.0]}, {"id": "b8", "pos": [0.0, 0.0, 2.0]}]


def test_barrels_ignore_skill_but_not_multiplayer(tmp_path):
    assert convert(tmp_path)["barrels"] == BARRELS         # the easy-only barrel is placed on skill 4
    assert convert(tmp_path, skill=1)["barrels"] == BARRELS


def test_a_barrel_outside_every_sector_counts_in_no_sector(tmp_path):
    wad = tmp_path / "x.wad"
    wad.write_bytes(build_wad(extra_things=[(900, 64, 0, 2035, 7)]))
    out, stats = doom_map.convert(wad, "E1M1", units_per_m=32)
    assert out["barrels"] == BARRELS and stats["barrels"] == 2
    assert stats["in_no_sector"] == 2


def test_a_wad_with_no_barrels_has_no_barrels_key(tmp_path):
    out, stats = convert_row(tmp_path, (0, 128, "FLOOR4_8", "CEIL3_5", 160, 0), 0, 0)
    assert "barrels" not in out and stats["barrels"] == 0


def test_liteblu_is_a_light_panel_not_a_troffer():
    from doom_tables import material_for_texture
    assert material_for_texture("LITEBLU1") == "light-panel" and material_for_texture("LITEBLU4") == "light-panel"
    assert material_for_texture("LITE3") == "fluorescent"


def _convert_bytes(tmp_path, data: bytes) -> dict:
    wad = tmp_path / "x.wad"
    wad.write_bytes(data)
    return doom_map.convert(wad, "E1M1", units_per_m=32)[0]


def test_no_emitters_no_emitter_lights(tmp_path):
    assert not [li for li in convert(tmp_path)["lights"] if li.get("mood") == "glow"]


def _combo(out: dict, combo: str) -> list[dict]:
    """The glow (emitter) lights the game boots for one emitter-push combo (emit-push.ts keepPushedLight)."""
    return [li for li in out["lights"] if li.get("mood") == "glow" and combo in li.get("push", doom_map.PUSH_COMBOS)]


def test_screen_bank_walls_get_a_cheap_teal_light_in_front_of_them(tmp_path):
    out = _convert_bytes(tmp_path, build_wad().replace(name8("STARTAN3"), name8("COMPUTE2")))
    glow = _combo(out, "none")
    assert len(glow) == 1
    li = glow[0]
    assert li["color"] == doom_map.EMITTER_LIGHTS["screen-bank"]["color"] and li["fixture"] == "none"
    assert _inside(out, li["pos"][0], li["pos"][2], 0)
    a = out["sectors"][0]
    assert a["floor"] + 0.5 <= li["pos"][1] <= a["floor"] + doom_map.EMITTER_LIGHT_MAX_Y_M
    assert li["power"] <= doom_map.EMITTER_LIGHTS["screen-bank"]["cap"]


def test_a_fluorescent_ceiling_gets_a_cold_light_under_it(tmp_path):
    out = _convert_bytes(tmp_path, build_wad().replace(name8("CEIL3_5"), name8("TLITE6_5")))
    glow = _combo(out, "none")
    assert len(glow) == 1
    li = glow[0]
    assert li["color"] == doom_map.EMITTER_LIGHTS["fluorescent"]["color"]
    assert li["pos"][1] == round(out["sectors"][0]["ceil"] - doom_map.CEIL_DROP_M, 3)
    assert _inside(out, li["pos"][0], li["pos"][2], 0)


def test_spill_push_lights_each_screen_wall_facing_and_stronger(tmp_path):
    # A's south, west and north walls (8 x 4 m each, 32 m^2 at 32 units/m: over SPILL_GROUP_MIN_M2) are screen banks.
    out = _convert_bytes(tmp_path, build_wad().replace(name8("STARTAN3"), name8("COMPUTE2")))
    none, spill = _combo(out, "none"), _combo(out, "spill")
    # The south and north walls' lights stand 6 m apart; the west wall's would be nearer than
    # EMITTER_LIGHT_SPACING_M to both and is dropped.
    assert len(none) == 1 and len(spill) == 2
    assert all(li["push"] == ["none", "exit"] for li in none)       # B1's one light: only with spill off
    assert all(li["push"] == ["spill", "spill+exit"] for li in spill)
    assert sum(li["power"] for li in spill) > none[0]["power"]          # more light, nearer each bank
    assert all(li["power"] <= doom_map.SPILL_SCREEN_LIGHT["cap"] for li in spill)
    # One per wall, out_m in front of its own wall's middle (A: x -2..6, z -4..4; the start is the origin).
    xs = sorted((round(li["pos"][0], 2), round(li["pos"][2], 2)) for li in spill)
    out_m = doom_map.EMITTER_LIGHTS["screen-bank"]["out_m"]
    assert xs == sorted([(2.0, 4 - out_m), (2.0, -4 + out_m)])
    assert all(_inside(out, li["pos"][0], li["pos"][2], 0) for li in spill)


def build_sign_wad(ceil_flat: str = "CEIL3_5") -> bytes:
    """build_wad with A's south wall (line 0) on its own sidedef textured EXITSIGN; A's ceiling `ceil_flat`."""
    verts = [(0, 0), (256, 0), (256, 256), (0, 256), (384, 0), (384, 256)]
    sectors = [(0, 128, "FLOOR4_8", ceil_flat, 160, 0, 0), (16, 128, "NUKAGE1", "F_SKY1", 255, 7, 0)]
    sides = [(0, 0, "-", "-", "STARTAN3", 0), (0, 0, "-", "STEP6", "-", 0), (0, 0, "-", "-", "-", 1),
             (0, 0, "-", "-", "BROWN1", 1), (0, 0, "-", "-", "EXITSIGN", 0)]
    lines = [(1, 0, 1, 0, 0, 4, 0xFFFF), (2, 1, 4, 0, 0, 1, 2), (3, 2, 1, 0, 0, 0, 0xFFFF), (0, 3, 1, 0, 0, 0, 0xFFFF),
             (4, 1, 1, 0, 0, 3, 0xFFFF), (5, 4, 1, 0, 0, 3, 0xFFFF), (2, 5, 1, 0, 0, 3, 0xFFFF)]
    return pack_wad(verts, sectors, sides, lines, [(64, 128, 0, 1, 7)])


def test_exit_push_hangs_a_stronger_sign_light_under_and_in_front_of_the_sign(tmp_path):
    out = _convert_bytes(tmp_path, build_sign_wad())
    [old], [new] = _combo(out, "none"), _combo(out, "exit")
    assert old["color"] == new["color"] == doom_map.EMITTER_LIGHTS["exit-sign"]["color"]
    assert old["power"] == 1.5 and new["power"] == doom_map.EXIT_POWER
    assert new["push"] == ["exit", "spill+exit"]
    # The wall sign at z 4 faces into A (-z): the light stands EXIT_OUT_M in front of its middle, low.
    assert new["pos"][0] == 2.0 and new["pos"][2] == round(4 - doom_map.EXIT_OUT_M, 3)
    assert new["pos"][1] == round(out["sectors"][0]["floor"] + doom_map.EXIT_MIN_Y_M, 3)


def test_exit_push_dims_a_fluorescent_light_near_a_sign(tmp_path):
    out = _convert_bytes(tmp_path, build_sign_wad("TLITE6_5"))
    fl = lambda combo: [li for li in _combo(out, combo) if li["color"] == doom_map.EMITTER_LIGHTS["fluorescent"]["color"]]
    [plain], [dim] = fl("none"), fl("exit")
    assert dim["power"] == round(plain["power"] * doom_map.EXIT_FLUORO_DIM, 2)
    assert dim["pos"] == plain["pos"]


def test_map_names_of_doom_2_convert(tmp_path):
    wad = tmp_path / "t.wad"
    wad.write_bytes(build_wad().replace(name8("E1M1"), name8("MAP28")))
    out, _ = doom_map.convert(wad, "map28", units_per_m=32)
    assert out["id"] == "doom-map28"


def test_only_slime_01_to_08_is_liquid():
    assert doom_tables.material_for_flat("SLIME01") == "acid"
    assert doom_tables.material_for_flat("SLIME08") == "acid"
    assert doom_tables.material_for_flat("SLIME09") == "concrete"
    assert doom_tables.material_for_flat("SLIME13") == "metal-plate"


def test_doom_2_monsters_land_on_the_cast():
    assert doom_tables.THING_SPAWNS[3002] == "butcher"
    assert doom_tables.THING_SPAWNS[3005] == "teratoma"
    assert 3006 not in doom_tables.THING_SPAWNS     # a lost soul has no stand-in


def test_a_tagged_floor_raise_is_written_raised(tmp_path):
    out, _ = convert_row(tmp_path, (-64, 128, "FLOOR4_8", "CEIL3_5", 160, 0), 1, 119)
    assert out["sectors"][1]["floor"] == 0


def test_the_zone_split_area_is_a_choice(tmp_path):
    wide, _ = convert_stats(tmp_path)
    fine, _ = convert_stats(tmp_path, zone_split_m2=1.0)
    assert len({s["zone"] for s in fine["sectors"]}) >= len({s["zone"] for s in wide["sectors"]})


def route_level(mid_floor, mid_ceil):
    """Three 4 m squares in a row, A, M, B; the exit is in B."""
    secs = [{"floor": 0, "ceil": 3}, {"floor": mid_floor, "ceil": mid_ceil}, {"floor": 0, "ceil": 3}]
    vs = [[x, z] for z in (0, 4) for x in (0, 4, 8, 12)]
    lines = [{"v": [k, k + 1], "front": k} for k in range(3)] + [{"v": [4 + k, 5 + k], "front": k} for k in range(3)]
    lines += [{"v": [0, 4], "front": 0}, {"v": [1, 5], "front": 0, "back": 1}, {"v": [2, 6], "front": 1, "back": 2}, {"v": [3, 7], "front": 2}]
    return {"vertices": vs, "sectors": secs, "lines": lines, "start": {"pos": [2, 0, 2]},
            "triggers": [{"event": "level.end", "min": [9, 0, 1], "max": [11, 2, 3]}]}


def test_route_walks_up_a_step_and_under_a_lintel():
    assert doom_route.flood(route_level(0.7, 2.7))["exit_reached"]


def test_route_stops_at_a_high_step_and_a_low_opening():
    assert not doom_route.flood(route_level(0.8, 3))["exit_reached"]
    assert not doom_route.flood(route_level(0, 1.8))["exit_reached"]


def test_route_goes_one_way_down_a_drop():
    r = doom_route.flood(route_level(-2, 3))    # down into M, then the 2 m climb to B cannot be walked
    assert not r["exit_reached"] and r["reached"] == [0, 1]


def test_a_floor_that_hurts_glows(tmp_path):
    out, _ = convert_row(tmp_path, (0, 128, "RROCK01", "CEIL3_5", 160, 5), 0, 0)
    assert out["sectors"][1]["glow"] == "lava" and out["sectors"][1]["hurtPerSec"] == 10


# Monster closets (2026-11-08): what Doom keeps shut until a walk-over line.

def build_pair(mid_sector, special, things=()) -> bytes:
    """A (x 0..128) and M (x 128..256), 256 deep; M touches A only (a closet, not a doorway). Line 0 (A's south wall)
    carries `special`, tag 1; M is tagged 1."""
    verts = [(0, 0), (128, 0), (256, 0), (0, 256), (128, 256), (256, 256)]
    sectors = [(0, 128, "FLOOR4_8", "CEIL3_5", 160, 0, 0), mid_sector + (1,)]
    sides = [(0, 0, "-", "-", "STARTAN3", 0), (0, 0, "-", "-", "STARTAN3", 1)]
    lines = [(1, 0, 1, special, 1, 0, 0xFFFF), (0, 3, 1, 0, 0, 0, 0xFFFF), (3, 4, 1, 0, 0, 0, 0xFFFF),
             (4, 1, 4, 0, 0, 0, 1),                                                             # A | M
             (2, 1, 1, 0, 0, 1, 0xFFFF), (5, 2, 1, 0, 0, 1, 0xFFFF), (4, 5, 1, 0, 0, 1, 0xFFFF)]
    return pack_wad(verts, sectors, sides, lines, [(64, 128, 0, 1, 7)] + list(things))


def _convert_pair(tmp_path, *a, **kw):
    wad = tmp_path / "p.wad"
    wad.write_bytes(build_pair(*a, **kw))
    out, stats = doom_map.convert(wad, "E1M1", units_per_m=32)
    json.dumps(out)
    return out, stats


def test_a_shut_sector_a_walk_over_line_opens_is_a_closet_with_a_trigger_on_the_line(tmp_path):
    out, stats = _convert_pair(tmp_path, (0, 0, "FLOOR4_8", "CEIL3_5", 160, 0), 2)     # W1 door open stay
    assert stats["closets"] == [1] and stats["doors_left_open"] == []
    [c] = out["closets"]
    assert c == {"id": "closet-1", "sector": 1, "opensOn": "line.tag-1", "moves": "ceil", "shut": out["sectors"][1]["floor"],
                 "speed": doom_map.DOOR_SPEED_M_S}
    assert out["sectors"][1]["ceil"] == round((128 - 4) / 32, 4)                        # the file keeps it open
    [t] = [t for t in out["triggers"] if t["event"] == "line.tag-1"]
    # Line 0 runs x 128 -> 0 at y 0 (our z 4 from the start at y 128); the box is the line's grown by the pad.
    pad = doom_map.WALK_LINE_PAD_M
    assert t["min"][0] == round(-2 - pad, 4) and t["max"][0] == round(2 + pad, 4)
    assert t["min"][2] == round(4 - pad, 4) and t["max"][2] == round(4 + pad, 4)
    assert t["once"] is True and "completeOn" not in out


def test_a_switch_opened_or_open_sector_is_no_closet(tmp_path):
    out, stats = _convert_pair(tmp_path, (0, 0, "FLOOR4_8", "CEIL3_5", 160, 0), 63)    # SR: no use key, stays an open hole
    assert "closets" not in out and stats["doors_left_open"] == [1]
    out, stats = _convert_pair(tmp_path, (0, 96, "FLOOR4_8", "CEIL3_5", 160, 0), 2)    # open in the WAD: nothing to shut
    assert "closets" not in out and not any(t["event"].startswith("line.") for t in out["triggers"])


def test_a_sealed_alcove_a_walk_over_floor_lower_opens_is_a_floor_closet_its_monsters_on_top(tmp_path):
    out, stats = _convert_pair(tmp_path, (128, 192, "FLOOR4_8", "CEIL3_5", 160, 0), 36,  # over A's ceiling: sealed
                               things=[(192, 128, 0, 3004, 7)])
    [c] = out["closets"]
    assert c["moves"] == "floor" and c["shut"] == 4.0 and c["speed"] == doom_map.DOOR_BLAZE_SPEED_M_S
    assert out["sectors"][1]["floor"] == 0.0                                            # the file keeps it lowered
    [s] = out["spawns"]
    assert s["pos"][1] == 4.0                                                           # standing on the shut floor


def test_a_doorway_a_walk_over_line_opens_is_a_sealed_door_on_its_event(tmp_path):
    out, _ = convert_row(tmp_path, (0, 0, "FLOOR4_8", "CEIL3_5", 160, 0), 1, 2)
    [door] = out["doors"]
    assert door["opensOn"] == "line.tag-1" and door["sealed"] is True and "closets" not in out
    assert [t["id"] for t in out["triggers"] if t["event"] == "line.tag-1"] == ["line-0"]
    out, _ = convert_row(tmp_path, (0, 64, "FLOOR4_8", "CEIL3_5", 160, 0), 1, 2)      # open in the WAD: opens on approach
    assert "opensOn" not in out["doors"][0]


def test_a_named_sector_keeps_its_own_zone():
    """A lit cell inside a ring: small as it is, it must not share the ring's lamps before it opens."""
    pairs, area, box = [(0, 1), (1, 2), (0, 3)], [200.0, 2.0, 20.0, 8.0], [(0, 0, 10, 10)] * 4
    assert doom_map._zones(4, pairs, {1}, area, box) == [0, 0, 0, 0]                       # 1 is the cell's shutter, 3 a nook
    assert doom_map._zones(4, pairs, {1}, area, box, apart={1: "cell", 2: "cell"}) == [0, 1, 1, 0]
