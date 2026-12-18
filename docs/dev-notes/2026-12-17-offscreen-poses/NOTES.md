# Deferring crowd pose uploads in room levels

These are additional savings over the [splash, hull and blood changes](../2026-12-17-animated-crowd-cpu/NOTES.md) at `66ef0f7c7`. The same M3 ran headless Chrome WebGPU at 800 × 600 with Hybrid and Wounded Lean. Sampling, wound caps and animation rates stayed fixed.

## What changed

Use the padded visual set to predict which forward room actors need their GPU view updated during simulation. Keep the CPU pose, AI, hit tests and damage current. Leave independent proxies and split skulls eager. The actual draw set settles stale views before crowd sync and fallback draws. Discard stale motion history when the previous pose is several frames old. Sector levels already deferred view updates. The new room path leaves their kit visibility logic intact.

The shared prim atlas tracks changed slots separately. Send adjacent visible slots together at their actual row offset and keep hidden changes pending. Three still initializes the texture in full on first use. The counters below measure requested partial atlas uploads after warmup. They exclude record buffers and other textures.

## Incremental CPU cost

Each pair advances two pages alternating the leading page per block. Both scenes measure 240 matching frames per version. CPU is synchronous simulation plus draw submission. The paired saving is the median of the same-frame differences. The first run counts view updates. The repeat reverses scene and boot order and removes those counters from timing. It also skips building the sector-only kit set in rooms.

| Scene and pass | Reference median ms | Updated median ms | Paired saving ms | Faster blocks |
| --- | ---: | ---: | ---: | ---: |
| Wounded crowd, counted | 16.2 | 15.2 | 1.0 | 14/16 |
| Wounded crowd, repeat | 16.2 | 15.6 | 0.6 | 12/16 |
| Test room, counted | 15.4 | 15.3 | 0.4 | 13/20 |
| Test room, repeat | 16.2 | 15.6 | 0.7 | 14/20 |

Budget about 0.6 ms CPU per frame here. Simulation saved 0.6 ms paired in both repeats. Draw submission was flat. Replay CPU p95 rose from 23.5 to 24.6 ms in the repeat. The final replay window remained slower in both comparisons. GPU medians in the repeat were 31.33 → 31.45 ms in the crowd and 22.09 → 22.07 ms in the replay. These results establish neither smoother worst frames nor a live FPS gain. See [results.json](results.json) for details.

| Per frame, counted run | View updates | Actors drawn | Atlas KiB | Queue writes |
| --- | ---: | ---: | ---: | ---: |
| Crowd | 45 → 25.58 | 22.82 | 1728 → 1460.27 | 4 → 5.50 |
| Replay | 22.42 → 6.55 | 5.55 | 398.13 → 355.20 | 3.08 → 3.08 |

The reference already clipped its uploads to the highest drawn slot. Removing hidden gaps saves less bandwidth than CPU work. A fragmented crowd can issue more writes. Watch submission cost on larger maps.

## Correctness

- Six upright foreground actors, 417 wounds, seed 12345. Pose and camera hashes matched. Four diagnostic samples returned the same wounded coverage counts. No drawn actor missed a view update in either counted scene.
- The replay advanced from boot through tick 1040 with 48 timed ticks ending at each of 118, 207, 347, 445 and 819. The two versions shared a simulation trace, zero event misses and the existing divergence from the recording at tick 34. All 20 sampled upscaled character buffers matched exactly in each pass. Nine of ten full screenshots were identical. One pixel differed by more than four channel values in the other screenshot.
- The synthetic crowd varies between runs. Mean absolute linear RGB differences over the 16 sampled character buffers were 0.000056 and 0.000614. Alpha differed at 0 and 16 of 7.68 million pixels respectively.
- After the timed repeat, move to the far side of the room and keep the actors swinging for 45 ticks. On the last tick looking away, 5 of 45 actors updated. On the first frame back all 22 returning actors updated, including the six wounded actors. The return frame differed at two alpha pixels out of 480,000 and by 0.000296 mean absolute linear RGB. The two screenshots look alike on inspection. No live play pass.

## How much could compute take over?

A separate Chrome CPU sampling pass at 250 µs counted stacks under `stepTimed` only, excluding the gaps in the replay and time waiting for GPU readback. Counts include callees. For example, body packing and wound refresh are already in the pose upload count.

| Sampled code | Crowd, 12,946 samples | Replay, 13,020 samples |
| --- | ---: | ---: |
| CPU pose evaluation (repose) | 12.2% | 7.7% |
| View pose upload | 14.5% | 4.3% |
| ↳ packBody | 4.8% | 1.9% |
| ↳ refreshWounds | 5.9% | 1.2% |
| Atlas flush | 2.9% | 0.8% |

Treat the combined 17.4% / 5.2% upload and flush shares as the size of the target. Actual offloadable work will be smaller. The CPU still needs current primitives for gameplay. Keep damage ownership and hit tests there. Keep rest data and wound anchors resident on the GPU, upload compact pose transforms and changed wound records, then expand just the visible slots once before marching. Write straight to the data consumed by the march, with no CPU readback. Compare the combined cost of expansion, binning and marching.

The crowd is already spending about 21 ms on the march. Before porting pose packing, count how often a visible tile and actor pair can conservatively exclude all wounds over the ray segment. A per-slot mask could let those paths avoid the wound evaluator. Check against the existing grid and Wounded Lean, account for the carve radius and smoothing, and fall back to the full evaluator on overflow or uncertain bounds. Only prototype the compute pass if the counter shows meaningful work left to remove. This is an unmeasured idea.

## Reproduce

Use Node 22, the local recording and exclusive GPU access. Run these commands from the checkout root.

```sh
export DEMO="$HOME/Projects/blud/docs/dev-notes/demos/2026-12-16T14-21-31-290Z-room1.dem.json"
export LAB_VITE_PORT=5687 LAB_CDP_PORT=9687
export LAB_TMP="$(mktemp -d)"
POSE_STATS=1 CAPTURE=1 bash scripts/native-spike/servers.sh node scripts/native-spike/animated-cpu-reference.mjs 66ef0f7c7 "$LAB_TMP/first" crowd "$DEMO"
REVERSE_BOOT=1 CAPTURE=1 POSE_TURN=1 bash scripts/native-spike/servers.sh node scripts/native-spike/animated-cpu-reference.mjs 66ef0f7c7 "$LAB_TMP/repeat" "$DEMO" crowd
PROFILE=1 bash scripts/native-spike/servers.sh node scripts/native-spike/animated-cpu.mjs "$LAB_TMP/profile"
PROFILE=1 bash scripts/native-spike/servers.sh node scripts/native-spike/animated-cpu.mjs "$LAB_TMP/profile" "$DEMO"
```
