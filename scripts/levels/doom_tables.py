"""Doom names and numbers -> Blud sector-level names (spec 2026-10-24-doom-sector-levels-design.md §5).

Committed: these are our names for Doom's categories, not Doom data. No texture name from a WAD
appears in a generated level; it is mapped to one of ours here.
"""
from __future__ import annotations

# (prefix, ours): the LONGEST matching prefix wins (so COMPUTE beats COMP, EXITSIGN beats EXIT), whatever
# the order. Emitters (2026-10-26, hand-off item 2g): screen-bank (computer banks), viewscreen (the big
# display wall), fluorescent (strip and ceiling lights; LITEBLU* stays a light panel), exit-sign. COMPSPAN / COMPTILE stay tech trim.
FLAT_FAMILIES = [
    # SLIME01..08 are Doom 2's liquid; SLIME09..16 are solid, rock and metal flats (MAP28 walks on them).
    ("F_SKY", "sky"), ("NUKAGE", "nukage"), ("LAVA", "lava"), ("SLIME", "acid"), ("SLIME09", "concrete"), ("SLIME1", "metal-plate"), ("FWATER", "acid"),
    ("BLOOD", "tile"),  # no blood glow material yet: plain tile, not a glow kind
    ("FLOOR", "metal-plate"), ("FLAT", "tile"), ("CEIL", "concrete"),
    ("TLITE", "fluorescent"), ("GRNLITE", "light-panel"), ("STEP", "metal-plate"), ("DEM", "tile"),
    ("SFLR", "metal-plate"), ("CRATOP", "metal-plate"), ("GATE", "metal-plate"),
]
TEXTURE_FAMILIES = [
    ("STAR", "tech"), ("TEK", "tech"), ("COMP", "tech"), ("COMPUTE", "screen-bank"), ("COMPTALL", "screen-bank"),
    ("PLANET", "viewscreen"), ("EXITSIGN", "exit-sign"), ("BROWN", "rust"), ("BRN", "rust"),
    ("DOORTRAK", "metal"), ("BIGDOOR", "door"), ("DOOR", "door"), ("EXIT", "door"), ("STEP", "metal-plate"), ("SUPPORT", "metal"), ("METAL", "metal"), ("LITE", "fluorescent"),
    ("ROCKRED", "redrock"),
    ("STONE", "concrete"), ("GRAY", "concrete"), ("ICKW", "concrete"), ("PIPE", "metal"), ("SW1", "tech"),
    ("LITEBLU", "light-panel"),  # blue-lit strips: the plain light panel, not a cold-white troffer
    # Doom 2's hell set (MAP28). Red rock, flesh and fire have their own looks (owner playtest 2026-11-01); we own no
    # wood or grey rock look yet, so those take the nearest of ours: rock and marble are concrete, wood the rusted brick.
    ("ZIMMER", "concrete"), ("ROCK", "concrete"), ("ASHWALL", "concrete"), ("TANROCK", "concrete"), ("CRACKLE", "concrete"), ("MARB", "concrete"),
    ("SK", "flesh"), ("SP_FACE", "flesh"), ("SW2SKIN", "flesh"), ("SP_HOT", "firewall"), ("WOOD", "rust"), ("SW1WOOD", "rust"),
    ("BRONZE", "metal"), ("MIDBARS", "metal"),
    ("FIRE", "firewall"), ("FIREBLU", "fireblue"), ("BFALL", "flesh"), ("SFALL", "light-panel"), ("SPCDOOR", "door"),
]
# ROOM MOODS (owner playtest 2026-11-01: "everything feels the same"). Doom's rooms differ by texture set: the mood a zone's
# wall textures vote for sets its ambient tint (`tint`, how dark included) and its fill light's colour.
MOODS = {
    "ember": {"tint": [1.15, 0.5, 0.3], "light": [1.0, 0.36, 0.18]},   # red rock: hot and dim
    "cold": {"tint": [0.62, 0.72, 1.0], "light": [0.55, 0.7, 1.0]},      # grey stone and marble
    "dust": {"tint": [0.85, 0.68, 0.44], "light": [1.0, 0.8, 0.52]},     # tan rock, brown
    "sepia": {"tint": [0.82, 0.54, 0.28], "light": [1.0, 0.62, 0.3]},    # wood
    "flesh": {"tint": [0.95, 0.42, 0.42], "light": [1.0, 0.22, 0.28]},    # meat
    "fire": {"tint": [1.0, 0.46, 0.14], "light": [1.0, 0.42, 0.1]},
    "bluefire": {"tint": [0.26, 0.4, 1.0], "light": [0.25, 0.45, 1.0]},
}
TEXTURE_MOODS = [
    ("ROCKRED", "ember"), ("ZIMMER", "cold"), ("ASHWALL", "cold"), ("MARB", "cold"), ("CRACKLE", "ember"), ("TANROCK", "dust"), ("BROWN", "dust"),
    ("WOOD", "sepia"), ("SK", "flesh"), ("SP_FACE", "flesh"), ("BFALL", "flesh"), ("FIRE", "fire"), ("SP_HOT", "fire"), ("FIREBLU", "bluefire"),
]
GLOW_MATERIALS = {"nukage", "lava", "acid"}

