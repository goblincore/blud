# A lighter wound evaluator for closed bodies

**Original sampling benchmark.** The clearest benefit was the close-up of 417 wounds. The new evaluator preserved the crater shapes and recovered much of the cost of losing the clean fast path. The moving fixture did not reliably improve. See the [follow-up measurements and preset decision](../2026-12-17-wounded-lean-sampling/NOTES.md).

## Timing results

Paired changes in milliseconds on the M3. Negative means faster. March wins count blocks. [Both replay orders and first crowd](paired.json) · [Reverse crowd](repeat.json).

| Trial | March | GPU frame | Synchronized wall | March wins |
|---|---:|---:|---:|---:|
| Frozen wounded 1 | −4.08 | −3.91 | −3.95 | 6/6 |
| Frozen wounded 2 | −4.44 | −5.80 | −6.15 | 6/6 |
| Moving wounded 1 | −0.36 | +0.02 | −0.78 | 4/6 |
| Moving wounded 2 | +0.04 | −0.12 | −0.55 | 3/6 |
| Clean 1 | +0.22 | +0.36 | +0.45 | 2/6 |
| Clean 2 | +0.13 | +1.48 | +9.30 | 1/6 |
| Room 1 replay 1 | −0.95 | −0.78 | −1.20 | 11/20 |
| Room 1 replay 2 | −0.42 | +0.23 | +0.20 | 14/20 |
| Room 1 replay 3 | −0.26 | +0.14 | +0.60 | 11/20 |

The frozen march dropped from 31.59 to 27.47 ms and from 30.45 to 26.01 ms. The moving crowd had much less screen coverage by the last capture (42,038 foreground pixels, down from 81,211). Clean march time regressed slightly in both trials. CPU submission in the second clean comparison rose by 9.95 ms, so its wall time is particularly noisy.

All three replays improved the march median. Whole GPU frame time improved in one. In the first run the stock march spiked to a 34.31 ms median at ticks 772–819 against about 12 ms for the repeats. The third replay repeats the first load order. The most consistent window was ticks 300–347 with march gains of 1.31, 1.60 and 0.64 ms and GPU frame gains of 0.92, 2.24 and 0.28 ms. These runs do not establish a general FPS improvement.

## How much of the 5.47 ms is recoverable?

The previous 5.47 ms control measured the cost of forcing clean bodies through the general walk with shading bypassed. For the closest comparison, the [new control](attrib.json) holds all 417 wounds fixed, measuring each path with full shading and with the same flat early return after the hit. The specialized build can switch back to the general path at runtime via `setLeanWalk(false)`. The shader still contains the extra code on that leg. The clean fast path is disabled there as well.

| Wounded scene | Through the hit | Full march |
|---|---:|---:|
| Original build | 20.09 ms | 30.61 ms |
| Experimental build, forced general | 20.39 ms | 30.84 ms |
| Experimental build, specialized | 16.09 ms | 26.12 ms |

The walk saved **4.00 ms**, about **73%** of the previous estimate. The full pass saved **4.49 ms**, about 15%. The same-program control saved 4.30 and 4.72 ms respectively. Use the comparison between builds to account for any overhead of including another evaluator. These are means of 12 block medians, 16 measured draws per condition after six warmups, with the order balanced across all six conditions. The two independent crowd runs above use different aggregation and give comparable results.

The separate mode 23 readback showed 87,063 general records in the original and 87,063 specialized records in the candidate, with 345 clean in each. These are diagnostics on the combined march target, including misses that write depth. They cannot count work hidden by other draws or attribute GPU milliseconds per ray.

The [untimed room census](lean-census.json) matched the timed simulation hash. It samples the last tick of each timing block. Wounded lean accounted for 57%, 76%, 93%, 89% and 98% of visible diagnostic records in the five windows. Even the last window averaged only 23,456 specialized records per sample against 87,063 in the stress test. This helps explain why the timing gains are smaller. Two earlier diagnostic runs were discarded. The original readback advanced the simulation once per sample. The corrected census reads the already rendered input via `readCheckerInput()` and verifies the replay length and event count.

## Image checks

The frozen wounded 400 × 300 capture had identical coverage across 81,211 foreground pixels. There were 118 raw floating-point changes, with the largest display-channel change under 0.30 of one 8-bit level. The final moving capture also had identical coverage and zero changes above the 8-level threshold. Across five fixed poses in the first run, four showed small patches of 35–59 extra pixels. In reversed order all five showed identical coverage and zero changes above threshold. The original captures repeated exactly. The four candidate poses changed between runs despite matching simulation traces. The previous two-stage and grid trials also showed these small patches. The cause is unresolved.

