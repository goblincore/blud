# Wounded Lean with Selective and Hybrid

**Hybrid is the stronger candidate for a play test with Lean.** It kept 88% of the additional march savings on the frozen crowd, and improved GPU frame time on both room-one replays. Selective with Lean produced the fastest frozen render, but the replay showed no dependable additional gain over Selective alone. Neither reliably improved the moving crowd. The benchmark used explicit evaluator settings throughout.

**After the manual play test** the player saw no noticeable visual change. The forward game now defaults to Wounded Lean on for Quality (Hybrid) and off for Performance (Selective) and Original. Use Graphics to switch live. For an explicit Hybrid baseline use `?sampling=quality&woundedlean=0`. Opt into Lean on Selective with `?sampling=performance&woundedlean=1`. Reprojection stays independent. [Earlier evaluator experiment and eligibility](../2026-12-17-wounded-lean/NOTES.md).

## How much of the saving survives?

[Six-way comparison](rotation.json) on the frozen crowd. Stock and Lean are median times in ms. Savings are medians of within-round differences, so they can differ from subtracting the displayed medians. Retention divides each paired march saving by the Original paired march saving, using unrounded values. The earlier 5.47 ms was a different, walk-only control.

| Sampling | Stock march | Lean march | March saved | Retained | Stock GPU frame | Lean GPU frame | GPU saved |
|---|---:|---:|---:|---:|---:|---:|---:|
| Original | 30.14 | 25.63 | 4.51 | 100% | 41.92 | 37.29 | 4.73 |
| Selective (Performance) | 18.01 | 15.54 | 2.40 | 53% | 29.30 | 26.88 | 2.11 |
| Hybrid (Quality) | 24.12 | 20.19 | 3.95 | 88% | 35.35 | 31.42 | 3.94 |

Each mode saved march and GPU time in all six rounds. Selective already skips more of the work Lean speeds up. Its percentage improvement over its own march baseline was 13%, compared with 16% for Hybrid and 15% for Original. Both sampled modes used exactly the same 187 full-resolution tiles throughout the control.

Against stock Original, **Selective + Lean saved 14.63 ms of march time (48%) and 14.87 ms across the GPU frame (35%)**. **Hybrid + Lean saved 9.99 ms of march time (33%) and 10.49 ms across the GPU frame (25%)**. These combined savings include the existing sampling tradeoff. The image comparisons below isolate the extra effect of Lean within each sampler.

## Independent paired trials

Each cell gives ms saved by Lean in run 1 and run 2. Negative means slower. Wins count faster blocks for the march in each run.

| Sampling | Scene | March saved | GPU frame saved | Wall saved | March wins |
|---|---|---:|---:|---:|---:|
| Selective | Frozen wounds | 1.95 / 2.04 | 1.92 / 3.01 | 1.97 / 2.80 | 6/6, 6/6 |
| Selective | Moving wounds | 0.66 / -0.68 | 0.29 / -0.63 | -0.40 / -1.70 | 4/6, 0/6 |
| Selective | Room 1 | 0.48 / 0.02 | 0.32 / -0.49 | 0.40 / 1.00 | 14/20, 9/20 |
| Selective | Clean | 0.28 / -0.09 | -0.23 / -1.78 | -0.35 / -9.25 | 6/6, 2/6 |
| Hybrid | Frozen wounds | 3.77 / 4.00 | 3.28 / 4.25 | 3.40 / 4.55 | 6/6, 6/6 |
| Hybrid | Moving wounds | 0.36 / -0.21 | -0.03 / -0.11 | -0.95 / -2.18 | 4/6, 2/6 |
| Hybrid | Room 1 | 0.77 / 0.66 | 1.21 / 0.64 | 1.10 / 0.20 | 16/20, 14/20 |
| Hybrid | Clean | -0.03 / 0.17 | 1.56 / 0.90 | 9.35 / 0.97 | 2/6, 4/6 |

[Selective](selective.json) · [Selective crowd repeat](selective-repeat.json) · [Hybrid](hybrid.json) · [Hybrid crowd repeat](hybrid-repeat.json)


For the frozen stress test, both independent trials agreed with the six-way comparison. Moving the crowd reduced the final foreground area from roughly 324k pixels to 166k, and the wound grids rebuilt 352 times per side. The moving march changed direction between trials for each preset. Both presets had higher median paired wall time with Lean in motion. This is a reason to keep testing before enabling Lean generally.

The clean control is noisy. CPU submission alone shifted by about 10–11 ms in opposite directions on the first Hybrid and second Selective runs. The first two clean pairs in the second Hybrid trial also overlapped a system slowdown. The remaining four had recovered before the wounded timings started. The six stock wounded block medians in that run ranged from 23.93 to 24.31 ms.

An initial Hybrid crowd run lost the browser connection and was discarded. The first reverse-order Hybrid replay hit a system slowdown at low battery in the last window (117 and 114 ms GPU against roughly 23 ms earlier). The next Selective replay was stopped during startup. Both reverse-order replays were rerun on AC. Treat the repeats as separate estimates and compare within each pair.

### Replay window breakdown

Paired march savings in ms across 48 ticks per window.

| Sampling | Run | 71–118 | 160–207 | 300–347 | 398–445 | 772–819 |
|---|---:|---:|---:|---:|---:|---:|
| Selective | 1 | 1.14 | -0.07 | 0.29 | 0.39 | 0.50 |
| Selective | 2 | -0.02 | -0.34 | 0.58 | 1.62 | -0.54 |
| Hybrid | 1 | 1.25 | 0.72 | 0.71 | 0.45 | 0.77 |
| Hybrid | 2 | 0.27 | 0.61 | 1.00 | 0.42 | 0.99 |

