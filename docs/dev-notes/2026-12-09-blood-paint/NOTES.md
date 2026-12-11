# Blood paint phase A: look check (task 8)

Plan: [`docs/superpowers/plans/2026-12-09-blood-paint-phase-a.md`](../../superpowers/plans/2026-12-09-blood-paint-phase-a.md), task 8.
Spec: [`docs/superpowers/specs/2026-12-09-blood-paint-design.md`](../../superpowers/specs/2026-12-09-blood-paint-design.md).

The first time blood paint ran on a GPU. Headless Chrome (Apple GPU, macOS), arena, one zombie, `seed=123&frozen`.

```bash
bash scripts/blood-paint-capture.sh          # PNGs + metrics.json here (PNGs are gitignored)
ONLY=runs SPATTER='{"bigDrop":0.1}' GAME_OUT=/tmp/x bash scripts/blood-paint-capture.sh   # a scratch retune
```

The capture fails on any console error, page exception, WebGPU/WGSL/pipeline warning, uncaptured GPU error or
device loss. The final run (2026-12-10, at `54034f7bd` plus the script) passed with none.

## What is captured

- **Hits**, each on a fresh page, `?bloodpaint=1` and `?bloodpaint=0` (today's geometry stains, the A/B):
  slug and pellet volley from 3 m, double barrel from 1.5 m. Then 3 s of landing, stepped one frame at a time.
  Two views: `<hit>-paint<0|1>.png` (the plan's view: 1.6 m off on the diagonal, pitched down 0.85) and
  `-top.png` (straight down from 4 m over the feet). The volley also gets `-dry` / `-dry-top` after 75 s more.
- **GPU checks** on one paint page (`check-*.png`), and **growth** on a `?bloodpaintlayers=2` page
  (`grow-tiles*.png`, `volley-grow.png`). The check pages set `setSpatter({ bigDrop: 0.04 })` so every 5 cm
  test drop stamps (the thinning would drop most of them; the checks test the GPU path, not the thinning).

Things the plan's draft got wrong, fixed in the script:

- `step(120, 0.5)` is not 60 s: the game clamps a step's dt to 1/30 s, so it was 4 s. Drying now steps
  `75 x 30` frames at 1/30 (the surface clock advanced 62.9 s in the volley run, 75 s in the check run).
- `freeze(true)` after boot let the zombie walk a boot-time-dependent distance first, so the same shot hit a
  different body every run (a slug left 58 stamps on one run and 324 on another). `?frozen` pins it from frame 0;
  runs are now repeatable to the stamp.
- A shot right after `setPose` catches the view and flashlight still swinging to the new pose (the first blink
  run read that as a 57 % red dip). Every view now settles 30 frames before its shot; overhead views settle on the
  floor and are lifted only for a dt-0 frame (a stepped frame in mid-air drops the player).
- The double barrel at 1.5 m does not gib the arena zombie (it stays in `actorTrace`), so per the plan the double
  plays the `stump` blood mix recipe.
- yaw: `setPose` yaw 0 looks down -z and pi/2 down +x, so the yaw toward (dx, dz) is `atan2(dx, -dz)`.

## Numbers (final run, SPATTER bigDrop 0.16 / smallShare 0.3)

Red coverage: share of pixels that read as blood (r > 35, r > 2.2 g, r > 1.8 b) in the lower two thirds of the
diagonal view / in the whole top view. Stamps, tiles and stamp ms are at 3 s after the shot (the wounds keep
bleeding afterwards). Upload bytes are per frame over those 3 s (180 frames).

| run | red diag (paint / paint-0) | red top (paint / paint-0) | stamps | tiles | stamp ms (total / worst frame) | upload B/frame max | upload total 3 s | frames with upload | texture bytes | paint-0 stains |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| slug | 2.45 / 13.10 | 0.97 / 3.33 | 18 | 5 | 7.6 / 1.1 | 65,536 | 786,432 | 18 | 2,097,152 | 19 |
| volley | 3.03 / 13.95 | 1.34 / 5.70 | 29 | 8 | 12.8 / 1.5 | 131,072 | 1,638,400 | 27 | 2,097,152 | 40 |
| double (stump) | 3.70 / 27.65 | 1.79 / 9.38 | 46 | 20 | 18.7 / 1.9 | 229,376 | 3,112,960 | 38 | 2,097,152 | 59 |
| volley dry (+62.9 s) | 3.45 / 16.21 | 2.00 / 3.20 | 63 (total) | 9 | | | | | | |
| grow (`layers=2`, 4 tiles + volley, unthinned) | 4.25 | | 174 | 21 | 55.7 / 1.8 | 1,048,576 (a swap) | 7,045,120 | 75 | 1,048,576 (32 layers) | |

- Texel writes at 3 s: slug 12,295, volley 24,864, double 42,305. About 0.4 ms of stamping per stamp
  (timing varied up to 2x between identical runs; the counts did not).
- Mean colour of the blood pixels, top view: wet volley (151, 42, 50), dry (143, 41, 48); paint-0 wet
  (139, 38, 46), dry (128, 52, 57).
- Before the retune (bigDrop 0.045 / smallShare 1/3, same frozen shots): slug 52 stamps, volley 109,
  double 131 at 3 s; volley stamping 18-23 ms over 3 s, upload total 5.5 MB.

## GPU checks

| check | result |
| --- | --- |
| WGSL / pipeline errors (`bpShade`, `bpRoughness`, `bpNormal`, the array-texture sample with an int layer) | none: no console error or GPU warning, `gpuDiagnostics()` uncaptured 0, not lost, across the 8 boots of the run. Boots used to print five `Vertex attribute ... not found` warnings (fixed, below) |
| partial layer uploads (tile A, then tile B 20 frames later) | both show: red 3.40 % at A, 3.43 % at B. Each landing frame uploaded 32,768 B (one layer, `dirty` 1) |
| growth (`?bloodpaintlayers=2`) | 2 tiles / 2 layers, then 4 tiles / 4 layers (`grows` 1); red at the four tiles 3.47 / 3.64 / 3.61 / 3.01 %, and 3.44 / 3.65 / 3.61 / 2.98 % after a volley grew it to 32 layers (`grows` 4). No destroyed-texture errors |
| device limits | adapter `maxTextureArrayLayers` 2,048; `bloodPaint().maxTiles` 1,024 |
| repaint blink (12 drops, 0.5 s, 12 more on the same spot, 24 frames at 1/60) | no dip: red over the stain 13.55 % before, never below 14.20 % after (rises to 16.38 % as the new drops land) |
| tile seams (60 drops on a tile corner, 4 tiles) | none seen top-down, at a mid angle, at 20 degrees or at 12 degrees. Probe on the projected tile edges: x edge share 0.487 vs 0.567 / 0.422 either side, redness 124.7 vs 127.7 / 126.2; z edge 0.642 vs 0.632 / 0.569, redness 126.0 vs 125.2 / 126.7 |
| wet/dry edge (fresh drops half over a dried splash) | no ring or halo at the boundary; dry (165, 50, 60), wet (187, 57, 68); the wet side has gloss highlights |
| stamp cost per hit | slug 7.6 ms, volley 12.8 ms, double 18.7 ms over 3 s; worst single frame 1.1 / 1.5 / 1.9 ms |
| upload bytes per frame | slug at most 64 KB, volley 128 KB, double 224 KB; a growth swap uploads the whole new texture (1 MB at 32 layers) |

## Boot time (cold `drawOnce`, `BOOT_ONLY=1 BOOT_QUERY='level=arena&spawn=zombie'`, interleaved)

| | runs (ms) | median |
| --- | --- | --- |
| this branch | 444, 556, 586 | **556** |
| main (`67c89dcfa`) | 464, 527, 544 | **527** |
| this branch, `&bloodpaint=0` | 617, 618, 445 | 617 |
| this branch, `&surfaceblood=0` | 592, 542, 469 | 542 |

`drawOnce` is within the run-to-run spread (about 140 ms): paint does not show in it. The warm gate's
`surfaceBlood` phase is 118-157 ms with paint against 77-105 ms with `bloodpaint=0` (about +40 ms, the paint
material's precompile). Separately, the **synchronous boot before warm** (`bootBeforeWarmMs`) is 900-1,070 ms on
this branch against 236-345 ms on main, and it is the same with `bloodpaint=0` and `surfaceblood=0` (918-1,260 ms),
so it is not blood paint; it comes from something else on the branch and was not chased here.

## What the images show

- **Paint is visible** in every paint run and check. It sits on the floor at the feet and down the spray line.
- **Spatter vs pools.** Each hit leaves a pool under the feet built from overlapping stamps (the wounds keep
  bleeding onto one spot) and a few separate splats around it. There are no 15 cm discs. Every lone splat has the
  same 5-6 lobed rosette outline, so repeated splats read as one stamp used many times. The paint-0 twins are
  much bigger: one large pool plus big clip-art splatters (3-8x the red coverage).
- **Thick/thin.** Pool cores show wet gloss and a slight raised rim where the light catches the thickness bump.
  The edges are opaque and hard (and pixel-jagged, like the whole upscaled frame); there is no see-through thin
  rim to speak of.
- **Streaks.** Few. The stump recipe's burst pieces in `double-paint1-top.png` are teardrops pointing along their
  flight; the slug's top view has a trail of small splats from the feet toward the shooter. Volley and slug drops
  are almost all splats.
- **Dry.** After 63-75 s the paint is matte (the gloss is gone) but barely darker: about 5 % in the volley top
  crop, 12 % in the wet/dry check. It reads as flat, slightly pinkish red, not dark brown.
- **Seams.** None seen in any view. At a grazing angle the paint reads as a thin flat film over the floor's shaded
  cushion relief (the floor geometry is flat, so nothing clips).
- **Retune.** The old defaults gave a solid pool at the feet; the new ones break it into a cluster of glossy
  splats with a few separate ones (the before captures were scratch only; the numbers are in the table notes).

Best for the owner: `slug-paint1.png` / `slug-paint0.png`, `volley-paint1.png` / `volley-paint0.png`,
`volley-paint1-dry.png` / `volley-paint0-dry.png`, `double-paint1.png` / `double-paint0.png`, and
`double-paint1-top.png` for the streaks.

## Fixes and retunes in this task

- `3eac22ce7` fix(blood-paint): empty overlays carry every paint attribute. The warm gate compiled each room's
  empty overlay (a bare `BufferGeometry`) into a second, broken program (five `Vertex attribute ... not found`
  warnings a boot) under a different geometry cache key, so the first real tile forced a rebuild anyway.
- `54034f7bd` fix(blood-paint): retune spatter thinning. The game's wound drops are 0.05-0.18 m, so
  `bigDrop` 0.045 made every one stamp (slug 52, volley 109 at 3 s against the spec's 12-25 and 20-40).
  `bigDrop` 0.16 / `smallShare` 0.3 give 18 and 29. The spec's "0.045 m / 1 in 3" text is now stale (task 9).

## Open

- Dry paint is matte but hardly darker; the shader's dry factor (0.72 of the wet albedo) does not read under the
  flashlight. A colour/drying call for the owner.
- Every lone splat is the same rosette; the brush may want more variation in outline.
- The paint covers 3-8x less floor than the old stains for the same hit. Expected from the thinning, but it is a
  look change the owner should judge.
- Stamping costs about 0.4 ms per stamp on the CPU (worst frame 1.9 ms for the double). Fine at phase A counts;
  watch it if counts grow.
- The branch's synchronous boot is about 0.7 s longer than main's, independent of paint (see Boot time).

## Revision 1 (task R1, 2026-12-10): bake the old look

The plan's Task R1, implemented; the GPU capture (old stains vs baked old look) is still to be rerun.

- Every floor landing stamps the old stain: radius, width, height and the smear rule as `depositStain`;
  `blood-paint-mask.ts` ports `sbMask` and the thickness profile, rasterised once per seed bucket (16) and look into
  128 x 128 sprites that stamping samples (bilinear) in the old decal's frame. R = coverage x (0.55 + 0.45 x
  thickness); the paint shader reads back the old wet colour, roughness 0.19, the R-gradient relief plus `sbNormal`'s
  waves (keyed on world x, z) and `sbFinish`. G is only the 0.25 s fade-in clock: no drying.
- Old stains (walls, other, `?bloodpaint=0`) no longer dry; the explicit `'dry'` look keeps its dry shading.
- Floor landings queue and are stamped in `sync()` up to `stampBudgetMs` (1 ms, at least one a frame); stats
  `paint.queued`, `paint.stampMsLastFrame`. A stamp the paint refuses still becomes a stain, decided when drained.

Stamping cost (scratch tsx bench on the dev Mac, Node 22, CPU only):

| Stamp | Median | p95 | Texels scanned / written |
| --- | --- | --- | --- |
| 0.075 m wet | 0.02 ms | 0.28 ms | 1,177 / 408 |
| 0.34 m wet | 0.30 ms | 0.47 ms | 24,185 / 8,390 |
| 0.34 m smear | 0.75 ms | 1.21 ms | 50,472 / 22,687 |
| one slug, 50 stamps (radius 0.16 to 0.34, 15 smears) | 23 ms total | | |

A sprite costs about 2 ms to rasterise (8 to 13 ms for the very first, JIT included; all 32 about 60 ms). At a 1 ms
budget a slug's paint arrives over roughly 20 frames, each stamp fading in from when it is drawn.

## Revision 1 captures (2026-12-10, at `71b575f57` plus the script)

`bash scripts/blood-paint-capture.sh` passed: no console error, page exception, WebGPU/WGSL/pipeline warning,
uncaptured GPU error or device loss across its 9 boots. The script now drops the drying runs and the wet/dry check
(nothing dries), drops the `setSpatter({ bigDrop })` call (every drop stamps now), shoots the volley once more
60 s on (`volley-paint<0|1>-60s[-top].png`), adds a wall section (`wall-paint1.png`, `wall-paint1-60s.png`: 40
drops burst at the -z wall, old stains) and records the stamp queue per frame. The `*-dry*` and `check-wet-dry*`
PNGs still on disk are from the first run.

| run | red diag (paint / paint-0) | red top (paint / paint-0) | stamps at 3 s | tiles | stamp ms over 3 s | worst frame stamp ms | max queued | frames ending queued (last) | texel writes | paint-0 stains |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| slug | 12.15 / 13.10 | 3.38 / 3.36 | 52 | 8 | 41.0 | 4.8 | 2 | 11 (frame 98) | 368,193 | 19 |
| volley | 13.79 / 13.99 | 5.42 / 5.72 | 109 | 25 | 71.4 | 14.6 | 2 | 5 (frame 85) | 642,693 | 40 |
| double (stump) | 29.70 / 27.62 | 9.90 / 9.48 | 131 | 57 | 107.0 | 12.2 | 3 | 24 (frame 176) | 764,233 | 59 |
| volley +60 s | 14.99 / 16.69 | 5.52 / 6.20 | 217 (total) | 25 | | | | | | 41 |
| grow (`layers=2`, 4 tiles + volley) | 13.46 (volley diag) | | 174 | 29 | 90.9 | 19.0 | 3 | 10 (frame 150) | | |

- Coverage now matches the old stains within a few percent (it was 3-8x less before the revision).
- The queue barely holds anything: at most 2-3 stamps wait, and it empties the next frame. The wounds keep
  bleeding, so it refills now and then up to frame 85-176. The 1 ms budget does **not** bound the worst frame: one
  stamp is always drawn, and single frames cost 4.8-19 ms. Most likely that is a sprite being rasterised on first use
  (2 ms each, 8-13 ms for the first with JIT, per the bench above) inside the stamp. The CPU bench put a whole slug at
  23 ms; in the browser it is 41 ms.
- Upload per frame: max 224 KB (slug), 256 KB (volley), 416 KB (double); 5.2 / 10.1 / 12.1 MB over 3 s.
- Mean colour of the blood, top view: paint (157, 42, 51) / (140, 37, 46) / (125, 32, 40) for slug / volley / double,
  paint-0 (153, 42, 51) / (139, 37, 46) / (125, 32, 40). The same.
- GPU checks still pass: uploads (2 tiles on 2 frames, 32 KB each), blink (67.02 % before, min 67.02 % after,
  rising to 73.8 %), growth (2, then 4 tiles, then 29 tiles in 32 layers, 4 grows; red 14.5 / 13.7 / 14.5 / 15.3 %
  at the four tiles, unchanged after the volley). Seam probe: x edge share 0.54 vs 0.50 / 0.65, z edge 0.58 vs
  0.78 / 0.39, redness 126 / 120 vs 123-124 on both sides; no seam visible top-down, mid or grazing.
- The volley's 60 s advance shows a surface-clock delta of 47.9 s, not 60: the clock rebases at 63 s (the wall run,
  starting near 0, shows 60.0). 1,800 frames at 1/30 s ran either way.

### Boot time (cold `drawOnce`, same method as above, 3 runs)

285, 627, 336 ms: median **336 ms** (the first run's branch median was 556; the spread is as wide as before).

### What the images show (paint vs paint-0, same camera)

- **Lone splats** (volley and double): the same splats in the same places, same size, same fingers and the satellite
  ring around each. This is the old look. The fingertips are a little blunter and softer in the paint (the 128 px
  sprite, bilinear) and the smallest satellites are fewer.
- **Pools under the feet** are the big difference. The paint pool is lit by a regular wave pattern: rows of
  wavy highlight streaks, the same orientation across the whole pool and across every splat, that read as a
  corrugated or tiled texture (worst top-down: `volley-paint1-top.png`, `slug-paint1-top.png`,
  `check-seams-top.png`). The old pool has a few broad soft highlights, one per overlapping stain dome, and visible
  layered stain edges. In the old stains `sbNormal`'s waves run in each stain's own (random) frame, so they break
  up; keyed on world x, z they line up. From the play view (`*-paint1.png`) this shows as a busy scaly sheen on the
  pool where the old one has a smooth wet gloss.
- **Pool outline**: the paint pool is rounder and more even, fringed with fine specks. The old pool is more ragged,
  with sharp lobes and larger round satellite drops and teardrops near its rim (`slug-paint0.png`,
  `double-paint0.png`). That looks like the max-merge of many stamps in one texture: overlapping stains no longer
  show their own edges.
- **Colour and gloss**: the same red; both are glossy.
- **Relief**: the paint's thickness relief is about as strong as the old domes, but because it comes from the
  merged R gradient plus world-aligned waves, it reads as texture, not as separate puddles.
- **Seams**: none seen.
- **60 s later** (`volley-paint1-60s*.png`): same shape, same gloss, nothing dried. The red grew a little (14.99 vs
  13.79 %) because the wounds kept bleeding (217 stamps against 109 at 3 s). The floor around it is lit differently,
  because the room's light clock ran on.
- **Wall** (`wall-paint1.png` against `-60s`): identical (blood pixels differ by 0.03 on average, none by more than
  8). Glossy, no striation.

### Open (revision 1)

- The world-aligned waves make pools and splats look tiled. Keying them on a per-stamp frame (as the old stains
  did) would need a per-texel rotation or seed, or dropping the waves from the paint.
- The merged pool loses the old layered-stain edges and the large round satellites near the rim.
- Stamp frames are 4.8-19 ms worst case despite the 1 ms budget (one stamp always runs, and sprite rasterisation
  sits inside it). Pre-rasterising the 32 sprites at boot (about 60 ms) or counting the raster against the budget
  would fix the hitch.
- The wall stain from 40 stacked drops at one spot is a dense, busy blob (old-stain behaviour, unchanged).

### Fixes after the revision 1 review and capture

- Coverage is the mask recovered, `clamp(R / 0.55)`, so the smear's 0.35 halo and the fingers' 0.9 stay translucent.
- `sbNormal`'s waves are gone from the paint (keyed on world x, z they tiled as one aligned ripple); the R-gradient
  relief is a little stronger (0.35, was 0.3) in their place.
- `precompile()` calls `warmPaint()`: all 32 sprites and 48 scratch stamps, ~100 to 150 ms. Bench, paint store
  allocated first as in the game: without it the first stamp took ~15 ms and the next few 5 to 6 ms; with it no stamp
  of the first slug went over 2 ms. Steady state ~0.3 ms a stamp, p99 ~0.9 ms.
- The queue: past the 1 ms budget, more than 48 waiting drains on, all of it if it can, to 4 ms. Paint turned off
  mid-queue sends the queue to stains; a queued landing keeps the panel look it landed under.
- The volley run's "60 s read as 47.9 s" is not a clock bug: `surfaceBloodStats().clock` advances by the world `dt`,
  which the adrenaline rush a hit sets off scales to 0.55 for 30 s after the last hit (then a 1.8 s ramp back). The
  capture's 1,800 frames were ~27 s of rush plus ~33 s of normal time. Boot with `adrenaline=0` (or step more frames)
  for 60 s of blood time.

### Captures after the fixes (2026-12-11, at `bafd7be6c` plus the script)

The script now boots the volley (paint and paint-0) with `adrenaline=0` and fails unless its 60 s advance moves the
surface clock 60 s. Without the rush the whole volley lands inside the 3 s, so its numbers are not comparable with
the table above. The first run's `*-dry*` and `check-wet-dry*` PNGs are deleted. The run passed with no console
error, page exception, WebGPU/WGSL/pipeline warning, uncaptured GPU error or device loss across its 9 boots.

| run | red diag (paint / paint-0) | red top (paint / paint-0) | stamps at 3 s | tiles | stamp ms over 3 s | worst frame stamp ms | max queued | frames ending queued (last) | texel writes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| slug | 11.62 / 13.13 | 3.17 / 3.36 | 52 | 8 | 10.1 | 0.4 | 1 | 8 (frame 86) | 368,193 |
| volley (`adrenaline=0`) | 14.00 / 16.56 | 4.68 / 6.19 | 217 | 25 | 35.5 | 0.9 | 0 | 0 | 1,237,801 |
| double (stump) | 27.49 / 27.60 | 8.94 / 9.48 | 131 | 57 | 20.6 | 0.7 | 2 | 14 (frame 92) | 764,225 |
| volley +60 s (clock +60.0 s) | 14.01 / 16.57 | 4.69 / 6.19 | 217 (total) | 25 | | | | | |
| grow (`layers=2`) | 12.71 (volley diag) | | 174 | 29 | 22.3 | 1.0 | 0 | 0 | |

- **The hitch is gone.** The worst stamp frame is 0.4 to 1.0 ms, against 4.8 to 19 ms before the warm-up. Stamping
  per hit is 4x cheaper (slug 41 to 10 ms, double 107 to 21 ms over 3 s).
- Coverage is a little under the old stains now: 0.89x (slug) to 1.0x (double) on the diagonal, 0.76x (volley top).
  That is the translucent halo and finger tips falling under the red threshold.
- 60 s later, with no rush, nothing moves: blood pixels differ by 0.6 on average (paint and paint-0 alike). The
  lighting shift in the first revision 1 run's 60 s shot was the rush, not the paint.
- Wall: fresh and 60 s later identical (0.02 mean difference), glossy, no striation.
- GPU checks pass: uploads (32 KB a tile), blink (63.58 % before, min 63.57 %), growth (2, 4, then 29 tiles, 4
  grows), seams (x edge share 0.42 vs 0.46 / 0.38, z 0.40 vs 0.41 / 0.39, redness within 1 of both sides).

Boot, cold `drawOnce` x 3: 274, 268, 277 ms, median **274 ms** (336 before the fix; the spread before was 285 to
627). The warm gate's `surfaceBlood` phase is 138 to 139 ms against 78 / 86 / 139 before: about +50 ms for
`warmPaint()`. It does not show in `drawOnce`.

What the images show:

- **The tiled ripple is gone.** No wave streaks on any pool or splat, top-down or from the play view
  (`volley-paint1-top.png`, `check-seams-top.png`).
- **Pools read smoother and rounder than the old ones, more than before.** With the waves gone each paint pool is
  one even sheet with a single soft highlight, almost flat and plasticky. The old pool is a patchwork of overlapping
  stains, each with its own edge, rim and highlight, with thin translucent places where the floor shows through
  (`volley-paint0.png`, `double-paint0-top.png`). The old one also has larger round satellites and teardrops at the
  rim; the paint's fringe is fine specks.
- **Smear halos:** only faintly like the old ones. A lighter, see-through band shows at the edge of the double's
  pool, but the paint has nothing like the old translucent lobes and streaks inside the pool, because overlapping
  stamps merge (max) into one opaque coverage.
- **Lone splats:** same places, sizes, fingers and satellites as the old ones. They are now flat, evenly coloured
  shapes; the old ones have a gentle per-stain mottled highlight. Fingertips a little softer.
- **Colour:** the same; mean blood colour top-down (158, 43, 53) / (144, 36, 46) / (124, 32, 39) paint against
  (153, 42, 51) / (143, 37, 47) / (125, 32, 40) paint-0.

Open: the pool and splat relief now has too little detail (the R gradient alone is nearly flat inside a merged
pool); the merged pool loses the old per-stain layering and translucency.

### Final review fixes (2026-12-11)

- Paint bakes only near-flat floor (`PAINT_MIN_NY` 0.995, about 5.7 degrees) on static receivers. Sloped "floor"
  (Night Train's coal heap, props) and receivers that move or hide (`userData.barrel`, `userData.door`,
  `userData.dynamic`; the merged barrel batches are now tagged dynamic) keep the old stains.
- The store starts at 256 layers (8 MB), so reaching 1,024 grows at most twice; each growth is still a whole-texture
  upload. A GPU-side copy of the old layers (`copyTextureToTexture`) is left for phase B.
- `scripts/blood-paint-night-train.sh` boots Night Train with paint and checks it bakes. First run: no errors,
  `phases.surfaceBlood` 2,318 ms (precompile: material pipelines and the brush warm-up), 8 bursts at the spawn,
  93 stamps on 32 tiles, 393 overlay vertices, 12.8 ms stamping in all.

### Boot cost on Night Train (2026-12-11)

Measured with temporary marks (8 rooms): `phases.surfaceBlood` was the stains' 8 per-room programs (165 to 250 ms)
plus the paint's own 8 per-room programs (125 to 240 ms, 9 to 60 ms each by the room's lights) plus `warmPaint`
(75 to 150 ms). One combined `compileAsync` saved nothing; `drawOnce` showed no paint share above noise. Fix: paint
draws with its room's stain material (`webgpu/blood-surface-material.ts`, the look picked per vertex by
`stainData.w`), so paint adds no programs, and the brush warms a step a frame in `sync()` from the first frame
(32 sprites, then 6 steps of 8 scratch stamps) instead of in precompile. After, interleaved: paint on 186, 198, 177 ms
vs off 189, 167, 170, 168 ms `surfaceBlood` (one cold-shader-cache first boot at 1,715 ms; later pairs under machine
load 414/163 and 360/326); `drawOnce` 1,905, 1,867, 1,882 vs 1,896, 1,902, 1,874, 1,845 ms. The arena slug looks the
same (red share 11.607 vs 11.616, blood RGB [158, 43, 53] both).

## Owner's verdict

2026-12-10, on the first captures: the old stains look better; keep everything glossy (revision 1). 2026-12-11, on
the captures after the fixes: **look accepted**, flat merged pools included (the open note above about lost layering
and relief is not to be worked on). Phase A is closed; phase B (tile fading, reuse and the budget across a level) is
next.

## Review fixes after the boot-cost change (2026-12-11)

- The brush warm-up runs only while surface blood is on (`paint.sync(view.enabled)`); before, `?surfaceblood=0`
  still paid the 75 to 150 ms over the first frames.
- Warm-up steps are time-boxed at 1.5 ms (at least one sprite row or one stamp), not 8 stamps a step. Sprites are
  built a row at a time (`maskSpriteJob`); `warmMaskBank` is gone (`warmPaint` runs the whole warm-up for tests).
  `bloodPaint().warmed` and `.warmStepMs` (longest step) are in the stats.
- The five paint samples sit in an `If` on `stainData.w`, so stain pixels skip them (explicit-level samples, no
  derivatives there). Precompile warms each room's material once per receiveShadow value in use.

Night Train, headless, frames 0 to 80 after warm-ready, hand-stepped (`step(1)` timed on the CPU, a rAF between),
median of 3 interleaved boots each, paint on vs `?bloodpaint=0` (ms). The warm-up finished at frames 51 to 64:

| frames | paint on | paint off | on - off, mean | on - off, worst |
| --- | --- | --- | --- | --- |
| 0 | 35.2 | 31.8 | +3.40 | +3.40 |
| 1-4 | 46.4 | 44.6 | +1.77 | +3.50 |
| 5-9 | 18.0 | 15.9 | +2.12 | +3.80 |
| 10-19 | 17.9 | 16.0 | +1.89 | +4.20 |
| 20-29 | 15.9 | 14.3 | +1.58 | +2.80 |
| 30-39 | 15.3 | 13.2 | +2.03 | +3.20 |
| 40-49 | 15.1 | 12.5 | +2.58 | +4.80 |
| 50-64 | 13.6 | 11.7 | +1.91 | +4.80 |
| 65-80 | 12.3 | 11.7 | +0.67 | +1.40 |

The per-frame difference is noisy on this loaded machine (an earlier 3-pair set, with 4-row sprite bands, gave a
warm-up mean of -0.24 ms). The direct number is the longest warm-up step, timed inside `sync()`: 1.6 ms in most
boots, with one outlier per boot of 2.0 to 3.3 ms (6 boots), likely GC or preemption. Before, a step of 8 cold
stamps cost 4.5 to 5.5 ms per stamp. Night Train gate: errors 0, 93 stamps, 32 tiles, 393 overlay vertices,
surfaceBlood warm 156.5 ms.
