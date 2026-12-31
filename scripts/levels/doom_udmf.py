"""UDMF maps (TEXTMAP, ZDoom namespace) read into doom_map.py's own map records.

The PSX Doom map pack (Psx_Maps_Extended) stores its maps this way. Everything after the parse is doom_map.py's: each
ZDoom line special is written back as the vanilla Doom number that does the same thing (VANILLA below), so doors, lifts
and closets follow one set of rules. The table was read off the pack itself: most of its lines lie on the original
map's lines, so each ZDoom special was paired with the vanilla one at the same place (2026-12-30).

A special with no known counterpart raises, rather than leaving a door that silently never opens.
What UDMF adds and we keep: a sector's `lightcolor` (the PSX's coloured light) and a teleporter's destination id.
"""
from __future__ import annotations

import re

_BLOCK = re.compile(r"(\w+)\s*\{([^}]*)\}")
_FIELD = re.compile(r'(\w+)\s*=\s*("[^"]*"|[^;]+);')
_COMMENT = re.compile(r"//[^\n]*|/\*.*?\*/", re.S)

MULTIPLAYER_ONLY = 16
FAST_DOOR = 64          # ZDoom speed from which a door is Doom's fast ("blazing") one
FAST_FLOOR = 32         # and a floor lower its turbo one
DAMAGE_BITS = {0x100: 7, 0x200: 5, 0x300: 16}   # ZDoom writes a hurt floor as bits over the sector type: 5, 10, 20% -> Doom's types
ZDOOM_LIGHT_BASE = 64   # ZDoom writes Doom's sector types 1..17 as 65..81

# ZDoom lock numbers -> the manual door specials: (repeatable, opens and stays). 129-131 are the same locks taking a card
# or a skull of the colour.
LOCK_DOORS = {1: (28, 33), 2: (26, 32), 3: (27, 34)}


def _value(s: str):
    s = s.strip()
    if s.startswith('"'):
        return s[1:-1]
    if s in ("true", "false"):
        return s == "true"
    return float(s) if any(c in s for c in ".eE") and not s.lower().startswith("0x") else int(s, 0)


def vanilla_special(ln: dict) -> int:
    """The vanilla linedef special that does what this UDMF line does (0: nothing we act on)."""
    sp = ln.get("special", 0)
    if not sp:
        return 0
    a = [ln.get(f"arg{i}", 0) for i in range(5)]
    tag, speed = a[0], a[1]
    use, walk, shot = ln.get("playeruse", False), ln.get("playercross", False), ln.get("impact", False)
    again = ln.get("repeatspecial", False)
    lock = a[3] if sp == 13 else ln.get("locknumber", 0)
    lock = lock - 128 if lock > 128 else lock
    pick = lambda walked, used: used if use else walked  # noqa: E731  a line that is both counts as a switch

    if sp in (11, 12, 13):                                     # Door_Open, Door_Raise, Door_LockedRaise
        stays = sp == 11 or a[2] == 0
        if lock:
            if tag or lock not in LOCK_DOORS:
                raise ValueError(f"locked door special {sp} with tag {tag}, lock {lock}: not handled")
            return LOCK_DOORS[lock][stays]
        fast = speed >= FAST_DOOR
        if not tag:
            return (118 if fast else 31) if stays else (117 if fast else 1)
        if shot:
            return 46
        if stays:
            return pick(109, 112) if fast else pick(2, 103)
        return pick(105, 114) if fast else pick(90, 63)
    if sp in (206, 62):                                        # Plat_DownWaitUpStay(Lip): a lift
        return pick(88, 62) if tag else 0
    if sp in (20, 21):                                         # Floor_LowerByValue, Floor_LowerToLowest
        return pick(38, 23)
    if sp in (242, 256):                                       # Floor_LowerToHighest
        if speed >= FAST_FLOOR:
            return pick(98 if again else 36, 70)
        return pick(19, 102)
    if sp in (24, 25):                                         # Floor_RaiseToHighest, Floor_RaiseToNearest
        return pick(119, 18)
    if sp == 228:                                              # Plat_RaiseAndStayTx0
        return pick(22, 20)
    if sp == 243:                                              # Exit_Normal
        return pick(52, 11)
    if sp == 244:                                              # Exit_Secret
        return pick(124, 51)
    if sp == 217:                                              # Stairs_BuildUpDoom
        return pick(8, 7)
    if sp == 249:                                              # Door_CloseWaitOpen
        return 76 if again else 16
    if sp == 70 and not (walk or use):                         # a teleporter for monsters only
        return 126 if again else 125
    fixed = {
        10: 42,     # Door_Close: a door that starts open
        35: 59,     # Floor_RaiseByValueTimes8
        42: 73,     # Ceiling_CrushAndRaise
        44: 74,     # Ceiling_CrushStop
        61: 89,     # Plat_Stop
        99: 56,     # Floor_RaiseAndCrushDoom
        63: 9,      # Pillar_BuildAndLower: the pack's donut on E1M2
        70: 97,     # Teleport
        207: 87,    # Plat_PerpetualRaiseLip
        230: 14,    # Plat_UpByValueStayTx
        238: 91,    # Floor_RaiseToLowestCeiling
        240: 30,    # Floor_RaiseByTexture
        241: 37,    # Floor_LowerToLowestTxTy
        250: 9,     # Floor_Donut
    }
    if sp in fixed:
        return fixed[sp]
    if 110 <= sp <= 117 or 100 <= sp <= 103:                   # lights, scrolling textures
        return 0
    raise ValueError(f"UDMF line special {sp} {a}: no vanilla counterpart known")


