# Level performance: what costs, and what was fixed (2027-01-02)

Branch `claude/level-performance-70b3ae`, from `924d0cb06`. Apple M3, 24 GB, headed Chrome, 1280 x 800, three r188.

## In short

- On a quiet machine the new levels' **rooms are cheap** (about 2.5 ms of GPU and 1.7 ms of draw CPU with no enemies).
  Enemies are the cost.
- The Lying-In Ward had a **real stall**: about 30 of the first 200 frames of a fight took 33 to 62 ms of CPU. Every imp
  rebuilt its shader graphs the first time it was seen. Fixed.
- Loading the two levels is **1.2 to 1.4 s shorter**. Output is unchanged.
- The median frame barely moved. These fixes remove stalls and load time, not steady cost.

## Fixed, before and after

Before = a second checkout of `924d0cb06` on its own dev server. Runs were interleaved.

| | Before | After |
|---|---|---|
| Ward load, 3 runs (ms) | 6794, 6646, 6958 | 5414, 5747, 5541 |
| Toxic Gestation load, 3 runs (ms) | 8627, 8201, 8354 | 6914, 6975, 7043 |
| Ward fight, CPU p95, 2 runs (ms) | 51.0, 51.3 | 27.2, 27.6 |
| Ward fight, CPU worst frame (ms) | 62.7, 62.2 | 33.4, 32.4 |
| Ward fight, frames over 33 ms of 200 | 28, 26 | 1, 0 |
| Ward fight, CPU median (ms) | 17.2, 16.9 | 15.4, 15.5 |

Loads are repeat boots with the browser's shader cache warm (the first boot of each was dropped). A first boot ever is
longer: Toxic took 15.7 s once. The fight figures have all the fixes in. The desktop's animated wallpaper held the GPU
near 40% during these runs, for both sides alike; the CPU was quiet.

1. **One shared glow node per kit material** (`kit-overlay.ts` `kitGlowNode`). `loadKit` made a new `emissiveNode` for
   each body. three keys a shader build by node id, so every imp built `impmetal`, `impclaw` and `cinderbone` again, and
   every teratoma its eye: 41 builds in one fight, for shaders already compiled.
2. **Bone meshes** (`skeleton-spike/bone-fold.ts`). The fold skips a bone whose bounding sphere cannot win. Same value,
   bit for bit. The teratoma's trunk alone took 0.78 s of each ward load; in the test its extraction is 4 to 5 times faster.
   `extractHullSoup` also stopped allocating 14 MB per extraction.
3. **Kit islands once per kit**, not once per body (`kit-damage.ts` `sharedPieces`).
4. **Splash atlas** (`impact-splash-atlas.ts`): per-tile and per-row work is no longer repeated per pixel. Same bytes.
5. **Blood surface tree** (`blood-surface.ts`): triangle centres and bounds are worked out once.

Tools: `gpu-pass-timing.ts` `collect()` dropped most batches when three's own readback had just ended;
`drawsByObject` charged a nested pass's triangles twice.

Picture check: an imp close up in the arena differs before/after by as much as two runs of the old code do.

## Cost breakdown

**Still views, no enemies** (mean over every guide spot x 4 headings; quiet machine)

| Level | Views | Tick | Draw | GPU | Worst GPU view |
|---|---|---|---|---|---|
| Ward | 96 | 0.43 | 1.73 | 2.53 | 8.2 |
| Toxic Gestation | 184 | 0.43 | 1.73 | 2.52 | 7.7 |

110 to 190 draw calls, 25k to 160k triangles. Largest passes: `sdf:polys` 0.75, `sdf:last-blit` 0.53.

**Live walk and fight, before the fixes** (ms; quiet machine)

| Level | CPU p50 / p95 / max | GPU p50 / p95 |
|---|---|---|
| Ward | 16.1 / 22.5 / 32.1 | 12.7 / 23.1 |
| Toxic Gestation | 6.7 / 11.2 / 19.4 | 4.4 / 11.7 |
| Night Train | 9.7 / 11.2 / 19.7 | 5.2 / 13.5 |
| Arena, one imp | 4.7 / 6.1 / 12.3 | 5.7 / 13.8 |

