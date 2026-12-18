# E1M1 shader prewarming · December 18, 2026

**The biggest benefit is fewer severe hitches when the first doors open.** In the first 360 ticks, frames over 50 ms fell from a median 8 to 2 per run. The count over 33.33 ms fell more modestly, from 17.5 to 15. The first tick still cost about 210 ms.

## Same-demo comparison

Four runs per build, comparing fba9d6e07 to the bounded prewarm patch. Times below are medians of per-run measurements. Each measurement includes one simulation step and draw through GPU completion in headless Chrome on the M3. The resolution was 400×300 to 800×600 with Hybrid, Wounded Lean and split scan. No reprojection. These are synchronized replay timings, not displayed FPS. Build times measure synchronous Three.js node construction on the CPU. They are included in wall time.

| Tick | Event | Original wall | Patched wall | CPU builds before → after |
| ---: | --- | ---: | ---: | ---: |
| 0 | First replay draw | 319.2 ms | 209.8 ms | 62.2 → 18.6 ms |
| 89 | Zone 9 floor, ceiling and wall | 50.8 ms | 24.3 ms | 32.0 → 6.5 ms |
| 90 | Character equipment | 60.1 ms | 27.3 ms | 33.8 → 6.6 ms |
| 142 | Door frames and zones 10–11 | 89.0 ms | 24.6 ms | 65.7 → 4.9 ms |
| 160 | Door and moving enemy effects | 90.9 ms | 21.6 ms | 26.3 → 0.0 ms |

The opening p99 fell from 91.1 to 47.5 ms. Across the four openings, 30 ticks exceeded 50 ms on the original and five on the patch. Four were first draws. The fifth was a 50.4 ms pistol build frame in the slowest patched run. Ticks 10–188 averaged 20.34 and 20.46 ms respectively. One shader build can still take more than a frame budget, and first-use work has mainly moved into quieter frames.

**Loading cost.** Navigation to Ready was 7.796 → 7.928 s (+132 ms). The existing loader draw took 3.666 → 3.871 s (+204 ms). Total measured warm work took 4.801 → 5.069 s. Startup varied from 7.38 to 12.35 s on the original and 7.64 to 8.94 s on the patch. Excluding the last, noisier pair, the median loader draw grew by 184 ms and Ready by 369 ms. Budget a few tenths of a second. There is no new loading pass.

## Combat and limits

All four comparisons matched every player pose and simulation hash between builds. Both builds first diverged from the recorded live state at tick 189, the first click. Each 1,786-tick run missed two events. The replay player dies around 1784, so no stationary tail was timed. For the seven sampled screenshots at ticks 40, 89, 142, 160, 190, 250 and 359 the two builds showed small pixel differences. Repeat runs of the original also varied. This does not establish pixel identity.

The two separate-browser combat runs (ticks 189–1785) averaged 21.44 → 22.68 ms and 27.66 → 33.08 ms. Both queues were empty throughout. The machine also experienced large changes in startup and simulation cost, especially during the reverse-order pair.

An [additional interleaved check](alternating.json) kept both pages loaded in the same browser, alternated which build ran first every 48 ticks, activated the target tab and waited 60 ms outside the measurement. Only one page stepped at a time. This diagnostic used a temporary copy of the baseline source on the same Vite server. It is separate from the loading and opening medians.

* All 1,786 poses and hashes matched between the tabs. The four targeted frames took 47.6, 60.7, 86.7 and 98.6 ms originally and 26.0, 26.3, 24.7 and 27.9 ms with the patch.
* Combat averaged **26.69 → 27.27 ms**. P95 rose from 45.8 to 47.7 ms and the count over 50 ms rose from 31 to 47. Omitting the first step after tab switches gave 26.53 → 27.15 ms. Mean simulation tick time was 5.97 → 5.99 ms and draw submission was 10.01 → 10.12 ms. Covered GPU time rose from 13.71 to 14.15 ms across scene, character and effect passes. These timings overlap.
* Neither scheduler reported any pending items during combat. Synchronous shader builds totaled 75.3 → 77.5 ms over 1,597 ticks. The combat gap cannot be attributed to that small amount of added shader construction. Treat it as an unresolved regression risk. Repeat on an idle machine before promoting the patch. The large hitches around ticks 568 and 1731 remain.

