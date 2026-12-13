# Deformable character rendering audit · 2026-12-13

The most expensive pass in both close crowds was the compute march. A large part of it happens **after** finding the surface. Keep the SDF for anything that affects the outline, depth, openings or moving cut surfaces. Spend additional art effort on the existing skin bake first.

## What the GPU did

Local checkout `67c89dcfa`, Apple M3, headless Chrome 159, WebGPU. These are **frozen stress scenes** in room 1, using the game benchmark settings, 400 × 300 march, trained t16 upscale to 800 × 600 and hull exit bound on. Both spawn 22 zombies from 0.9 m. The damaged scene attempts 70 seeded stamps on each of the nearest six and asserts at least 40 per body. No blood spill simulation. This does not measure a moving fight, a mix of character types, fire, melting, detached pieces or the later blood decal changes on origin/main.

| Median ms, 24 measured frames after 6 skipped | Clean | Heavy damage |
| --- | ---: | ---: |
| Fenced step | 36.15 | 50.15 |
| CPU step call | 9.30 | 11.00 |
| GPU span | 32.15 | 45.72 |
| `compute:sdf-march` | 20.10 (62.5%) | 32.31 (70.7%) |
| `sdf:polys` | 5.34 | 2.40 |
| `sdf:shell-hull` | 0.77 | 6.22 |
| `compute:tile-bin` | 1.00 | 0.88 |
| Upscaler, summed pass medians | 1.30 | 1.38 |

[frame-breakdown.mjs](../../../scripts/native-spike/frame-breakdown.mjs) assigns overlapping passes the time between consecutive pass ends. CPU submission overlaps GPU work. Do not add the CPU and GPU columns or interpret a change between overlapping hull and polygon passes as the isolated cost of wounds. The polygon label includes the level and shadows. The small `sdf:march` draw copies the compute result on this path. Timing that label alone misses almost all character field work.

### Where to look inside the march

The [after-hit stops](../../../src/lab/sdf-zombie/webgpu/march/after-hit-flag.ts) change the compiled shader. The following are **cumulative** compute times in that instrumented shader. Each pair is the first and reverse sweep, each number a 24-frame median.

| Stop | Clean ms | Heavy damage ms |
| --- | ---: | ---: |
| 30 · walk through hit or miss | 17.89 / 15.56 | 20.48 / 20.67 |
| 38 · through analytic normal and rest anchor | 21.91 / 22.08 | 26.74 / 26.28 |
| 31 · through fallback normal and cloth | 21.44 / 21.74 | 26.42 / 26.91 |
| 32 · through wound masks and pore detail | 23.47 / 20.74 | 27.38 / 27.38 |
| 34 · through materials | 22.97 / 22.13 | 27.66 / 28.34 |
| 36 · through lights and probes | 25.74 / 26.31 | 31.51 / 31.66 |
| 0 · full pass before, between and after sweeps | 30.56 / 25.62 / 25.57 | 32.01 / 31.74 / 31.58 |

The damaged scene spends roughly 20.6 ms through the walk, another 6 ms through the analytic normal and about 3–4 ms from materials to the end of lighting and probes. Clean timings drifted substantially. Small or negative differences between stops are noise. Do not subtract these stops from the uninstrumented pass or call the entire clean-to-damaged delta the cost of the crater function. A single wounded instance in a pixel's candidate list can move that pixel from [mapLean](../../../src/lab/sdf-zombie/webgpu/march/lean-walk.wgsl.ts) to the [full field](../../../src/lab/sdf-zombie/webgpu/march/map-body.wgsl.ts).

## Opt-in normal optimization

`?ngfast=1` replaces a repeated search in [ngBody](../../../src/lab/sdf-zombie/webgpu/normal-gradient.wgsl.ts) with eight 32-bit words local to the hit. The tile walk sets bits only for that instance. Unlisted groups still go through ngExcluded. With the loose fallback enabled, [the normal block](../../../src/lab/sdf-zombie/webgpu/march/body/blocks/post/shading-normal.wgsl.ts) reuses the same detail gradient for successful analytic hits. The default shader is unchanged.

