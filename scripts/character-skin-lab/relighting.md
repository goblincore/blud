# Paired zombie relighting study

The goal is a small moving light response on one baked photograph. Generate training examples **before** the dream overlay, VHS, HUD and display pass. Keep one skin, pose and camera fixed and move a broad analytic light. Native normal maps and material shading give us a target that the small network cannot directly sample.

## Solo Studio preview

Press **N** to compare Neural and Lit during a live roll. The 681 trained parameters ship as a small JSON table in the lab. The shader packs them into fixed 4×4 matrix products and evaluates the two SiLU layers on illuminated paint. There is no per-frame worker call. The training and export steps below are only necessary to replace the model.

Use **Option+L** to adjust **Darkening** and **Brightening**. Compare predicted light against the shared beam at each pixel to choose the slider. This lets a pale patch fall deeper into shadow without boosting its lit side. A saved single strength initializes both controls. With both at 0× the shader skips inference and lights the paint with the common beam, grade and reflections. **N** switches to the separate Lit shader response, which uses surface orientation and native shading for diffuse detail. Up to 1× each slider blends toward the trained result. Beyond 1× it amplifies the predicted exposure relative to the shared beam in stops, limiting the extra change to −3 and +2 stops. Compare off-axis, since an unchanged frontal lamp gives the model little to adjust. At 4× pale skin can lose highlight detail.

The live pass treats the capture camera as a frontal lamp. It records the camera before the diffusion request, then transforms its position with each body region as the zombie moves. It estimates normals from current depth and compares that original ray to the current flashlight. The network predicts an exposure multiplier in square-root RGB. Squaring the multiplier converts it into linear light. The shader limits the correction near the beam edge so that darkness still wins. Both modes share the grade, room fill, wet highlights and native wound fallback.

Training holds the view fixed. A moving camera, moving limbs and SD pigment with shadows already painted in are approximations. Expect some baked shading to survive. The model does not reconstruct unseen skin or fix projection stretch. A WebGPU check of the exported network on 32 input tuples matched PyTorch within 0.000002 in linear gain, with exact identity under an unchanged frontal lamp. This checks the network math only.

## Reproduce locally

Use the [lab Python environment](README.md) with PyTorch, NumPy and Pillow. No diffusion worker or external weights are needed. From the repository root, run Vite on loopback port 5583 and use a dedicated Chrome profile with WebGPU and remote debugging on port 9583. For example, in separate terminals on macOS run the following commands.

```sh
npx vite --host 127.0.0.1 --port 5583 --strictPort
```

```sh
'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' --headless=new --no-first-run \
  --user-data-dir="$(mktemp -d)" --enable-unsafe-webgpu --remote-debugging-port=9583 about:blank
```

In the lab Python environment run these from the same root.

```sh
lab=scripts/character-skin-lab
node "$lab/relight-capture.mjs"
python "$lab/test_relight.py"
python "$lab/relight.py"
python "$lab/relight-preview.py"
# Optional after training. Replace the in-game table only after reviewing the result.
python "$lab/relight-export.py" .lab-tmp/relight/results/relight.pt > .lab-tmp/relight/results/weights.json &&
  cp .lab-tmp/relight/results/weights.json src/lab/sdf-zombie/webgpu/dream-relight-weights.json
open .lab-tmp/relight/results/preview.html
```

The capture script accepts VITE_PORT and CDP_PORT. It writes roughly 234 MiB of compressed raw samples under .lab-tmp/relight/data. The model, metrics, comparison sheets and standalone viewer are in .lab-tmp/relight/results. The viewer shows precomputed predictions. Its SD examples use existing saved color and depth. They have no paired reference, so they are excluded from scoring.

## How the pairs work

- Four skins × four framings × nine lamp settings give 144 renders at 448 × 640. Each group includes front, left, right, above, below, dim, off, diagonal and a repeat of front. Reject a group if hit indices or depth differ or the repeated front changes any color bits.
- The dev-only dreamRelightData switch keeps the skin pigment in the normal shading path while skipping the final baked overlay. The first Hollow attempt exposed why this matters. Its final blend restored up to 98% of the photo, leaving the left-lit render only 4.83 levels from the front. The new left-lit reference differs by 63.81 levels. The playable material retains its blend.
- Reconstruct visible points from depth and inverse projection. Estimate normals from nearby points on the same surface. Use the source RGB, light and view angles, and relative beam strength to predict one bounded multiplier. An unchanged light explicitly returns the input. A single multiplier can preserve an expression but cannot invent detail inside a clipped highlight.
- Fit a 681-parameter network and a linear predictor of log gain on the same 432,000 sampled pixels. Train on both Studio variants and Grin, using six changes per view. Leave Hollow out completely. Also withhold diagonal lighting on every skin. All four views share the same frozen body geometry. This is a material and lighting test. It does not measure generalization to new poses or monsters.

## First run

Mean absolute RGB error on Hollow, in levels out of 255 after square-root encoding. Each view and light has equal weight. Lower is better.

| Lighting | Leave front unchanged | Linear fit | Small network |
| --- | ---: | ---: | ---: |
| All seven changes | 68.76 | 26.20 | 19.58 |
| Unseen diagonal | 49.20 | 27.31 | 21.66 |
| Off | 124.55 | 25.62 | 13.01 |

The network moved broad shadow across the face and chest. It left too much frontal light in some ribs and lost the sharp accents that a normal map catches. This comparison does not measure the live Lit shader, GPU cost or stability in motion. If the native material is too simple for the target, use a higher-detail reference pass on the same geometry, keeping coverage and camera alignment fixed.
