# Blud source map

[Game and lab source](../../src/lab/sdf-zombie) · [Module index](module-index.md) · [Task board](../../TASKS.md)

All game paths below are relative to `src/lab/sdf-zombie/`. Search the
[generated index](module-index.md) by behavior or filename before opening
a large entrypoint. The first sentence of each module header supplies its entry.

## Follow a frame

1. `index.html` sends the root URL to `sdf-game.html`, defaulting to Night Train.
   Direct visits to `sdf-game.html` keep the ring testbed.
2. `webgpu/game-main.ts` boots the game, assembles `GameContext`, wires input
   and calls the feature setup modules. `webgpu/game-render-warmup.ts` runs
   the loader gate and background compiles. `webgpu/lab-renderer.ts` owns the
   WebGPU renderer and frame scheduling for the game and labs.
3. `webgpu/game-tick.ts` orders simulation work. Follow its calls into the
   feature modules, then look in the matching `webgpu/game-state-*.ts` slice.
   `webgpu/game-loop.ts` handles game rules such as death, pickups and restart.
4. `webgpu/game-render-frame.ts` syncs the camera and skeletons before the
   renderer choice. The default forward path (`legacy` in switches) prepares
   lights in `game-render-forward-lights.ts`, then `game-render-forward.ts`
   submits the crowd and chunks to `sdf-layer.ts`. Deferred rendering is opt-in.
   `webgpu/zombie-gpu.ts` sets up body rendering and `webgpu/march/` holds WGSL.
5. `webgpu/game-seams-*.ts` exposes controls and diagnostics on `window.__sdfGame`
   for the scripts in [scripts/](../../scripts). Tests sit beside their modules.

## Trace a tick

The [schedule](../../src/lab/sdf-zombie/webgpu/game-tick.ts) and its
[order and timing tests](../../src/lab/sdf-zombie/webgpu/game-tick.test.ts)
are the starting points for a change that spans systems. The following modules live in `webgpu/`.

- `game-player-movement.ts` moves the player before doors and enemies step.
  `game-actor-visibility.ts` selects bodies even on frozen frames.
  `game-actor-step.ts` coordinates the crowd. For one enemy, start with
  `game-actor-contract.ts` and follow the relevant method into `game-actor.ts`.
  Furniture routing and melt geometry live in `game-actor-navigation.ts` and
  `game-actor-melt.ts`.
- `game-weapon-step.ts` handles aim and weapon clocks. `game-shotgun-pose.ts`
  animates the reload and recoil. Player rounds use `game-pellet-hits.ts`,
  enemy rounds use `game-projectile-step.ts`, and `game-projectile-views.ts`
  updates the tracers after both.
- `game-gib-step.ts` advances chunks before `game-blood-step.ts` reads their
  positions. `game-camera-step.ts` applies hit feedback and synchronizes goo
  and motion blur with the final camera.

## Find a subsystem

| Change | Start here | Follow through |
| --- | --- | --- |
| [Movement and input](module-index.md#game-loop-and-player) | `webgpu/game-player-input.ts` | `webgpu/game-player.ts`, `bullet-time.ts` |
| [Weapon firing](module-index.md#game-weapons) | `webgpu/game-weapon-rig.ts` | `muzzle-pos.ts`, `webgpu/game-hit-trace.ts` |
| Dynamite and blast | `dynamite-tuning.ts`, `explosion-tuning.ts` | `dynamite-flight.ts`, `explosion-aoe.ts`, `webgpu/game-dynamite-step.ts` |
| [Actors and damage](module-index.md#game-actors-and-damage) | `webgpu/game-spawn.ts`, `webgpu/game-actor.ts` | `damage.ts`, `webgpu/skeleton-spike/` for mesh bones and organs |
| [Blood and gibs](module-index.md#game-blood-and-gibs) | `blood-tuning.ts`, `blood-sim.ts` | `webgpu/game-bleed.ts`, `webgpu/game-gib-spawn.ts` |
| [Levels](module-index.md#game-levels) | `webgpu/level-json.ts`, `webgpu/game-level.ts` | `level-materials/` for textures, panel worker and emitter layouts |
| [Lighting and rendering](module-index.md#game-rendering-and-lighting) | `webgpu/game-graphics.ts`, `webgpu/game-level-lights.ts` | `webgpu/game-dynamic-light.ts`, `webgpu/game-render-controls.ts` |
| [Replay and measurement](module-index.md#game-replay-and-measurement) | `webgpu/game-demo-replay.ts` | `webgpu/game-sim-state.ts`, `webgpu/game-telemetry.ts` |

## Authoring and assets

- `/sdf-lab-webgpu.html` uses `webgpu/lab-main.ts`. The separate WebGL lab
  (`/sdf-lab.html`) uses `lab-main.ts` and the `webgl/` renderer and effects.
- Character definitions live in `characters/`. Start with [character authoring](../../AGENTS.md#making-a-character).
  [Asset generators](../../assets-source) and [level tools](../../scripts/levels)
  produce runtime files under [public/assets](../../public/assets).
- [vite.config.ts](../../vite.config.ts) registers development endpoints,
  including the authoring saves in [src/lab/dev-save.ts](../../src/lab/dev-save.ts).
  [Setup](../../README.md#setup) covers optional local assets.

## Historical code

The sprite game and NotBlood simulation were removed in December 2026.
Older plans that proposed keeping a second executable are superseded.
For comparisons, use the [reference guide](../reference/legacy-dynamite-gibbing.md)
or `git show d6d76867b:src/main.ts`. The active FPS has no dependency on that tree.
