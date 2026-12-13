# Where fewer character rays help

**Prioritize work inside the wounded march.** The clean crowd offered 15,802 potential omissions after a colour check. The same room with 417 wounds offered 43. No rays were removed in the game. This experiment measures opportunity only.

## What changed with damage

The 22-zombie pass entered the walk **87,408 times** in either state. In the clean capture every ray used mapLean. After damage every ray used mapBody. The walk performed 426,893 steps versus 379,798 clean (+12.4%) and 12,452,261 primitive evaluations versus 11,206,444 (+11.1%). It also visited **4,845,780 wound rows past the reach check**. A wound can be counted on many steps. The counters measure work, not milliseconds. For separate earlier GPU timings see the [character audit](../2026-12-13-character-rendering-audit/NOTES.md).

- 4,024,660 visits (83.1%) occurred on rays hitting near wounds. Test a cheaper way to discard irrelevant rows within occupied crater-grid cells first. Preserve carve order and all rows that could change the field, near flag or rim. Compare raw colour and depth in motion.
- 18,455 full-path rays (21.1%) visited no rows past the reach check. That is a retrospective count. It does **not** establish eligibility to bypass mapBody. Its other gates include splits, melting, volumes and bone handling. Test a conservative ray interval against occupied wound cells before considering a clean path. Count its extra cost.
- The clean path requires every live candidate to qualify. A wounded body anywhere in the candidate list can disqualify the whole ray. See [lean-walk.wgsl.ts](../../../src/lab/sdf-zombie/webgpu/march/lean-walk.wgsl.ts) and [wounds.wgsl.ts](../../../src/lab/sdf-zombie/webgpu/march/fields/wounds.wgsl.ts).

## Candidate omissions

One-pixel guard and surface reach. Counts exclude pixels that never entered the walk and include walk misses. Each percentage uses that row's walks. The colour test can only shrink the initial set.

| Frozen view | Walks | Initial | After retained samples | Colour flags after check | Fully sparse 8 × 8 groups |
| --- | ---: | ---: | ---: | ---: | ---: |
| One zombie, clean | 29,095 | 8,303 (28.54%) | 4,364 (15.00%) | 37 | 21 / 507 |
| One zombie, 70 wounds | 29,095 | 1,136 (3.90%) | 830 (2.85%) | 1 | 1 / 507 |
| Crowd, clean | 87,408 | 23,927 (27.37%) | 15,802 (18.08%) | 232 | 113 / 1,426 |
| Crowd, 417 wounds | 87,408 | 132 (0.15%) | 43 (0.05%) | 0 | 0 / 1,426 |

These candidates had no mixed hit/miss cells or marked near-wound hits at the selected settings. Colour flags are held-out samples with over 0.03 absolute error in any linear RGB channel. The thresholds are exploratory. Depth reconstruction, moving detail, T16 output quality, and net speedup remain untested. No 8 × 8 group skips every ray. Fully sparse means every 2 × 2 cell in it qualifies for some reduction.

## How it works

- The development-only samplingprobe=1 switch records a second storage texture in [the compute march](../../../src/lab/sdf-zombie/webgpu/march-compute.ts). The [probe](../../../src/lab/sdf-zombie/webgpu/march/sampling-probe.wgsl.ts) records actual hull entry and exit, approximate foremost primitive and depth, and protection flags just before the walk. The sign of proxy depth separately carries a post-walk near-wound check. The classifier sees the absolute depth only. This intentionally expensive probe scans candidate rows per ray. A production classifier would need cheaper projection.
- A sphere on the projected primitive axis estimates the front. Bends, taper and blends can fool it. Protect heads, thin or grazing estimates, ambiguous overlaps, primitive changes, missing evidence and wound reach. The full-reach option uses the per-ray list margin and leaves zero candidates in both wounded scenes. Surface reach uses the rim, default splash crown flag, twice the radius, blend allowance and 3 cm slack. A front-only estimate recovers 2,043 initial crowd candidates but 506 are marked near wounds.
- The [offline classifier](../../../scripts/native-spike/sampling-mask.mjs) checks each 2 × 2 cell plus its border. Divide relative depth range by the neighborhood span for each hull depth and estimated front. Use one ray if the maximum is at most 0.008, two diagonal rays up to 0.025, else four. The optional second check uses the four always-retained even-grid corners surrounding the missing samples. Require four hits, matching proxy IDs and linear RGB range at most 0.06 per channel. Compare bilinear predictions against hidden colours. With the check off the comparison uses the retained corner or mean diagonal.
- The wound-work view reads debug modes 13 and 23 in separate frozen steps directly from the same type's storage output before depth composition. It checks walk membership, step counts and hit coverage. It never guides the mask. The original march target matched its flag-off SHA-256 in each of the four captures. This verifies the diagnostic alone.

## Reproduce

Apple M3, Chrome 159, WebGPU, seeded frozen room 1, 400 × 300 march, 800 × 600 output. One newly spawned zombie at 1.3 m or the [staged crowd](../2026-11-11-wound-volume/prelude-mob-heavy.js) with 70 attempts on each of the nearest six bodies. Only the zombie@1 dispatch is counted. These are close stress views with spill disabled.

Run from the repo root with exclusive GPU access. The report checks paired hashes and produces a self-contained sampling.html plus [results.json](results.json). Use the Show menu for the wound-work heatmap, density, original character pass, omitted positions or error flags.

```bash
(
  set -eu
  mkdir /tmp/blud-gpu-timing.lock
  trap 'rmdir /tmp/blud-gpu-timing.lock' EXIT
  export LAB_TMP="$(mktemp -d /tmp/blud-mask.XXXXXX)"
  export LAB_VITE_PORT=5587 LAB_CDP_PORT=9587
  echo "$LAB_TMP/report/sampling.html"
  bash scripts/native-spike/servers.sh bash -ec '
    node scripts/native-spike/sampling-capture.mjs "$LAB_TMP/data"
    CONTROL=1 node scripts/native-spike/sampling-capture.mjs "$LAB_TMP/data"
  '
  node scripts/native-spike/sampling-report.mjs "$LAB_TMP/data" "$LAB_TMP/report"
)
```
