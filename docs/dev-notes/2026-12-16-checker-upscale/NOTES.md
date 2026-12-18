# Checker-aware T16 on the Adaptive renderer

2026-12-16 · Development experiment. The shipped weights and game defaults are unchanged.

## Player settings

In the normal forward T16 game, press Esc after entering play and open **Graphics**. The three choices share the shipped T16 model. Original is the default. Performance uses capped Selective, Quality uses Hybrid. Camera reprojection is independent and off by default. It targets 30 rendered and 60 displayed frames per second with any of these three choices. It only updates camera rotation between real frames.

Changes take effect immediately. The URL carries the choices into a reload or a new level in the same tab. Use `?sampling=performance` or `?sampling=quality`, and optionally `&reproject=60`. Returning to Original removes the sampling parameter. A fresh URL with no parameters uses Original without reprojection. Existing high-graphics, deferred and experimental renderer overrides retain their own paths. The developer comparison panel below still includes the experimental modes and the earlier 15 → 30 Original comparison.

## What the model sees

The adaptive renderer traces one subpixel in each 2 × 2 block. Its history and spatial filters first resolve that sparse input to 400 × 300. The new `rgbp` input adds the current sampling lattice to the resolved RGB and hit flag, including sampled misses. The first convolution derives this mask from the existing phase uniform and clamped tap coordinates. It takes no additional texture, ray or pass. The mask says where a ray was scheduled. The resolved colour there may already include history. The network cannot see the unfiltered sample, distinguish every disocclusion or restore a surface if no nearby depth source exists.

The model predicts colour and coverage corrections for four subpixels. The existing placement shader selects depth. T16 dilation, width, empty-tile culling, 2× output and CAS 0.5 remain fixed. The RGB control fine-tunes the original four-channel shape with the same examples and schedule. This separates the value of retraining from the contribution of the extra phase channel.

## Data and validation

- Capture paired Original and Adaptive inputs at identical simulation states. Train on four 36-frame crowd sequences (clean and three wound counts, two moving sequences). Select checkpoints on a fifth, 16-frame sequence. Reserve the standard 417-wound fixture and the live recording for evaluation only. Seeds differ, but the validation set shares the crowd setup and assets.
- Start both variants from `t16-rgb-v32` (7ab8f2fe). Initialize the extra weights to zero. Use PyTorch T16 on the full lattice as the target before sharpening. Cache 32 foreground-centred 32 × 32 crops per frame. Ignore the five-texel dependency halo during loss and validation. Train on relative absolute colour error and a coverage hinge loss. Keep the lowest gamma-encoded validation MAE checkpoint, with missing and extra coverage included.
- On Apple M3 MPS, the first 2,500 steps gave 11.28 → 10.18 RGB-only or 9.44 with phase. Fresh runs of 10,000 steps gave **9.44** RGB-only (step 10,000, f008fd10) and **8.83** with phase (step 8,000, 1d296453). Phase reduced crop error by 21.7% relative to the original Adaptive pipeline. Its coverage error went from 0.401% to 0.354%. These metrics exclude the final display processing.
- WebGPU vs CPU twin on the trained phase model, 480,000 output pixels before sharpening. Max relative RGB difference 0.001953125, one coverage disagreement inside the threshold tolerance, zero outside and zero depth mismatches on shared hits.

## Reproduction

Run from the project root with the neural-upscale requirements installed in a Python environment, plus pytest for the unit tests. Use an available Chrome/Vite port pair. Use the shared GPU lock for each capture or training job. Run one job at a time. Keep the raw captures and generated models in the ignored directories. The example runs one timing order. Reverse MODES for the second.

```sh
export PYTHONPATH=scripts/neural-upscale
export LAB_TMP="$(mktemp -d)" LAB_VITE_PORT=5587 LAB_CDP_PORT=9587
bash scripts/native-spike/servers.sh node scripts/native-spike/checker-training.mjs .upscale-data/checker-dec16
python -m nupscale.checker .upscale-data/checker-dec16 .upscale-models --name checker-long --steps 10000
MODES=ship,phase,adaptive,rgb bash scripts/native-spike/servers.sh node scripts/native-spike/checker-compare.mjs "$LAB_TMP/crowd"
python scripts/native-spike/checker-quality.py "$LAB_TMP/crowd"
bash scripts/native-spike/servers.sh node scripts/native-spike/checker-replay.mjs "$LAB_TMP/demo"
python scripts/native-spike/checker-replay-quality.py "$LAB_TMP/demo"
```

