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
- The gib burst is still about 100 ms. Going lower means bursting bodies over several frames, which changes the timing of
  the blast.