This table and the one above used different scripted routes, so do not compare them. Both are hand-stepped frames, not
what the screen shows: the game ticks and draws in the same way, but nothing waits for the display.

**One-off events**

- Imp fireball in flight: no measurable cost (GPU 2.9 against 3.0 ms, 48 frames each).
- Imp on a wall or ceiling: tick 1.4 against 1.1 ms. GPU 7.9 against 3.7, but he was also nearer and larger in view, so that
  is not the price of climbing.
- Doors: ten of the ward's 17 forced open, no cost over the closed view. Closets were not opened on their own.

**GPU memory:** ward 972 MB (591 textures), Toxic 746 (527), Night Train 464 (403). Swap was already 8 GB in use, so this matters
when Stable Diffusion runs beside the game.

## Left, in order of likely gain

1. ~~Sector surfaces and doors build one shader graph per zone.~~ Done, see below. Of the builds left at start, none of the
   groups is large: per-room floor blood and its wetness pass (about 24 builds, 150 ms) are the next that could share.
2. **Kit vertex buffers are copied per breakable body** (`geometry.clone()` in `createKitDamage`), part of the ward's 197 MB of
   attributes. Needs care: disposing one body must not free buffers another draws.
3. **Each living body's mesh builds a material** as it is made (about 3 ms, one every 13 to 20 frames until all are done).
4. **three walks every object's matrix on each `render()`**, several times a frame: 0.8 to 1 ms in the ward.
5. ~~PR goblincore/blud#211 (no re-upload of unchanged buffers).~~ Merged since; the tables above do not include it.

None of these needs a visible trade-off.

## Follow-up: one shader build for the same surface in every room

Base `b32f39230`. `level-room-share.ts`; `?roomshare=0` gives the old way.

**Why zones differed.** Every room of both levels has the same real lights. Only the room's own two light nodes (probes, cheap
light picks) had different ids, and each zone's material had its own nodes. All of that is values, not shader. So one
pair of light nodes now reads the drawn mesh's room, and one material is worn in every zone. Doors read their opening and lamp
colour the same way. Rooms whose real lights do differ still get their own list, and so their own shader.

| | Before | After |
|---|---|---|
| Ward: sector and door materials | 142 | 16 |
| Ward: shader builds before ready | 413 | 331 |
| Toxic Gestation: shader builds before ready | 452 | 357 |
| Ward load, 4 pairs in order (ms) | 9304, 7252, 6997, 6902 | 8962, 6744, 6760, 6431 |
| Ward load, page's main-thread time (ms) | 8627, 6799, 6525, 6441 | 8181, 6177, 6225, 5871 |
| Toxic load, 4 pairs in order (ms) | 7455, 7416, 6735, 6556 | 6601, 7637, 8539, 6186 |

- **Ward:** 0.2 to 0.5 s sooner in each of these pairs. The machine was not quiet: other sessions' tests and a browser were running, and
  an earlier, noisier set of wall times (7 to 10 s a run) showed no gain.
- **Toxic Gestation:** no gain that can be claimed. Two pairs were faster and two slower.
- **Frame cost, ward without enemies, 2 runs each (ms):** CPU 4.9, 6.3 before and 5.5, 5.4 after; GPU 2.8, 2.8 and 3.5, 2.9. No change beyond the spread.
- **Looks:** every zone from two headings, and the doors part open, in both levels (67 pictures, no enemies, VHS off). Each differs
  before/after by as much as two runs of the old code do. One ward picture caught the loading screen fading and was retaken.

## Traps

- A node that reads the drawn mesh (`perMesh`) holds the last mesh's value between draws. Write to the room's own node, never to it.

- `?frozen=1` and `__sdfGame.freeze(true)` pin the outer hull at its 4,096-sphere cap (655k triangles; 15k live). Do not judge
  populated still views by it.
- Passes on this GPU report the same start. Charge by completion order and leave out idle gaps.
- After `__sdfGame.step()` the page pauses its own loop.