def _thing_flags(t: dict) -> int:
    """Doom's THINGS bits: 1 easy, 2 medium, 4 hard, 16 multiplayer only."""
    bits = (1 if t.get("skill1") or t.get("skill2") else 0) | (2 if t.get("skill3") else 0) | (4 if t.get("skill4") or t.get("skill5") else 0)
    return bits | (0 if t.get("single") else MULTIPLAYER_ONLY)


def parse_udmf(text: str):
    """(verts, sectors, sides, lines, things), as doom_map.parse_map returns them."""
    blocks: dict[str, list[dict]] = {}
    for kind, body in _BLOCK.findall(_COMMENT.sub("", text)):
        blocks.setdefault(kind.lower(), []).append({k.lower(): _value(v) for k, v in _FIELD.findall(body)})
    verts = [(v["x"], v["y"]) for v in blocks.get("vertex", [])]
    sectors = []
    for s in blocks.get("sector", []):
        kind = s.get("special", 0)
        hurts = DAMAGE_BITS.get(kind & 0x300)
        kind &= 0xFF                                           # the bits above are damage, secret, friction, wind
        rec = dict(floor=s.get("heightfloor", 0), ceil=s.get("heightceiling", 0), floor_tex=s["texturefloor"].upper(), ceil_tex=s["textureceiling"].upper(),
                   light=s.get("lightlevel", 160), special=hurts or (kind - ZDOOM_LIGHT_BASE if kind > ZDOOM_LIGHT_BASE else kind), tag=s.get("id", 0))
        if s.get("special", 0) & 0x400:
            rec["secret"] = True
        if "lightcolor" in s:
            c = s["lightcolor"]
            rec["color"] = ((c >> 16) & 255, (c >> 8) & 255, c & 255)
        sectors.append(rec)
    sides = [dict(upper=s.get("texturetop", "-").upper(), lower=s.get("texturebottom", "-").upper(), middle=s.get("texturemiddle", "-").upper(), sector=s["sector"])
             for s in blocks.get("sidedef", [])]
    for i, s in enumerate(sides):
        if not 0 <= s["sector"] < len(sectors):
            raise ValueError(f"sidedef {i} names sector {s['sector']}, the map has {len(sectors)}")
    lines = []
    for i, l in enumerate(blocks.get("linedef", [])):
        left = l.get("sideback", -1)
        if not 0 <= l["sidefront"] < len(sides) or left >= len(sides):
            raise ValueError(f"linedef {i} has a bad sidedef")
        if not (0 <= l["v1"] < len(verts) and 0 <= l["v2"] < len(verts)):
            raise ValueError(f"linedef {i} names a vertex past the {len(verts)} in the map")
        special = vanilla_special(l)
        rec = dict(v1=l["v1"], v2=l["v2"], special=special, tag=l.get("arg0", 0) if special else 0, right=l["sidefront"], left=None if left < 0 else left,
                   impass=bool(l.get("blocking", False)))
        if special in (97, 125, 126):                                   # Teleport(thing id, sector tag)
            rec["tag"] = l.get("arg1", 0)
            rec["tid"] = l.get("arg0", 0)
        if special in (14, 59):                                # raises by a value, in units
            rec["raise_by"] = l.get("arg2", 0) * 8
        if special in (7, 8):
            rec["stair_step"] = l.get("arg2", 8)
        lines.append(rec)
    things = [dict(x=t["x"], y=t["y"], angle=t.get("angle", 0), type=t["type"], flags=_thing_flags(t), tid=t.get("id", 0)) for t in blocks.get("thing", [])]
    return verts, sectors, sides, lines, things
