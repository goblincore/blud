# Blud source map

[Game and lab source](../../src/lab/sdf-zombie) · [Module index](module-index.md) · [Task board](../../TASKS.md)

All game paths below are relative to `src/lab/sdf-zombie/`. Search the
[generated index](module-index.md) by behavior or filename before opening
a large entrypoint. The first sentence of each module header supplies its entry.

## Follow a frame

1. `index.html` sends the root URL to `sdf-game.html`, defaulting to Night Train.
   Direct visits to `sdf-game.html` keep the ring testbed.
2. `webgpu/game-main.ts` boots the game, assembles `GameContext`, wires input
   and installs the draw callback. `webgpu/lab-renderer.ts` owns the WebGPU
   renderer and frame scheduling for the game and labs.
3. `webgpu/game-tick.ts` orders simulation work. Follow its calls into the
   feature modules, then look in the matching `webgpu/game-state-*.ts` slice.
   `webgpu/game-loop.ts` handles game rules such as death, pickups and restart.
4. `webgpu/sdf-layer.ts` orchestrates rendering. `webgpu/zombie-gpu.ts` sets up
   body rendering and `webgpu/march/` holds WGSL by stage. The default forward
   path is called `legacy` in renderer switches. Deferred rendering is opt-in.
5. `webgpu/game-seams-*.ts` exposes controls and diagnostics on `window.__sdfGame`
   for the scripts in [scripts/](../../scripts). Tests sit beside their modules.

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