# Linedef specials: manual doors (locked ones treated as plain in step 1-2: E1M1 has none) and exits.
DOOR_SPECIALS = {1, 26, 27, 28, 31, 32, 33, 34, 117, 118}
EXIT_SPECIALS = {11, 51, 52, 124}
# Door entities (doors in the level file, 2026-10-28): which specials are Doom's fast ("blazing") doors,
# and which need a key (written as the door's `key`; the game has no keys yet).
BLAZE_DOOR_SPECIALS = {105, 106, 108, 109, 111, 112, 114, 115, 117, 118}
DOOR_KEY_SPECIALS = {26: "blue", 32: "blue", 27: "yellow", 34: "yellow", 28: "red", 33: "red"}
# Gun switches: a one-sided line that opens the tagged door when a player's shot hits it (written as `switches`).
GUN_DOOR_SPECIALS = {46}

# Remotely triggered line specials (the line's tag names the target sectors). Step 1 is static, so each
# class is applied once when converting; moving them is plan 2.
# Doors (raise / open / close variants alike): the target sector is written OPEN.
REMOTE_DOOR_SPECIALS = {2, 4, 16, 29, 46, 61, 63, 86, 90, 103, 105, 106, 108, 109, 111, 112, 114, 115}
# Walk-over (W1 / WR) door opens and raises: a target sector the WAD has SHUT (ceiling at or under its floor) is a monster
# closet or a door that only that line opens (2026-11-08). Doom keeps it shut until the player crosses the line, and so do
# we: the line becomes a trigger box firing `line.tag-<tag>`, a doorway-shaped target a door that opens on it, any other
# target a CLOSET (sector-def.ts SectorClosetDef) whose ceiling rises on it. 16 (close, then open) is left out: it starts open.
WALK_DOOR_SPECIALS = {2, 4, 86, 90, 105, 106, 108, 109}
# Walk-over floor lowers: a target SEALED in the WAD (its floor at or over every neighbour's ceiling: an alcove hidden over
# a room, MAP28's s104-s106 imp ledge) is a closet whose floor comes down on the line's event.
WALK_FLOOR_LOWER_SPECIALS = {19, 36, 37, 38, 82, 83, 84, 98}
# Doom's turbo floor lowers (36, 98) move at the blazing door speed.
FAST_FLOOR_SPECIALS = {36, 98}
# Floor lowers: written LOWERED to the lowest neighbouring floor (also for the "to highest / next" variants).
FLOOR_LOWER_SPECIALS = {19, 23, 36, 37, 38, 45, 60, 70, 71, 82, 83, 84, 98, 102}
# Floor raises: written RAISED to the next neighbouring floor up (Doom 2's "raise to next higher" family).
FLOOR_RAISE_SPECIALS = {18, 20, 22, 47, 68, 69, 95, 119, 128, 129, 130, 131, 132}
# Reserved: lifts are static until the doors/lifts plan (a lift at its top is a known gap).
LIFT_SPECIALS = {10, 21, 62, 88, 120, 121, 122, 123}
# The lifts that move (written as `lifts`): Doom's repeatable switch lift, the one MAP28's way back up uses. Walk-over
# lifts (E1M1's 88 among them) stay static at their top.
MOVING_LIFT_SPECIALS = {62}