## Why shader builds escaped

* The level queue tracked forced draws. It missed ordinary camera draws while character kits had priority. It also counted 53 detached logical meshes on this map. After the first render, the old scheduler still counted 162 candidates. The new scheduler had 62. On forward sector maps it ignores detached candidates and retires batches through a one-shot main-camera draw hook. Override and other-camera passes do not count.
* Drawing already-warmed instances delayed the first builds for other characters. The new order prioritizes fresh kit keys. The first attempt moved the problem to tick 43, where one forced kit brought five sibling builds into the frustum for a 95 ms frame. A root shown only for warming now masks its other meshes until the next visibility sync or restore. Normally visible kits retain all their parts.
* Actor 31 crossed from zone 0 to zone 1 at tick 160. The prewarmers themselves requested an eye, a stalk and a meat material together as the light list changed. Splitting those into separate steps still left 46, 51 and 39 ms frames. Preparing every list during the loader raised its draw from about 3.6 to 4.7 s in a trial. The chosen policy samples the starting position and four positions 4 m away from eye-bearing actors. It stages at most two distinct light lists for the existing real draw, with at most six point meshes. It removes those meshes immediately and keeps the ordinary in-play warm for later arrivals. The samples are a heuristic and may miss a different route.
* A chunk material could still build on the same step as a kit, prop or level shader. A new forward-sector chunk light list now reserves that step. Other warmers restore the previous draw flags and wait for the next opportunity. The level queue finishes on tick 122 instead of 164.
* The light lists remain distinct. No lighting, geometry, SDF sampling, postprocessing or resolution changes were required.

## Reproduce

Use the [same demo and machine setup](../2026-12-18-e1m1-profile/NOTES.md) with the updated profiler on both builds. Set a new output path per run. Start a fresh browser each time, one run at a time. For the long pair change PREWARM_FRAMES to 1786. In this mode POSES saves screenshots after the measured steps and does no extra render probes.

```bash
export LAB_TMP="$(mktemp -d)" LAB_VITE_PORT=5689 LAB_CDP_PORT=9689
demo="docs/dev-notes/demos/2026-12-18T11-23-19-756Z-room5.dem.json"
PREWARM_FRAMES=360 POSES=40,89,142,160,190,250,359 \
  bash scripts/native-spike/servers.sh node scripts/native-spike/e1m1-profile.mjs "$LAB_TMP/run" "$demo"
# After capturing on the baseline and patched trees with distinct output paths
python3 scripts/native-spike/e1m1-prewarm-report.py "$base1" "$patched1" "$base2" "$patched2"
```

[Per-run results](runs.json) contain times in milliseconds. The opening covers ticks 0–188. The portal window covers 10–188, excluding only the first ten ticks. The first360 window includes startup and the first fight. Percentiles use nearest rank. The per-run tick records list build names costing at least 2 ms and sum all synchronous node builds. Ready and crowd times are measured from browser navigation with 12 ms polling. The runs used separate Chrome processes on one machine with caches left as found.

## Update 2026-12-18 · first visible soldier head split

A first close split reproduced a multi-second freeze. We do not have a trace from the manual playtest. The ordinary December 18 recording had no open heads in the first 1,786 replay ticks. To isolate the event, the optional probe places the camera 1.3 m from three soldiers and forces a middle split at ticks 210, 270 and 330, on actors 22, 20 and 24. It checks each split was accepted and visible. The resulting run is a controlled variation of the demo. Do not include it in ordinary gameplay averages.

A visible split disqualifies the character group from the specialized mesh march. The first such draw built two general compute kernels plus the split skull and eye materials. At tick 210, synchronous node construction accounted for only 5.3 ms of the 12.7 s wall time. The big delay was waiting for GPU work to complete. A second browser with cached shaders still spent 147 ms on that tick.

