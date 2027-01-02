# Organic wounds (2027-01-02)

Can gun wounds be as organic and varied as the chainsaw's? Yes: see `?woundlook=`. Nothing changes without it.

## Why today's wounds look the same

- The crown and the hole's edge take their noise from the wound's radius. Same round, same size, same shape: ten splash
  hits give ten near-identical craters.
- The crown is a few broad, even lobes round a perfect circle. Pellets, slugs, flail and blasts leave clean holes.
- The saw has many flaps about 3 cm wide, uneven height, dark gaps and raw relief, along a line that is not round.

## What carries over

| Ingredient | General? | Cost |
| --- | --- | --- |
| Outline: long axis, splits, ragged edge | yes | a few operations per wound row, no extra rows |
| Flaps: fixed grain, uneven height, lean, curl | yes | the main cost: longer walks near the lip |
| Strands across the hole | yes | small; part of the same wound term |
| Raw colour and wet relief | yes | at the hit only |
| Seed per wound | yes | none per frame; worked out at upload |
| Two facing walls along a slot, growth in place | saw only | not used |

The per-ingredient column is read from the code. Only whole looks were measured.

## Cost

Zombie, 1280x720, `scripts/wound-look-cost.mjs`, ripped looks against `today` on the same wounds:

| Distance | Steps, one splash | Steps, five pellets | Wound rows folded, five pellets |
| --- | --- | --- | --- |
| 0.55 m | +2 to 9% | +21 to 22% | +39 to 43% |
| 1.2 m | +1 to 4% | +6% | +14% |
| 3 m | +3 to 6% | +15 to 17% | +55 to 60% |

**No reliable milliseconds.** Load average was 4 to 22. One splash run gave +0.5 to +2.5 ms at 0.55 m and +0.4 to
+1.7 ms at 1.2 m; in every later run the march pass timing collapsed to about 0.1 ms and is not usable. Measure again alone.

## Checked

- Zombie, imp and soldier; splash, pellets, slug; head on zombie and soldier; flail and blast on the zombie.
- Living and dead zombies, marched and drawn as meshes. No clipped flaps or holes seen in those pictures.
- A test compares the sphere march with a fine walk of the field: under 1% of rays miss.

## Known problems

- Close pellets still touch. Their holes now read apart; `calm` keeps them lower.
- Small red specks on an arm hanging beside a torso wound.
- White streaks below wounds on the skinned zombie. Today's wounds have them too; the unskinned body does not.
- The soldier's plate hides most of a torso splash.
- A corpse keeps the look it was baked in.

## After the first playtest

Pale patches appeared as limbs moved or the player stepped back, and not under a flesh shader. Three causes:

- What lies beside a wound (`ripSide`) was read off the pose, so a passing arm cut the flaps off. Now read at rest.
- The rule that stops the torch bleaching skin between flaps (`light/compose.wgsl.ts`) knew only the crown's flaps.
  `crwAtC` now holds the ripped ones too. Flesh shaders light flesh their own way, which hid it.
- A pellet's flaps were told from skin by how far off the skin the ray stopped, which grows with distance. The torn
  ring is now found by place (`gRipRing`).

`scripts/wound-look-moving.mjs` and the `far` set of `wound-look-capture.mjs` check these. Costs above predate them.

## White rings round plain holes

The SD skin is laid over the body after the march (`skinCoverage`, `dream.wgsl.ts`). Round a wound it was cleared to
1.08 radii plus 5 mm and faded back in by 1.5. That leaves room for a crown's flaps, but a plain hole has whole skin
there, so the pale original body showed as a ring. With `?enemySkins=original` the whole body is that colour.

- A plain hole's paint now returns by 1.1 radii, as a face's did already. Crowns, flail tears, stumps and ripped
  wounds keep the wide clearing (`poseWounds`, `dream-motion.ts`).
- The hair of bare body left at the edge is stained with blood (`holeRim`), only where the pixel is pale.
- Tried and dropped: painting further in by distance (the hole's wall is one radius from the centre too, so paint ran
  into the hole), and by captured depth (the live body differs from the capture by over 1 cm on whole skin).
- A broken skin shader fails silently in the captures: the enemy simply loses its skin.

## The crown bleaching with distance

`?crowndebug` shows it. Up close only the flaps count as crown (green) and the soaked skin between them as stain
(blue). The test widens with the march's footprint, so from about 2 m the whole ring is green. A crown hit takes wet
highlights and none of the stain's shelter from the torch (`light/compose.wgsl.ts`), so the ring went white.

- Crown hits now redden over 0.8 to 1.8 m (`CROWN_FAR`). The wet white glints stay up close. Ripped flaps share this.
- Tried and dropped: a fixed 4 mm test. It flattened the crown from 1 m and was patchy again from 3 m.

The `far`, `farhead` and `farsaw` sets of `wound-look-capture.mjs` check it.

## Retake the pictures

With `LAB_VITE_PORT` and `LAB_CDP_PORT` set to a running vite and Chrome (`scripts/lab-servers.sh`), one tab at a time:

- `LIVE=today,torn,burst,gash,mixed node scripts/wound-look-capture.mjs <out> torso,pellets,slug zombie woundlook=today`
- `node scripts/wound-look-bodies.mjs <out> zombie mixed dead`
- `node scripts/wound-look-cost.mjs zombie splash 3`
