# Character Skin Generator Lab

Design a zombie, a corrupted soldier or the Mauler under the game's lights, hold a generated look on the moving character, and keep the useful takes. This development tool uses the forward WebGPU renderer.

## Review without a model

Run `npm ci` from the repository root, then `npm run dev:skins`. Open [Archive](http://127.0.0.1:5581/dream-looks.html#archive) in Chrome with WebGPU enabled. **Try in motion** replays a saved mapping on its matching character. Backslash toggles the underlying skin. The archived looks and the Studio, Pale and Hollow atlases live in `public/assets/character-skin-lab/`, outside the production asset list.

### Compare skins in a level

In the development game, open **Esc → Levels (dev)**, pick **SD rework** (the default) or **Original** under **Soldiers & zombies**, then click a level to start it fresh. [Night Train with SD skins](http://127.0.0.1:5581/sdf-game.html?level=night-train) keeps the map's own spawns. **Original** adds `enemySkins=original` to the URL, which travels through level transitions. New recordings store which skins they used. Older ones replay with the original skins. Builds made with `vite build` still use the original skins. Use the forward renderer with FXAA enabled.

Each kind cycles independently in spawn order. Soldiers use Grim, Face 4 and Decayed with their matching kits. Zombies use Hollow Teeth, Pale, Ember and Black Mask. The archive runs locally without the worker or saved browser looks. Other enemies keep their normal models. The experimental chaingunner stays in its separate preview.

### SD relighting in levels

Open **Esc → Graphics → SD relighting** while playing with **SD rework**. The checked mode updates live. **Reset relighting** restores **Hybrid Neural** with **Contrast**, 2.1× darkening and 4.0× brightening. The game keeps changes in the URL across level loads. Solo Studio's saved settings are separate.

| Mode | Lighting |
| --- | --- |
| Sprite | Keep the capture's baked lighting. |
| Lit | Use the game's room light and flashlight. |
| Neural | Adjust the captured shading as the flashlight moves. |
| Hybrid Lit | Keep the capture in the beam center and use Lit at the edges. |
| Hybrid Neural | Keep the capture in the beam center and use Neural at the edges. |

**Soft** bypasses the adjustable contrast curve. **Fine-tune contrast** exposes beam, skin, blood and ambient controls. Neural modes also have separate darkening and brightening sliders. Only the SD soldiers and zombies use these settings.

### Rooms playtest

Press **Esc → Field of view (FOV)** to switch presets or adjust the render and center angles live. New games start on **Balanced** (`fov=balanced`, 71° / 42°, 53.4° visible vertically at 4:3) with **Detailed center** off. It draws the whole world a second time, so it is opt-in. Turned on at this lens it starts at 59% extra detail. Weapon FOV is 60° and both strafe speed and turn sensitivity start at 100%. **Close** (`fov=close`, 57° / 35°) keeps Detailed center off for the softer VHS look. **Standard** keeps the old 58° / 46° view. **Wide fisheye** (`fov=wide`, 110° / 47°) enables a second draw for a sharper center. Custom angles keep that option in the URL with `fovDetail=1`.

With **Detailed center** on, try **Extra detail** at 50% (`fov=wide&focusPct=50`). The slider scales the extra sampling density above the wide view. At 100% you get the original sharp center. Lower values crop the second draw and use the reconstructed checker surface directly when available. The wide view retains its neural upscale. Switch Detailed center off to skip the second draw entirely.

Dream starts on **Claustrophobic** (47° / 38°). [Extreme fisheye](http://127.0.0.1:5581/sdf-game.html?dream=1&room=1&vhs=on&dreamSlow=0&dreamHybrid=1&god=1&dreamPatrol=soldier-grim&dreamPatrol=soldier-four&dreamPatrol=soldier-decayed&fov=extreme) uses 40° / 26° with 31.2° visible vertically at 4:3. Weapon framing defaults to 60°.

[Dynamic](http://127.0.0.1:5581/sdf-game.html?dream=1&room=1&vhs=on&dreamSlow=0&dreamHybrid=1&god=1&dreamPatrol=soldier-grim&dreamPatrol=soldier-four&dreamPatrol=soldier-decayed&fov=dynamic) keeps Extreme's 40° / 26° while standing still or walking straight. **Moving center FOV** sets how far the lens straightens while turning or strafing, from 26° (unchanged) to 40° (unwarped). It starts at 34°. **Ease in** and **Ease out** control how quickly it opens and returns. Shorter times respond faster. These are exponential time constants (417 ms and 539 ms by default), with a brief hold to smooth direction changes.

[Try the 40° → 66° weapon playtest](http://127.0.0.1:5581/sdf-game.html?dream=1&room=1&vhs=on&dreamSlow=0&dreamHybrid=1&god=1&dreamPatrol=soldier-grim&dreamPatrol=soldier-four&dreamPatrol=soldier-decayed&fov=dynamic&weaponFov=40&weaponMovingFov=66). **Weapon FOV** sets resting framing and **Moving weapon FOV** sets the other end of the same transition. Higher angles pull the gun back. Equal angles keep it fixed (both default to 60°). Press and hold the preview button to see the transition in the menu, then release to see it return. **Reset motion** restores lens and weapon defaults while preserving your speed sliders.

**Strafe speed** and **Turn sensitivity** adjust independently from 10% to 100% of normal. Extreme and Dynamic start at 50% for each. Dynamic keeps these speeds steady as the view widens. Walking forward and backward stays at full speed. **Reset speeds** restores automatic scaling for the resting center FOV. Each preset remembers its adjustments during the session. The URL saves the active settings across reloads and level changes (for example, `&strafePct=30&turnPct=41`).

Leave `res` unset so the display uses the game's default 800 × 600 target with the upscaler. The separate `dreamRes` setting controls generation size.

[Open Rooms](http://127.0.0.1:5581/sdf-game.html?dream=1&room=1&vhs=on&dreamSlow=0&dreamHybrid=1&god=1&dreamPatrol=soldier-grim&dreamPatrol=soldier-four&dreamPatrol=soldier-decayed) to play the Ring with Grim, Face 4 and Decayed alongside four kept or archived zombies. [Deadpan in Room 1](http://127.0.0.1:5581/sdf-game.html?dream=1&room=1&vhs=on&dreamSlow=0&dreamHybrid=1&god=1&dreamPatrol=soldier-deadpan&dreamPatrol=soldier-four&dreamPatrol=soldier-decayed) swaps Grim for a pale, wounded soldier with a long face and a narrow mouth. No worker or saved browser data is needed. Press **M** to freeze and **backtick** to reset the cast.

All soldiers keep the tapered head and flat top. Grim is the default armored soldier. Deadpan is an optional armored variant. Face 4 and Decayed have distinct undead portraits, textured elf ears and corroded lower armor, with the chest and shoulders bare. Append `&dreamEars=round` or `&dreamHair=spikes` to compare the alternate styles on the two undead soldiers. Use `&dreamKit=stock` for the original equipment.

Under damage, the exposed jaw shows a pale arch under the teeth, with muscle connecting it to the collar. Seated eyes retain the portrait's red glow. The baked portrait and the exposed skull are separate surfaces, so the portrait expression doesn't animate the bone.

#### Changing a soldier

Run `npm run context -- character-skins` for the ordered source files and related tests. Paths below are relative to `src/lab/sdf-zombie/webgpu/`.

- Keep repeated `dreamPatrol` IDs in the same order as the captured layers. `game-dream.ts` sets up playback and `spawn/cast.ts` selects equipment at spawn. In `dream-soldier.ts`, choose head style and gear by look ID so reordering the patrol preserves each soldier's identity.
- `dream-soldier-head.ts` poses the ears and hair. Check both sides of a split when changing the pose mapping in `dream-motion.ts` or portrait projection in `dream.wgsl.ts`. Arm materials live in `dream-arm.wgsl.ts`.
- From the repository root, run `python3 scripts/soldier-salvage.py --undead` to rebuild `public/assets/lab/soldier-undead.glb` with NumPy and Pillow. Omit `--undead` to rebuild the armored kit.

### Try several looks together

[Kept crowd](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamCrowd=8&dreamSkins=1&room=1&frozen=1&god=1&vhs=on&dreamSlow=0) loads eight frozen zombies. Open it in the same Chrome profile and on the same origin where you saved your rolls. It reads the newest Kept zombie entries first, fills gaps with archived takes and repeats only when there are too few looks. The HUD shows the mix. Reload after keeping more looks. Change `dreamCrowd` to stage 2–10 zombies.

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
3. Optional in regular Solo, press **Z** for a separate 512 × 512 zombie face. Frame the whole head when rolling the body. Each press uses that original roll and depth, even if you have moved closer. **Shift+M** swaps the latest face and the original. The body stays unchanged. Each saved detailed face adds 1 MiB and travels with its own zombie in crowd playback.
4. Press **O** to save the visible generation. Look for the green confirmation. Pressing **I** again replaces the preview. Unsaved takes disappear on reload.
5. Open [Kept](http://127.0.0.1:5581/dream-looks.html#kept) in the same browser profile. **Export** downloads a JSON file with the visible samples, depth, camera and pose. Playback uses the browser collection or the bundled archive. **+ Room** adds live background diffusion.

**Shift+N** cycles Live → Walk → Attack → Original for zombie faces in Solo, saved looks and crowds. Live keeps the painted mouth at rest. Press **M** to see the lower jaw sway with each step and the lip curl as the zombie lunges. Walk and Attack hold poses for comparison, even while frozen. Original disables the effect. The shader moves existing pixels, so a frontal roll with an open mouth works best. A clipped head or a legacy save without head tags may stay still.

Regular Solo starts with native color and Neural lighting on the Contrast curve. Append `&dreamNative=0` to start at 448 or `&dreamNeural=0` to start in Scene.

Press **L** in Solo studio to cycle through three previews of the same roll. **Scene** shows the original painted frame. **Sprite** keeps the baked lighting on the zombie and shows the live room and shadows. **Lit** uses the flashlight’s cone, color and range on the moving body. It estimates surface normals from live depth for highlights and keeps a dim tint from the room outside the beam. **Shift+L** jumps directly to Lit. Press it again to switch between **Contrast** (the default) and **Soft** (the previous curve) on the same roll. Contrast makes pale skin catch the beam earlier than dark creases. Contrast starts with twice the room fill of Soft. Press **F** to switch the flashlight off, then back on. Sweep the beam across one shoulder to see the light fall away across the chest. The captured photo still contains some of its original shadows. All three use the same capture and save the same pixels. The preview follows the upper arms, forearms, thighs and shins separately. As a surface turns out of the captured view, its studio skin shows through. Older saves retain their original one-region-per-limb mapping.

### Paint the back of a creature

Try the [four archived Iris takes](../../assets-source/windlass-kit/README.md#iris-captures).
Compare Lace and Hub to see how a rear pass fills in the same front.

In Mauler or Windlass studios (including Bore and Bristle), start with **I** or
open **Frozen** on a saved front. Press **Shift+B** or click **Paint back**.
Keep the game tab visible while two 640 × 480 passes run. The studio turns
to 130° and 230° and finishes facing the spine. Use **Shift+J** to cycle
through six views. Press **Shift+B** again for a fresh pair with the same
front. **O** saves a new copy with all three cameras in Kept. The original
remains available. **I** in a live studio starts a new body from the current
view, so turn to 0° first for another front.

Each rear view receives reprojected color wherever the saved limb and depth
agree. The second view also borrows from the first. The lab restores these
pixels after diffusion and adjusts the new colors for drift. Each view moves
with the skeleton. Check the shoulders, elbows and sides in motion with **M**.
Occluded surfaces still show the sculpt. The kit retains its own materials.
Kept exports with a back use version 4 and include both rear sample arrays.

### Mauler studio

The [eight Iron looks](../../assets-source/mauler-kit/README.md) are in
[Archive](http://127.0.0.1:5581/dream-looks.html#archive) alongside the three early studies.
Try **Grin** for the wide-eyed last roll, **Fly** for insect eyes, **Husk** for decay
and **Snarl** for muscle definition. Playback uses the saved projections and needs no model.

[Inspect the unpainted Iron Mauler](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamManual=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0)
without a worker. New captures use Iron. Tusk, Barb and Flayed retain their original rest body.

[Open Mauler studio](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamManual=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=on&dreamSlow=0) with the local worker running. Wait for the teeth and claws to appear. Press **I** to paint the creature and room together, **Z** to vary the face and **Shift+M** to compare it with the original. **O** keeps the visible result. The body and face use fresh seeds. Body rolls use 16 scheduled steps with depth control at 0.96. Face passes loosen depth control to 0.79.

Press **L** once from Scene to judge the baked light on the moving body in Sprite. Press it again for Lit. **M** starts or stops movement. Backtick restores the bent-arm capture pose. Side views expose the [underlying SDF, muscle bake and kit](../../assets-source/mauler-kit/README.md) where the frontal camera could not see.

The [Archive](http://127.0.0.1:5581/dream-looks.html#archive) works without the worker. Compare **Tusk** for the heavy brow and hooked fangs, **Barb** for the 896-wide body with a separate Rot portrait, and **Flayed** for the striated shoulders. Choose **Frozen** to start on the capture pose. Mauler looks stay out of the zombie crowd.

### Soldier studio

[Open Soldier studio](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamManual=1&dreamSoldier=1&room=1&frozen=1&god=1&vhs=on&dreamSlow=0) in Chrome. The soldier starts frozen in a relaxed A-pose. Keep the head and hands in frame for a full-body roll. Moving closer gives the face more pixels but leaves the cropped areas with their original material.

- **I**, **Option+I** and **Shift+I** roll the body at 640, 896 and 1024 pixels wide. The local soldier prompt favors a bruised, infected infantryman. The body pass keeps 60% of the original face and bakes subtle veins into exposed skin.
- **Z** rolls a separate 512 × 512 portrait from the original body roll. The crop includes the surrounding light, hair and shoulders. Only visible head samples receive the detail, with a soft transition at the hairline and neck. Grim and Stare aim for intact lips and a restrained expression. Snarl keeps a glimpse of teeth. These cues guide the generator, so the results vary. Each **Z** replaces the latest portrait. **Shift+M** swaps it with the original face.
- **L** cycles Scene (the default painted room), Sprite (baked skin in the live room) and Lit (initially Hybrid Neural). These previews share the same roll. **B** toggles the baked flashlight contribution and **N** switches Neural and Lit.
- **Shift+Z** switches the red eye glow on or off. It is a live effect positioned relative to the captured head. A shifted face or an unusual angle can put it outside the sockets.
- **Shift+X** toggles the bruises and exposed muscle on both arms. The same height field drives the torn edges, fiber normals and moving wet highlights in Lit and Hybrid. **Option+X** adds steel staples to the forearms. The pattern follows the captured limbs, using the saved variation seed or a common seed for older rolls.
- **Shift+N** cycles Live → Fire → Hit → Original. Live starts with relaxed lips. His brow furrows and his upper lip lifts as he aims. The snarl holds through follow-up shots, then fades after the last round. On closed-mouth rolls the shader adds a short row of shaded teeth during the snarl. The eyes blink occasionally between bursts. The shotgun pushes his upper body back with each blast. Taking a hit overrides the snarl and briefly shuts the eyes. Fire and Hit hold the poses for inspection. Original displays the undistorted expression. Red eye glow follows the eyelids independently of the lighting mode. For a custom portrait, set `actor.landmarks.eyes` to the two pupil centers in normalized portrait coordinates, image left first. Optional `actor.landmarks.mouth` overrides the automatic lip fit with center x, center y, half height and half width in the same coordinates.
- **Shift+V** compares fitted gloves and wrist guards with the original fists. The fingers are posed around the two shotgun grips. The cuffs point back toward the elbows. During a stagger each glove follows its intact wrist away from the held weapon and returns to the grip. The fingers stay curled. Collision stays unchanged.
- **Shift+B** toggles the Salvage neck guard without changing the roll or lighting. It starts off unless you append `&dreamCollar=1`. The guard appears only with the armor equipped. Plain **B** still toggles Hybrid.
- **M** equips the weathered armor and toothed shotgun and starts normal soldier movement. Append `&dreamKit=stock` to compare the issued kit. Press **M** again to reset to the unarmored capture pose with the same skin and camera. Rolling is disabled while equipped. **Backtick** also resets a dead or damaged soldier.
- **O** saves the visible body and face together. A refined portrait costs an extra 1 MiB. Saved looks retain only character samples, so playback offers Sprite and Lit. In **Kept**, choose **Try in motion** or **Body only** on a Soldier card. These saves share the library budget and are skipped by the zombie crowd.

The projection follows each arm and leg segment. A single frontal capture leaves the back and some surfaces exposed by the shotgun stance unpainted. Studio and saved soldier previews use a shorter, narrower nose, a 4 cm longer neck, a defined chin and the original flat-top shape from `soldier.blob`. Generated and saved looks use a head-local fiber texture with dark roots, lighter tips and a soft view-dependent sheen. The finest strands fade with distance. The chin projects over the throat. A soft shadow follows the jaw and a view-dependent highlight crosses the neck in Sprite as well as Lit. The shader keeps the projected skin detail and feathers gaps between the head and torso. Face mip levels and a softer relighting response protect detailed portraits at a distance. Old rolls can miss a strip under the jaw. A fresh body capture covers the longer neck. The original assets and ordinary game spawns stay unchanged.

The expression shader moves the lips, cheeks and eyelids within the existing portrait. It estimates mouth position and size once per body or 512 px face. The fit includes the teeth and shades the resting lip contours. Faint body-only mouths fall back to approximate landmarks. A frontal **Z** portrait works best. Teeth, blood, missing lips or a turned head can fool the estimate. The expression stays out of the saved pixels, so the same controls work in saved-look playback. The underlying jaw geometry stays still during the reaction.

The optional Salvage collar is a separate skinned mesh that follows the chest. Its front dips under the jaw. A future helmet can fit its lower seal to the two 24-point loops stored in `meshes[0].extras.helmetSeat` in the GLB. Both are in bind-space metres, starting at the front and running toward positive X. Allow for head motion above that seal.

Rebuild the alternate GLBs from the repository root with `python3 scripts/soldier-salvage.py` (NumPy and Pillow) and `blender -b -t 3 --python-exit-code 1 -P scripts/model-soldier-shotgun.py -- --maw`. The kit generator preserves the issued skin weights and checks that only three new pieces detach independently, the pelvic guard and the left and right thigh plates. The Blender generator verifies the grip and muzzle locations.

### Compare live resolutions

| Regular Solo key | Model input and output | Default projection |
| --- | --- | --- |
| I | 640 × 480 | 640 × 480 |
| Option+I (Alt+I) | 896 × 672 | 896 × 672 |
| Shift+I | 1024 × 768 | 1024 × 768 |

Each key generates a fresh roll. Save first with **O**. For all three sizes a second GPU dispatch reads the same game frame with the same camera. Each higher resolution samples the 640 × 480 scene more densely for diffusion. The game itself still renders at its normal resolution. The lab undoes the variation offset and uses the full painted color by default. Live depth and surface checks still use 448 × 336. Expect different designs across resolutions, even from one camera position.

Press **V** to switch between the original model output and the 448 × 336 preview. Move closer to inspect the face. Both views use the same pose and depth checks. **O** saves the selected resolution with matching surface IDs and depth. You can save both versions of one roll. Native saves use more of the 24 MiB library. **Shift+Y** exports the selected input and painting.

### Compare baked and live lighting

[Start with native texture and Hybrid](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamManual=1&dreamSkins=1&room=1&frozen=1&god=1&vhs=on&dreamNative=1&dreamHybrid=1). Roll under the flashlight, then sweep it across the face. Press **B** to toggle Hybrid in Lit or Neural. The strong part of the beam preserves the baked image and adds moving reflections on saturated red pigment. The beam edge fades into live shading. **F** turns off the flashlight for a darkness check. **N** changes the underlying shading. **Option+L** opens Wet blood and Blood EV in Contrast. Only paint is saved, so changing the light never burns extra reflections into a look.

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

[Start in Neural](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamManual=1&dreamSkins=1&room=1&frozen=1&god=1&vhs=on&dreamNeural=1) or press **N** in Solo Studio. Press **I** for a single roll, **M** to let it walk and **N** to switch between Neural and Lit. For an easier comparison, freeze it and strafe while aiming at the same shoulder. **N** keeps the same roll, pose, light, curve and Wet blood setting. The Lit Curve panel also has a switch. **L** returns from either Lit variant to Scene.

The [paired relighting study](relighting.md) provides the trained model. The experiment changes the broad shading of visible paint. Wet blood is shared by both Contrast previews. Generation, saved pixels and gallery playback are unchanged.

### Capture and material comparisons

**From view 640** opts into a 640 × 480 capture from the game camera. **Offscreen portrait** opts into a 448 × 640 body and a separate 320 × 320 face pass. In those two experiments **Shift+I** repaints the face and **Shift+M** swaps it with the first face. Save a favorite before iterating.

**Hollow comparison** stages the archived Hollow · teeth projection on the left and its cleaned skin on the right. Press M to move or freeze them. Backslash toggles the projection on the left. The cleaned material works independently with `?dreamSkins=teeth`. Its atlas packs four 627 px ImageGen tiles (scalp, limbs, chest, back) beside the original 2× cropped capture. The original pixels cover the front in the resting pose and move with the character. The cheek highlight wraps partway toward the temples and the chest tile blends across the collarbones. The lab skips the buried skull mesh while the zombie is intact to keep bone from showing through the temples. Eyes still draw separately. A depth check rejects hidden surfaces and an angle check fades steep sides into the fill materials. The lower right strip under the capture stores depth and angle data.

To rebuild the atlas from the existing fill tiles and the archived JSON, run `node scripts/character-skin-lab/pack-hollow.mjs > /tmp/hollow-teeth.png` with FFmpeg installed. The crop and projection are specific to this take.

**Pale comparison** opens the original projection over a new material based on Pale. Press backslash for the material alone. **Hollow** and **Hollow · teeth** preserve both stages of one in-game generation.

**Play & capture** enables the separate automatic collection mode. Recent and Kept share a 24 MiB sample budget. At most 48 unstarred looks survive. Starred looks survive automatic pruning. Export favorites before clearing site data.

Each take is a single-view projection with baked lighting. Unseen areas fall back to the base material. Fast limb motion and changes of angle can expose seams. Body generation keeps seed 37 and cycles through nine input offsets. The prompted close-up uses a fresh seed. Change the pose or the camera for more variation. See the [rendering notes](../../docs/dev-notes/2026-12-21-dream-live/README.md) for technical details and additional experiments.
