# Optimized character march

The forward FPS starts with Hybrid sampling, Wounded Lean and the optimized compute march. The player compared both march modes in the same running game with Hybrid, Wounded Lean, FleshNet Lite and 30 → 60 camera reprojection. They reported smoother motion and could not distinguish the two looks. This was a subjective comparison of the march settings. It did not compare Hybrid with full sampling.

## What changed

- Geometry walks the deformable field up to the accepted hit. A second compute pass shades the hit. Two float textures carry the ray data, packed identifiers and a mask of surviving tile entries. Shading restores those entries in their original order for blends, normals, ambient occlusion and scatter.
- Closed mesh skeletons can skip branches for SDF bones and organs. Their analytic normals use the hit actor’s tile entries without a second inventory of excluded groups. The shader retains the original distance limit and both 6 cm lighting probes. Earlier experiments with a tighter distance bound and shorter probes made small but repeatable changes to highlights.
- Eligibility is checked once per character-type draw. Unsupported records such as open splits, melt or SDF bones use the general pair of shaders. Disabling Wounded Lean also selects the general pair. The Original march uses the previous single compute pass.
- The [hull, splash and blood changes](../2026-12-17-animated-crowd-cpu/NOTES.md) and [deferred pose uploads](../2026-12-17-offscreen-poses/NOTES.md) reduce CPU work in both modes. These include reusing unchanged blood batches, skipping hidden splash geometry and updating the atlas for visible actors. Their earlier measurements use different controls and should be read separately.

## Original versus Optimized

Headless Chrome WebGPU on an Apple M3, 400 × 300 march with T16 upscale to 800 × 600. The two arms used Hybrid sampling, Wounded Lean, the original material and no reprojection. These are warmed fixed-comparison pages. Each scene contributed 480 paired frames from two orders. The table shows independent medians and paired median savings, in ms. The latter can differ from subtracting the displayed medians. Positive values favor Optimized.

| Scene | Metric | Original | Optimized | Paired saving | Faster blocks |
| --- | --- | ---: | ---: | ---: | ---: |
| Animated crowd | Character march | 20.699 | 14.173 | 6.488 | 32/32 |
| Animated crowd | Total GPU | 31.159 | 24.656 | 6.485 | 32/32 |
| Animated crowd | Synchronized wall | 41.000 | 34.200 | 6.700 | 32/32 |
| Room 1 | Character march | 7.491 | 6.622 | 1.094 | 31/40 |
| Room 1 | Total GPU | 19.244 | 18.873 | 0.359 | 22/40 |
| Room 1 | Synchronized wall | 25.950 | 25.800 | 0.400 | 22/40 |

- **Crowd** — Seed 12345, 22 spawned characters and six upright foreground actors swinging with 417 wounds. The optimized march won all 32 blocks of 15 frames. March p95 dropped from 30.56 to 19.96 ms. Paired total GPU savings were 6.49 and 6.48 ms by order.
- **Room 1** — The 3,033-frame recording replayed from boot through tick 1040. Five 48-frame windows ended at 118, 207, 347, 445 and 819, in 12-frame blocks. March p95 fell from 12.36 to 11.32 ms. Paired total GPU savings were 0.34 and 0.42 ms by order. Whole-frame benefits were modest, and synchronized wall times do not measure displayed FPS.
- Both orders alternated the leading page each block. The second reversed boot and scene order. The optimized arm used 1,920 mesh geometry/shading pairs in the crowd and 1,374 in the replay with no fallback dispatches in measured frames. [Detailed results](results.json) include per-order timings and image statistics.

### Fidelity and limitations

All paired traces and poses matched. Replay event misses were zero. Both versions diverged from the original recording at tick 34. In each order 96 of 9.6 million sampled Room 1 pixels exceeded 1/255 absolute error in a linear RGB channel in the upscaled character buffer. Fourteen exceeded 0.1 and six crossed the depth threshold at 1. The largest channel error was 0.959 at tick 335. The earlier exact match for the shortened normal scan used the already-split renderer as a reference. This comparison includes the entire split pipeline.

The animated crowd varies between runs. Across 16 captures per order, mean absolute RGB error was 0.000579 and 0.000095. Repeating the original gave 0.000630. Bright outliers occurred in both comparisons. Four diagnostic poses agreed to within one recognized wounded pixel per pose. The results support visual similarity on these scenes, with no guarantee of identical output on other GPUs.

The live WebGPU check exercised both menu choices with the default settings on the wounded crowd. Turning Wounded Lean off and on selected the general pair and then the mesh pair. Further checks on other GPUs and mixed crowds with open splits or melt would extend coverage.

## How to compare

In the forward game, open **Esc → Graphics → Character march**. Original and Optimized keep sampling, material, Wounded Lean, simulation and motion settings fixed. The selection survives a level change. Let the crowd warm up first. A cold switch can pause for shader compilation.

- `/sdf-game.html` starts with the optimized character march, Hybrid sampling and Wounded Lean. The flesh material stays Original and camera reprojection starts off.
- `?singlepass=1` starts with the original compute path and leaves the live switch available. Use `?sampling=original&singlepass=1` to also restore full sampling and its earlier Wounded Lean default. The CPU changes are active in either case.
- `?splitmarch=0` excludes the split kernels at boot. Fixed lab, replay, deferred, unsupported and diagnostic configurations retain their own paths. The benchmark explicitly selects the split program for the fixed comparison.

### Reproduce the timings

Use Chrome with WebGPU timestamps, Node 22, the local development assets and the recorded test-room demo. The demo and image buffers stay outside Git. Leave other GPU workloads idle and run each order separately.

```bash
export DEMO="$HOME/Projects/blud/docs/dev-notes/demos/2026-12-16T14-21-31-290Z-room1.dem.json"
export LAB_TMP="$(mktemp -d)" LAB_VITE_PORT=5687 LAB_CDP_PORT=9687 COMPARE_SPLIT=scan CAPTURE=1
REVERSE_BOOT=0 bash scripts/native-spike/servers.sh bash -ec '
  node scripts/native-spike/animated-cpu.mjs "$LAB_TMP/scan1"
  node scripts/native-spike/animated-cpu.mjs "$LAB_TMP/scan1" "$DEMO"
'
REVERSE_BOOT=1 bash scripts/native-spike/servers.sh bash -ec '
  node scripts/native-spike/animated-cpu.mjs "$LAB_TMP/scan2" "$DEMO"
  node scripts/native-spike/animated-cpu.mjs "$LAB_TMP/scan2"
'
```

Compare matching rows in each run's `reference` and `candidate` JSON files. For each metric subtract the candidate time from the reference time per frame, pool both orders and take the median. The harness asserts matching camera poses, replay traces and frame IDs, then checks GPU timestamps for the expected passes.
