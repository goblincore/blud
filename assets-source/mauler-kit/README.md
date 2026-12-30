# Mauler

## Saved looks · 27 December 2026

All eight Iron captures are worth keeping. No final skin has been chosen.
The [motion study](#husk-motion-study) starts with the first saved look, Husk.

![Eight Iron Mauler projections in capture order, from Husk to Grin](iron-looks.jpg)

| Archive name | Capture width | What to compare |
| --- | ---: | --- |
| Husk | 1024 | The collapsed skull disappears into the shoulder mass. Long tendons continue into the fingers. |
| Rivet | 640 | The hard brow and metal jaw stand out under the red side light. |
| Tongue | 640 | A broad red tongue and uneven teeth break up the dark mechanical face. |
| Sawtooth | 1024 | Tight rows of teeth and deep sockets sit beneath a heavy brow. |
| Snarl | 1024 | The round bite and warm brown muscle grooves give the clearest clay reference. |
| Fly | 1024 | Tall, convex eyes suggest insect anatomy. Try compound facets while keeping the human teeth. |
| Split | 640 | A vertical wound opens almost the full height of the face. |
| Grin | 1024 | The last roll, #7. Pale staring eyes and a wide crooked grin give it a goofy edge worth preserving. |

Run `npm run dev:skins` and open [Archive](http://127.0.0.1:5581/dream-looks.html#archive).
Choose **Frozen** to compare poses, **M** to move or pause, and **Backslash** to
compare the projection with the base. The saved samples contain visible
colour, depth, camera and pose information. Each thumbnail above fits the
visible pixels to the frame. Camera distances vary. A turn exposes parts
of the underlying body outside the captured view.

The [archive files](../../public/assets/character-skin-lab/) named
`mauler-iron-*.json` use Iron. Tusk, Barb and Flayed use the original rig.
Keep these rest poses available when experimenting with new proportions.

## Rivet and Snarl in motion

Open [Rivet](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&god=1&vhs=on&dreamSlow=0&frozen=1&dreamChase=1&dreamLook=mauler-iron-rivet) or
[Snarl](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&god=1&vhs=on&dreamSlow=0&frozen=1&dreamChase=1&dreamLook=mauler-iron-snarl) and press **M** to chase or pause.
Use backtick to reset. To inspect the dip just before the swipe, use
`vhs=off`. Append `&dreamNeck=0` to compare the original projection.

The face follows the skull while the folds above the brow follow the spine.
When the head dips, the exposed neck takes its colour from a curved strip
of that look's own upper torso. This covers the gap in the frontal capture.
The two looks still use the original Iron geometry and have no rear views.

![Rivet and Snarl at the same point in each chase, before and after the neck fix with VHS off](neck-coverage.jpg)

## Husk motion study

[Start a full-speed chase with VHS](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&god=1&vhs=on&dreamSlow=0&dreamLook=mauler-iron-husk&frozen=1&dreamChase=1) or
[loop the swipe without VHS](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&god=1&vhs=off&dreamSlow=0&dreamLook=mauler-iron-husk&dreamRake=1).
Click to enter. **M** plays or pauses. **Backslash** switches the paint off
and on. **L** switches between Sprite and the relit view. Backtick resets.
The loop holds the Mauler in place and suppresses damage. In the chase, step
sideways just after the shoulder finishes winding back to try to dodge.

Both Mauler rigs use the [planted gait and swipe](../../src/lab/sdf-zombie/motion/mauler.ts).
In pursuit the shoulders roll down over alternate claws. Each hand braces
opposite a planted foot. The chest rises as the free arm swings through.
Cruise is 1.92 m/s with a 0.20 s step. The [16 ms shutter](../../src/lab/sdf-zombie/webgpu/mauler-shutter.ts)
follows fast arms and lower legs in the forward renderer. Append
`&maulerShutter=0` to compare the same run without it.

At full speed the Mauler starts drawing a claw back about 2.53 m away.
It keeps stepping through the 0.50 s wind-up, then drives straight along
its committed heading. The claw crosses the target 0.68 s into the 1.28 s
swing. Try stepping back or sideways as the arm comes forward. The trial
hit still deals 18 damage within 1.38 m. The studio links use god mode.

Only Husk replaces the [skull primitives](../../src/lab/sdf-zombie/characters/mauler-husk.head)
and jaw kit. [Compare the original Iron head](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0&dreamLook=mauler-iron-husk&dreamHusk=0)
with the same saved paint. The small high orbit, low hollow, split nose
and tucked lower jaw fit the 07:47 capture. Both versions have 43 field
primitives. The palm and thumb are flesh. The three hooks on each forearm
are separate meshes with air between them. The paint supplies the tendons.
Husk has bare wrists and an organic high eye. The cuff, skull hinge and
intake hoses are gone. Only the three exhaust stacks retain metal.

Husk keeps the original SD front. ImageGen supplied the
[back](../../public/assets/character-skin-lab/mauler-husk-back.png) and
[profile](../../public/assets/character-skin-lab/mauler-husk-side.png) from
matching game views and the saved front. The [loader](../../src/lab/sdf-zombie/webgpu/dream-husk.ts)
keeps the 1312 × 1199 and 1166 × 1349 sources intact and resamples each to
224 × 224 on replay. The body occupies about 250 rows in the saved front.
The [skin shader](../../src/lab/sdf-zombie/webgpu/dream-husk.wgsl.ts) maps each
axis independently in the capture pose and mirrors the profile across the
two flanks. The bare wrist supplies both forearms from behind so the old
painted cuff stays off the skin.

Append `&dreamHuskViews=0` to see the original samples without the rear
and side images. A strip of the captured shoulder wraps around the chest
under the deltoid when the upper arm lifts. The high eye follows the spine.
On Husk the skull and hump share a continuous patch of skin. The shader
blends their positions in the saved pose before sampling the paint. The
jaw carries the lower folds while the forehead stretches up to 7 cm on
the first stride. Each arm still projects separately. Check the high
socket during the dip and the shoulder at full wind-up with VHS off.
The [GPU test](../../scripts/character-skin-lab/husk.gpu.test.ts) checks
that both sides of the moving boundary sample the same patch.

The [projection tests](../../src/lab/sdf-zombie/webgpu/dream-husk.test.ts)
check the pivot against both rest bodies and the sample windows against
the saved depth tags. These coordinates belong to the 1024 × 768 Husk
capture. Pick new samples before using the technique on another look.
The refitted kit has 3,476 triangles. Rebuild it separately.

```sh
blender -b -t 2 --python-exit-code 1 -P assets-source/mauler-kit/iron.py -- --husk
npx tsx scripts/blender-kit.ts mauler-iron .lab-tmp/mauler-husk-parts.glb public/assets/lab/mauler-husk-kit.gltf
```

## Iron

[Open the unpainted studio](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamManual=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0).
Click to enter. Use **M** to move or pause and backtick to restore the frontal pose.
No worker is needed. [Orbit the rest body](http://127.0.0.1:5581/sdf-lab-webgpu.html?character=mauler-iron)
to inspect the back.

[The field](../../src/lab/sdf-zombie/characters/mauler-iron.blob) uses 43 primitives.
[The bake](../../scripts/mauler-skin.ts) draws tapered muscle groups on ten
rest-space cylinders. The first band holds tangent normals for live lighting.
The second adds bruise colour, dark creases and a soft overhead fill to the
flesh. The fill stays on the body as it turns. The light from the room and
flashlight still moves across the relief. Run the bake again after changing
the rig. Refit the jaw, hoses, stacks, cuff and claws in [iron.py](iron.py)
if the joints move.

```sh
npx tsx scripts/mauler-skin.ts
blender -b -t 3 --python-exit-code 1 -P assets-source/mauler-kit/iron.py
npx tsx scripts/blender-kit.ts mauler-iron .lab-tmp/mauler-iron-parts.glb
BLOB_DIST=2.14 BLOB_TARGET_Y=0.87 npm run blob:shot -- mauler-iron .lab-tmp/iron-turn 8
```

## Original studies

The first rest body lives in [mauler.blob](../../src/lab/sdf-zombie/characters/mauler.blob).
Open the archived studies to inspect it. New [Mauler studio](../../scripts/character-skin-lab/README.md#mauler-studio)
captures use Iron.

![Base body, Tusk, Barb and Flayed under the Ring flashlight](looks.jpg)

From left to right, the base body and three saved Sprite projections.
Tusk keeps the low brow. Barb adds a separate face pass and a second
arc of teeth. Flayed gives the shoulder caps the most readable muscle
bands. These are frontal studies. At a turn the back, horns and newly
exposed skin keep the original materials.

### Rebuild the original

From the repository root, bake the shoulder caps, forearm extensors, back,
thighs and calves from [mauler.detail](../../src/lab/sdf-zombie/characters/mauler.detail).
The ranges extend past the shoulder and wrist to include the caps and knuckles.
The atlas header stores all nine regions in one row.

```sh
npx tsx scripts/bake-body-normal.ts mauler 512 256 \
  --limb upperArm.l:-0.46:0.80:0.26:160 --limb upperArm.r:-0.46:0.80:0.26:160 \
  --limb foreArm.l:0:1.35:0.19:144 --limb foreArm.r:0:1.35:0.19:144 \
  --limb thigh.l:0:0.99:0.21:128 --limb thigh.r:0:0.99:0.21:128 \
  --limb shin.l:0:0.9:0.2:96 --limb shin.r:0:0.9:0.2:96
blender -b -t 3 --python-exit-code 1 -P assets-source/mauler-kit/build.py
npx tsx scripts/blender-kit.ts mauler .lab-tmp/mauler-parts.glb
LAB_TMP=.lab-tmp BLOB_DIST=1.94 BLOB_TARGET_Y=0.83 npm run blob:shot -- mauler .lab-tmp/mauler-turn 8
```

The live field has 39 primitives, including the two tiny face placeholders.
The 4,336 kit triangles carry the teeth, horns and claws. Each arcade rides
the skull. Moving a jaw or fist in the rest pose means moving the matching
roots in `build.py` and checking the side view for gaps. The hands and
lower jaw frame the opening even before painting. Keep the opening clear
so the worker receives a depth discontinuity behind the teeth.