**Verdict for the M3.** Keep this opt-in. It reduced the march cost in all eight clean crowd pairs. The close-up result is inconclusive. The damaged crowd shows a likely march saving, though the whole-frame result changed direction between runs. The test measures both code changes together. It cannot tell us how much each change contributed.

### Paired timings

Two loaded pages on the same headless Chrome instance, same settings as above. One had `?ngfast=0`, the other `?ngfast=1`. Both reported the expected flag and had finished compiling the crowd program. Only one page stepped at a time. Each pair ran both variants, reversing order on every pair. Each block discarded 8 frames then timed 32. The shorter follow-up discarded 2 then timed 10 to reduce drift. Each cell below is the median **within-pair** time change (on minus off) across block medians. Percentages are medians of the within-pair percentages. Negative values mean faster. This method keeps adjacent samples together when the machine slows down. The first baseline above was taken separately.

| Scene | March change | Faster march pairs | GPU span change | Fenced step change |
| --- | ---: | ---: | ---: | ---: |
| Clean crowd | −2.60 ms (−11.4%) | 8/8 | −3.16 ms | −3.33 ms |
| Heavy damage | −1.61 ms (−3.2%) | 5/8 | +2.08 ms | +2.53 ms |
| Heavy damage, shorter blocks | −2.66 ms (−6.3%) | 17/20 | −3.68 ms | −4.18 ms |
| One close zombie | −0.11 ms (−3.8%) | 4/8 | +0.24 ms | −1.68 ms |

The clean crowd's fenced step improved in seven pairs. During the first damaged run the reference march ranged from 35 to 53 ms. The variant was 15.5 ms slower in one pair and 6.5 ms faster in another. All pairs are retained in [the results](results.json). The two cameras cover different workloads. The close-up is room 1's first zombie, viewed from 0.9 m along +Z and pitched down 0.29 radians. This timing was taken with the head closed.

The shorter damaged run favored the new shader in both orders (10/10 when off ran first and 7/10 when on ran first). It also improved the fenced step in 15/20 pairs, versus 2/8 in the first damaged run. The volatility makes a fixed frame rate promise unwarranted. These are steady-state measurements from warm shaders. No cold-start comparison was made.

### Detail checks

For each scene and debug mode, the two pages each took two nonempty raw captures. Each capture used the second of two consecutive `__sdfGameDebug.readMarchTarget()` calls to keep jitter on the same phase. The comparison included all 120,000 RGBA32F pixels, including depth in alpha. It covered the rendered colour, shading normal (mode 1), and reason, scalar difference and primitive owner (mode 2). The per-target SHA-256 digests and hit counts are in [results.json](results.json).

- Clean and damaged mobs each covered 81,150 pixels. Damage changed the colour and normal digests. The six nearest actors listed 70, 70, 68, 70, 70 and 69 wounds in both settings.
- On the nearest damaged actor and on the close-up, we forced the middle split to 25%, 60% and 100%. Each gave a different target. In the damaged crowd, full opening changed 12,596 depth samples relative to closed. At 0.9 m, coverage grew from 45,090 to 45,838 pixels.
- For motion, advance the actor for ten 1/60 s steps at each of five right-arm hook phases (0.05, 0.33, 0.52, 0.75, 0.95). Freeze only for readback. Check colour/depth and normals at each pose. All five outputs were distinct. A preliminary run with the actor frozen throughout never advanced the animation and was excluded.
- The first moving comparison had 31–81 differing colour pixels per pose around the eyes, with identical depth and normals. The [eye flicker](../../../src/lab/sdf-zombie/webgpu/march/body/blocks/surface/glow.wgsl.ts) follows actor time. Demo hold switches it to simulation time, but each page accumulated a different amount before the test. On the controlled rerun use `seed=12345` and [resetSimClock()](../../../src/lab/sdf-zombie/webgpu/sim-clock.ts) on both pages after setup. The clocks read 1.931 and 1.975 seconds before reset. All five colour differences disappeared with those controls.

**All 43 controlled comparisons matched byte for byte**, with 37 distinct reference digests. The close-up with its split closed and the repeated damaged scene account for the duplicates. No nonfinite values occurred. These checks cover the march target before upscaling and postprocessing, at selected poses on one GPU. They do not establish equivalence across the cast, a full moving game replay, deferred rendering or other GPU backends.

