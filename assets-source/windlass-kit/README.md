# Windlass

## Iris captures

Four takes from 30 December 2026 are in the [Archive](http://127.0.0.1:5593/dream-looks.html#archive).
These links use the Windlass lab on 5593. In a clean checkout, run
`npm run dev:skins` and choose **Frozen** in the gallery on 5581.
Playback needs neither the SD worker nor the original browser collection.

| Local time | Replay | Views | Detail |
| --- | --- | --- | --- |
| 8:41 AM | [Lace](http://127.0.0.1:5593/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0&dreamLook=mauler-windlass-iris-lace) | Front | Fine strands around the jaw. |
| 8:44 AM | [Hub](http://127.0.0.1:5593/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0&dreamLook=mauler-windlass-iris-hub) | Front and two rear angles | The same front as Lace, with a metal hub between the shoulders. |
| 8:48 AM | [Halo](http://127.0.0.1:5593/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0&dreamLook=mauler-windlass-iris-halo) | Front | A bright central eye framed by long rays. |
| 1:59 PM | [Rib](http://127.0.0.1:5593/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0&dreamLook=mauler-windlass-iris-rib) | Front and two rear angles | Ribbed chest and cords running down the back. |

![Three distinct Iris fronts, with Lace and Hub sharing the first](iris-fronts.png)

![Hub and Rib viewed from behind](iris-backs.png)

Use **Shift+J** to turn and **M** to move. Try **Shift+B** with the worker
running to reroll the rear cameras while keeping the front. **O** saves
a separate copy in Kept.

Iris carries its single eye on the end of the snout. The head follows the
gait so the eye looks ahead as the creature moves. The cannon still uses
a short melee hook. The [movement and attack work](../../docs/tasks/characters.md#windlass--iris)
is open.

## Raker, Orb, Iris and Augur

[Open Iris](http://127.0.0.1:5593/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0&dreamManual=1&spawn=windlass-iris&dreamNative=1)
for the slit pupil set into the star of sensory rays.
[Open Augur](http://127.0.0.1:5593/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0&dreamManual=1&spawn=windlass-augur&dreamNative=1)
for the hooded eye above a lower, flatter fan. Both use the same
`/cyclops` body prompt.

On **Iris**, press **I** to paint the whole creature, then **Z** to
reroll its face with the body held. **Shift+M** compares that portrait
with the face from the body pass. **O** saves the selected version.
Both passes leave only the slit pupil exposed. The surrounding eye and
feelers can change color or disappear entirely in the painting.

The mask follows the clamped skull. If you resculpt `nasal_eye()`, check
the pupil offset from the skull pivot in `game-dream.ts` and the radii in
`preserveKit` in `dream.wgsl.ts`. Iris saves without a pupil position retain
their original protection.

[Open Raker](http://127.0.0.1:5593/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0&dreamManual=1&spawn=windlass-raker&dreamNative=1)
for the star-nosed mole with twenty sensory rays and two clouded eyes.
[Open Orb](http://127.0.0.1:5593/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0&dreamManual=1&spawn=windlass-orb&dreamNative=1)
for the single amber eye and smaller rooting snout. All four heads carry their
eyes on the skull mesh. Raker, Orb and Augur keep their full sculpted
head parts visible through the paint. The gallery preserves the same
protected pixels as the live preview.

```sh
for head in raker orb iris augur; do
  npx tsx scripts/windlass-skin.ts "windlass-$head"
  blender -b -t 3 --python-exit-code 1 -P assets-source/windlass-kit/bore.py -- "$head"
  npx tsx scripts/blender-kit.ts "windlass-$head" ".lab-tmp/windlass-$head-parts.glb"
done
```

## Bristle

[Open Bristle in the studio](http://127.0.0.1:5593/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0&dreamManual=1&spawn=windlass-bristle&dreamNative=1).
The forward snout has a pair of dark nostrils, the cheek tusks have
separate roots, and the short teeth sit under a heavy lip. Bristle shares
Bore's cannon, winding gear and gait. It has its own body, kit and save ID.
[Paint back](../../scripts/character-skin-lab/README.md#paint-the-back-of-a-creature)
works on both sculpts and their saved fronts.

```sh
npx tsx scripts/windlass-skin.ts windlass-bristle
blender -b -t 3 --python-exit-code 1 -P assets-source/windlass-kit/bore.py -- bristle
npx tsx scripts/blender-kit.ts windlass-bristle .lab-tmp/windlass-bristle-parts.glb
```

## Bore

[Open Bore in the studio](http://127.0.0.1:5593/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0&dreamManual=1&spawn=windlass-bore&dreamNative=1)
or [orbit the sculpt](http://127.0.0.1:5593/sdf-lab-webgpu.html?character=windlass-bore&sculpt=1).

The [body and face](../../src/lab/sdf-zombie/characters/windlass-bore.blob)
follow Maw. A high arch of teeth hangs from a low brow above the split
breastbone. The [bake](../../scripts/windlass-skin.ts) follows Furrow's
curved cuts across the shoulder and chest. [Bore's kit](bore.py) carries
Spindle's pale braces and long finger bones into a larger elbow cannon.
Its muzzle faces forward under the ribs. The attack remains a short
right hook. The cannon has no projectile behavior.

Bore saves start with `mauler-windlass-bore-`. Select **Bore studio** for
a new take. Select **Frozen** on an archived take to see its original body.

```sh
npx tsx scripts/windlass-skin.ts windlass-bore
blender -b -t 3 --python-exit-code 1 -P assets-source/windlass-kit/bore.py
npx tsx scripts/blender-kit.ts windlass-bore .lab-tmp/windlass-bore-parts.glb
LAB_TMP=.lab-tmp LAB_VITE_PORT=5593 LAB_CDP_PORT=9257 BLOB_SCULPT=1 \
  BLOB_DIST=2.32 BLOB_TARGET_Y=1.08 BLOB_TARGET_Z=.2 BLOB_PITCH=.055 \
  npm run blob:shot -- windlass-bore .lab-tmp/bore-turn 8
```

## Yoke captures · 27 December 2026

![Five Yoke captures at matching heights](yoke-looks.jpg)

All five [archived looks](http://127.0.0.1:5593/dream-looks.html#archive)
use Yoke's original rest pose. Their filenames start with `mauler-windlass-yoke-`.

| Time | Look | Width | What to compare |
| --- | --- | ---: | --- |
| 1:37 PM | Fault | 1024 | Branching clefts in the shoulders and thighs |
| 9:55 PM | Spindle | 640 | Splayed metal elbow braces and four exposed finger struts |
| 9:57 PM | Stare | 1024 | Round eyes above the mouth and a ribbed tool |
| 10:01 PM | Furrow | 1024 | Nested crescents in the deltoids and tightly layered chest fibres |
| 10:02 PM | Maw | 1024 | Ragged upper fangs and paired breast muscles tapering into a loop |

## First Windlass captures · 27 December 2026

![Harp, Roar, Piston, Sinew and Ring in capture order](looks.jpg)

Open [Archive](http://127.0.0.1:5593/dream-looks.html#archive) and choose **Frozen**.
The five [captures](../../public/assets/character-skin-lab/) replay on the first Windlass.
Each file preserves the camera, pose, colour and depth samples. The strip above
fits the visible samples to each frame. A turn reveals the unpainted back.

| Time | Look | Width | What to compare |
| --- | --- | ---: | --- |
| 12:18 | Harp | 640 | Long tendons stretch down past the pelvis. |
| 12:20 | Roar | 1024 | An open mouth above broad, finely layered chest muscles. |
| 12:26 | Piston | 1024 | The elbow folds around a short ram. Steel caps curl under the opposite hand. |
| 12:27 | Sinew | 1024 | Two chest fans pull apart above a sling of exposed abdominal tendons. |
| 12:30 | Ring | 1024 | A round bite and long clefts through both thighs. |

## Yoke

[Open the manual studio](http://127.0.0.1:5593/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0&dreamManual=1&spawn=windlass-yoke&dreamNative=1)
or [orbit the unpainted body](http://127.0.0.1:5593/sdf-lab-webgpu.html?character=windlass-yoke&sculpt=1).
The [second sculpt](../../src/lab/sdf-zombie/characters/windlass-yoke.blob)
takes its anatomy from Sinew and its [hardware](yoke.py) from Piston.
The shoulders rise around short swept horn roots. The outer lip of each
breast muscle runs down to a pair of cords, which cross at the pelvis.
The fan on the back folds around the original winding gear.
New saves use `mauler-windlass-yoke-` so the studio can restore this shape.

```sh
npx tsx scripts/windlass-skin.ts windlass-yoke
blender -b -t 3 --python-exit-code 1 -P assets-source/windlass-kit/yoke.py
npx tsx scripts/blender-kit.ts windlass-yoke .lab-tmp/windlass-yoke-parts.glb
LAB_TMP=.lab-tmp LAB_VITE_PORT=5593 LAB_CDP_PORT=9257 BLOB_SCULPT=1 \
  BLOB_DIST=2.12 BLOB_TARGET_Y=1.08 BLOB_TARGET_Z=.13 BLOB_PITCH=.055 \
  npm run blob:shot -- windlass-yoke .lab-tmp/yoke-turn 8
```

## First sculpt and shared controls

[Open the manual studio](http://127.0.0.1:5593/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&frozen=1&god=1&vhs=off&dreamSlow=0&dreamManual=1&spawn=windlass&dreamNative=1)
in Chrome. Click in, press **I** for a 640-wide take or **Shift+I** for
1024. **Z** tries a separate face. **O** saves the visible take to
[Kept](http://127.0.0.1:5593/dream-looks.html#kept). **M** toggles
movement. **L** cycles Scene, Sprite and Lit. Backslash shows the base.

Use the same Chrome profile and origin to see your takes. Export from Kept
before switching ports or clearing site data. Each projection records only
the surfaces visible to the camera. Its ID starts with `mauler-windlass-`
so the studio can reload the Windlass skeleton and keep its captures out
of zombie crowds. The default Mauler studio still opens Iron.

[Orbit the unpainted sculpt](http://127.0.0.1:5593/sdf-lab-webgpu.html?character=windlass&sculpt=1)
with the key light over your shoulder. Drag to rotate, scroll to zoom and
press Space to walk in place or return to rest.
[Play the arena](http://127.0.0.1:5593/sdf-game.html?level=arena&spawn=windlass&vhs=off)
to try the heavy stride and the Butcher's right-arm attack. Backtick respawns it.

### Rebuild the first sculpt

Run from the repository root. For a new session with the local SD 1.5
environment installed, start the [skin lab](../../scripts/character-skin-lab/README.md)
on its own pair of ports.

```sh
BLUD_SKIN_PORT=5593 bash "scripts/character-skin-lab/Start Lab.command" --no-open
```

The [body](../../src/lab/sdf-zombie/characters/windlass.blob) carries the
silhouette and a thin core inside the press. The [bake](../../scripts/windlass-skin.ts)
lays the fibre direction, relief and overhead light along nine cylinders.
The rolled shoulder blades frame a ratchet on the spine. Its hoses disappear
under the nape so the arms can swing freely. Refit the mesh roots in
[build.py](build.py) after moving a joint and rebuild both assets.

```sh
npx tsx scripts/windlass-skin.ts
blender -b -t 3 --python-exit-code 1 -P assets-source/windlass-kit/build.py
npx tsx scripts/blender-kit.ts windlass .lab-tmp/windlass-parts.glb
LAB_TMP=.lab-tmp LAB_VITE_PORT=5593 LAB_CDP_PORT=9257 BLOB_SCULPT=1 \
  BLOB_DIST=2.29 BLOB_TARGET_Y=1.14 BLOB_PITCH=.04 \
  npm run blob:shot -- windlass .lab-tmp/windlass-turn 8
```
