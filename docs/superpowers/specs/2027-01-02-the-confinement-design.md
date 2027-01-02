# The Confinement: Containment Area reworked

**Status:** built 2027-01-02 as `the-confinement`; where this and its recipe in `scripts/levels/tighten_level.py` differ, the recipe is
right. Owner's play pending. Changes marked † came from the last check before building.

![Floor sketch](2027-01-02-the-confinement-sketch.png)

## The idea

**It grew.** A cold, white, well-run building was made to hold something small. On the way round you find the things that held it, each
bigger than the last: a padded box 1.2 m long, a steel crate of 2.6 m, height marks climbing a wall to the ceiling, an empty harness of
4 m, and a steel cell 6 m square. You walk round that cell, shut, near the start. You come back to it from behind, down a black corridor, and it opens.

"Confinement" is an old word for childbirth, and also being locked up. Nothing in the level says so.

It is the first level of the descent into one body: the most human and the least alive. Flesh is seen **once**, in the cell. Cold is its look
(frost, white enamel, thick steel); warmth is the only early clue.

| | Original | Plan |
| --- | --- | --- |
| Floor | 5,970 m2 | about 1,460 m2 (the Ward is 1,480) |
| Enemies | 47, 20 of them zombies | about 54†, 3 of them zombies |
| Ceilings | 2.2-7.8 m | 2.3-3.2 m, one tall room (6.2 m) |
| Keys | 3 | 1 (blue) |
| Walk | | about 280 m† |

## The walk

1. **Changing room** (bright white). Empty white work suits on a rail, one hook bare.
2. **Gallery** (dark). Half walls make it a slalom. The blue door is in plain sight.
3. **Lobby** (bright), and past its mouth one huge plate of frosted steel.
4. **The ring** (cold, the tall room). The shut cell. Two armed men stand with their backs to you, watching *it*. A wall closes the short way, so you go round three sides of it.†
5. **Spine** (dark). Pipes in white frost. One has none, and steams.
6. **Receiving** (bright). Steel crates in tidy rows, and alone on the floor the small padded box.
7. **Plastic passage** (dark, lamps near the floor). Milky sheeting on walls and ceiling. Claws, and nothing at eye height: the imps are above you.
8. **Crate aisle** (red). Blind corners. Two frosted fronts with a dark smear behind each.
9. **Key office** (warm amber, the one cosy room). The **blue key**. Taking it opens the way home, in silence.†
   - *Strap store*, optional: the second crate, and someone very large standing over it.
10. Through the shortcut and the blue door to the **measuring stair** (dark). Height marks: the first at your knee, the last on the ceiling.
11. **Watch room** (cold blue). Chairs drawn up to screens that all show the same blank pale pink. It looks like a fault.
12. **Washing floor** (the brightest room). A white pit, hosed clean. The 4 m harness, every strap let out to its last hole, then cut.† It is the only cover.
13. **Return** (red). The frost has melted off the pipes and the paint has blistered.
14. **Black corridor.** The steel wall at its end lifts and the cell stands there. Then its shutters rise and warm light comes up the floor.
15. **The ring again**, open and warm. Two lengths of wall lift. When both things behind them are dead, the exit wall lifts.
16. **Drain.** White turns to rust. What runs off the cell runs along a gutter into a pipe with green light in it: Toxic Gestation.

## Landmark: what is in the cell

A huge folded back. One long ridge of spine, skin stretched over ribs, wide steel belts sunk into it. It fills the cell wall to wall, and its lowest
folds go down through a steel collar in the floor: you are seeing only the part that came up. Pale and cold at the top, warm and lit from within
toward the floor. It breathes about every six seconds. It never turns and never attacks.

No face, hands, belly, breast, navel, slit or opening. It must not read as a person, a womb or a tank. The hollow in the small box is a plain curled dent, with no head or limbs.

## Fights

Imps on walls and ceilings are the level's main enemy; soldiers hold the bright rooms. **No floating flesh creatures before the reveal**†: no teratoma, no homunculi.