# Secret exits: they end the level like the others, but the route check wants the normal one.
# Platforms that never stop moving (E2M2's bridges).
PERPETUAL_LIFT_SPECIALS = {53, 87}
EXIT_SECRET_SPECIALS = {51, 124}
# Raises by a fixed height (units): written RAISED.
FLOOR_RAISE_BY = {14: 32, 15: 24, 58: 24, 59: 24}
# Stair builders (S1, W1; 8 units a step): written BUILT.
STAIR_SPECIALS = {7, 8}
STAIR_STEP_UNITS = 8
# Player teleporters (W1, WR) and the thing they lead to. Monster-only ones make `arrivals` (doom_map._arrivals).
TELEPORT_SPECIALS = {39, 97}
MONSTER_TELEPORT_SPECIALS = {125, 126}
TELEPORT_DEST = 14
# Doom's hard-wired boss actions: sector tag -> the monster type whose last death moves it (MAP07, Dead Simple). `lower`:
# a floor closet on the kill event. `exit`: Doom raises a step to the exit (by EXIT_STEP_UNITS); we write the step up and hold the exit instead.
EXIT_STEP_UNITS = 24
_DEAD_SIMPLE = {666: {"type": 67, "event": "kills.first", "does": "lower"}, 667: {"type": 68, "event": "kills.second", "does": "exit"}}
KILL_TAGS = {"MAP07": _DEAD_SIMPLE, "MAP37 PSX": _DEAD_SIMPLE}   # the PSX game's MAP07 is Computer Station

# Texture names the PSX pack and the Doom 1 hell maps use that no family above covers, as a name one does. Applied only to
# those conversions (doom_map.py), so the older ones keep their looks. The PSX's WINDOW* are lit gradients, not glass.
TEXTURE_ALIASES = [
    ("PSXSKIN", "SKIN2"), ("PSXDOOR", "DOOR3"), ("PSX_TV", "COMPTALL"), ("COMP06", "COMPTALL"), ("COMP08", "COMPTALL"), ("COMP10", "COMPTALL"),
    ("WINDOW", "LITEBLU1"), ("SPACEW3", "COMPTALL"), ("FDSUPOR", "SUPPORT3"), ("PLAT1", "SUPPORT2"), ("SHAWN", "METAL"), ("SILVER", "METAL"),
    ("CEIL5", "METAL"), ("CRAT", "METAL"), ("MIDGRATE", "MIDBARS"), ("CEMENT", "STONE"), ("GSTONE", "MARBLE1"), ("GSTFONT", "MARBLE1"), ("GSTLION", "MARBLE1"),
    ("GSTSATYR", "MARBLE1"), ("GSTVINE", "MARBLE1"), ("GSTGARG", "MARBLE1"), ("SP_ROCK", "ROCK1"), ("SP_DUDE", "MARBLE1"), ("SP_FACE", "SKIN2"), ("REDWALL", "ROCKRED1"),
    ("BIGBRIK", "BROWN1"), ("BRICK", "BROWN1"), ("NUKE", "BROWN1"), ("SLADWALL", "BROWN1"), ("AASTINKY", "-"), ("AASHITTY", "-"),
]

# A LOOK (`--look`): our own families for a map's textures, over the tables above, with the level palette, the mood of rooms
# with no light colour, the open sky's tint and the dome. Hell Gate, 2026-12-30.
LOOKS = {
    "hell": {
        "textures": [("MARB", "marble"), ("GST", "marble"), ("FACE", "marble-face"), ("SP_FACE", "marble-face"), ("SP_DUDE", "marble-face"), ("ROCK", "redrock"),
                     ("WOOD", "wood"), ("SUPPORT", "wood"), ("64DOOR", "wood"), ("DOORTRAK", "wood")],
        "flats": [("GRAY", "flagstone"), ("FLOOR", "flagstone"), ("FLAT", "flagstone"), ("BRN", "redrock"), ("MARB", "marble"), ("MET", "wood"), ("WOOD", "wood")],
        "palette": {"wall": [0.62, 0.6, 0.58], "floor": [0.42, 0.4, 0.38], "ceil": [0.42, 0.4, 0.38], "tunnel": [0.10, 0.104, 0.112], "solid": [0.34, 0.33, 0.32]},
        "tint": [1.7, 1.1, 0.75], "tints": {"marble": [0.75, 1.75, 1.15], "redrock": [2.6, 0.7, 0.4], "wood": [2.1, 1.25, 0.5]}, "light": [1.0, 0.5, 0.22], "power": 2.6,
        "carved": {"is": "marble-face", "plain": "marble", "width_m": (2.4, 4.6), "height_m": 2.8},
        "sky_tint": [3.6, 1.05, 0.28], "sky_light": {"color": [1.0, 0.34, 0.08], "power": 26, "every_m": 9, "max": 8}, "dome": "hellfire", "fog": {"near": 18, "far": 120, "color": [0.05, 0.012, 0.008]},
    },
}


