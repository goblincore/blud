# Late-fight draw cost: the level's surfaces

Late in a recorded ring fight the pass that draws ordinary meshes (`sdf:polys`) cost three times what it did early on.
Counting draws by object showed the level was the largest single part. The ring builds 147 walls, floors, ceilings and
boxes, each its own mesh with its own material copy, and how many are drawn depends on the view: 44 a frame early,
78 at frame 2,304, 146 at frame 2,400 looking across the ring, plus their shadow-map draws.

## The change

`level-surface-merge.ts` draws surfaces with the same room, material and colour as one mesh. In the ring, 132 surfaces
become 23 meshes; 15 have no twin in their room and stay as they were. `?surfacemerge=0` turns it off.

- **Blood** still lands on the separate surfaces (`ctx.world.surfacePieces`), in build order. They are no longer drawn.
- **Doorway lintels** are built twice in the same plane, as a panel and as a box face (12 of them). They already
  z-fought: patches of the panel showed through the box. Merging moved the patches, so the panels now sit 3 mm behind.

## Measured

All on the same recorded fight with SD skins, on an M3.

**Same page, same frame, merge switched on and off between draws** (40 draws each way, two boots). This is the timing to
trust: the machine's speed drifts more between whole replays than the change is worth, and those did not agree.

| Frame | Draw calls, off → on | Draw CPU, boot 1 | Draw CPU, boot 2 (slower machine) |
| --- | --- | --- | --- |
| 384 | 283 → 220 | 6.8 → 6.4 ms | 11.6 → 10.7 ms |
| 1,152 | 167 → 155 | 6.4 → 6.2 ms | 9.5 → 9.2 ms |
| 2,016 | 333 → 306 | 8.1 → 7.8 ms | 11.7 → 11.1 ms |
| 2,304 | 377 → 299 | 8.0 → 7.5 ms | 18.2 → 16.8 ms |
| 2,400 | 531 → 390 | 11.0 → 10.0 ms | 17.7 → 15.4 ms |

**Simulation:** identical state on all 2,496 frames, on and off.

**Picture:** 52 screenshots, two runs each way, VHS clock pinned (`pinComparisonTime`). 32 match to within 0.05% of
pixels in every pairing. The rest contain fire, which runs on real time, except two where only a lintel differs: the
patches are gone.

**Other levels:** the arena and Night Train boot without GPU errors and take wounds.

## Comparing pictures between replays

A replay freezes the VHS clock at the moment it opened, so two replays have different fringes everywhere. Call
`__sdfGameDebug.pinComparisonTime(seconds)` after opening. Fire still differs.

## Not covered

Bodies on the ground still cost more each than living ones, and skeleton draws grow with the crowd (42 → 64). The
deferred renderer was not run.