- **Plastic passage:** four imps from above and behind.
- **Crate aisle:** each frosted front lifts as you walk past it.†
- **Key office:** imps wait on the ceiling over the way out†; the butcher comes through the wall as you walk in, before you reach the key.†
- **Washing floor:** an iron Mauler in the pit with you, and a wall panel opens above and behind you.
- **Last fight:** two kilns† come round the cell from both sides. Keep moving. (A Mauler cannot follow up the north passage, so it would be easy to cheat there.)

Only two things look like doors, and both open.

## Art to make

- **Surfaces (6):** white enamel, bolted plate with frost, steel crate face, plastic sheet (and a smeared frosted one), iced pipes (and a melted one), ribbed rubber floor with drains.
- **Pieces (9):** the landmark, harness, box in two sizes, suit rail, desk and screen, plastic strips, pipe runs, gutter, and the height marks. The marks are a piece, not a surface: a surface would repeat them and could not reach the ceiling.†
- The cell wears extra straps and newer bolts over older ones, not burst bolts: bursting belongs to Toxic Gestation.†

## Code it needs

1. **Lifting walls wear their painted surface.†** Today every one is the same plain dark metal (`game-closets.ts`), which would give away each ambush and spoil the cell. Blocks the build; useful in every level.
2. **The cell and pockets keep their own light zones.†** `_zones` in `doom_map.py` merges any zone under 50 m2, so the cell's pink light would leak out from the first minute. Blocks the build.
3. **Light that comes up on an event**, over about 4 seconds, in the corridor, the south passage and the strip of ring before each shutter.†
4. **Breath:** one more kind of moving art piece (`game-train.ts`). The level can ship without it.
5. `tighten_level.py`: start and exit positions, dropping keys, kill events by area (counted only once the monsters' own walls are open), fixed posts and facings, clearing `strobe`†, the `hold-` surfaces.

## Order of work

1. Painted lifting walls and separate light zones, each with a test.
2. Grey floor plan with all the † changes, walked start to exit. Try the plastic passage with live imps, and the last fight.
3. **The landmark, modelled and lit first**, judged from (22.8, 92) up the black corridor. If it reads as a lump or as anything sexual, redo it before painting anything else.
4. Surfaces, then the other pieces, then lamps.
5. Play it through, tune density, write up in `docs/tasks/levels.md`.

Done when: the scripted walk reaches the exit with live enemies; no light or sound gives the cell away before it opens; every door opens; the landmark is whole in the corridor's frame; frame rate is no worse than the Ward's on the same machine.

## Risks

- The landmark is the level. If it fails, the ending fails.
- Ceiling imps among crates at 2.4 m are untested.
- The washing floor (185 m2) and watch room have the longest views, 18-20 m. First places to add a screen or half wall.
- Four runs of half walls need four different dressings, or they feel like one trick.

## Appendix: coordinates

### Corrections to the trial recipe (†)

- North-east wall of the ring: (25.75, 67.40)-(26.05, 71.14), before the ring's own patch, 2.4 m ceiling, opens with the cell. Built and route-checked separately.
- Black corridor (20, 23, 24, 25), south gate and south throat: 2.9 m ceiling, not 2.4, or the corridor cuts off the landmark's top. South throat becomes its own area.
- Events: `back.reached` z 99-100.4 lifts only the back wall. New `gate.reached`, x 21-24.6, z 94.3-95.8, lifts the south gate at 1.2 m/s. `cell.open` z 93.1-93.55 lifts the shutters at 1.5 m/s. New `ring.in`, x 17.9-27.6, z 77.6-80.8, opens both pockets (from the corridor they are beyond the 20 m in which a waiting monster hears the call).
- Key: opens only the shortcut. Strap store wall: a trigger at x 43-50.9, z 65.4-67. South pen: crossing z 61 in the aisle.
- Landmark: full width to z 76.0, then x 21.0-24.6 to z 76.85 (the cell's corner posts). Solid to 3.2 m.
- Height marks: one piece at z 78.3, x 48.3-57.4. Start yaw -1.5708 (west).
- Washing floor: north ledge from x 44; a screen near (45.5, 96.9)-(49.5, 97.3), gaps at least 2.2 m. Three more imps here, two on the stair, two in Receiving.

### Areas in the trial

| Area | Source sectors | Kept, as x0, z0, x1, z1 |
| --- | --- | --- |
| Intake | 100, 101, 102, 103, 104 | 52.1, 71.3, 56.7, 77.1; 50.9, 72.2, 52.1, 76.1 |
| Gallery | 94, 97, 98, 126 | 44.6, 71.3, 48.6, 77.1; 40.3, 71.3, 44.1, 77.1; 49, 71.3, 50.9, 77.1; 39.3, 71.3, 39.9, 77.1; 45.1, 77.1, 48, 78.3; 48.6, 73.6, 49, 77.1; 44.1, 71.3, 44.6, 73.9; 39.9, 74.4, 40.3, 77.1 |
| Bulge | 95, 96 | 34.6, 71.3, 39.3, 77.1; 33.5, 71.3, 34.2, 77.1; 36.1, 77.1, 38.5, 77.6; 34.2, 71.3, 34.6, 74.2; 36.1, 70.8, 38.5, 71.3 |
| Throats | 60 | 29.5, 71.2, 33.5, 77.1; 19.9, 80.9, 25.7, 84.8; 19.9, 63.5, 25.7, 67.5 |
| Ring | 60 | 17.9, 67.5, 27.6, 71.1; 17.9, 77.3, 27.6, 80.9; 16.1, 71.1, 19.7, 77.3; 25.9, 71.1, 29.5, 77.3; 16.1, 69.3, 17.9, 71.1; 27.6, 69.3, 29.5, 71.1; 16.1, 77.3, 17.9, 79; 27.6, 77.3, 29.5, 79 |
| Cell | 60 | 19.7, 71.7, 25.9, 76.1; 20.9, 76.1, 24.7, 77.3 |
| Pockets | 60 | 12.1, 69.4, 16.1, 72.1; 12.1, 76.3, 16.1, 79 |
| Spine | 61, 62 | 21.2, 50.9, 24.4, 54.4; 21.2, 54.8, 24.4, 57.6; 21.2, 58, 24.4, 60.8; 21.2, 61.2, 24.4, 63.5; 23, 60.8, 24.4, 61.2; 21.2, 57.6, 22.6, 58; 23, 54.4, 24.4, 54.8; 20.9, 50.9, 21.2, 51.9; 24.4, 50.9, 24.7, 51.9 |
| Receiving | 48 | 24, 40.2, 31.5, 45.9; 19.9, 46.4, 25.7, 50.9; 19.9, 40.2, 22, 46.4; 31.5, 44.1, 33.5, 48; 22, 40.2, 24, 42.6; 25.7, 45.9, 27.6, 48; 31.5, 40.2, 33.5, 42.1; 31, 45.9, 31.5, 48; 24, 45.9, 25.7, 46.4 |
| Sheeting | 48 | 39.2, 42.2, 43.1, 48; 33.5, 38.3, 37.3, 42.2; 45.1, 44.1, 49, 48; 43.1, 46.1, 45.1, 49.9; 47, 42.2, 49, 44.1; 37.3, 40.2, 39.2, 42.2; 45.1, 48, 47, 49.9; 33.5, 36.4, 35.3, 38.3; 37.3, 46.2, 39.2, 48 |
| Aisle | 48 | 51, 65.5, 56.7, 69.3; 49, 46.2, 52.7, 51.6; 54.7, 44, 56.7, 54.2; 52.9, 50.6, 54.7, 58.6; 54.7, 56.2, 56.7, 63.2; 52.9, 60.6, 54.7, 65.5; 52.9, 44, 54.7, 48.6; 51, 51.6, 52.9, 53.8; 54.7, 65, 56.7, 65.5 |
| Pens | 48 | 56.7, 50.4, 58.7, 52.6; 56.7, 58.6, 58.7, 60.8 |
| Key office | 48 | 43, 65.4, 50.9, 69.3; 43, 55.8, 47, 61.6; 47, 57.7, 49, 63.5; 42, 51.9, 47, 53.8; 43, 61.6, 44.3, 65.4; 41.2, 54.4, 43, 57; 44.1, 69.3, 46.2, 71.3; 46.2, 61.6, 47, 65.4; 43, 53.8, 44.1, 55.8; 42, 57, 43, 57.7; 42, 53.8, 43, 54.4; 44.1, 55.3, 45.1, 55.8 |
| Strap store | 48 | 33, 53.8, 41.2, 57.7; 32, 48, 35.3, 53.8; 27.6, 48, 30, 55.8; 30, 53.8, 33, 55.8; 30, 48, 32, 50; 30, 53, 32, 53.8 |
| Measuring stair | 125, 118, 119, 120, 121, 122, 124 | 45.1, 78.3, 57.7, 81; 49, 82.9, 57.7, 85.6; 45.1, 81, 52.9, 81.9; 54.8, 81, 57.7, 82.9 |
| Watch room | 123, 111 | 37.4, 77.8, 40.6, 86.8; 41, 77.8, 44.1, 86.8; 45, 82.9, 49, 89; 42, 89.4, 49, 90.7; 42, 86.8, 45, 89; 44.1, 82.9, 44.6, 86.8; 40.6, 83.4, 41, 86.8; 46.8, 89, 49, 89.4; 44.6, 85.1, 45, 86.8; 42, 89, 43.6, 89.4; 40.6, 77.8, 41, 79.4 |
| Washing floor | 109, 110, 113, 114, 115, 116 | 44, 90.7, 50.9, 106; 43, 106.4, 50, 111; 43, 93.4, 44, 106.4; 50.9, 90.7, 52.9, 96.5; 39.3, 108.1, 43, 111; 42, 90.7, 44, 93; 42, 93.4, 43, 96.5; 50, 106, 50.9, 108.1; 49, 106, 50, 106.4; 44, 106, 45, 106.4 |
| Niche | 112 | 50.9, 88.7, 52.9, 90.7 |
| Return | 30, 31, 32 | 22.9, 108, 31.5, 111; 21, 101.6, 22.7, 109.4; 31.9, 108, 36, 111; 22.9, 98.7, 24.6, 104.2; 36.4, 108, 39.3, 111; 22.7, 104.6, 24.6, 108; 21, 98.7, 22.9, 101.2; 36, 109.6, 36.4, 111; 31.5, 108, 31.9, 109.4 |
| Steps | 19, 21, 22, 26, 27, 28, 29 | 21, 93.6, 24.6, 98.7 |
| Lock | 20, 23, 24, 25 | 21, 84.8, 24.6, 93.6 |
| Drain and exit | 60 | 2, 72.8, 16.1, 75.6; 2, 69.2, 8, 72.8 |

### Edits in the trial

Where these disagree with the corrections above, the corrections win.

- METHOD: no change to `carve` is needed. The big sectors (48, 60, 61, 23, 30, 31, 32, 109, 110, 111, 112, 113, 114, 115, 116, 123) are listed in no area. Rooms are cut out of them and the rest drops to solid. Two rules: solid blocks first, then rooms; and where two patches meet, the second overlaps the first by 3-5 cm and is about 4 cm wider on each side. Patches with shared or flush edges leave broken outlines.
- KEPT WHOLE: 94-98, 100-104, 126 (start side), 118-122, 124, 125 (stair), 62, 20, 24, 25. Steps 19, 21, 22, 26-29 are narrowed to x 21-24.6. Everything else goes: the original start wing, slime room, pillar hall and side rooms, the whole south-west, the ledge 91 with 105-107, and the window 99.
- RING, from 60: x 16.05-29.52, z 67.45-80.92; the four old pillars become corner notches. North throat x 19.9-25.7, z 63.5-67.5. East throat x 29.5-33.5, z 71.2-77.1. South gate z 80.9-81.3 and south throat to z 84.85, x 19.9-25.7.
- CELL, from 60: solid north wall (19.7, 71.1)-(25.9, 71.7); solid posts (19.7, 76.1)-(20.9, 77.3) and (24.7, 76.1)-(25.9, 77.3); shutters south x 20.9-24.7, z 76.9-77.3; west x 19.7-20.1 and east x 25.5-25.9, z 71.7-76.1.
- WEST WALL, from 60: pockets x 12.1-15.6, z 69.4-72.1 and z 76.3-79.0, with lifting fronts x 15.6-16.1. Exit wall x 15.6-16.1, z 72.8-75.6.
- DIG: west-way (31.52, 40.3)-(33.45, 42.1); shortcut (44.2, 69.33)-(46.2, 71.27); drain (8.0, 72.8)-(12.12, 75.6), floor -0.5; outfall (2.0, 69.2)-(8.0, 75.6), floor -0.8.
- SPINE, from 61: x 21.2-24.4, with half walls (21.2-23.0, z 54.4-54.8), (22.6-24.4, z 57.6-58.0), (21.2-23.0, z 60.8-61.2).
- CRATE BLOCKS in 48: Receiving (22-24, 42.6-46.4) and (27.6-31, 46-48). Strap store (30-32, 50-53). Aisle (52.7-54.7, 48.6-50.6), (54.8-56.7, 54.2-56.2), (52.7-54.7, 58.6-60.6), (54.8-56.7, 63.2-65). Key office (44.3-46.2, 61.6-65.4).
- PENS in 48: (57-58.7, 50.4-52.6) and (57-58.7, 58.6-60.8), fronts at x 56.7-57. Key office to Strap store: a lifting wall x 41.2-42, z 54.4-57.
- HALF WALLS: Gallery (39.9-40.3, z 71.3-74.4), (44.2-44.6, z 73.9-77.1), (48.6-49, z 71.3-73.6). Bulge (34.2-34.6, z 74.2-77.1). Watch room (44.6-45, z 82.9-85.1), (40.6-41, z 79.4-83.4, the screen bank), (43.6-46.8, z 89-89.4). Return (36-36.4, z 108.1-109.6), (31.5-31.9, z 109.4-111), (21-22.9, z 101.2-101.6), (22.7-24.6, z 104.2-104.6).
- WASHING FLOOR, 227 m2 down to 185: north ledge (42-52.9, 90.7-96.5), pit (43-51, 96.5-108.1) and dry, south ledge (39.3-50, 108.1-111), stub (42-44, 93-93.4), screen wall (45-49, 106-106.4). One ceiling at height 3.9.
- RETURN: (21-24.6, 98.7-109.5) and (22.9-39.3, 108.1-111). Lock: x 21-24.6, z 84.8-92.4.
- FLOORS: 101 to 0.2 and 62 to -0.24, for headroom.
- DOORS: 104 loses its key; 98 keeps blue; 25 stops being a door and becomes the lifting back wall, since from the Ring it would look like a door that does not open.
- EVENTS: back.reached, box (21, 99)-(24.6, 100.4), lifts the back wall and south gate. cell.open, box (20.9, 93.1)-(24.7, 93.55) in sector 20, lifts three shutters at 0.8 m/s and two pocket fronts at 1.2 m/s. aisle.a, box (51, 52.6)-(56.7, 54). pit.in, box (43, 97.2)-(51, 99). pockets.dead, a kill event for the kiln and the pocket mauler, lifts the exit wall.
- KEYS: blue moves to (46.0, 59.6); red and yellow are removed.
