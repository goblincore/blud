# Dynamite and gibbing reference

The SDF FPS owns all live behavior. The original sprite port is available
at Git revision `d6d76867b`. Inspect a historical file with
`git show d6d76867b:src/sim/projectile.ts`. To run the old version, use a
separate checkout of that revision and follow its README for local assets.

## Current code

Paths start at [src/lab/sdf-zombie/](../../src/lab/sdf-zombie).

| Behavior | Data and pure logic | Game wiring |
| --- | --- | --- |
| Charge, throw and overcook | `dynamite-tuning.ts`, `fpv.ts` | `webgpu/game-dynamite-throw.ts` |
| Bounce, impact grace and fuse | `dynamite-flight.ts` | `webgpu/game-dynamite-step.ts` |
| Blast radius, damage, launch and air versus ground burst | `explosion-tuning.ts`, `explosion-aoe.ts` | `webgpu/game-dynamite-step.ts` |
| Gib launch and chunk motion | `gib-launch.ts`, `gib-chunks.ts` | `webgpu/game-gib-actor.ts`, `webgpu/game-gib-spawn.ts` |
| Trails, splats and gib bursts | `blood-tuning.ts`, `blood-sim.ts` | `webgpu/game-bleed.ts` |

## Calibration

- The thrown bundle charges for 2 seconds across a 6–28 m/s launch band
  with a 30° lob. The primary impact backup fuse is 5 seconds.
  `dynamite-flight.ts` steps at 120 Hz in metres and seconds.
- The standard explosion uses the original `explodeInfo[1]` values.
  The radius is 150 Build units at 256 units per metre. The resolver applies
  an 8× radius scale, giving 4.6875 m, and measures distance to body surfaces.
  The historical `dmgType` field supplies the 900 impulse.
- `GIB_THRESHOLD` is 160 damage. `gib-launch.ts` keeps the original fixed-point
  rounding order for independent per-piece spread.

The [weapon and damage notes](../tuning-sources.md) and [gib notes](../tuning-sources-gibs.md)
record the original units and sources.

## Historical files at `d6d76867b`

| Behavior | Legacy source |
| --- | --- |
| Weapon input / charge / throw presentation | `src/game/weapons/dynamite.ts`, `src/game/weapons/flare.ts`, `src/game/weapons/stuck-flare.ts`, `src/game/weapons/muzzle-pos.ts` |
| Authoritative flight / fuse / impact | `src/sim/projectile.ts`, `src/sim/thing.ts` (coordinated by `src/sim/step.ts`) |
| Explosion / player damage | `src/sim/explosion.ts` |
| Enemy / gib / VFX integration | `src/main.ts`, `src/game/gibs/{index,chunks,particles,decals,ground-flame,tuning}.ts` |
| Death / gib decisions + source tables | `src/game/notblood/{death-outcome,outcome-adapter,notblood-tables.gen}.ts` |
| Tuning constants (both general + enemy tables) | `src/game/gibs/tuning.ts` — imports `notblood-tables.gen.ts` |