The loader now prepares the split skull and eyes in its real draw and compiles the general geometry and surface pair for registered soldier and zombie groups. It overlaps compilation with other passes, then waits before Ready. The existing 15 s timer changes the loader text and keeps waiting. Boot-warmed skull batches stay available while their source is referenced. Other split batches still expire. No change to the fracture, its draw distance, or follow-up skull hits.

| Split probe | Ready (s) | Background complete (s) | Wait after other loader passes (s) | Tick 210 (ms) | Tick 270 (ms) | Tick 330 (ms) |
|---|---:|---:|---:|---:|---:|---:|
| Before split fix, first encounter | 7.83 | 8.73 | — | 12,700.4 | 21.0 | 28.1 |
| Before split fix, repeat | 7.47 | 8.30 | — | 147.2 | 21.6 | 22.0 |
| Fixed, fresh general shader keys A | 25.32 | 45.92 | 0.05 | 37.6 | 26.7 | 21.0 |
| Fixed, unchanged shader source | 12.48 | 33.32 | 4.57 | 36.9 | 20.1 | 32.3 |
| Fixed, unchanged source repeat | 7.97 | 8.83 | 0 | 39.4 | 20.2 | 27.4 |
| Fixed, fresh general shader keys B | 14.97 | 37.22 | 6.60 | 31.4 | 20.3 | 20.0 |

Each row is a single run. A and B used temporary changes to equivalent thresholds in the general compute shaders to obtain new cache keys. They were reverted. No system caches were reset. The wait column only measures time still outstanding at the join. Other passes contend for the same compiler. A had a 12.3 s warm draw, 8.1 s layer precompile and a separate 3.1 s first replay tick. The profiler waits for the existing background gore and crowd jobs before replay. Those jobs can run long after Ready and are outside this fix. These times cannot isolate a universal startup penalty.

**All 345 state hashes matched between the controlled runs.** The first visible split went from four new node builds to zero, with zero at the later splits. The same general geometry and shading passes ran. The first split screenshot looked consistent, with pixel differences between captures. A normal 360-tick replay without forcing splits also matched all 360 hashes against the prior prewarm build. It reached Ready at 8.02 s, with two frames above 50 ms. Both versions still diverge from the recorded live simulation at tick 189.

In the longer ordinary replay, CPU equipment pose work alone took 51.5 ms on teratoma 31 at tick 568 and 33.5 ms on flayer 5 at 1731. Neither frame had a head split. Profile detached equipment generation separately.

To reproduce the split test with the same environment and demo as above, use a new output directory.

```bash
SPLIT_PROBE=1 PREWARM_FRAMES=345 POSES=209,211,271,331 \
  bash scripts/native-spike/servers.sh node scripts/native-spike/e1m1-profile.mjs "$LAB_TMP/splits" "$demo"
```

Read `startup.json` for `warm.phases.generalMarch` and `generalMarchWait` in milliseconds. Inspect `wall`, `splitDrawn` and `builds` in `rows.jsonl` at 210, 270 and 330.

## Update 2026-12-18 · Detached equipment

This comparison keeps the preceding head split fix enabled. The only changes between the first and second pairs are in `kit-damage.ts`. The final pair also warms the detached material variants. Each pair uses two 1,786-tick replays of the December 18 E1M1 demo in separate browsers, without a forced split. These are synchronized frame times, including GPU completion. They do not predict displayed FPS.

At tick 568 the teratoma (31) shed 9 pieces with 129,102 triangle corners. At 1731 the flayer (5) shed 14 with 77,778. Both used to skin a position and normal offset at **every triangle corner**, allocate temporary vectors and arrays, then flatten the remaining triangles into another large array. The new code keeps the source vertex IDs and triangle order from the existing island scan. It skins each shared vertex once into typed buffers, copies surviving indices directly, and reuses exact bounds only within one pose. Distinct UV seams stay separate. A mesh without authored normals keeps separate triangle corners for flat shading.

