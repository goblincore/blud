# The trooper: the soldier redone in the zombie variants' language

Owner, 2026-12-04: a new version of the soldier, closer to the zombie variants, on the same animations, with a
different armour mesh, face, skin and proportions. He picked "grafted + conscript" off the SD 1.5 concept sheet
(`concept.py`, painted over the soldier's bare rest views), and said the body should stay a thick brute.

- **Body:** `src/lab/sdf-zombie/characters/trooper.blob`. The soldier's skeleton and bone names, so the march, gun
  carry and injury code are the soldier's (`TROOPER_PROFILE` spreads `SOLDIER_PROFILE`). A forward hunch in the chest
  and neck, a trap hump, barrel chest, heavier legs, the soldier's olive trousers, dead grey skin.
- **Kit:** `assets-source/trooper-kit/` (Blender generators on `twinhead-kit/kit_sculpt.py`, built with
  `../butcher-kit/build.py`): carapace (ribbed breastplate + spined back plate), pauldrons, bracers, greaves with
  horned knee cops, clawed boots, a horned skull helmet. Every plate is fitted to `skin.json`, the marched skin
  written by `probe.ts --json`.

```
npx tsx docs/dev-notes/2026-12-03-trooper/probe.ts trooper --json      # after any trooper.blob flesh change
/Applications/Blender.app/Contents/MacOS/Blender -b assets-source/trooper-kit/trooper-kit.blend \
  --python assets-source/butcher-kit/build.py -- make_torso.py make_limbs.py make_head.py --export
npx tsx scripts/blender-kit.ts trooper assets-source/trooper-kit/trooper-parts.glb
```

Lessons so far: pauldron lames on a HANGING arm read as blades across the bicep, so the cap comes low instead; chest
ribs past ~95 deg run under the arm; a bare body's legs need ~12% more girth than the soldier's (his kit's knee plates
and boots were doing that work).

Still to do: the SD 1.5 face and body skin, a body normal map (muscle, veins), and the triangle budget (the kit is
~114k triangles at full detail).
