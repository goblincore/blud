# Buffers uploaded although nothing changed — 2027-01-01

three r188 (`renderers/common/Attributes.js`) uploads an attribute marked `DynamicDrawUsage` every time it is visited, whole
when it has no update range. A vertex buffer is visited once per render call. **A storage buffer is visited once per draw that
binds it**, so one shared record buffer drawn by 24 gibs was uploaded 24 times a frame.

The hint is gone from every game buffer but one. Writers mark what they wrote with `markLive` (`webgpu/mark-live.ts`): the live
rows only, and nothing when there are none. `mark-live.test.ts` fails if the hint comes back.

## Measured

`/sdf-game.html?level=arena&spawn=zombie`, 1200×800, hint flipped on and off on the same build, same locked frame, 18 rounds of
5 draws, order rotated, with an off/off control. Medians, quartiles in brackets. The machine was busy (load 45 to 110).

| | Hint on | Hint off | Paired difference | Off/off control |
| --- | --- | --- | --- | --- |
| Idle, upload CPU per draw | 0.16 ms | 0.02 ms | | |
| Idle, frame | 14.9 ms | 14.3 ms | +0.6 (−1.9..2.0) | −0.2 (−1.5..2.2) |
| 24 gibs in view, upload CPU per draw | 0.82 ms | 0.06 ms | | |
| 24 gibs in view, frame | 36.3 ms | 35.0 ms | +0.7 (−1.2..1.7) | +0.7 (−2.5..2.1) |

Unchanged bytes re-uploaded while idle: 160 KB a frame before, 0 after. With 24 gibs about 800 KB a frame went up again before; the bytes after were not counted there, only the CPU time.
**No frame-time gain can be claimed**: it is inside the noise. The CPU time inside the uploads is the clear number. The timing flips
the splash matrices and the record buffers, which are nearly all of the bytes.

## The buffers

| Buffer | Size | Drawn while idle | Changes every frame | Change |
| --- | --- | --- | --- | --- |
| Splash droplets, mist matrices (`splash/`) | 80 KB each | yes | only during a splash | hint off, live rows |
| Splash crown vertices and indexes | not drawn in game | no | no | hint off |
| Crowd and gib records (`crowd-records.ts`) | 23 KB a type, 34.5 KB for gibs | yes | yes, but once, not per draw | hint off, a write marks it |
| Blood sheets (`blood-sheet-view.ts`) | 768 B × 4 + 576 B × 4, several | yes, with 0 cards | no | hint off, marked only with cards |
| Impact mist | 4 KB + 2 KB | yes, after the first hit | no | hint off, marked only with puffs |
| Splash sprites | 16 KB + 3 KB | no | while alive | hint off, live rows |
| Crowd and bone instance rows (`crowd-type.ts`, `bone-instancer.ts`) | up to 92 KB | when filled | yes | hint off, live rows |
| Skeleton instances | about 1.4 KB each | yes | yes | hint off, live rows |
| Flame cards | 81 KB | only while burning | while burning | hint off, live rows |
| Burning skull fire (`skull-fire-view.ts`, came in with main) | small | no | while a skull burns | hint off, live rows; not seen in the game since |
| Explosion fire, embers, shockwave | 15 to 41 KB | no | while alive | hint off, live rows |
| Fire capsules (`fire-volume.ts`) | 6 KB | no | while burning | hint off |
| Casings (not batched) | small | when present | while flying | hint off |
| Saw chain, wrist skins, kit-eye cord | small | held weapon | when they move | hint off |
| Sawn tissue, gut spill | small | after a cut | no, they settle | hint off |
| Brain arcs | small | no | while a brain seizes | hint off, live rows |
| Disco fade and stars (`game-disco.ts`) | 9.6 KB | Night Train only | yes, every step while drawn | **left alone** |

Writing a record now marks the buffer at once instead of at `flush()`. A body mesh freezing (`live-mesh.ts`) writes after the
crowd's flush, and only the hint had been carrying that write to the GPU in the same frame.

## No visual change

After each frame the GPU's copy was read back and compared with the CPU's: pistol, shotgun, slug, soldier, gibs, burning, a
blast, sawn limbs and split bodies. 447 frames, about 47,000 comparisons. All that were drawn matched. The record buffer differs only on
frames in which nothing binds it, and did with the hint too; compared at each bind (a crowd, a blast in it, the bodies down) it
matched 456 times of 456.

Not seen in the game, only read through or unit tested: kit-eye cord, brain arcs, sawn tissue and gut strands, unbatched casings, bone
tubes, splash sprites.

## Found on the way, not changed

`shell-hull-outer.ts` marks both of its 4,096-row matrix buffers whole on every update: 512 KB a frame, with a few rows live.
No hint is involved. `markLive(…, count)` would cut it.