Hybrid saved march time in all ten windows and improved the GPU frame median by 1.21 and 0.64 ms overall. Selective had a higher baseline cost in its second replay (stock GPU frame medians by window were 25–32 ms, up from 21–28 ms). Its GPU frame result changed direction. Avoid ranking the two samplers by comparing absolute times from separate replay sessions.

## Image checks and pairing

- Each sampler had 60 paired replay captures in each order. Across all 240 pairs, there were **zero lost or added pixels and zero color changes over 8/255**. Selective had 2,806,999 reference foreground pixels per run and Hybrid had 2,861,827.
- Coverage matched within every crowd pair. Both Hybrid runs and the second Selective run stayed below the color threshold throughout. In the first Selective run five pixels exceeded it in the frozen scene, four in the clean control and up to 54 of 295,724 (0.018%) in a pose. The largest difference was localized to an edge. Neither final moving capture showed a change over threshold. Small floating-point differences remain. These checks measure what Lean adds to each sampler. The existing softness of checker reconstruction is still present.
- All four crowd trials matched simulation traces. Each paired capture had matching detail tiles. The four replays shared the same simulation hash, no missed events, no clipped wound grids and the same detail masks at capture time (23–178 tiles). They diverged from the original recording at tick 34, as in previous testing. The comparison is between matching replays in the current build.

## What was measured

These are incremental comparisons. On one page the renderer uses its ordinary evaluator selection. On the other, `?woundedlean=1` allows the specialized walk for eligible closed mesh bodies. Both pages run the **same** sampling mode. Camera reprojection is off. The original flesh settings and T16 (400 × 300 input, 800 × 600 output) are unchanged. The game renderer has no changes in this benchmark.

Replay does not install the graphics menu. Both fixtures therefore use the live comparison controls. Performance uses `rendercompare=1&selective=budget`, the budgeted Selective path. Quality uses `rendercompare=1&selective=hybrid`. Both preserve full sampling in up to 187 selected tiles. Away from that mask, Selective samples one quarter of the lattice per frame and Hybrid samples one half. The benchmark verifies the active mode, accumulation, model and tile maps. It compares the current upscaled character layers. Raw skipped samples can contain old values, so they are unsuitable for this comparison.

### Controls and timing

- M3 MacBook Air with headless Chrome and WebGPU. March time uses consecutive GPU pass ends. Whole GPU time covers the measured GPU frame. Synchronized wall time includes submission and waiting for GPU completion. None of these measures displayed FPS.
- Same 22-body crowd, seed 12345, 417 wounds on six bodies. Six alternating pairs of 24 measured ticks after eight warmup ticks per block. The moving fixture follows the same pose schedule. Reverse boot order for the second run. Report the median of paired block-median differences.
- The from-boot room-one recording (`2026-12-16T14-21-31-290Z-room1`, 3,033 ticks) advances through tick 1040. Measure the 48 ticks before each of 119, 208, 348, 446 and 820. Alternate 12-tick blocks and read the next 12 images per window outside timing. Reverse both load and block order for the repeat. Report the median of paired tick differences and the number of faster 12-tick blocks.
- The six-way frozen comparison uses one stock and one specialized build. Each cycles through the three live samplers. A balanced Latin square puts each combination in each position once. Warm up 12 draws and measure 24 draws per condition per round. Use this experiment to estimate how much of the Original saving survives, since the paired fixtures run at different times and system load varies.
- A changed pixel exceeds 8/255 in any display channel after clamping and applying gamma 1/2.2, including coverage changes. Coverage uses depth below one. These are before final effects and cannot establish how the result looks during a manual play session.

## Reproduction

The checked-in results come from the research build with the experimental grid and approximation paths disabled. The focused scripts below use the same stock grid and omit the extra grid diagnostic counters. The fixed benchmark builds compare shaders with and without the specialization. The live menu keeps both paths compiled, so its timing can differ.

Use free ports and run these serially under the lab GPU lock. The recording is local to the checkout.

```bash
export LAB_TMP="$(mktemp -d)" LAB_VITE_PORT=5587 LAB_CDP_PORT=9587
run_sampling_trial() { bash scripts/native-spike/servers.sh node "scripts/native-spike/$1.mjs" "${@:2}"; }
export PAIRS=6 FRAMES=24 SAVE_TARGETS=1
run_sampling_trial wound-sampling "$LAB_TMP/rotation.json"
for mode in selective hybrid; do
  dir="$LAB_TMP/$mode"
  mkdir -p "$dir"
  export WOUND_SAMPLING="$mode"
  run_sampling_trial wound-compare woundedlean=1 "$dir/crowd.json"
  run_sampling_trial wound-lean-replay "$dir/demo"
  REVERSE_BOOT=1 run_sampling_trial wound-lean-replay "$dir/reverse"
  REVERSE_BOOT=1 run_sampling_trial wound-compare woundedlean=1 "$dir/replicate.json"
  node scripts/native-spike/wound-lean-report.mjs "$dir/crowd.json" "$dir/demo" "$dir/reverse"
  node scripts/native-spike/wound-lean-report.mjs "$dir/replicate.json"
done
unset WOUND_SAMPLING
```
