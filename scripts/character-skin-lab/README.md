# Character Skin Generator Lab

Design a zombie under the game's lights, hold a generated look on the moving character, and keep the useful takes. This development tool uses the forward WebGPU renderer. The current capture filter supports zombies only.

## Review without a model

Run `npm ci` from the repository root, then `npm run dev:skins`. Open [Archive](http://127.0.0.1:5581/dream-looks.html#archive) in Chrome with WebGPU enabled. **Try in motion** replays a saved mapping on two moving zombies. Backslash toggles the underlying Studio skins. The three archived looks and the Studio atlas live in `public/assets/character-skin-lab/`, outside the production asset list.

## Generate on Apple Silicon

Live generation needs a separate SD 1.5 worker on port 5582. It runs locally with PyTorch MPS. If the review server is running, stop it before launching both services together. The following commands use Python 3.12 from the primary checkout.

```sh
lab=scripts/character-skin-lab
env_dir=.lab-tmp/character-skin-lab
python3.12 -m venv "$env_dir/.venv"
"$env_dir/.venv/bin/python" -m pip install -r "$lab/requirements.txt"
```

The worker runs offline. In a new environment, obtain the weights under their respective model terms before launching. These optional commands download the required files into the Hugging Face cache. Skip them if the pinned snapshots are already installed.

```sh
hf="$env_dir/.venv/bin/hf"
"$hf" download stable-diffusion-v1-5/stable-diffusion-v1-5 \
  --revision 451f4fe16113bff5a5d2269ed5ad43b0592e9a14 \
  --include model_index.json 'tokenizer/*' 'scheduler/*.json' '*/config.json' '*.fp16.safetensors'
"$hf" download lllyasviel/control_v11f1p_sd15_depth \
  --revision 539f99181d33db39cf1af2e517cd8056785f0a87 \
  --include config.json diffusion_pytorch_model.fp16.safetensors
"$hf" download madebyollin/taesd --revision 614f76814bbe30edbe2e627ace1c2234c81a2c0e \
  --include config.json diffusion_pytorch_model.safetensors
```

Run `bash "scripts/character-skin-lab/Start Lab.command"` from the repository root. The launcher starts Vite and the worker on loopback and opens Chrome after warm-up. Control-C stops both. To use another environment, set `BLUD_DREAM_STUDY` to the absolute directory containing `.venv`. A legacy study can supply two local model directories in a file named `paths`, one per line, SD first.

## Capture and refine

1. Select **Solo studio** for one frozen zombie. Move the camera to frame the surfaces you want to keep.
2. Press **I** once and wait for the numbered result. Press **M** to animate or freeze the subject. Backslash compares with the base skin.
3. Press **O** to save the visible generation. Look for the green confirmation. Pressing **I** again replaces the preview. Unsaved takes disappear on reload.
4. Open [Kept](http://127.0.0.1:5581/dream-looks.html#kept) in the same browser profile. **Export** downloads a JSON file with the visible samples, depth, camera and pose. Playback uses the browser collection or the bundled archive. **+ Room** adds live background diffusion.

**Play & capture** enables the separate automatic collection mode. Recent and Kept share a 24 MiB sample budget. At most 48 unstarred looks survive. Starred looks survive automatic pruning. Export favorites before clearing site data.

Each take is a single-view projection with baked lighting. Unseen areas fall back to the base material. Fast limb motion and changes of angle can expose seams. The fixed-seed worker uses nine input offsets for manual iteration. Change the pose or the camera for more variation. See the [rendering notes](../../docs/dev-notes/2026-12-21-dream-live/README.md) for technical details and additional experiments.
