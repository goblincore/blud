# E1M1 frame profile · December 18, 2026

**Prioritize the first-use shader builds around doors and arriving enemies.** They line up with early hitches in the live recording and repeat in two independent replays. For sustained combat, the character march still offers the biggest measured opportunity. Keep level lighting intact while addressing the hitches.

## What the recording can tell us

The new E1M1 conversion recording started at tick zero on main fba9d6e07 with seed 7. Across 5,972 recorded simulation intervals the median was 33.3 ms, p95 was 33.4 ms and p99 was 35.0 ms. Only 35 intervals exceeded 40 ms. Nineteen reached the 50 ms clamp, eight of them in the first fourteen ticks. The loop caps the recorded step at 1/20 s in game-main.ts. A 50 ms entry can represent a longer stall. These timings cannot establish the displayed frame rate or identify outside system load.

The first simulation hash mismatch was at tick 189, the first recorded shotgun click. The cause of the mismatch remains open. On replay the player died at tick 1784. Movement inputs continued in the log while the replay camera stopped traveling. The full replay missed 32 recorded events. The timed comparison below covers **ticks 0–1785** only. Baseline and instrumented playback agreed on all 1,786 player poses and hashes. The instrumented run missed two events over this segment. Only the first 189 ticks match the live hashes. Later results describe repeatable game workloads on this build. They cannot explain every hitch in the recorded run.

## Repeatable stalls

The recorded interval is the time since the previous update. Use nearby ticks for alignment. CPU node builds time synchronous Three.js shader construction, which can also delay GPU submissions. The table reports wall times for a baseline and an instrumented repeat. The latter measures CPU builds directly.

| Tick | Nearby live intervals | Baseline | Repeat | CPU shader construction on repeat |
| ---: | --- | ---: | ---: | --- |
| 89 | 90–92 exceeded 40 ms | 50.7 ms | 46.8 ms | 32.1 ms across four builds, including three zone 9 surfaces |
| 142 | 143 reached the clamp | 85.4 ms | 87.5 ms | 64.7 ms across 16 builds, including doors 83 and 85, and sector surfaces in zones 10 and 11 |
| 160 | 161–162 exceeded 40 ms | 93.5 ms | 91.3 ms | 26.0 ms across six builds, including door 69, kit eyes and meat warmup |
| 568 | Replay example | 101.2 ms | 102.9 ms | 10.9 ms for a detached forearm. The broader burn, equipment and view update took 50.0 ms |
| 1731 | 1731 reached the clamp | 77.8 ms | 69.9 ms | No builds. The same broad update took 30.8 ms |

The first three rows precede any simulation divergence. Shader construction explains a substantial part of the hitches, with time still unattributed at tick 160. The broad CPU region in the last two examples includes several systems. Add timers inside it before assigning the cost to a specific subsystem.

## Regular frames and sustained combat

Apple M3, headless Chrome WebGPU, Hybrid with Wounded Lean and optimized split compute, 400 × 300 march and T16 at 800 × 600, Original flesh, camera reprojection off. The baseline's synchronized wall median was 21.5 ms and p95 was 32.2 ms. Each step waits for GPU completion. This changes overlap compared with playing in a browser.

The two columns show arithmetic means in ms. The first includes 1,784 steps below 100 ms. The other takes the slowest 179 of those by wall time. The excluded outliers were ticks 0 and 568. Per-pass GPU times use the previous completion as a boundary, excluding intervals with no outstanding measured pass. Overlapping passes make the allocation approximate. Uncovered time may include CPU submission delays or unmeasured work. CPU and GPU overlap.

| Work | Regular | Slowest 10% |
| --- | ---: | ---: |
| SDF character passes | 4.82 | 8.44 |
| ↳ geometry march and shading | 3.09 | 6.10 |
| ↳ neural upscale | 1.12 | 1.43 |
| ↳ binning, accumulation and composite | 0.61 | 0.92 |
| Polygon scene, shadows, hulls and probe gather | 4.63 | 7.02 |
| Effects including flying pieces | 1.71 | 2.55 |
| Post-processing | 1.29 | 1.44 |
| Covered GPU time | 12.44 | 19.46 |
| Uncovered intervals | 3.48 | 6.87 |
| Total GPU span | 15.92 | 26.32 |
| CPU tick | 4.04 | 5.94 |
| CPU draw submission | 7.04 | 10.48 |
| Synchronized wall | 21.83 | 34.35 |

