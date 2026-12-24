# Chaingunner study

Start Vite at the repository root. Open
[/sdf-game.html?room=1&gunnerFace=deadpan&god=1&vhs=on&fov=tight](/sdf-game.html?room=1&gunnerFace=deadpan&god=1&vhs=on&fov=tight).
Use `decayed` or `four` for the two other portraits. The dev-only Ring preview
spawns one gunner. Leave `res` unset for the upscaler. For regular gameplay
with the new character in zombie slots, use `?spawn=chaingunner` instead.
Existing Juggernaut spawns keep the original model.

The exposed body uses the soldier skull and the Juggernaut's heavy carry,
march, firing and injury tuning. Only the helmet has a plate. The eight-point
plate checks the rest-space skull hit, so an exposed face remains vulnerable.
The helmet follows the rigid face pose via kitFrames. The raw rig tip dives
below the face's pitch limit during heavy carry.

## Rebuild from repository root

```sh
mkdir -p .lab-tmp
blender -b --factory-startup --python-exit-code 1 -P assets-source/chaingunner-kit/build.py
npx tsx assets-source/chaingunner-kit/wear.ts
npx tsx scripts/blender-kit.ts chaingunner .lab-tmp/chaingunner-parts.glb
npx tsx scripts/make-juggernaut-chaingun.ts --chaingunner
node assets-source/chaingunner-kit/faces.mjs
npx tsx scripts/bake-body-normal.ts chaingunner 512 256 --limb upperarm.l:-0.333333:1:0.15:128 --limb forearm.l:0:1:0.12:64 --limb upperarm.r:-0.333333:1:0.15:128 --limb forearm.r:0:1:0.12:64
node assets-source/chaingunner-kit/skin.mjs
```

The first three build commands after directory setup rebuild the wearable kit.
Blender unwraps each piece in its rest pose. `wear.ts` bakes the enamel,
oxidation, stitching and scuffs into a common set of colour, normal and
metallic/roughness maps. Keep all three `chaingunner-kit-*.png` files beside
the glTF. The optional `surface` section of the normal atlas descriptor tells
the compiler to set `authoredPBR` so the renderer keeps the baked finish.
Check the helmet badge and toe caps under the flashlight after rebaking.

The chaingun generator embeds the colour and metallic/roughness maps from
`scripts/lib/chaingunner-metal.ts` in the GLB. The receiver and belt stay
fixed while the `Barrels` node spins about local Z. Keep the bore lips at
the muzzle locator (0.410 m). Omit `--chaingunner` only when intentionally
rebuilding the original Juggernaut prop.

All three portraits share the same body. The blob palette controls the
response to light. Run the last two commands together to regenerate the skin.
`skin.mjs` adds muscle relief and mottled colour to the fresh v2 bake.
The final v3 PNG has normals above colour, with the JSON describing the
original projection regions for each half. The chaingunner preview URLs
enable the colour band automatically. Use `?bodycolour` when testing a
placement outside those URLs.

The projection tables in `faces.mjs` fit the archived Soldier Studio portraits
to the same brow, eyes and jaw. The script prints each decal's mean for
`chaingunnerFace` in `character-registry.ts`. Keep the eye centres aligned
when changing a table. The red-dominance mask also drives eye damage.

After a body edit, inspect the new character's pack snapshot and run the
kit shedding, game-actor-juggernaut and skull fit tests. Check the helmet
brim during a burst and both grips from the side in the Ring.