An additional first-draw cost remained in the polygon pass. Drawing a skinned kit does not prepare the ordinary mesh variant used by debris. A loader trial using one geometry with UVs still built the pelvis and forearm shaders during combat. Matching the actual presence or absence of UVs on a zero-size mesh with the same material removed both builds. The warm is limited to loaded breakable kits using standard materials on the forward sector path. Late loads, other materials or different light configurations can still miss it.

Two-run means in milliseconds, with CPU time measured inside the actor's kit pose. The middle pair isolates generation from shader prewarming.

| Tick | Kit CPU before | Generation only | With prewarm | Frame before | Generation only | With prewarm |
|---|---:|---:|---:|---:|---:|---:|
| 192 · repeated impacts | 24.2 | 1.90 | 1.85 | 59.6 | 34.25 | 27.2 |
| 265 · repeated impacts | 11.85 | 0.85 | 0.90 | 40.1 | 27.8 | 29.95 |
| 444 · pelvis | 11.35 | 2.70 | 2.75 | 49.45 | 41.35 | 36.60 |
| 568 · teratoma | 50.45 | 8.20 | 8.05 | 101.2 | 52.4 | 41.6 |
| 1731 · flayer | 36.50 | 5.95 | 7.10 | 69.2 | 36.85 | 44.95 |

**Verdict** — the two largest equipment spikes recovered 42.4 ms (84%) and 29.4 ms (81%) of CPU time. No detached shader builds on either final run. Tick 1731 had no shader build to begin with. The 11 ms gain at 568 comes from the first-draw build in addition to the pose savings. The final loader draws took 3.90 and 3.89 s with Ready at 7.79 and 7.77 s, within the range of the generation-only runs. There is no cold-start comparison for these variants.

Do not infer a general FPS gain. Combat medians were 22.4 and 22.3 ms before, 21.6 and 23.6 ms in the final runs. The latter had zero and nine frames over 50 ms respectively. In the last run unrelated system load increased near the end and the 95th percentile rose to 41 ms. None of those nine frames were equipment detachments. Both targeted frames still exceed the 33.3 ms budget.

**Verification** — Each final run matched all 1,786 simulation hashes and all 31 new drops against the first baseline. For each new drop the profiler checks actor, name, triangle corner count, spawn position, and a 32-bit fingerprint of float positions, normals and UVs expanded in triangle order after the timed step. This comparison does not cover every subsequent physics step or claim pixel identity. The before/after shots at ticks 568 and 1731 looked consistent. Muzzle flash and VHS effects limit that visual check. As before, the replay diverges from the live recording at tick 189 and misses two events in this section.

[Run details](kit-runs.json) list measurements in milliseconds. The kitPose field is the slowest individual kit call that tick. A zero means all calls were under the 0.5 ms logging threshold. The per-run combat window covers ticks 189–1785. The first baseline encountered a 551 ms frame at tick 754 while the repeat measured 48.8 ms. Treat whole-run differences cautiously. The shader cache was left intact between browsers. The generation-only pair is kitAfter1/2, the discarded UV-only trial is kitWarm1 and the final pair is kitWarm2/3.

To repeat with the same lab environment and demo as above, use the profiler from this change for both versions.

```bash
KIT_PROBE=1 PREWARM_FRAMES=1786 POSES=568,1731 \
  bash scripts/native-spike/servers.sh node scripts/native-spike/e1m1-profile.mjs "$LAB_TMP/equipment" "$demo"
```

Each row of `rows.jsonl` includes `equipment.calls` (actor ID and time in ms) and `equipment.drops`. Compare the latter and `hash` by frame across runs. The kit timer includes the pose, detachment and remaining index update. The first draw's shader build appears separately in `builds` and is included in `wall`.

## Manual playtest · 2026-12-18

Donny reported that E1M1 felt smoother and he noticed no hitches during his follow-up playtest with the equipment and shader changes. The exact encounters in that pass were not logged. The replay measurements above still show two combat frames over 33.3 ms.