The slowest tenth averaged 5.9 visible actors against 3.0 overall. Character passes contributed 3.62 ms of the 7.02 ms increase in covered GPU time. The slowest sustained stretch included ticks 1440–1739. The polygon group includes level surfaces, equipment, mesh character parts, weapons, shadows and hull work. The CPU repeat put polygon submission at 2.62 → 4.90 ms and body simulation at 1.75 → 2.42 ms. Blood simulation and sync grew from 0.86 to 0.99 ms. The CPU measurements include nested regions.

## Isolating the level and lighting

At 26 selected poses spanning slow frames, effects and lighter views, the harness warmed each control twice and rotated the order for twelve measured rounds. It checked simulation state before and after each pose. The table shows the median per-pose paired reduction in covered GPU milliseconds. Controls share work and change visibility. Do not add their differences or use them as guaranteed savings.

| Fixed-pose diagnostic | Median saving | Poses faster |
| --- | ---: | ---: |
| Keep prior hit textures and skip SDF geometry and shade dispatches | 3.55 ms | 25/26 |
| Hide the sector floor, wall and ceiling batches with shadow maps fixed | 0.69 ms | 21/26 |
| Disable direct light evaluation on those batches, retaining the sector emissive material | 0.69 ms | 22/26 |
| Simplify the remaining sector material to flat color | 0.19 ms | 18/26 |
| Hide flat-colored batches | −0.08 ms | 10/26 |
| Reuse both shadow maps with the full scene intact | 0.20 ms | 17/26 |
| Render the moving pieces sharp on poses using their blur layer | 0.78 ms | 8/10 |

The direct-light variant can remove dependent material calculations. It retains baked glow and sector emission. Hiding level geometry can expose additional work behind walls. The flat geometry difference was too noisy to establish a benefit. The largest direct-light reduction was 2.20 ms at tick 610. Reusing the shadow maps saved about 0.4 ms in CPU draw submission. The motion-blur comparison peaked at 3.44 ms at tick 970. Rendering sharp still draws the pieces. The bypass of both SDF kernels measures a ceiling at a stationary pose and would leave stale hits in motion.

## Next tests

1. Trace why the existing prewarm queue hasn't prepared the zone 10/11 and connecting door variants by ticks 89–160. Try preparing the first portal's visible materials during loading and scheduling kit and detached-piece variants within a CPU budget. Compare cold route runs, startup time and shader counts.
2. Split the character equipment and view update timings around detachment. Check the first severed limb and later combat spikes independently.
3. Reconcile first-shot replay drift before treating late-route timings as a faithful replay. Keep the earlier Rooms run and 417-wound crowd as separate controls.

## Supplemental runs

The older November 30 recording produced 26 missed events and diverged at tick 106. Two long waits there coincided with recorded corpse bakes. Playback explicitly waits for the worker at those points. Live play does not.

A separate diagnostic restored player health to 100 whenever it dropped below 55 from tick 1785 onward in the December recording. This let movement resume. Ticks 1800–3299 averaged 5.15 visible actors, 7.63 ms of dedicated character work and 24.49 ms synchronized wall time. Ticks 3500–5971 averaged 0.44 visible actors, 2.21 ms and 14.82 ms respectively. This altered run missed 44 events. Its route is a stress test only and is excluded from all tables.

## Reproduction

Use Node 22, Chrome with WebGPU timestamps, Python 3 and the local level assets. The recording and frame images stay local. Run both passes sequentially, with other GPU workloads idle. Use a fresh output directory for each run. For a different recording, select new zero-based poses and include the last tick to compare. Without POSES the runner replays the entire file. With POSES it stops after the final requested tick.

```bash
export LAB_TMP="$(mktemp -d)" LAB_VITE_PORT=5689 LAB_CDP_PORT=9689
demo="docs/dev-notes/demos/2026-12-18T11-23-19-756Z-room5.dem.json"
bash scripts/native-spike/servers.sh node scripts/native-spike/e1m1-profile.mjs "$LAB_TMP/base" "$demo"
POSES=89,142,160,223,265,357,450,518,568,610,767,822,868,893,970,1160,1211,1349,1428,1474,1519,1565,1637,1696,1731,1785 \
  bash scripts/native-spike/servers.sh node scripts/native-spike/e1m1-profile.mjs "$LAB_TMP/probes" "$demo"
python3 scripts/native-spike/e1m1-report.py "$LAB_TMP/base" "$LAB_TMP/probes" "$demo" > "$LAB_TMP/results.json"
```

[Recorded measurements](results.json) include the baseline statistics for the matching prefix, repeat-pass CPU counters, fixed-pose reductions and the recorded interval distribution for the full route. The timing probe uses Chrome DevTools to access the local Vite scene in a disposable browser. The game itself is unchanged.
