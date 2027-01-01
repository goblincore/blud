# Freezes in a recorded fight, and dead bodies that sleep

A 2,916-frame fight in the ring (chainsaw, shotgun, flail, dynamite), SD skins on, replayed on an M3 on a quiet machine.
Old and new code ran twice each; each frame below is the lower of its two runs. Every replay matched the recording on
every frame: same stains, vertices, wounds, visible bodies and player. Measured on three.js r187. On r188 the game was
played by hand (settle, shoot, swap weapons), not timed.

| CPU time of the frame | Before | After | Cause and fix |
| --- | --- | --- | --- |
| Looking away from the last enemy (1416) | 93 ms | 14 ms | The skins pass moved the weapon onto camera layer 30, where parked lights live, so the light list changed and every weapon material was rebuilt. It has its own layer now (`HELD_OVER_SKINS_LAYER`). |
| Looking back (1435) | 78 ms | 14 ms | Same. |
| Chainsaw first drawn (148) | 73 ms | 17 ms | Holstered weapons were first built when drawn. `held-prewarm.ts` builds one hidden mesh a frame. |
| A weapon coming back (2824) | 70 ms | 11 ms | Layer 30 again. |
| Dynamite goes off (2380) | 87 ms | 52 ms | `bodySampler` prepares a body once for all the blast's rays. |
| 64 gib pieces burst (2383) | 179 ms | 100 ms | Prepared per-prim maps, a faster contact-point scan, and the code run once at load. |

Frames over 50 ms of CPU: 11 before, 3 after. A later run with the last warm-up fix (parts just off screen) took frame
2405 from 53 to 36 ms.

**Dead bodies.** A settled corpse was still posed and uploaded every frame. It now keeps its pose until something hits or
shoves it: body updates late in the fight went from 5.2 to 2.6 ms a frame. Typical CPU time over the whole fight did not
measurably fall.

**What dead bodies still cost to draw.** The same frame drawn with and without them, late in the fight, two runs that
agree: 2-3 ms of GPU in the busiest frames (18-21 ms in all), 3-5 when most of the view is dead, 7-9 with five of them and
nothing else. Drawing them costs under 2 ms of CPU. That is a ceiling: a cheaper body still costs something.

**Meshes for the dead: tried, not worth it.** The soldier corpse bake (`soldier-corpse-bake.ts`), let loose on zombies
too, won back 0.3-2.6 ms (not every body could be baked, and heads stay marched). It drops the painted skin and the wounds,
and one bake takes about 30-50 seconds of a CPU core. The live game was doing this to every dead soldier: with SD skins on
the body would have turned plain part-way through a fight. Bodies in an SD skin are no longer baked.

Traps for the next person:

- The first replay on a cool Mac ran about 20% faster than later ones. Compare like with like, or alternate.
- three.js copies `uuid` onto the node material it makes from an ordinary one. Do not use it as a key.
- The number of pieces the harness shows is the number blurred, and that stops at 64 (`GIB_BLUR_MAX_PIECES`). The big blast
  has more pieces than that.

## The gib burst, 2026-12-31

The same fight with 12 more zombies, on r188, stopped at frame 2,410. One dynamite blast tears eight bodies. Two runs each
of the old and new code, alternated (old, new, new, old). CPU time of each frame, in ms:

| Frame | Before | After |
| --- | --- | --- |
| 2383, the tear ends | 99, 116 | 47, 49 |
| 2384 | 30, 32 | 41, 42 |
| 2385 to 2388 | 23 to 28 | 32 to 35 |
| 2389 on | 23 to 28 | 23 to 26 |

- **Bodies come apart over a few frames** (`bodiesToBurst`), nearest the blast first: a quarter of those still waiting, at
  least one, each step. Here that is 2, 2, 1, 1, 1, 1. A waiting body holds its last torn shape and stays doomed, so it
  cannot act or be hit. This is most of the gain. The total work is about the same.
- **Pieces share the mesh data that never changes.** Only position and normal are uploaded for each new body.
- **The contact-point search starts from the points it already has**, and finds the same points.

The blast has different random numbers after 2383, so a recording made before this plays differently from there. In the
pictures the waiting is hard to see. More of the pieces by the blast are motion-blurred: the 64 that get blur are the first
64 to appear, and those are now the nearest.

The plain fight (two bodies in the blast) was first timed on a busy machine, 95 and 97 ms before and 80 and 82 after. On a
quiet one (2027-01-01) frame 2383 is 32 to 33 ms with this change. The old code was not timed again there.

Left in frame 2383: about 17 ms of bursting two bodies and three shader builds. The blast itself (2380, 2381) is
about 43 ms a frame and is now the next longest.

## The blast itself, 2027-01-01

Same replays, main against the new code. Two clean pairs in the crowd and two in the plain fight, CPU time in ms. Every
frame's state matched main's, so recordings still play the same.

| Frame | Crowd before | Crowd after | Plain before | Plain after |
| --- | --- | --- | --- | --- |
| 2380, the dynamite goes off | 43, 43 | 36, 37 | 31, 32 | 23, 24 |
| 2381 | 46, 44 | 33, 33 | 18, 18 | 18, 18 |
| 2383, the tear ends | 47, 48 | 46, 48 | 32, 33 | 33, 33 |

- **A wound walks the flesh behind it once.** The lip and the depth each walked the same line. Every weapon's wounds use this.
  With the blast's prepared field (`bodySampler`) shared by all its wounds, stamping 16 wounds on a survivor went from about
  1.7 ms to 0.5-0.7 in a unit timing.
- **A blast ray stops once its hit could not be one that is read**: the nearest 16, or the nearest alone on a body that gibs.
  0.27 ms to 0.11 on a gibbed body, little on a survivor.
- **Shed armour is warmed on room levels too.** `warmDetachedKit` only ran on sector levels, so on the ring the first shin
  guard knocked off built its shader mid-fight (11-20 ms, frame 2381). A kit that loads after the loader's draw still misses it.
  Loading: 0.3 s more in that draw in one clean pair, none in the other.

Old and new gave identical results for 1,060 blasts and 3,816 single wounds on all 53 characters, split heads included.

Left in 2380: posing and uploading the survivors again (about 3.7 ms), planning the gibs (2), the tear upload (2.7). In the
crowd 2383 and 2384 are now the longest frames, 42-48 ms.

Trap: several runs here were useless because the Mac was asleep or another session was using it. Check that the frames just
before the blast cost the same in both runs (about 14-15 ms in the crowd) before comparing.
