# Animated crowd, impact splashes and persistent blood

Apple M3, headless Chrome WebGPU, 800 × 600 output, Quality (Hybrid), Wounded Lean enabled except in the explicit evaluator comparison. No change to march resolution, shaders, wound limits, decal density, animation rate or graphics defaults. The reference serves the original production modules at 97e0b0b80 with the same timing and staging code as the candidate.

## What was expensive

In a separate Chrome CPU profile of 390 replay ticks starting at tick 70, impact-splash sync accounted for 6,715 of 24,281 sampled synchronous frame stacks (about 28%). The frame builder alone accounted for 5,004. The game uses baked sheets but was still generating procedural tubes and sheets, taking finite differences for normals and sorting translucent triangles for two invisible meshes. Both visible card modes now share the same detached-droplet equations as the complete mesh builder. Showing a procedural mesh still requests the complete builder. Empty capacity in the spray instancer no longer needs clearing.

In the animated fixture, the actor step accounted for 4,557 of 13,604 sampled synchronous frame stacks. Outer hull update accounted for 1,198 and occluder matrix packing 402. Each sphere always has a uniform scale and translation. Write those six varying floats directly into the identity-initialized matrices and copy the active entry transforms to the exit buffer. The sphere lists, capacity and ordering stay unchanged. The CPU tests check all 16 floats per slot, including the unused tail after a shrinking update.

## Comparisons

Each pair alternates which tab runs first. CPU is the synchronous game tick plus draw submission measured by stepTimed. The serialized wait, GPU timestamp readback, screenshots and arm pose checks are outside that timer. GPU time is the timestamp span and march is the compute interval. The synchronous draw can still encounter driver backpressure. CPU and GPU overlap in live play. Do not add the two times or derive live FPS from these isolated measurements.

The crowd uses the existing 22-spawn fixture. The six nearest actors retain 417 wounds. A development-only capture pin prevents the synthetic bundle from charging collapse and holds their roots against navigation, separation and furniture correction. The benchmark checks roots, camera, collapse flags, wound counts, changing primitive endpoints on each body and matching poses across pages every 15 frames. It times 240 frames after a 60-frame warmup. The other actors still simulate. The pin is never used for the demo.

The recorded room-one demo is 3,033 ticks. Both tabs replay from boot through tick 1040 inclusive, measuring the 48 frames before each of 119, 208, 348, 446 and 820 in 12-frame blocks. No replay events were missed. The first divergence from the historical recording remains tick 34 in both versions. Every comparison matched the same 1,041-tick state trace. The hash covers simulation state, not the timing of visual effects.

[Summary statistics](results.json) include both boot orders of the hull and splash changes (pair1 and pair2), the combined run (all), and the Lean toggle (lean). Times in milliseconds. The paired column takes the median of the difference at each matching frame, so it can differ from subtracting the two column medians. Machine load varied substantially, particularly in pair1. Compare within each row.

| Changes | Scene | Reference CPU | Candidate CPU | Paired saving | Faster blocks |
| --- | --- | ---: | ---: | ---: | ---: |
| Hulls and splash, first order | Animated crowd | 20.65 | 18.10 | 2.65 | 14/16 |
| Hulls and splash, reverse | Animated crowd | 21.80 | 18.45 | 2.85 | 14/16 |
| Hulls and splash, first order | Replay | 33.75 | 22.40 | 9.75 | 19/20 |
| Hulls and splash, reverse | Replay | 26.00 | 18.00 | 7.35 | 19/20 |
| All changes | Animated crowd | 31.55 | 26.65 | 5.15 | 15/16 |
| All changes | Replay | 28.75 | 21.35 | 8.40 | 17/20 |

The high absolute times in the last crowd run make the smaller repeatable 2.7 ms saving across the first two runs a safer planning estimate. The crowd had no floor paint or wall stains. Its GPU median stayed near 33.5 ms with all changes. The demo GPU median was 26.83 vs 24.19 ms in the combined run, with considerable variation between blocks. The changes target the CPU. These timings do not establish a GPU speedup.

## Where did the motion gain go?

