# Wounded crowds · 2026-12-14

[Plan](../../superpowers/plans/2026-12-13-blud-wounded-crowds.md) · [earlier sampling study](../2026-12-13-sampling-mask/NOTES.md) · [frame breakdown](../2026-12-13-character-rendering-audit/NOTES.md)

**Keep the defaults.** The most consistent option was the existing `?woundgrid=0.5`. Reducing grid padding to 5 mm cut row visits by 24.5% but saved only 0.74–0.75 ms in the dense march and 0.38–1.03 ms in the fenced frame. Moving performance depended on page order. [See the repeat](#repeating-the-5-mm-trial). Neither new shader shortcut justified promotion.

## What the renderer does with 417 wounds

The reference at `501f1e684` reproduced all four original raw targets and the original sampling report. On the 22-body crowd, 70, 70, 68, 70, 70 and 69 wounds landed and stayed listed on the nearest six actors. The clean and damaged frames both walk 87,408 rays. The default clean scene uses the lean walk everywhere. The damaged crowd uses the general walk everywhere.

The existing mode 13 counts **4,845,780** row visits past reach. This includes **113,586** before the first walk step, during temporal-start validation. The new counters reconcile per pixel after separating setup from the **4,732,194** visits in the walk. These are repeated shader evaluations, not unique wounds or GPU instructions. Outcomes overlap.

| Walk evidence | Crowd, 417 listed | Solo, 70 listed |
| --- | ---: | ---: |
| Candidate row visits before reach | 4,749,874 | 1,078,459 |
| Past reach | 4,732,194 | 1,075,564 |
| Carve changed distance | 821,562 | 171,161 |
| Rim changed distance | 1,487,865 | 298,546 |
| Near flag changed | 159,192 | 43,195 |
| Only bookkeeping changed | 3,107,601 | 736,464 |
| Same nonempty cell run as previous step on that body | 1,680,257 | 376,273 |
| Eligible for the partial round-row shortcut | 1,939,717 | 494,105 |
| General-path rays with zero rows including setup | 18,455 | 8,116 |
| Grid misses across every live slot | 13,675 | 4,114 |

**A · `?woundidle=1`**. In the crowd, only 17,680 candidates fail reach. Every ordinary reached row changes the amplitude accumulator. No owner re-fold runs in this scene. The experiment preserves that accumulator, the owner bit and the proximity update. It skips the cap load, smooth maximum and exponential only where the sphere is already over four blend widths below the running distance and the unmodified skin distance has passed the lip ramp. The slab only lowers the sphere term. A small positive margin protects the cutoffs. The shadow calculation found zero changes to the tested distance, near, raiser, threat and amplitude results. The owner write is common to both paths. Actual instruction and texture traffic depend on the compiler.

**B · `?woundlean=1`**. The union sphere clears zero damaged-crowd rays. Testing the whole infinite line against each live slot's posed grid with 1 mm padding clears 13,675 rays and 89,122 steps. All active lanes qualify in 226 of 1,426 aligned 8 × 8 groups (12,208 rays). The retrospective ceiling is 283 groups and 117,516 steps. Neither bound admitted a ray with a reached row. The test reads the same header as `wgBegin`. Outside that box, the fold immediately returns the original distance and zero proximity. Retractions stay on the line. Ignoring near-parallel axes can only reduce the number accepted. The temporal probe, post-hit material, depth, split, melt, volume and bone gates remain unchanged. No barrier or inter-frame result cache is needed.

## How to repeat the measurements

Use the lab [lock and cleanup procedure](../2026-12-13-sampling-mask/NOTES.md#reproduce) with a private scratch folder and free ports. Run each command through `bash scripts/native-spike/servers.sh bash -ec '<command>'` under the lock with `LAB_TMP` exported. Run the two capture commands separately from timing. The last two capture steps can share a session.

```sh
CONTROL=1 WOUND_MATRIX=1 node scripts/native-spike/sampling-capture.mjs "$LAB_TMP/matrix"
WOUND_WORK=1 WOUND_MATRIX=1 node scripts/native-spike/sampling-capture.mjs "$LAB_TMP/matrix"
WOUND_WORK=1 WOUND_MATRIX=1 node scripts/native-spike/sampling-report.mjs "$LAB_TMP/matrix" "$LAB_TMP/report"
SAVE_TARGETS=1 node scripts/native-spike/wound-compare.mjs "" "$LAB_TMP/control.json"
SAVE_TARGETS=1 node scripts/native-spike/wound-compare.mjs woundidle=1 "$LAB_TMP/idle.json"
SAVE_TARGETS=1 node scripts/native-spike/wound-compare.mjs woundlean=1 "$LAB_TMP/lean.json"
```

The diagnostic build requires both `samplingprobe=1` and `woundwork=1`. Modes 61–68 return counters before shading. Mode 69 measures additional reached rows in `applyWounds` during shading using a snapshot from the **same dispatch**. Subtracting mode 13 from a separate mode 14 frame proved unreliable because the temporal walk can change. This measure excludes independent loops for masks, normals and other shading. The report fails if the normal target differs from its control, the counter partitions disagree, a bound misses a reached row, or the shortcut changes the tested state.

The comparison driver uses two independently staged pages, seed 12345, pinned lighting, the default 400 × 300 march and T16. It alternates AB and BA. Each block discards eight frames and takes the median of 32 GPU-fenced frames. GPU passes are charged by consecutive pass ends as in [frame-breakdown.mjs](../../../scripts/native-spike/frame-breakdown.mjs). The paired median of candidate minus control can differ from subtracting two session medians. CPU submission overlaps GPU execution. Do not add those times. The p95 comparison uses per-block wall times.

Review raw targets in matched pairs (400 × 300 RGBA32F, alpha carries clip depth). A difference requests visual inspection. Small deviations are acceptable if the comparison passes. Check moving edges, exposed surfaces, ownership and depth before adopting a change.

## First paired session

Local Apple M3, Chrome 159, WebGPU. The machine was under varying load, especially for the grid test. Compare each variant **only within its own pairs**. Columns show paired median changes in ms, where negative is faster. Wins count the eight paired blocks for that metric. The last column is the paired change in p95 fenced frame time.

| Variant | Scene | March | Wins | GPU span | Fenced frame | Wins | p95 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Round row](idle.json) | Clean | +0.10 | 4 | +0.49 | +0.77 | 0 | +0.80 |
| | 417 wounds | −0.54 | 6 | +0.32 | +0.65 | 3 | −0.05 |
| | Moving | −1.58 | 6 | −2.28 | −1.95 | 6 | −15.50 |
| [Grid miss](lean.json) | Clean | −1.55 | 6 | −1.44 | −0.43 | 4 | −6.85 |
| | 417 wounds | +4.43 | 3 | +5.37 | +4.88 | 2 | +6.40 |
| | Moving | −1.68 | 7 | −2.42 | −5.75 | 5 | −5.70 |

For the first round-row capture, the driver mistakenly converted GPU timestamps to ms a second time. The saved full-precision block medians were converted back by multiplying by 1,000,000 and the paired statistics recomputed. Wall and CPU times were already in ms. The fixed driver uses the [timestamp provider's units](../../../src/lab/sdf-zombie/webgpu/gpu-pass-timing.ts) directly.

The moving scene starts after five ten-frame pose advances. The front rank falls out of view as the scene advances, and there is substantial timing variation even within one run. This workload gives useful disocclusion and motion checks. It cannot stand in for a continuously packed wounded crowd. First-session drawOnce in ms was 942 / 979 for the round-row run and 2,137 / 1,875 for the grid run. These are two pages sharing a browser per pair with different cache and background load. They do not establish cold-boot parity.

### Visual review

Round-row matched all 22 raw pairs (clean colour/depth plus colour/depth and both normal debug targets in seven damaged states). Grid miss matched the frozen clean and damaged targets, pose 2 and the final moving frame. Four moving poses differed in all three outputs. The colour target changed on 59, 55, 53 and 35 pixels respectively. Side-by-side and 5× crops show a small background limb appearing in a gap. The grid result matches the previous run's **default** colour and depth bytes in all five poses. The foreground wounds and silhouettes looked consistent. Treat the background as a reproducibility issue until isolated.

## Replay check

The [game recorder](../../../src/lab/sdf-zombie/webgpu/game-demo-record.ts) captures input. A mid-session input demo cannot recreate this fixture's debug spawns, direct stamps and forced animation phases. [control.json](control.json) instead records a benchmark schedule with the staging prelude digest, seed, wound counts, phase targets and time blocks. Use the [comparison driver](../../../scripts/native-spike/wound-compare.mjs), which stages both pages and verifies each block against the recording. This file is specific to that driver.

After staging, the driver records the game's player and per-actor digests from [simState](../../../src/lab/sdf-zombie/webgpu/game-sim-state.ts) after every moving tick. Each actor digest covers the ground pose, brain state, ordered wound keys and damage flags. Each block stores a SHA-256 over the ordered trace. The driver rejects mismatched traces. The absolute boot tick and aggregate effect counts are excluded. These checks cannot see every joint or rendered detail, which is why the raw comparisons remain useful.

To replay the short run, set `REPLAY` to the checked-in recording. Use the same GPU lock and run each job with its own lab servers. The two controls were recorded with `PAIRS=6 SKIP=4 FRAMES=12`. The replay takes those settings from the recording.

```sh
export REPLAY=docs/dev-notes/2026-12-13-wounded-crowds/control.json
SAVE_TARGETS=1 node scripts/native-spike/wound-compare.mjs woundidle=1 "$LAB_TMP/repeat-idle.json"
SAVE_TARGETS=1 node scripts/native-spike/wound-compare.mjs woundlean=1 "$LAB_TMP/repeat-lean.json"
```

The two unchanged pages matched on all 22 raw comparisons. Their paired wounded march times differed by 1.46 ms. This is one noise check, not a confidence interval. The shorter replay measures a different stretch of motion than the original eight pairs. Compare direction and consistency within each session.

| Short replay | Scene | March Δ ms | Faster pairs | GPU span Δ ms | Fenced frame Δ ms | Faster pairs | p95 Δ ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Default vs default](control.json) | Clean | +0.33 | 1/6 | +3.73 | +3.00 | 2/6 | −0.80 |
| | 417 wounds | −1.46 | 4/6 | −0.56 | −0.23 | 3/6 | −1.90 |
| | Moving | −1.02 | 5/6 | +1.39 | +0.02 | 3/6 | −14.10 |
| [Round row](repeat-idle.json) | Clean | +0.18 | 3/6 | +0.55 | +0.92 | 1/6 | +0.30 |
| | 417 wounds | −0.20 | 3/6 | −0.27 | −0.53 | 4/6 | −0.85 |
| | Moving | −0.92 | 5/6 | −1.28 | −6.35 | 4/6 | −14.20 |
| [Grid miss](repeat-lean.json) | Clean | −0.77 | 4/6 | +0.01 | −1.43 | 4/6 | −4.20 |
| | 417 wounds | +0.02 | 3/6 | +2.37 | +2.42 | 1/6 | −1.50 |
| | Moving | −2.57 | 5/6 | −2.86 | −4.40 | 6/6 | −15.20 |

Both variants reproduced the recorded player and actor traces at staging and through 146 active ticks, including the 50 pose steps. They also produced **the same two sets of 22 target hashes as each other**. The background change recurred in both pairs even though the recorded states agreed. The last moving frame differed on two pixels. The captures do not establish what caused that difference. The faster moving results warrant a focused test where the same actors stay in view and the background is pinned. The grid test lost whole-frame time in both dense runs. The round shortcut's small gains there changed direction at the frame level. Keep both off by default.

## Wound distribution and grid padding

[Capture data, hashes and CPU counters](wound-work.json). All ten normal targets matched their own diagnostic builds. The original four scenes and all three low-count trials pass the strict pixel checks. For the early motion, 5 mm still and 5 mm motion captures, mode 13 disagreed with the sum from two other dispatches on 15, 1 and 17 pixels respectively. We use **only mode 13** for the comparisons below, including temporal setup. These totals do not rely on matching any other pass. Mode 69 recorded no extra post-hit visits to this specific fold in the reference scenes. Shading uses separate wound and normal loops.

| Scene | Rays | Steps | Row visits |
| --- | ---: | ---: | ---: |
| Clean | 87,408 | 379,798 | 0 |
| One wound | 87,408 | 382,465 | 18,588 |
| Twelve on the closest body | 87,408 | 389,754 | 168,053 |
| Two each on six bodies | 87,408 | 387,446 | 66,508 |
| 417 wounds, default 30 mm | 87,408 | 426,893 | 4,845,780 |
| 417 wounds, 5 mm | 87,408 | 426,893 | 3,657,619 |
| After ten ticks, default | 82,846 | 476,387 | 4,755,722 |
| After ten ticks, 5 mm | 82,846 | 476,387 | 3,700,020 |

Twelve wounds on the nearest actor cost 2.53× the visits of twelve spread across six. The nearest actor's screen area, overlap and injury locations differ as well. Total wound count is a poor proxy for this cost.

We tried the existing `?woundgrid=0.5` setting after the first two experiments. It reduces padding from 3 cm to 0.5 cm in the [CPU grid builder](../../../src/lab/sdf-zombie/wound-grid.ts). It also reduces the tolerated displacement before rebuilding from 10 mm to about 1.67 mm. The dense capture lost 1,188,161 row visits (24.5%) with identical aggregate step count. At ten moving ticks the reduction was 22.2%. The shader still performs the same number of steps and shades the resulting hits.

**CPU checks**. Across 26 frozen steps neither setting updated the grid or wrote the crowd atlas. In 60 moving frames the default rebuilt 343 grids and the 5 mm version rebuilt 360. Both made 720 view updates and 300 atlas writes totalling 114,032,640 bytes (1.81 MiB/frame) across all types. CPU time spent in the complete setWounds calls averaged 1.87 and 0.79 ms/frame respectively. Atlas flush calls averaged 1.40 and 0.64 ms/frame. These are single sequential samples taken under changing system load, including dirty body data in the atlas. The smaller grid's lower times do not establish a CPU saving. Rebuild counts went up, and upload volume stayed constant.

**Visual check**. At 5 mm all seven damaged colour/depth captures in the first short comparison kept the same coverage as their controls. In the static crowd 1,886 pixels changed clip depth. 285 pixels changed at least one channel in the display conversion (clamp linear RGB, power 1/2.2, round to 8 bits). Only seven exceeded 20 levels. I inspected the pairs, including a 5× crop of the largest still change. Small shading changes were visible under magnification. Wound detail and silhouettes held up in the sampled views. This does not check flicker in continuous playback, final T16 output, every camera distance, mixed characters, open splits, cuts or unusual deformations.

### Repeating the 5 mm trial

With the same recording, run each command in a fresh browser. In the second run only the load order changes. The tables and JSON always put the 30 mm control first. The saved targets and simulation traces matched across the two experiments for each respective setting.

```sh
export REPLAY=docs/dev-notes/2026-12-13-wounded-crowds/control.json
SAVE_TARGETS=1 node scripts/native-spike/wound-compare.mjs woundgrid=0.5 "$LAB_TMP/tight.json"
REVERSE_BOOT=1 SAVE_TARGETS=1 node scripts/native-spike/wound-compare.mjs woundgrid=0.5 "$LAB_TMP/tight-reverse.json"
```

| Load order | Scene | March Δ ms | Faster pairs | GPU span Δ ms | Fenced frame Δ ms | Faster pairs | p95 Δ ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Default first](tight.json) | Clean | −0.09 | 4/6 | −0.50 | −5.55 | 6/6 | −10.25 |
| | 417 wounds | −0.75 | 6/6 | −0.29 | −0.38 | 5/6 | +0.10 |
| | Moving | −0.28 | 4/6 | −0.24 | −1.80 | 6/6 | −8.15 |
| [5 mm first](tight-reverse.json) | Clean | −0.06 | 3/6 | +0.32 | +5.60 | 0/6 | +8.75 |
| | 417 wounds | −0.74 | 6/6 | −1.25 | −1.03 | 5/6 | −0.50 |
| | Moving | −0.04 | 3/6 | −0.41 | +0.85 | 1/6 | +5.35 |

Clean frame time followed page order. The tighter grid won all 12 dense march pairs, about 2.4% of a 31 ms pass. The frame improvement was modest and motion did not hold up. Keep the default until an isolated foreground replay with sustained damage establishes a larger benefit.

## What to try next

Start by splitting the cost after a hit on the same moving capture. The [earlier stop measurements](../2026-12-13-character-rendering-audit/NOTES.md#where-to-look-inside-the-march) show several milliseconds of additional work between the end of the walk and the analytic normal. Measure the normal, mask, shadow and relief stages in isolation. If one dominates, limit its **shading** work by projected footprint and reuse the winning wound information at the accepted surface. Preserve the full deformable distance field, actual silhouette and hit depth. Check for temporal shimmer in the final upscaled image. The timing data here gives no basis for sacrificing wound geometry.

Verification ran `npm run typecheck`, `npm run test:changed` (129 passed) and the focused grid, census, lean wiring, wound and march golden tests (54 passed, overlapping suites). The golden run reported an existing obsolete `woundvol=0` snapshot. No snapshots were updated.
