# Damage marks: bullet holes, slug craters, blast soot (2027-01-01)

Rounds and blasts leave lasting marks on level walls, floors, ceilings and doors. On by default; `?damagemarks=0` or
`__sdfGame.setDamageMarks(false)` turns them off. `npm run context -- damage-marks` lists the files.

## Why a new layer and not the blood storage

- Blood paint tiles are for static floors: 0.5 m across 128 px is 4 mm a texel, so a 2 cm hole is about 5 texels, and a
  tile does not follow a door.
- The old blood stains' geometry needs a lit material for every room.
- A mark here is the level's own triangles, clipped to the mark's outline, drawn in one draw with a shader whose colour
  MULTIPLIES the frame. So it takes the wall's light, colour and fog with no light list. It cannot hang past an edge:
  there is no triangle there.
- Shared, not copied: the choice of meshes and their triangle index (`level-receivers.ts`), which surface blood also uses.

## Rules

- Holes: 384 marks; soot: 40. Separate rings, oldest dropped first, so a long burst never wipes the scorches.
- A round's mark is placed on the nearest DRAWN triangle on its path, not on the collision box.
- Doors and lifts move in their shaders; the marks follow the same travel. Closet blocks and gates drop theirs when they
  open. Barrels take none (a round damages them).
- A blast marks up to four planes within 1.7 m, one a frame. Soot covers relief up to 16 cm either side of its plane and
  stops at walls and pillars (32 sight rays). The barrels' own floor scorch is hidden while marks are on.

## Cost

Arena, 1200 x 800, marks on and off alternated in one page (24 pairs), every mark the caps allow in view. The machine was
busy with other work (load 40 to 50 on 8 cores), so the noise is large.

| Run | Paired median, caps full | Middle half of the pairs | Minimum on less minimum off |
| --- | --- | --- | --- |
| 1 | 0.0 ms | -1.4 to 0.9 | 0.7 ms |
| 2 | 1.1 ms | 0.0 to 3.9 | 0.3 ms |

Laying marks: a hole at most 1.2 ms (mostly under 0.3), a soot surface 0.3 to 1.3 ms, building the index at load 0.1 to 1.1 ms.

**Found on the way:** the first version cost 2 ms with NO marks. three uploads a buffer marked `DynamicDrawUsage` whole on
every frame (`Attributes.js`), changed or not. Leave the hint off and use `addUpdateRange` with `needsUpdate`.

## Captures

`bash scripts/damage-marks-capture.sh` (PNGs are gitignored). `ONLY=train` and `ONLY=doors` are opt-in: Night Train's
player starts with no flashlight or gun, and the doors need the local E1M1.