# Sector types -> (special, hurtPerSec). Doom hurts every 32 tics (~0.91 s); we use per second.
SECTOR_TYPES = {
    1: ("flicker", 0), 2: ("strobe", 0), 3: ("strobe", 0), 4: ("hurt", 20), 5: ("hurt", 10),
    7: ("hurt", 5), 8: ("pulse", 0), 12: ("strobe", 0), 13: ("strobe", 0), 16: ("hurt", 20), 17: ("flicker", 0),
}


EMITTER_FAMILIES = {"screen-bank", "viewscreen", "fluorescent", "exit-sign"}


def _family(name: str, table: list[tuple[str, str]], default: str) -> str:
    best = None
    for prefix, ours in table:
        if name.startswith(prefix) and (best is None or len(prefix) > len(best[0])):
            best = (prefix, ours)
    return best[1] if best else default


def texture_alias(name: str) -> str:
    return _family(name, TEXTURE_ALIASES, name)


def material_for_flat(name: str, look: dict | None = None) -> str:
    ours = _family(name.upper(), look["flats"], "") if look else ""
    return ours or _family(name.upper(), FLAT_FAMILIES, "concrete")


def material_for_texture(name: str, look: dict | None = None) -> str:
    ours = _family(name.upper(), look["textures"], "") if look else ""
    return ours or _family(name.upper(), TEXTURE_FAMILIES, "tech")


def mood_for_texture(name: str) -> str | None:
    return _family(name.upper(), TEXTURE_MOODS, None)


def sector_special(kind: int) -> tuple[str, float]:
    return SECTOR_TYPES.get(kind, ("none", 0))

# Doom thing types -> ours (spec 2026-10-24 §9). Zombiemen become a biomech variant (§9.1).
ZOMBIEMAN = 3004
# shotgun guy; imps are IMP below. Doom 2's roster on today's cast, nearest role (the gaps: hand-off "MAP28 spike"):
# chaingunner, mancubus, arachnotron = juggernaut (chaingun); the spider mastermind = cerebrax (the brain-spider boss, 2026-11-09); demon, spectre, hell knight, baron = butcher
# (a melee; not the warbull, whose march costs twice a butcher's: 23 of them made MAP28's worst frames); revenant = flayer;
# archvile = cultist; cyberdemon = warbull; cacodemon, pain elemental = teratoma (the floater). Lost souls (3006) stay out
# (nothing small flies) unless --lost-souls asks for the floater.
THING_SPAWNS = {9: "soldier", 65: "juggernaut", 67: "juggernaut", 3002: "butcher", 58: "butcher",
                66: "flayer", 69: "butcher", 3003: "butcher", 64: "cultist", 68: "juggernaut", 7: "cerebrax", 16: "warbull",
                3005: "teratoma", 71: "teratoma"}
ZOMBIEMAN_VARIANTS = ("deadeye", "butcher", "flayer")
IMP = 3001                                               # imps become an imp or a zombie
IMP_VARIANTS = ("imp", "zombie")
DEMONS = {3002, 58}                                      # the pinky and the spectre: a butcher, or by --demon a Mauler
DEMON_VARIANTS = ("butcher", "mauler-iron")
LOST_SOUL = 3006                                         # left out, or by --lost-souls the floater
LOST_SOUL_KIND = "teratoma"
LOST_SOULS_PER_FLOATER = 3                              # a floater is big and slow, a lost soul small and fast: one for every three
THING_PICKUPS = {
    2001: "shotgun",
    2008: "shells", 2049: "shells", 2007: "shells", 2048: "shells",     # shells, box, clip, box of bullets
    2011: "health", 2012: "health", 2014: "health", 2015: "health", 2018: "health", 2019: "health",
    5: "key-blue", 40: "key-blue", 6: "key-yellow", 39: "key-yellow", 13: "key-red", 38: "key-red",  # cards and skulls alike
}
THING_BARRELS = {2035}  # Doom's exploding barrel -> our toxic drum (plan 3b)
SKILL_BITS = {1: 1, 2: 1, 3: 2, 4: 4, 5: 4}               # Doom skill -> THINGS flag bit
MULTIPLAYER_ONLY = 16