A separate comparison with these CPU changes toggled Lean. In motion the median march went from 23.81 to 20.27 ms, saving 3.76 ms paired across 240 frames (15/16 blocks faster). Freezing the last pose after animation gave 30.48 vs 25.06 ms over 120 frames, saving 5.14 ms paired. Both sample sets compare Lean off and on for the same poses. The frozen subset holds one pose and runs later, so it cannot isolate a pure motion penalty. The four mode 23 samples through a swing retained 68,848 to 82,134 recognizable wounded records on the composed target. These are coverage proxies including misses. The previous collapsing test averaged only 5,538. Wounded coverage explains a large part of that earlier discrepancy. The cost of animation and the rest of the frame can still limit throughput.

## Persistent blood

The original profile attributed about 2% of sampled frame work to floor stamping. The store already uploads dirty tile layers. Preserve the brush, wetness, layer budget, queue and upload policy. In the combined replay the candidate averaged 0.66 ms of queue draining and about 188 KiB of requested tile uploads per sampled frame. The maximum was 4.3 ms and 640 KiB respectively. A micro-trial skipping empty bilinear brush cells barely helped relative to the cost and extra cache. It is excluded.

Wall and other projected stains previously caused a full receiver rebuild. Reuse unchanged transform bounds, group marks once, preserve receiver and stain order under the shared vertex cap, and rebuild only changed batches. Refresh birth even when a merged stain has already reached its maximum size. The billboard spray now writes and uploads only the live prefixes, clearing a reused slot's opposite mist or bead transform. An isolated Node test with 177 plane receivers, three wall deposits per tick, 60 warmup and 300 measured ticks took 0.454 vs 0.088 ms median for decal sync. Sampled visible geometry digests matched including the final 1,566 vertices after 888 evictions. This is a synthetic CPU test, separate from replay performance.

The 240 measured replay ticks all matched on projected stain and vertex counts. At tick 819 the reference had 1,752 floor stamps and 20 queued, the candidate 1,726 and 46 queued. Both account for 1,772 deposits. The queue uses elapsed milliseconds, so the exact visible landing frame can vary.

## Image checks

All 20 upscaled character buffers in the combined replay matched exactly. The full 800 × 600 screenshots at 118, 445 and 819 were pixel-identical. At 207 and 347, respectively 116 and 4 pixels had any channel differing by more than 4/255. The differences were near the bottom of the image. No manual play pass was performed.

Crowd captures vary even between unchanged reference runs. The mean absolute RGB error over 16 linear floating-point character buffers was 0.000645 in the combined comparison vs 0.000513 between references. Alpha varied at 22 of 7.68 million pixels in the combined run. The four full crowd screenshots (1280 × 800 viewport including HUD) differed on 0.23–0.44% of pixels by more than four channel values. The foreground roots, poses and wound counts matched. The background cast and HUD body count can vary. No claim of exact image parity for the crowd.

## Compute decision

Keep gameplay hit testing, collision and wound ownership on the CPU. The march already runs on compute. Generating invisible geometry on a different processor would still waste time. For the next trial, first profile how much time remains in pose packing and uploads for out-of-view actors. Try skipping redundant visual uploads with same-frame catch-up and compare character buffers through a camera turn. If CPU-bound frames remain, a compute pass could expand compact bone transforms into render-only primitive or hull buffers consumed directly on the GPU. Measure total GPU time and avoid reading those results back into the simulation. The 33 ms crowd GPU span leaves little room for another dispatch at 30 real FPS.

## Reproduce

From the repo root with development assets linked, Node 22 and no other GPU benchmark running, set DEMO to the local recording. The paired runner uses the lab Vite port and its successor. CAPTURE writes float buffers and screenshots outside the timing interval. REVERSE_BOOT=1 reverses page order. The reference loader substitutes the rendering modules only, keeping instrumentation and fixture logic identical.

```sh
export DEMO="$HOME/Projects/blud/docs/dev-notes/demos/2026-12-16T14-21-31-290Z-room1.dem.json"
export LAB_VITE_PORT=5687 LAB_CDP_PORT=9687
export LAB_TMP="$(mktemp -d)"
CAPTURE=1 bash scripts/native-spike/servers.sh node scripts/native-spike/animated-cpu-reference.mjs 97e0b0b80 "$LAB_TMP/all" "$DEMO" crowd
COMPARE_LEAN=1 bash scripts/native-spike/servers.sh node scripts/native-spike/animated-cpu.mjs "$LAB_TMP/lean"
PROFILE=1 bash scripts/native-spike/servers.sh node scripts/native-spike/animated-cpu.mjs "$LAB_TMP/profile" "$DEMO"
```
