# A visible player body for free-camera views — what it would take (2026-12-01, not built)

Context: `game-seams-capture-views.ts` can now draw a replayed run from a camera away from the player's eye. The
player has no body, so from there the player is simply absent: the first-person weapon model is taken off the draw
(it would float in front of the capture camera), the torch and the muzzle light stay where the player aims. For a
watched dream sequence the owner may want the player seen from outside. Owner, 2026-12-01: "we do have a few goblin
models that represent the player character though i dont know if they are entirely ready as replacements for player
in terms of poses n such at the moment".

## What already exists that could stand in

- **The goblin character** (`characters/goblin.blob`, `goblin-home`, `goblin-cinematic`, `goblin-cinematic-home` in
  `character-registry.ts`), at human height since 2026-10-11 (1.70 m, the player's capsule is 1.75 m), with its kit
  (`goblin-kit.gltf`, the cinematic kit's teeth), its face sheet and expressions.
- **Its motion**: `GOBLIN_PROFILE` (`motion-profile.ts`) with a carry-style gait, and a held shotgun already proven in
  the lab: `shorty-double.glb` (the first-person gun) carries the grip locators `carry.ts` wants, and
  `holdPose('aim')` gives a shouldered aim at eye height (`docs/dev-notes/2026-10-02-goblin-shotgun/notes.md`). The
  in-game gait (`docs/dev-notes/2026-10-02-goblin-gait`) and the pose layer (`pose.ts`, held poses and timed clips).
- **The puppet pattern**: `goblin-puppet.ts` (the Flat's emergence) builds the goblin as a character view OUTSIDE the
  actor list, from the SDF layer's dependencies the way `game-spawn.ts` hands them to a body, poses it from a clock and
  places it with `setPlacement(position, yaw)`. That is the shape a player body needs: drawn, never simulated.

## What a player body would need

1. **A puppet driven by the player, not a clock**: each frame, place it at the player's feet and yaw (render-only,
   after the tick), drive the gait from the player's horizontal speed (`ctx.player.bobAmount` / the step distance
   already measured for the walk bob), and hold the `aim` carry with the gun pitched by the player's pitch.
2. **Shown only in a capture draw away from the eye** (`atEye(view)` false), hidden otherwise, so first-person play
   and the head-turn passes are untouched. It must stay out of `ctx.world.actors`, the cull sets and the state hash
   (the puppet already is).
3. **Its gun and muzzle**: the puppet holds the prop; the muzzle flash light stays the player's own (already moved to
   the player's muzzle in a capture draw). A flash sprite at the prop's muzzle on a shot is a small addition
   (`flashAge` is on ctx).
4. **What is not ready** (from the dev notes): the goblin's legs are the zombie shamble with carry arms, not a player
   run or strafe; firing, recoil, reload, jump, crouch and weapon switching have no third-person animation; the carry
   angles are the soldier's, untuned for the goblin's long arms; the first-person arms (`goblin-arm.glb`) are sized
   for the camera and are not the body's arms. Strafing and walking backwards would show the gait facing the wrong
   way until a directional gait exists.

## Cost

- **Code**: about a day for (1)-(3) on the puppet pattern (a `player-body.ts` adapter plus the capture seam showing it),
  plus look tuning; directional gait and fire/reload clips are separate animation work (days each, per the goblin
  refinement plan's phase 4).
- **Frame**: one more marched body (a goblin with kit) in capture draws only, the cost of one close enemy; nothing in
  normal play.
- **Risk**: the puppet must not join anything the simulation reads (no actor list, no crowd slot the cull feeds, no
  hull the sim queries); it is drawn, never stepped by the tick's actor loop. The replay's state hash checks that.
