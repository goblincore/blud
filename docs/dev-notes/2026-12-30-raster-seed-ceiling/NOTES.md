# A hidden mesh to start the march: tried and dropped (2026-12-30)

**Result.** Built and measured: 1.4 ms of GPU time in a crowd of 22, nothing close up. Under the 2 ms bar set beforehand, so
the owner dropped it. Every round is in [measurements.txt](measurements.txt). The code is not in the repository; switches and file names below are those of the experiment.

## The ceiling

**Idea.** Rasterise an invisible skinned mesh of each body so every pixel knows its body and rough depth, take the last
SDF steps from there, and leave today's shading alone. This part measured the ceiling before any mesh existed. A frozen
frame's true hits are saved per pixel and fed back as the start (`?rasterseed=1`, `march/raster-seed.ts`).

M3, 22 zombies (6 badly wounded), Hybrid, still camera, 10 interleaved rounds, paired against the shipped march.
Frame 25.1 ms, geometry stage 7.2 ms. All 10 rounds faster for every row.

| Version | Geometry | Frame |
|---|---|---|
| No field work (floor) | see below | -7.4 ms |
| Right body only, from the exact hit | -5.2 | -5.2 |
| Right body only, from 5 cm before | -4.5 | -4.4 |
| Right body only, from 12 cm before | -4.4 | -4.4 |
| Every body, from 2 cm before | -3.0 | -3.5 |
| 12 cm, and rays that miss pay full price | -2.0 | -2.3 |
| Shipped march, rays that miss are free | -1.0 | -1.1 |
| Shipped march, no temporal start | -0.5 | -0.4 |

Off against off again: 0.05 ms. Floor's geometry column is mostly idle time charged to the next pass; use its frame time.

**Close-up (one wounded zombie, 8 rounds, baseline beside each block): no measurable frame gain.** Geometry -1.8 (12 cm,
free misses) to 0.0 (full-price misses) of 4.2 ms; frame -0.5 (4/8 rounds) and +0.3. Repeats of the baseline differ by up to 0.2 ms.

**Reading.** In a crowd the gain is 2.3 to 4.4 ms before the mesh's own draw cost, which is not measured. How closely the
mesh fits barely matters (5 and 12 cm are the same). What matters is folding one body per ray and rejecting misses.
Not modelled: the wrong body in front where padded bodies overlap, moving bodies, and the credit if the mesh replaces
the shell hull pass.

**Picture.** Same look. A third of pixels shift by over 0.02 in colour, because the walk accepts within a footprint and
lands at another point inside it. 166 of 92,131 pixels are lost at 12 cm (604 at 5 cm): black dots on far grazing
shoulders. Cause not found; a build would have to fix it.

**Trap.** Kernels that also read the hull needed over 16 sampled textures (WebGPU's default limit; the march is close to it), so their pipelines failed silently and stale planes
looked like a result. The script now exits on any GPU error.

## The rough mesh itself (same day)

`__rasterSeed.mode = 'mesh'` (`march/raster-mesh.ts`). The shipped outer shell hull is the mesh: it contains every body and
is drawn every frame. Its entry pass now also writes whose hull is first, and a second pass finds where any other body's
hull begins. The walk folds the front body alone up to there, then every body, so a wrong first body can't win.
A frame with the camera inside a hull takes the shipped march.

| Against shipped | Geometry | GPU | Frame |
|---|---|---|---|
| Crowd: mesh | -1.6 ms (12/12) | -1.4 (12/12) | -1.5 (12/12) |
| Crowd: mesh, temporal start uniform also off | -1.7 (12/12) | -1.4 (12/12) | -2.0 (12/12) |
| Crowd: no mesh, temporal start off | -0.7 (12/12) | -0.3 (10/12) | -0.4 (9/12) |
| Crowd: off again (noise) | 0.0 | +0.4 | +0.4 |
| Close-up: mesh | +0.1 (5/10) | +1.3 (2/10) | +0.9 (2/10) |
| Close-up: off again (noise) | +0.2 | +0.9 | +1.0 |

The two mesh rows run the same shader work, so their frame times (-1.5, -2.0) show the spread. About 0.3 ms of the GPU gain needs no mesh.

**Picture.** As close to shipped as shipped is to itself without the temporal start, still and at three moments of movement.
Lost pixels: 55 of 92,139 still, up to 402 of 81,881 moving and wounded (0.5%). Where classified (unwounded moving,
wounded still) 330 of 344 lie on outer outlines. The wounded moving ones were not classified; crowns standing past the hull may add some.

**Why less than the ceiling (-4.4).** Rays that enter a hull and miss still walk; the ceiling skipped them for free, and pricing them in
already cut it to -2.0 of geometry. The rest is presumably rays that reach a second body's hull and fold everything.

**Verdict.** Under the 2 ms bar set beforehand and nothing close up: not worth shipping.

## Why not a visible mesh

Earlier attempts to draw bodies as meshes failed on look: webbed armpits and groin, a faceted outline and craters that needed about
22,000 vertices (August 2026); right pose but flat material and no face (November, [#103](https://github.com/goblincore/blud/pull/103)).
Splash crowns and saw walls also move, so they can't be baked once.