The 60 matched 800 × 600 frames in each of three runs contained 2,722,777 reference character pixels. Each run had zero coverage changes and zero pixels over the color threshold. Raw float values can still differ. The current builds matched each other's simulation hashes through tick 1040 with no missed events. Both diverged from the historical recording at tick 34. These captures do not establish temporal stability in live play.

## How it works

The forward game enables the third walk function for Hybrid by default. The development benchmarks use `?woundedlean=1` to compile it separately. It is separate from the older `?woundlean=1` test for rays that miss every wound grid. [The shader](../../../src/lab/sdf-zombie/webgpu/march/lean-walk.wgsl.ts) generates both lean functions from the same tile fold. The new one reads each wounded slot's count, yaw, reach mode and bounds, then calls the same ordered `applyWounds` used by `mapBody`. The minimum over bodies uses the wounded distance and carries the corresponding near flag and pre-wound distance. The winning instance is reloaded even when its index is unchanged, since partial reads can leave a different slot's yaw and wound count in the shader.

The decision is made once per ray. A clean candidate list keeps the existing clean fast path. A wounded list must be tiled with closed, non-melting bodies, no active hand volume and no SDF interior rows. Incompatible lists stay on the general path. The optional owner re-fold is off by default in this game. Enabling it disables this specialization entirely, as do incompatible grid, volume and limb experiments. Temporal setup, normals, wound parallax and final shading stay on the existing code. This experiment changes neither sampling density nor wound data.

## Method

M3 MacBook Air, headless Chrome WebGPU. Original sampling, 400 × 300 march, T16 at 800 × 600, temporal starts, accumulation off. The baseline uses the original world grid without two-stage approximation. Crowd pages are seeded with 12345 and receive the same 417 wounds on six of 22 bodies. Each scene has six pairs of 24 timed ticks after eight warmups per block. Moving actors follow the same pose schedule. Each replay advances the same from-boot 3,033-tick room-one recording through tick 1040. Time 48 ticks before each of 119, 208, 348, 446 and 820 in alternating 12-tick blocks, then capture 12 frames per window outside timing. Reverse page load order for the second trial, also reversing the replay block order.

The march metric uses successive GPU pass ends. Crowd results use medians of paired block differences. Replay results use medians of paired tick differences. Synchronized wall time includes the GPU wait and replay overhead. These measurements do not predict displayed frame rate directly. Comparisons use the character layer before final effects. A changed pixel exceeds 8/255 in any channel after clamping and gamma 1/2.2. Coverage uses depth below one.

## Reproduction

The checked-in results come from the research build with the experimental grid and approximation paths disabled. The focused scripts below use the same stock grid and omit the extra grid diagnostic counters. The fixed benchmark builds compare shaders with and without the specialization. The live menu keeps both paths compiled, so its timing can differ.

Use free ports and run one command at a time under the GPU lock. The demo file is local to this checkout.

```bash
export LAB_TMP="$(mktemp -d)" LAB_VITE_PORT=5587 LAB_CDP_PORT=9587
run_walk_trial() { bash scripts/native-spike/servers.sh node "scripts/native-spike/$1.mjs" "${@:2}"; }
export PAIRS=6 FRAMES=24 SAVE_TARGETS=1
run_walk_trial wound-compare woundedlean=1 "$LAB_TMP/crowd.json"
run_walk_trial wound-lean-replay "$LAB_TMP/demo"
REVERSE_BOOT=1 run_walk_trial wound-lean-replay "$LAB_TMP/reverse"
REVERSE_BOOT=1 run_walk_trial wound-compare woundedlean=1 "$LAB_TMP/replicate.json"
WOUNDED_LEAN=1 run_walk_trial wound-attribution "$LAB_TMP/attrib.json"
LEAN_CENSUS=1 run_walk_trial wound-lean-replay "$LAB_TMP/census"
run_walk_trial wound-lean-replay "$LAB_TMP/confirm"
node scripts/native-spike/wound-lean-report.mjs "$LAB_TMP/crowd.json" "$LAB_TMP/demo" "$LAB_TMP/reverse" "$LAB_TMP/confirm"
node scripts/native-spike/wound-lean-report.mjs "$LAB_TMP/replicate.json"
```