Local typecheck, 37 changed tests and 10 march golden tests passed. Vitest reported one existing obsolete snapshot. [CI passed on the measured code](https://github.com/goblincore/blud/actions/runs/49158653629). The default remains unchanged.

## Where more detail fits

1. **Fill gaps in the zombie bake.** [The generator](../../../scripts/zombie-detail-gen.ts) deliberately limits several limb bands to seams. The [current atlas](../../../public/assets/lab/zombie-body-n.json) uses 12 regions at 768 × 1985. Upper arms stop at 0.3 of the bone and shin bands run from −0.15 to 0.15. Extend the same axes and add bake-only ridges, veins, scar edges or tendon shapes to the generator. Preserve the stitches where the dominant limb switches. Try one limb first, check it swinging and with damage crossing a joint. Keeping the region count fixed avoids extra searches. Wider coverage shades more pixels, and stretching the rows reduces texel density. Allocate rows to preserve the existing millimetre scale if necessary. This changes neither the distance field nor the number of march steps.
2. **Carry a dry-skin or crease mask in the existing RGBA fetch.** The [normal block](../../../src/lab/sdf-zombie/webgpu/march/body/blocks/post/body-normal.wgsl.ts) bilinearly loads four texels, then discards alpha. A versioned atlas could keep the interpolated alpha, use white for neutral and reduce highlights in scar tissue under the same intact-skin mask. Preserve the header, keep the separate experimental body-parallax atlases' height channel intact and check PNG decoding for premultiplied alpha. The shader would need no additional texture taps for the mask. This is an unmeasured suggestion.
3. **Make expensive relief depend on projected size.** [Wound parallax](../../../src/lab/sdf-zombie/webgpu/march/body/blocks/post/wound-pom.wgsl.ts) can evaluate height 17 times to find the crossing and three more times for the normal. The default layered height has three noise terms. Compare the projected relief with the [body-grain pixel footprint](../../../src/lab/sdf-zombie/webgpu/march/body/blocks/post/body-grain.wgsl.ts) of `2 * t * aaCfg.x`. Test fading the parallax offset and extra shading as the relief goes from two pixels to one, then skip the loop below one. Keep the actual crater, lip, split, depth of the base surface and wound mask. Check glancing angles and silhouettes in motion. The existing [body parallax study](../2026-12-03-pom-spike/README.md) found little benefit at normal fighting distance.
4. **Profile the walk next.** Count mixed clean/wounded pixels with march debug mode 23. [tileRunEnd](../../../src/lab/sdf-zombie/webgpu/march/fields/groups.wgsl.ts) re-finds the end of each same-body run on each field query. Test caching those ends during [preload](../../../src/lab/sdf-zombie/webgpu/march/body/blocks/setup/tile-preload.wgsl.ts) without adding another 64-entry per-pixel array. Preserve slot and group order, and compare the raw hit target on crowded, split and partially occluded bodies. Extra private memory can wipe out a reduction in arithmetic.

## Repeating the timings

From the repo root, take the shared GPU lock and use free ports. Run one scene and one query at a time.

```bash
export LAB_VITE_PORT=5587 LAB_CDP_PORT=9587
clean=docs/dev-notes/2026-11-10-compute-march-spike/prelude-mob.js
heavy=docs/dev-notes/2026-11-11-wound-volume/prelude-mob-heavy.js
FB_FRAMES=24 FB_SKIP=6 scripts/native-spike/servers.sh \
  node scripts/native-spike/frame-breakdown.mjs 5587 9587 "$clean"
FB_FRAMES=24 FB_SKIP=6 FB_QUERY=afterhit FB_MODES=0,30,38,31,32,34,36,0,36,34,32,31,38,30,0 \
  scripts/native-spike/servers.sh node scripts/native-spike/frame-breakdown.mjs 5587 9587 "$heavy"
```

Swap `"$clean"` and `"$heavy"` to get the other runs. For individual optimization timings use `FB_QUERY=ngfast=0` or `FB_QUERY=ngfast=1`, with `FB_MODES=0`. The helper uses a 1280 × 800 browser viewport. Check the printed canvas and upscaler dimensions before comparing numbers. The paired test used a temporary driver with the same pass accounting, two warm pages and the order above. The command here runs one page at a time.
