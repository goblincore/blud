# Blud live dream renderer

See the [Character Skin Generator Lab](../../../scripts/character-skin-lab/README.md) for setup and the manual workflow. For the original continuous experiment, open the [Ring testbed](http://127.0.0.1:5581/sdf-game.html?dream=1&res=640&vhs=off&god=1) with the local worker running. Backslash toggles SD. Run one active game tab at a time.

This is a dev-only experiment in the default forward renderer. Leave FXAA on. The link uses a fixed 640 × 480 game render, VHS off and invulnerability for exploration. The bottom right counter shows the most recent capture-to-result time, number of accepted updates and draw rate. When new surfaces become visible, the game draws them normally until an SD image covers them. A missing worker backs off and old images fade away.

## Frame order

1. Hide weapon drawables on the forward pass while keeping their lights.
2. With the worker idle, capture working-space color and depth into a 448 × 336 buffer. Send sRGB plus inverse camera distance to the loopback worker. The depth guide uses a per-frame scaled inverse distance in place of the earlier estimated depth.
3. Run SD1.5 with TAESD, optimized attention, seed 37, depth ControlNet 0.9 and CFG 7 on both UniPC steps (541, 270). Publish the image, source depth and camera matrix together.
4. Transform each visible pixel of the current frame into the last completed camera's clip space. Test the source bounds and fade between 3.5% and 12% relative depth disagreement. Keep the live frame where this test fails.
5. Draw the held weapon and hands over the result with the current camera, then run normal post-processing.

A subject moving independently of the camera can still look doubled or leave a bright silhouette. The old image contains the previous flashlight direction. It takes up to roughly two generation intervals to fully cover an abrupt turn with one request in flight.

## Local validation

Chrome WebGPU and PyTorch MPS on an M3 Air. An automated 18 s Ring run with mouse input, enemies unfrozen and five fire calls yielded 540 draws and 13 SD updates. Median capture-to-result time was 1.237 s. The 20.7 s recording uses scripted poses and holds enemies still until 14.5 s, then unfreezes them and fires twice. Canvas capture affects performance. Playback holds each captured image until its next timestamp.

## Moving enemies and bullet time, December 22

Dream mode now starts in Blud's existing bullet time. Q toggles time and backslash toggles the image independently. Add `&dreamSlow=0` for the old normal-speed start, or `&dreamMotion=0` to isolate the camera-only reprojection with slow motion retained. Use one game tab at a time.

The forward pass supplies the resolved SDF mask. Each capture tags eligible pixels in the unused alpha byte and keeps a snapshot of the first ten drawn actors and their six body regions. Reprojection matches actor IDs and body regions, moves samples back to the captured pose, and checks actor ownership and depth. Head rotation uses the rig. Other regions use body yaw and region translation. Separately drawn mesh gear, large changes in pose, occlusion and movements beyond the old camera can still expose native shading. The preceding timings are for the earlier build.

The offline denoising study decodes both the noisy latent after step one and the scheduler's predicted clean sample. Only final images are published in the live build.

## Transitions and display, December 22

Press **Y** to switch modes. Allow a couple of SD updates after changing modes because one capture can still be in flight.

- **Blend** (default) reprojects the two latest paintings independently onto the current pose. The overlap eases over 55% of the last request time, capped at 1.2 seconds. Each projection contributes only on matching surfaces. Rejected samples leave the corresponding fraction of the live scene visible.
- **Echo 20%, 40% and 60%** use the same transition and mix up to the indicated fraction of the previous painting into the next capture in linear RGB where the surface matches. It keeps live geometry and depth. Watch for patterns accumulating.
- **Cut** uses the latest result immediately, with no feedback.

Use `&dreamMode=echo` (20%), `&dreamMode=echo40`, `&dreamMode=echo60` or `&dreamMode=cut` to start there. Neither blending nor feedback adds denoising steps. Independent reprojection follows actor motion, but a face invented in a different position can still dissolve or double. The worker still sees only 448 × 336. A 2× cubic reconstruction runs on the GPU once per completed painting. The live game composites into its usual 640 × 480 target before fitting the final canvas to the available 4:3 area. Use `&dreamSharp=0` to compare against the earlier scaling. The game's U upscaler is upstream of SD.

The offscreen shutter resolve previously set the canvas viewport to the internal render size. Chrome reproduced a 640 × 480 picture stuck in the corner of a 1120 × 840 canvas. Letting Three use the render target's own viewport fixes presentation. A Chrome test with an archived painting, VHS on and a 1200 × 840 window filled all 1120 × 840 pixels of the centered canvas. This is a presentation check, not a new inference benchmark.

## Feedback sweep, December 22

One staged soldier with kit and one zombie, poses frozen after initialization, camera moving closer and sideways before returning to its start. The four passes share their first painting and then use independent SD histories. The game captures all use the same seed, prompt and two-step worker. VHS is off. Each of 12 updates lasts one second in the comparison, with 14 rendered samples per update, a controlled 550 ms transition and no simulated inference delay during camera motion. Actual gameplay can show older projections and more holes.

When the camera first returns (update 11), the mean absolute change from the original SD result in 8-bit RGB levels is 1.81 for Blend, 12.46 at 20%, 17.14 at 40% and 28.51 at 60%. This measures how much the view changed, not quality. The camera path and actors were matched across passes but render inputs have small differences. In this setup, upper feedback levels developed a conspicuous red light on the wall and a green cast. Inspect the raw worker images for the lost soldier details before attributing them to pose tracking. Blend remains the default.

## Empty room experiment, December 22

[Room only](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamRoom=1&res=640&vhs=on&god=1) uses the same worker, seed, prompt, 2× reconstruction and Blend timing. Check for **SD Room** in the HUD. Remove `dreamRoom=1` to return to full-frame generation. Both use the forward renderer. Only run one active tab at a time.

The extra level draw runs after culling and before the live forward draw. A second camera copies the current eye pose and projection. This matters because Three caches shadow updates by camera and frame. With one camera the second draw reused actor shadows even after the geometry disappeared. The clean pass skips the SDF layer and hides actor meshes, held props and the shadow hull. Its color and depth drive capture and reprojection. Where live depth is closer, the live foreground stays untouched. Otherwise the current ratio of live to clean luminance attenuates the projected image, keeping cast shadows responsive. Native fallback already carries its shadows. There is one SD request stream and no second simulation step.

In a matched 12-update sidestep with a soldier and a zombie, mean absolute input RGB change since the first view when the camera returned at update 11 was 0.15/255 for the empty room and 16.34/255 for full-frame Blend. The comparison pauses actors for each paired draw, with 14 motion samples per second, one generation per second and 550 ms transitions. Smear and VHS are off. A separate 18 s real-time run with VHS on rendered 260 frames and received nine updates with no recorded WebGPU errors. The test ran at 640 × 480 internal resolution in an 832 × 624 browser view.

Limitations include native character materials, extra GPU cost, stale flashlight illumination, uncovered surfaces after a turn and occasional faces on the walls from the zombie prompt. Other moving level objects and effects can still enter the clean pass. The shadow ratio approximates attenuation and cannot transfer all colored or additive effects.

## Reusable zombie skins and reference captures, December 22

[Play the pair](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamRoom=1&dreamSkins=1&dreamPair=1&room=1&res=640&vhs=on&god=1) with the local servers above. Use one tab at a time. Drop `dreamPair=1&room=1` for the normal cast. Keep the pair and drop `dreamRoom=1` to let the model repaint those same skins along with the room. All options are for the forward development build.

- Option + Y toggles **studio** and **screenshot** on the current actors. The HUD shows the active skin. Plain Y still selects the transition.
- `dreamSkins=1` starts with the original generated pair under live lighting. `dreamSkins=photo` adds captured game color and light. Use `dreamVariant=pale` or `dreamVariant=red` to force one column. Otherwise the spawn origin picks a stable column.
- Shift + Y downloads the latest completed input and output with the capture camera as a PNG. Wait for a numbered result. The left half includes feedback if Echo was active. The right half is the native 448 × 336 result before reprojection, the held weapon and VHS. Room mode gives an environment reference. Full-frame mode gives a character reference. During a blend this can differ from the displayed mix.

The development atlas packs the original 1536 × 1024 painted pair above two cropped gameplay references. Head projection follows the skull rotation. Torso and limb samples use the rest-space anchor. The screenshot contribution fades toward side angles and is deliberately weak on arms. The material retains some captured contrast through live lighting. It can carry old VHS fringes and highlights around with it. Sides, backs, legs and fists are approximate. This experiment changes no geometry and makes no additional model calls per actor.

The matched 12 s clip pairs 168 poses, reusing each room generation across both looks at a controlled cadence. The VHS clip records 13 s elapsed with a tracked camera and slowed actor steps, 239 game draws and two fresh diffusion results. Room paint faded when the worker exceeded the freshness window. Treat the footage as an appearance study. Concurrent rendering made these timings unsuitable as a performance benchmark.

## Hybrid collection and replay, December 22

[Capture in the normal level](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamCollect=1&dreamSkins=1&res=640&vhs=on&god=1) or add `&dreamPair=1&room=1` to start facing two zombies. Wait for a close view and the capture counter. [Review locally](http://127.0.0.1:5581/dream-looks.html) in the same browser profile and origin. The gallery is a development page. Star a candidate to retain it, delete unwanted ones, or export a versioned JSON mapping. **Try in motion** replays the projection without the worker. Backslash reveals the underlying material. **+ Room** enables separate room diffusion. Use the browser Back button to return.

The worker already returns the source-resolution image. The capture buffer carries inverse depth and a spare byte per pixel. Its low nibble identifies a draw slot and the high nibble identifies a region in the snapshot. Only zombies with at least 1024 tagged pixels are saved. Each sample stores its pixel index, generated color with limb tag, and inverse depth in 12 bytes. The projection also needs the capture matrix and six-region pose. No screenshot, weapon, HUD or new inference call is needed. When animated, the lookup rejects other regions, scenery and depth mismatches. Unseen angles fall back to the current base skin. The head follows rig rotation, while moving arms are an approximation. Light is baked into the retained pixels.

Local IndexedDB holds at most 24 MiB of sample arrays and 48 unstarred looks. Metadata and the game's working buffers are separate. The oldest unstarred items expire first. Pinned looks can fill the budget, in which case new candidates are dropped. Saving is opt-in, requires motion tracking and only applies to full-scene generation. This build also maps both zombies' legs onto bare skin patches from their corresponding studio arms.

## Update 2026-12-22 — Manual zombie design

[Open Solo studio](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamManual=1&dreamSkins=1&room=1&frozen=1&res=640&god=1&vhs=on) with one frozen zombie in the Ring. The weapon is hidden. Move around to change the angle or lighting.

- **I** makes one generation. Wait for the number in the HUD. The projection holds until replaced.
- **O** stores that generation once in [Kept](http://127.0.0.1:5581/dream-looks.html#kept). Save before iterating. A reload discards the unsaved preview.
- **M** toggles motion. **Backslash** compares with the underlying material. **Shift+Y** exports a reference sheet.
- Review in the same browser and use Export on a card for a portable JSON copy of the mapped samples. Automatic Hybrid capture is still available separately.

The live worker uses seed 37. To vary a frozen subject the client cycles through nine horizontal offsets, shifts color and depth together and reverses the shift before display and storage. Keep the subject away from the far edges where the input wraps. Move the camera after nine tries. Dynamically changing light and motion also change the results.

[Archive](http://127.0.0.1:5581/dream-looks.html#archive) contains Pale, Ember and the black mask variation of Ember. The original temporary Chrome profiles were cleared. These are fresh projections from repeating the same staged test with the same model and seed. The archive is independent of browser storage. Each projection covers only the surfaces visible from its original camera. The transition to Studio on the sides, waist and limbs still needs cleanup.

## Update 2026-12-22 — What survived the skin experiments

**Start with the live room.** Regular Solo now starts at 640 × 480 and keeps the native painting. The original 448 × 336 projection remains available with **V**. The degraded photographic quality is part of the design. At full-body distance the few marks describing a face sometimes suggest a mask or a single eye. Closer framing tends to resolve into the familiar hollow sockets. Even then the live rolls gave us more interesting variation across the head, shoulders and torso.

| Experiment | What we saw and kept |
| --- | --- |
| From view 640 | More source pixels from the same camera. A close-up still crops the body. Keep this for a deliberate detail pass. |
| Offscreen portrait | A 448 × 640 body and 320 × 320 face made framing independent of the player. The separate face often normalized the features we liked. Looser wording and varying eye prompts did not reliably restore the variety. Both high-resolution modes keep the optional face controls. |
| Back to the live view | We preferred the results when camera distance, room and flashlight could influence the roll. These changed together. We have not isolated lighting from size, context or framing. |
| Hollow cleanup | A broad repaint lost contrast, pale flesh and cheek highlights. Smoothing the collar removed distinctive red striations. Keep the original front and blend in generated material around the neck, sides and back. Let the cheek extend slightly around the head. Suppress the buried intact skull in this comparison to stop the temple interference during rotation. |

The archive now has five takes. Pale, Ember, Ember · black mask, Hollow · first pass and Hollow · teeth can all replay without SD. The Hollow comparison puts the projected take on the left and the cleaned material on the right. Its atlas is specific to that take. A single capture still cannot supply a true back view.

### Moving and shooting the subject

The new solo capture tracks upper and lower limb segments separately. This improves registration during motion, but extreme bends and newly exposed sides can reveal the fallback skin. Older captures still use their original regions. Press **M** for motion and the **backtick** key after a kill to restore a frozen subject with the current roll and camera.

A crowned belly wound looked like raised red petals because the original skin could still cover the opening. The projection now checks live visual wounds as well as depth. Inspect the dark center and exposed rim after a hit, then turn the light away. Preserve that live material path in any future relighting experiment.

### Relighting the same take

**L** cycles the painted Scene, the baked Sprite over a live room, and Lit. The first brightness floor left pale paint glowing with the flashlight off. Lit now uses the real cone, range, intensity and color, estimates the posed surface normal from depth, and uses live shading for room tint and wet highlights. This keeps light moving across the body while preserving the baked photograph. Some source shadows remain.

Soft lifted too much shadow detail. Contrast uses luminance and peak channel together to keep saturated reds legible. Pale ridges catch the edge of the beam before darker tissue. **Option+L** (Alt+L) opens the [lighting controls](../../../scripts/character-skin-lab/README.md#tune-lit-on-one-roll). Try **F** off to tune room fill, sweep across the chest to judge edge contrast, then **Shift+L** to compare Soft. The curve belongs to the browser preview. Saving and exporting retain the original samples.

### What changed after the paired lighting study

The [681-parameter network](../../../scripts/character-skin-lab/relighting.md) learned from matching renders of a fixed subject and camera with different lamp positions. It adjusts the beam response in WGSL. Aiming straight at the original pose can make the change subtle because the source already contains frontal light. Sweep the beam sideways and compare with **N**. **B** enables Hybrid to preserve the original photograph in the beam center while adding moving highlights. The blood mask uses red pigment as a proxy and can catch red skin too. The live wound mask still wins.

The chosen starting point is Neural with Contrast, 2.1× darkening and 4× brightening. [The full slider settings](../../../scripts/character-skin-lab/README.md#tune-lit-on-one-roll) include a separate +0.85 EV lift for blood. Bright areas can clip at 4×. The Trained preset returns both strengths to 1×. Reset all restores the chosen slider defaults. Browser overrides survive an update.

### Framing, resolution and the shoulders

The 640 × 480 rolls were a clear improvement over 448 × 336. 896 × 672 and 1024 × 768 give the model more pixels for distant subjects, but individual designs vary. A higher input size keeps the game camera and framing. Compare native and reduced color on **one roll** with **V** before judging changes in sampling. Switching resolution keys makes a new design.

In one close-up, a Lanczos 3 reduction reduced reconstruction RMSE from 17.55 to 16.32 on 2,984 interior face pixels on a 0–255 scale. This modest improvement still left visible detail missing. We kept native color as the default and preserved the existing reduced preview for comparison. Live Solo uses the same 448 × 336 visibility checks for both views. Saving a native take retains matching native depth and region tags.

A hanging-arm capture exposed a gap by the collarbone when the zombie reached forward. Starting in the reaching pose showed more of that area in the source view. **M** tests the result through the walk and arm swing. This choice depends on the character and its intended movement.

### Kept crowd

[Open the crowd](../../../scripts/character-skin-lab/README.md#try-several-looks-together) in the browser profile that holds the saves. Each zombie gets a stable layer on spawn. The renderer uploads color once per look into a texture array, retains each source camera and depth grid, and draws the cast in one pass. It recovers the source lamp position from each perspective matrix. Legacy captures use the original limb regions. Articulated captures keep the separate forearm and shin mappings. The largest color layer determines allocation for every layer, including doubled portrait colors.

Chrome WebGPU smoke testing used four saved test rolls and four archived takes in a separate profile. We checked Neural, Lit, Sprite, motion and frozen reset. The earlier texture sampling microbenchmark excluded the complete game shader. The full moving-crowd performance comparison is deferred. Texture-only timings cannot establish the frame cost of Neural.

### Soldier body study to try next

Keep the soldier's mesh kit and shotgun unchanged. For the SDF texture capture only, hide both so plate edges and the weapon cannot become baked into exposed skin. Start with an upright, relaxed A-pose, upper arms about 30–35° away from the sides, slightly bent elbows, hands clear of the hips and feet shoulder-width apart. The current rest upper arms sit only 8° out. A wider gap should expose the inner arms and trouser sides without stretching the shoulders as far as a T-pose.

Check a front view first. Restore the kit and test the carry and aim poses before refining. Look for gaps under the pauldrons, around the elbows and wrists, and above the knees. Add side and rear views if needed. One front projection cannot cover the back. This is a proposed capture test. Soldier assets and the existing skin-detail setting are unchanged.
