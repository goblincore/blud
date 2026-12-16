# Live camera reprojection

The ordinary game is unchanged. Use these paths one at a time on the same level.

| Trial | Path |
| --- | --- |
| Adaptive alone | `/sdf-game.html?accum=1&accumchecker=1&accumsplit=0&accummotion=0&accumedge=1&accumadaptive=1` |
| Adaptive 30 → 60 | Append `&reproject=60` to the adaptive path |
| Higher march resolution 15 → 30 | `/sdf-game.html?reproject=30` |

The live loop ticks at the requested display cap and shades every other frame. Intermediate frames reuse the last shaded colour and depth in the final blit. The shader applies the new camera rotation using the existing lens overscan and reduces motion near the camera. Pauses, cuts, large translations, projection changes and invalid render targets trigger fresh draws. Manual stepping always draws. Check slow and quick turns, strafing near a face, moving limbs, and the first frame of new damage. A held camera can repeat the old image. Translation, actor animation, lighting and damage only change on a full draw.

## First pacing run

Apple M3, Chrome headless, 800 × 600. Six seconds per condition on the live loop after a warmup. Live used scripted mouse movement and strafing with active actors and 24 wounds. Crowd held the 22 spawned actors still and turned the camera past 417 wounds. Different tick rates and variable frame times mean live trajectories differ. No video recording during tracing. Viz swaps measure Chrome's compositor. Physical display cadence and perceived latency still need a play pass.

| Scene | Mode | Fresh draws/s | Viz swaps/s | Swap gaps p10 / median / p95, ms | Under 5 ms |
| --- | --- | ---: | ---: | --- | ---: |
| Live | Adaptive | 30.11 | 29.94 | 29.3 / 33.6 / 37.8 | 0% |
| Live | 30 → 60 | 29.94 | 59.55 | 1.3 / 9.7 / 33.6 | 43.7% |
| Live | 15 → 30 | 14.99 | 29.81 | 3.8 / 36.1 / 64.8 | 15.7% |
| Crowd | Adaptive | 30.10 | 29.94 | 31.2 / 33.3 / 35.6 | 0% |
| Crowd | 30 → 60 | 30.07 | 59.81 | 1.4 / 5.6 / 32.9 | 49.3% |
| Crowd | 15 → 30 | 15.11 | 29.89 | 1.1 / 2.5 / 67.3 | 50.3% |

The averages hide pairs of swaps followed by a wait. An alternate schedule that submitted the warp before preparing the next scene still paired 49.6% and 50.0% of crowd intervals and increased scene age. It was removed. The 15 → 30 trial uses the ordinary 400 × 300 character march, four times the adaptive 200 × 150 grid per real frame. Both finish at 800 × 600.

After this run the edge clamp was replaced with lens overscan and a gradual falloff at the true frustum boundary. Over six small frozen-crowd rotations (1.0–3.2 degrees), mean absolute display RGB error against a fresh adaptive frame was 11.27 levels out of 255, versus 32.53 holding the previous view. The 1060 × 572 crop excludes the panels and HUD. The fresh frame advances checker history. This measures turning only.

## Reproduction

Use a free GPU and dedicated browser profile. The default run reports submissions and asynchronous queue completion callbacks. Add `TRACE=1` for compositor swap times, `STREAM=1` for canvas delivery or `RECORD=1` for WebM. Run these separately because recording can lower throughput. The raw JSON has one entry per submission and separate arrays for swap or canvas times. The optional `presentstats=1` query exposes the recent submission log as `window.__presentLog`.

```bash
(
  set -e
  mkdir /tmp/blud-gpu-timing.lock
  trap 'rmdir /tmp/blud-gpu-timing.lock' EXIT
  export LAB_TMP="$(mktemp -d /tmp/blud-reprojection.XXXXXX)"
  echo "$LAB_TMP"
  export LAB_VITE_PORT=5587 LAB_CDP_PORT=9587
  TRACE=1 MODES=adaptive,detail,baseline SCENES=live,crowd bash scripts/native-spike/servers.sh \
    node scripts/native-spike/reprojection-gameplay.mjs "$LAB_TMP/out"
)
```
