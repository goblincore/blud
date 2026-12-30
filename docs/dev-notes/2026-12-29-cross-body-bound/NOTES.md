# Skipping bodies that cannot win: the bound across bodies (2026-12-29)

On by default. `?crossbound=0` is the walk without it, byte for byte the old shader text.
Code: `march/cross-bound.wgsl.ts` (rule and argument), `march/lean-walk.wgsl.ts` (where it is spliced),
`zombie-gpu/body-view.ts` `setWounds` (the margin), `crowd-records.ts` `REC_NMAP_ORIGIN.w` (where it travels).

## The idea

At every step a crowd pixel folded every body in its tile, 5.7 on average, and kept the nearest. Bodies are visited
nearest first, so the nearest answer so far bounds the rest: a body further away than that cannot change the picture.
A wounded body can stand proud of its fold (rims, cut lips, the splash crown, the saw's walls), so it is skipped only
past a margin computed from its own wounds when they are uploaded.

The first version used one 5 cm margin for every wounded body. It was as fast and it was wrong: a crown is up to 12 cm
tall, so crowns and saw walls lost their tips wherever another body stood behind them. The owner saw it in play
("quite smaller").

## Cost (M3, frozen 22-body crowd, six bodies wearing 20 pellet holes, 3 crowns and a saw cut each)

Paired rounds, camera panning, GPU alone. Negative is faster.

| Scene | March | GPU | Whole frame | Rounds faster |
| --- | --- | --- | --- | --- |
| Crowd, Hybrid (final code) | -2.7 ms | -2.9 ms | -3.2 ms (28.6 to 25.2) | 10 of 10 |
| Crowd, Original (one blend width of slack) | -3.5 ms | -3.9 ms | -4.0 ms (32.0 to 27.6) | 8 of 8 |
| One body close up, Hybrid (same) | -0.5 ms | -1.0 ms | -1.0 ms | 5 to 7 of 8, noise |

About half is the march and half the shading, whose normal taps and light probes walk the same map.

## Same picture

`scripts/native-spike/cross-bound.mjs` compares every ray's hit, depth and step count in one page: 89,664 rays,
18 crowns and 6 saw cuts, walls at peak height and settled. No hit lost or gained, no depth and no step count changed.
Primitive folds a step went from 23.2 to 10.3, bodies folded from 5.7 to 2.4 (Hybrid). The final picture differs by
more than 2 levels in 255 on 40 pixels of a million; two loads of the same build differ so on 47.

Also exact: zombies stopped at three moments of moving, and a crowd of ten teratomas (craters x2.2). The teratomas are why
a group is folded up to TWO blend widths past the bound: at one, 15 of 61,290 hits moved, 2 of them over 1 mm.

A brute-force CPU port of the rims, lips and walls (5 million samples) found no wound that beats its margin.

Not covered: `?crown=all`, Cerebrax (craters x2.4), a saw while it is cutting.

## Tried on top, and dropped

| Idea | Result |
| --- | --- |
| Drop the tile's groups a ray passes by, before the walk (`tileCfg.x = 2`, already in the shader for single bodies) | -1.1 ms with pellet wounds, -0.3 with crowns. Not exact: 35 hits of 78,443 moved over 1 cm. Needs a wall allowance per body. |
| Remember how far each losing body's nearest group is, skip its tests until then | Exact, a third fewer tests, 0.8 ms SLOWER (3 of 12): private memory costs more than the reads it saves. |
| Reject a group with one texture read instead of two (distortion packed in the tile reference) | 0.4 ms SLOWER, 0 of 12. |
| Cap the AO and scatter probes at the distance they saturate at | 0.09 ms. The bound had already taken it. |
| `?ngfast=1` | Nothing. |
| `?woundgrid=0.5` | March -0.2, whole frame no better. |
| `?tstart=0` (no temporal start) | -0.3 ms in the crowd in both modes, nothing or slightly worse close up. Left on. |

Texture reads are cheap in this kernel and extra branches or private arrays are not. What pays is skipping whole folds.

**Do not grow the binned group spheres** to make room for walls: tile lists then pass `TILE_MAX_ENTRIES` (64) and drop
flesh (671 hits lost in this scene).

**`sdf:shell-hull` is not an 8 ms pass.** Ordering passes by end time charges it with about 3.5 ms in which the GPU waits
for the CPU to submit the frame. Raw timestamps show under 3 ms, overlapping `sdf:polys`.
