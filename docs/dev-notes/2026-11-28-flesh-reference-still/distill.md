# FleshNet Lite

Try `/sdf-game.html?fleshnet=lite&sampling=performance&reproject=60`. Under **Esc → Graphics → Flesh shading**, switch between **FleshNet Lite**, **FleshNet** (the full network), **Corpse Shader**, **Flesh Shader** and **Original** (the default). Wait for **Crowd shader ready** before comparing performance. Switching resets temporal history and keeps character detail and camera reprojection unchanged.

The game remembers the choice in the current URL across level changes. Use `fleshnet=1` to start on the full network or `fleshshader=corpse` to start on Corpse. Combining both parameters selects a fixed developer comparison. The normal forward game compiles both networks together and evaluates only the selected network on eligible hits.

## Reproducing the model

From the repo root, use a disposable output directory and unused lab ports. Run the capture alone, with the GPU available. The fit needs Python and NumPy.

```sh
ref=docs/dev-notes/2026-11-28-flesh-reference-still
out=$(mktemp -d)
DISTILL=1 LAB_TMP="$out" LAB_VITE_PORT=5587 LAB_CDP_PORT=9587 \
  bash scripts/native-spike/servers.sh node "$ref/capture-net.mjs" 5587 9587 "$out/lessons"
VECLIB_MAXIMUM_THREADS=1 OPENBLAS_NUM_THREADS=1 \
  python3 "$ref/distill.py" "$out/lessons" "$out/lite" --width 12 --steps 36000
```

The output is `$out/lite/flesh-net-weights-lite.ts`. Inspect the holdout errors before copying it into `src/lab/sdf-zombie/webgpu/march/body/blocks/light/`. The capture writes about 645 MiB. It records the shader's feature channels and separate ambient and dominant-light answers, before upscaling. Keep the captured frames outside the repository.

The trainer reconstructs the 19 inputs from the captured normals, camera and material buffers. It reads the original WGSL weights in column order and compares its predictions against the captured answers before fitting. Each of 18 training views contributes 16,000 samples, biased toward visible wounds. Each sample supplies ambient, the captured light, a random light and a light near the mirror direction. The loss is Huber in square-root RGB. Two angles per training seed and all eight cameras of seed 79 are held out. Validation evaluates the rounded exported weights. This only covers one character type.

The selected student has two hidden layers of 12 units and 435 learned parameters. The original has three layers of 32 units and 2,851 parameters. Both run twice per eligible hit, with identical wound evaluation, input features, face paint handling, lighting composition and upscaling. Reducing the matrix arithmetic leaves most rendering work intact.

## Matched comparison before live network switching, 2026-12-16

A close-up that was absent from the training set showed a strong visual improvement over Corpse. The fixed central crop (410 × 500 from x 275, y 140 of the 960 × 720 capture) had mean absolute display RGB error of 7.65 for Lite versus 30.90 for Corpse against the full network. From 45 degrees the errors were 4.56 and 20.55. The bright folds came back. The upper arm was less accurate (17.72 versus 12.24 in a 60 × 133 patch from x 185, y 153). The highlighted folds and the arm should both be checked in motion.

The crowd test used headless Chrome on the M3 with a frozen room-one crowd, 417 stamps across six actors, 800 × 600 output and a 400 × 300 T16 input. All three warmed pages used the same camera, light clock and sampling controls. Each timing is the median of three interleaved block medians, 20 frames each, with a GPU fence per frame. Camera sweeps were separate, four seconds each, with Selective and the 60 Hz target. Swaps measure the browser compositor. The machine was shared with other applications.

| Material | Original march ms | Selective march ms | Selective GPU span ms | Real FPS, two pans | Compositor swaps/s, two pans |
|---|---:|---:|---:|---:|---:|
| FleshNet | 30.72 | 18.70 | 29.85 | 28.61 / 29.93 | 56.47 / 59.61 |
| Lite | 29.93 | 18.20 | 29.31 | 29.20 / 27.14 | 57.90 / 53.28 |
| Corpse | 30.84 | 17.96 | 28.87 | 29.85 / 29.96 | 59.46 / 59.67 |

The march buffers had identical depth across models under both sampling settings. On the 28,162 Selective hits, mean absolute error against FleshNet in square-root RGB after clamping linear RGB to [0,1] was 0.00988 for Lite versus 0.05617 for Corpse. Lite preserves much of the reference appearance in these views. The modest march saving did not produce a repeatable increase in displayed FPS. This test does not establish performance during active combat or on other characters.

## Live menu verification, 2026-12-16

On the same frozen crowd, a single game tab cycled through Lite, full FleshNet, Corpse, Flesh Shader, Original and back to Lite. The test ran once with Selective and once with Original character detail. The 60 Hz reprojection target stayed enabled. Sampling and the selected material were checked on each change.

All five choices produced the same depth buffer within each sampling mode. Compared with the earlier standalone captures, Corpse matched exactly and the largest absolute difference in a linear RGB channel across the two neural models was 0.00000102 or less. Returning to Lite reproduced the first Lite frame exactly. These comparisons use the 400 × 300 march target before upscaling. They verify the material switch on a fixed frame.

The shared shader can take time to compile. On this cold run the crowd pipeline finished roughly 154 seconds into warmup. The two Selective Lite timing blocks in the same tab varied from 40.7 to 26.1 ms for the march, so this run cannot establish the cost of live switching. Use matched, interleaved runs on an idle GPU for performance decisions.
