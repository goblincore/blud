# Character Skin Generator Lab

Design a zombie under the game's lights, hold a generated look on the moving character, and keep the useful takes. This development tool uses the forward WebGPU renderer. The current capture filter supports zombies only.

## Review without a model

Run `npm ci` from the repository root, then `npm run dev:skins`. Open [Archive](http://127.0.0.1:5581/dream-looks.html#archive) in Chrome with WebGPU enabled. **Try in motion** replays a saved mapping on two moving zombies. Backslash toggles the underlying Studio skins. The five archived looks and the Studio, Pale and Hollow atlases live in `public/assets/character-skin-lab/`, outside the production asset list.

### Try several looks together

[Kept crowd](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamCrowd=8&dreamSkins=1&room=1&frozen=1&res=640&god=1&vhs=on&dreamSlow=0) loads eight frozen zombies. Open it in the same Chrome profile and on the same origin where you saved your rolls. It reads the newest Kept entries first, fills gaps with archived takes and repeats only when there are too few looks. The HUD shows the mix. Reload after keeping more looks. Change `dreamCrowd` to stage 2–10 zombies.

Press **M** to let them approach or freeze them. **N** switches Neural and Lit, **L** switches between relit and baked Sprite, and **backslash** shows the underlying game materials. **Option+L** opens the same controls as Solo. **Backtick** resets the cast with the same assignments. Playback works without a worker.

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

1. Select **Solo studio** for one frozen zombie reaching forward. This pose helps the collarbone texture stay connected when the arms move. Append `&dreamPose=rest` for the old arms-down comparison. Walk closer or back away to frame the shot. The game renders at 640 × 480. Each roll uses the current view and depth, including the room and flashlight.
2. Press **I** to roll once and hold the result. The room, lighting and visible part of the zombie are painted together. Move around to inspect it. Press **M** to animate or freeze the subject. Backslash compares with the base skin. Press the **backtick** key (below Esc on a US keyboard) to replace a moving or dead zombie with a fresh frozen one. Your camera and current roll stay in place. The preview is still temporary until you save it.
3. Press **O** to save the visible generation. Look for the green confirmation. Pressing **I** again replaces the preview. Unsaved takes disappear on reload.
4. Open [Kept](http://127.0.0.1:5581/dream-looks.html#kept) in the same browser profile. **Export** downloads a JSON file with the visible samples, depth, camera and pose. Playback uses the browser collection or the bundled archive. **+ Room** adds live background diffusion.

Regular Solo starts with native color and Neural lighting on the Contrast curve. Append `&dreamNative=0` to start at 448 or `&dreamNeural=0` to start in Scene.

Press **L** in Solo studio to cycle through three previews of the same roll. **Scene** shows the original painted frame. **Sprite** keeps the baked lighting on the zombie and shows the live room and shadows. **Lit** uses the flashlight’s cone, color and range on the moving body. It estimates surface normals from live depth for highlights and keeps a dim tint from the room outside the beam. **Shift+L** jumps directly to Lit. Press it again to switch between **Contrast** (the default) and **Soft** (the previous curve) on the same roll. Contrast makes pale skin catch the beam earlier than dark creases. Contrast starts with twice the room fill of Soft. Press **F** to switch the flashlight off, then back on. Sweep the beam across one shoulder to see the light fall away across the chest. The captured photo still contains some of its original shadows. All three use the same capture and save the same pixels. The preview follows the upper arms, forearms, thighs and shins separately. As a surface turns out of the captured view, its studio skin shows through. Older saves retain their original one-region-per-limb mapping.

### Compare live resolutions

| Regular Solo key | Model input and output | Default projection |
| --- | --- | --- |
| I | 640 × 480 | 640 × 480 |
| Option+I (Alt+I) | 896 × 672 | 896 × 672 |
| Shift+I | 1024 × 768 | 1024 × 768 |

Each key generates a fresh roll. Save first with **O**. For all three sizes a second GPU dispatch reads the same game frame with the same camera. Each higher resolution samples the 640 × 480 scene more densely for diffusion. The game itself still renders at its normal resolution. The lab undoes the variation offset and uses the full painted color by default. Live depth and surface checks still use 448 × 336. Expect different designs across resolutions, even from one camera position.

Press **V** to switch between the original model output and the 448 × 336 preview. Move closer to inspect the face. Both views use the same pose and depth checks. **O** saves the selected resolution with matching surface IDs and depth. You can save both versions of one roll. Native saves use more of the 24 MiB library. **Shift+Y** exports the selected input and painting.

### Compare baked and live lighting

[Start with native texture and Hybrid](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamManual=1&dreamSkins=1&room=1&frozen=1&res=640&god=1&vhs=on&dreamNative=1&dreamHybrid=1). Roll under the flashlight, then sweep it across the face. Press **B** to toggle Hybrid in Lit or Neural. The strong part of the beam preserves the baked image and adds moving reflections on saturated red pigment. The beam edge fades into live shading. **F** turns off the flashlight for a darkness check. **N** changes the underlying shading. **Option+L** opens Wet blood and Blood EV in Contrast. Only paint is saved, so changing the light never burns extra reflections into a look.

All three December 4 reference screenshots match 640 × 480 originals in the local dream archive. The first is `20-zombie-wounded-2-flesh`. The close face and standing zombie are `00-train-room1-0-eyes` and `02-train-room2-0-eyes`. The [earlier study](../../docs/dev-notes/2026-11-30-dream-look-test/look_tables.py) used different prompts, denoising strengths and depth conditioning. Matching the frame size alone will not reproduce those designs.

### Tune Lit on one roll

Press **Option+L** (Alt+L) to switch to Lit Contrast and free the cursor. Adjust the sliders while the zombie moves or hold it still with **M**. Click back into the game to aim again. Use **Shift+L** for the fixed Soft comparison. Moving a grade slider returns to Contrast. Neural darkening and brightening work with either curve.

| Control | What to look for |
| --- | --- |
| Darkening and Brightening | Independently adjust the two directions of the network’s correction. **Deep shadows** sets 3× darkening and 0.5× brightening. **Trained** restores both to 1×. Either slider selects Neural. Press N for Lit. |
| Beam EV | Raise or lower direct light by stops. Start here if the whole chest blows out. |
| Shadows and Highlights | Set separate gains for dark creases and pale flesh within the beam. |
| Midpoint | Move the transition between those gains. Higher values keep more skin in shadow. |
| Beam edge | Set how strongly pale features stand out as the light passes across one shoulder. |
| Wet shine | Set the strength of the small highlights on surfaces facing the light. |
| Blood EV | Lift or lower the red channel on dark, saturated reds. Try +1 to +1.5 to bring out blood in shadow. Zero preserves the original response. |
| Wet blood | Give saturated reds local relief and a tighter reflection. The default is 0.70. Set it to 0 for the previous Contrast look. |
| Room fill | Press **F** to turn off the beam and set how much ambient light remains. |

The browser remembers the curve for this site when local storage is available. **Reset all** restores the Solo sliders and Contrast curve. Neural starts at 2.1× darkening and 4.0× brightening. The grade starts at −0.38 Beam EV, 0.58 Shadows, 0.400 Midpoint, 1.33 Highlights, 0.46 Beam edge, 0.69 Wet shine, +0.85 Blood EV, 0.70 Wet blood and 2.00 Room fill. This preview leaves saved looks and exported pixels unchanged.

Blood EV and Wet blood use captured red pigment as a mask and can mistake red skin for blood. Both affect direct light in Lit and Neural with Contrast enabled. Live wound openings continue to use the native material.

### Compare Neural with Lit

[Start in Neural](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamManual=1&dreamSkins=1&room=1&frozen=1&res=640&god=1&vhs=on&dreamNeural=1) or press **N** in Solo Studio. Press **I** for a single roll, **M** to let it walk and **N** to switch between Neural and Lit. For an easier comparison, freeze it and strafe while aiming at the same shoulder. **N** keeps the same roll, pose, light, curve and Wet blood setting. The Lit Curve panel also has a switch. **L** returns from either Lit variant to Scene.

The [paired relighting study](relighting.md) provides the trained model. The experiment changes the broad shading of visible paint. Wet blood is shared by both Contrast previews. Generation, saved pixels and gallery playback are unchanged.

### Capture and material comparisons

**From view 640** opts into a 640 × 480 capture from the game camera. **Offscreen portrait** opts into a 448 × 640 body and a separate 320 × 320 face pass. In those two experiments **Shift+I** repaints the face and **Shift+M** swaps it with the first face. Save a favorite before iterating.

**Hollow comparison** stages the archived Hollow · teeth projection on the left and its cleaned skin on the right. Press M to move or freeze them. Backslash toggles the projection on the left. The cleaned material works independently with `?dreamSkins=teeth`. Its atlas packs four 627 px ImageGen tiles (scalp, limbs, chest, back) beside the original 2× cropped capture. The original pixels cover the front in the resting pose and move with the character. The cheek highlight wraps partway toward the temples and the chest tile blends across the collarbones. The lab skips the buried skull mesh while the zombie is intact to keep bone from showing through the temples. Eyes still draw separately. A depth check rejects hidden surfaces and an angle check fades steep sides into the fill materials. The lower right strip under the capture stores depth and angle data.

To rebuild the atlas from the existing fill tiles and the archived JSON, run `node scripts/character-skin-lab/pack-hollow.mjs > /tmp/hollow-teeth.png` with FFmpeg installed. The crop and projection are specific to this take.

**Pale comparison** opens the original projection over a new material based on Pale. Press backslash for the material alone. **Hollow** and **Hollow · teeth** preserve both stages of one in-game generation.

**Play & capture** enables the separate automatic collection mode. Recent and Kept share a 24 MiB sample budget. At most 48 unstarred looks survive. Starred looks survive automatic pruning. Export favorites before clearing site data.

Each take is a single-view projection with baked lighting. Unseen areas fall back to the base material. Fast limb motion and changes of angle can expose seams. Body generation keeps seed 37 and cycles through nine input offsets. The prompted close-up uses a fresh seed. Change the pose or the camera for more variation. See the [rendering notes](../../docs/dev-notes/2026-12-21-dream-live/README.md) for technical details and additional experiments.
