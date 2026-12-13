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

## Opt-in experiment and pause point

`?ngfast=1` replaces a repeated search in [ngBody](../../../src/lab/sdf-zombie/webgpu/normal-gradient.wgsl.ts) with eight 32-bit words local to the hit. The tile walk sets bits only for that instance. Unlisted groups still go through ngExcluded. With the loose fallback enabled, [the normal block](../../../src/lab/sdf-zombie/webgpu/march/body/blocks/post/shading-normal.wgsl.ts) reuses the same detail gradient for successful analytic hits. The default shader is unchanged.

**Paused before the reference half of the comparison.** The experiment rendered both scenes and captured colour/depth and normal diagnostics. Its first heavy run listed 417 wounds. The machine load changed significantly, so there is no speedup or parity verdict. The 37 changed tests and 10 march golden tests passed, with an existing obsolete snapshot reported. Typecheck remains outstanding.

On resume, compare `FB_QUERY=ngfast=0` and `FB_QUERY=ngfast=1` with the same scenes and settings, alternating their order. Use warm pipelines, 8 skipped frames and 32 measured. Compare the nonempty raw float targets byte for byte after two reads of `__sdfGameDebug.readMarchTarget()` per capture, with normal gradient debug set to 0 and 2 separately, including reference repeats. Verify a moving and split body before considering default use.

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

Swap `"$clean"` and `"$heavy"` to get the other runs. The helper uses a 1280 × 800 browser viewport. Check the printed canvas and upscaler dimensions before comparing numbers.