The trainer accepts `--device cuda` and automatically prefers CUDA when available. The run above used local MPS. The captures, teacher and Python package suffice for training elsewhere. To compare other model names, set CHECKER_MODEL to the name prefix used for training. The Vite dev store needs the exported `model.json` files in `.upscale-models/<name>-phase/` and `.upscale-models/<name>-rgb/`.

[Open trained Adaptive](http://localhost:5173/sdf-game.html?accum=1&accumchecker=1&accumsplit=0&accummotion=0&accumedge=1&accumadaptive=1&upscale=trained&upscalemodel=checker-long-phase) · [Stock Adaptive](http://localhost:5173/sdf-game.html?accum=1&accumchecker=1&accumsplit=0&accummotion=0&accumedge=1&accumadaptive=1) · [Original](http://localhost:5173/sdf-game.html)

## Wounded crowd

22 characters, 417 wounds on the nearest six, 800 × 600, Chrome WebGPU on M3. Across three runs we rotated four modes in four 25-frame blocks per run, discarding the first five of each block. The second run reversed the initial order. The table reports the median of 12 block medians, 240 measured frames per mode. Fenced wall time includes the CPU waiting on GPU completion. Pass time uses consecutive timestamp ends. This is a stress workload and does not measure displayed FPS.

| Sampling and model | Fenced ms | March ms | Upscale ms | Pan MAE | Moving MAE |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original T16 | 44.03 | 29.22 | 1.30 | reference | reference |
| Adaptive T16 | 29.00 | 15.09 | 1.33 | 4.63 | 7.19 |
| Adaptive + RGB retrain | 29.23 | 15.09 | 1.34 | 4.24 | 6.43 |
| Adaptive + phase | 29.23 | 15.11 | 1.34 | 4.19 | 5.88 |

The phase model retained **98.5%** of the observed frame-time reduction. Its paired median added 0.15 ms to the frame and 0.013 ms to the upscale chain, small compared with the timing variation. It beat Original in 12/12 blocks. The difference of aggregate frame medians is 0.225 ms.

Final-image scores compare 12 frames per clip with Original in a fixed 1060 × 572 viewport crop, using mean absolute error per 8-bit colour channel. The first two runs froze VHS independently on each page. The phase model's apparent effect on pan error swung from 5.7% better to 34.3% worse. Only use their timings. For the final images both capture scripts now pin the VHS shader to the same 1.25 seconds across pages. Post-processing history is still active. With this correction error fell 9.6% on pans and 18.2% on moving characters. Retraining alone accounts for most of the pan improvement. The phase input adds more during actor movement. Thin outlines and small wound details still soften.

## Recorded gameplay

Use the tracked November 30 room5 recording (level doom-e1m1, seed 7). Each mode plays from the boot state through frame 235. Compare frames 98–109, 119–130, 144–155 and 224–235. Each of the five runs matched the recorded state at all 236 ticks with no missed worker events.

Measure gamma-encoded 8-bit RGB error before world composition, masking to the union of character hits across modes. The screen metric uses y = 90 through 479, excluding debug labels. For the approximate near-character metric, select the 16 × 16 tiles touched by any character layer, expand by one tile in all directions and intersect with the screen crop. Effects and foreground objects can move or hide character pixels. Score frame-to-frame change errors within each clip only. This is sensitive to motion and does not isolate flicker.

| Mode | Character MAE | Near characters | Display crop | Missed px | Excess px |
| --- | ---: | ---: | ---: | ---: | ---: |
| Adaptive | 24.06 | 2.89 | 0.392 | 446 | 90 |
| RGB retrain | 22.83 | 2.60 | 0.358 | 415 | 110 |
| Phase retrain | 22.76 | 2.57 | 0.355 | 338 | 145 |
| Two-phase | 22.64 | 2.36 | 0.289 | 14 | 498 |

Phase reduced near-character error in 47/48 frames, 11.1% on average. Most of that came from retraining. Its error was about 9% higher than Two-phase's in this region. Average error in the change between adjacent character images fell 3.0% versus Adaptive. The gain in coverage trades some missing pixels for extra ones.

Before the VHS clock correction the display crop scored 1.586 for Adaptive and 1.681 for phase. With the same timestamp those fell to 0.392 and 0.355. The isolated character scores stayed unchanged. Compare the matched-clock captures only.

Keep this opt-in for visual review. Check the edge of a moving head and the interior of an open wound. If softness persists, test raw current samples and a history validity flag as inputs, and add more real recordings to training while holding entire separate demos out. More training on the same limited scenes alone cannot supply an unseen surface.

## Three-tier sampling and the test-room replay

Open `/sdf-game.html?rendercompare=1&selective=tiered` in the default forward T16 renderer. K cycles Three-tier → Hybrid → Selective → Original → Adaptive → Two-phase. J toggles camera reprojection (30 → 60 target for sparse modes, 15 → 30 for Original). Run timing tests with J off.

All three selective modes prioritize nearby heads and wounds in full-rate 8 × 8 tiles, limited to 187 tiles on the 400 × 300 march grid. Three-tier uses a coarse CPU projection of posed capsules to find partly covered tiles and depth breaks. It traces two alternating diagonal samples per 2 × 2 block there and one rotating sample elsewhere. The approximation can miss interior features. Hybrid uses two samples everywhere outside full-rate tiles. Selective uses one.

### Visuals before the blood update

The local Dec 16 room1 recording (14-21-31-290Z, 3033 frames) matched at every tick through 831 with zero missed events. We scored 12 frames starting at each of 119, 208, 348, 446 and 820, using identical T16 weights and VHS time. Full-rate tiles covered 6.66% of the screen and 41.0% of Original character pixels. The middle tier added 3.84% of the screen and 24.8% of character pixels.

| Mode | Strong contrast retained | Near-character MAE | Missing pixels/frame | Extra pixels/frame |
| --- | ---: | ---: | ---: | ---: |
| Selective | 66.16% | 3.66 | 271 | 1675 |
| Three-tier | 70.33% | 3.71 | 95 | 2106 |
| Hybrid | 75.07% | 3.53 | 17 | 2334 |

Across 741,321 strong horizontal/vertical changes in the shared character interior, count those with the same sign and at least half of Original's magnitude. The threshold is 24/255 over two output pixels with a 5 × 5 shared-hit neighborhood. Three-tier closed 47% of the contrast gap and improved this measure in every clip. It left more excess coverage than Selective and did slightly worse on mean screen error near characters. In separate staged crowd clips, screen MAE for Selective / Three-tier / Hybrid was 3.33 / 3.04 / 2.21 on the pan and 5.05 / 4.49 / 3.04 on moving characters.

### Timings with main through #152

Sequential demo timings had large system-load swings. Instead, we alternated the live K modes in one warmed WebGPU tab on the M3. The 22-actor crowd with 417 wounds used eight matched pan blocks, 8 warm-up and 16 measured steps per mode per block. Each mode beat Original in all eight blocks. Values below are medians of block medians. The last column uses paired differences within each block. Fenced steps include waiting for GPU completion and cannot predict displayed FPS.

| Mode | GPU march | Fenced step | Median paired step saving |
| --- | ---: | ---: | ---: |
| Original | 28.62 ms | 43.68 ms | — |
| Selective | 17.68 ms | 32.00 ms | 11.65 ms |
| Three-tier | 20.01 ms | 34.50 ms | 9.18 ms |
| Hybrid | 22.90 ms | 37.30 ms | 6.35 ms |

Three-tier kept 79% of Selective's paired step savings and 81% of its march savings. The earlier, noisier run before #152 retained 79% of march savings. Keep Selective for performance and Hybrid for quality while playtesting Three-tier.

### Reproduce

Run one job at a time under the GPU lock described above. The new recording is local. Supply a compatible from-boot recording and adjust STARTS for other clips. The scoring script needs NumPy and Pillow.

```sh
bash scripts/native-spike/servers.sh node scripts/native-spike/checker-switch.mjs "$LAB_TMP/blocks.json"
MODES=tiered,ship,hybrid,budget STARTS=119,208,348,446,820 \
  bash scripts/native-spike/servers.sh node scripts/native-spike/checker-replay.mjs "$LAB_TMP/frames" "$DEMO"
python3 scripts/native-spike/checker-replay-quality.py "$LAB_TMP/frames"
```

### First-person reprojection

The optional reprojection pass protects nearby geometry in the lower center of the view, including the filtered outline at both endpoints of the warp. Add `&fpvguard=0` for the earlier behavior. The center stayed steadier in three frozen-pose yaw tests. Fast turns still show seams around the outline, and nearby scenery can also be held still. A separate foreground layer would allow independent compositing and needs a GPU cost check.
