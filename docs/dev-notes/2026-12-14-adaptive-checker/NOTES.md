# Adaptive checkerboard for wounded crowds · 2026-12-14

Try `/sdf-game.html?accum=1&accumchecker=1&accumsplit=0&accummotion=0&accumedge=1&accumadaptive=1` on the normal forward renderer. Omit the final parameter for the fixed checker, change its value to 2 for an extra diagonal sample in selected cells, or reload without the query for the shipped renderer. All modes use the trained T16 model. Gameplay, wound representation and defaults are unchanged.

## What changed

The fixed checker traces one phase of a 2 × 2 grid per frame. During the pan almost every disagreement about character coverage was a missing foreground pixel. The old resolve gave a miss with no near-miss data a distance of four coarse texels. Close to a hit that tends to shrink the silhouette. It also kept old coverage when the camera stood still, even if the actor moved.

Mode 1 spends the same ray budget. It locates fallback taps relative to the actual jitter phase, filters history across depth breaks, and gives the new sample more weight when the camera moves or the colours disagree. It estimates an unknown boundary at the midpoint, limits extreme near-miss distances and skips the slope fit on these estimated values. A large disagreement with today's edge can override stale coverage even at rest. There are no per-actor motion vectors or explicit wound events in this mode.

Mode 2 also traces the opposite diagonal in cells where four neighbouring samples disagree about coverage or have a large depth range. The same WGSL test gates the compute march and selects the result during reconstruction. The extra pass reuses the unused motion texture binding in the resolve. It requires motion output and the far split off. Fragment drawables still render in this extra pass to keep their depth order. The refresh count is selected cells in the image, not GPU invocations. The second pass still dispatches across the crowd rectangle.

## Measurement

M3, headless Chrome, 800 × 600 game output. A seeded crowd of 22 with 417 wounds on six actors. T16 reads 400 × 300 in every mode. The checker reconstructs that grid from a 200 × 150 march. All four pages were rotated through foreground positions across four blocks. Each block stepped 25 frames, discarded five and measured 20. Measurements exclude screenshots and readbacks. The camera pans over the frozen crowd for 100 ticks. Two sessions used different page orders and fresh browser profiles.

Medians of eight block medians in milliseconds. Last column gives the median of the blocks’ 95th percentiles. Fenced frame includes waiting for GPU completion. It does not measure display cadence.

| Mode | Compute march | Total GPU | Fenced frame | Slow frame |
| --- | ---: | ---: | ---: | ---: |
| Default | 30.60 | 42.11 | 45.68 | 47.85 |
| Fixed checker | 15.35 | 26.47 | 29.38 | 30.70 |
| Adaptive | 15.65 | 26.83 | 29.78 | 31.05 |
| Adaptive with extra rays | 25.14 | 36.37 | 39.10 | 40.95 |

Mode 1 retained 97.5% of the fixed checker's saving by the ratio of median differences. It beat default in all eight blocks. Median paired cost over fixed was 0.425 ms. Mode 2 selected about 1,500–1,950 cells per captured frame out of 30,000, but the second pass still added about 9 ms. Keep both opt-in. The first page's cold-profile drawOnce was 941 ms for default in A and 1,014 ms for adaptive in B. The earlier pre-change baseline at 74fbfb31e was 1,018 ms for the first default page. Single boot samples cannot establish a startup win.

[Timings A](run-a.json) · [Timings B](run-b.json) · [Quality A](quality-a.json) · [Quality B](quality-b.json). Player and actor hashes agreed across both runs. The second run also tightened query validation and made the reporting baseline independent of page order.

The live character target was captured without another simulation step. Twelve more frames continue the pan, then twelve hold the camera and move the actors. Simulation hashes exclude clock and counts. Image error uses the shipped renderer at each matching tick as reference. The final RGB comparison covers a fixed 1060 × 572 region below the panels and above the HUD. It includes post effects. Coverage disagreements count misses plus extra hits in the 400 × 300 grid before T16. The difference of consecutive RGB residuals includes spatial error moving through the image, so it is only an indicator of stability.

Means over the two captures per mode. Lower is better. Colour and change errors are mean absolute RGB differences in 8-bit levels.

| Mode | Pan coverage errors | Actor coverage errors | Pan colour | Actor colour | Pan change | Actor change |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed | 863 | 1,273 | 8.22 | 11.18 | 8.22 | 10.95 |
| Adaptive | 246 | 559 | 7.14 | 8.86 | 7.74 | 9.16 |
| With extra rays | 143 | 356 | 6.79 | 8.40 | 7.28 | 8.63 |

The head and shoulder outlines are cleaner in mode 1. Small exposed details still blur and some bright outlines break up on fast movement. The additional rays gave the closest match at a high cost. Inspect sustained play, new wounds and camera cuts before considering a default change. These short sequences informed the tuning. They are not an independent validation set.

## Reproduce

From the project root with the GPU free, run the following once per page order. The comparison saves raw float targets, final PNGs and a timing report outside the repo. The scoring script needs NumPy and Pillow.

```bash
(
  set -e
  mkdir /tmp/blud-gpu-timing.lock
  trap 'rmdir /tmp/blud-gpu-timing.lock' EXIT
  for order in ship,adaptive,extra,fixed adaptive,fixed,extra,ship; do
    export LAB_TMP="$(mktemp -d /tmp/blud-checker.XXXXXX)"
    echo "$LAB_TMP"
    MODES="$order" bash scripts/native-spike/servers.sh node scripts/native-spike/checker-compare.mjs "$LAB_TMP/out"
    python3 scripts/native-spike/checker-quality.py "$LAB_TMP/out"
  done
)
```
