# Blud

Blud is a first-person shooter built with TypeScript, Three.js and WebGPU.
[Game source](src/lab/sdf-zombie) · [Repository map](docs/architecture/repository-map.md) · [Module index](docs/architecture/module-index.md)

## Setup

Use Node 22 and a WebGPU-capable browser.

```sh
npm ci
npm run dev
```

The default level is Night Train. The game loads its assets from
`public/assets/lab/` and `public/assets/levels/`. Wait for the loader to show
**READY** while the GPU compiles the first set of pipelines.

For optional development assets in a worktree, run
[`scripts/link-dev-assets.sh`](scripts/link-dev-assets.sh). It links existing
local files from the primary checkout. The WebGL lab uses a palette LUT at
`public/assets/post-fx/BLOOD.PAL.png`. Converted Doom maps and some test
effects also use local data. Never commit or ship extracted placeholders.
Production builds copy only the game content from `lab/` and `levels/`.
Use the dev server for lab reference images and palette grading.

## Run

| Command or URL | Destination |
| --- | --- |
| `npm run dev` or `npm run dev:fps` | Night Train |
| `/` or `/index.html` | Night Train unless a `level` is supplied. Other parameters and the fragment are preserved. |
| `npm run dev:skins` | [Character Skin Generator Lab](scripts/character-skin-lab/README.md) for zombie design and playback. Live generation uses an optional local SD worker. |
| `npm run dev:arena` | Single-enemy test arena |
| `npm run dev:doom` | E1M1, with a locally converted map |
| `npx vite` | Development server without opening a browser |

### Direct URLs

- `/sdf-game.html` — ring testbed, or add `?level=night-train` to play the train
- `/sdf-lab.html` — SDF zombie lab (WebGL/forward path, character tooling)
- `/sdf-lab-webgpu.html` — SDF zombie lab (WebGPU path, character tooling)
- `/sdf-bench.html` — SDF benchmark (`bench-main.ts`)
- `/sdf-lab-webgl-bench.html`, `/sdf-lab-webgpu-bench.html` — renderer benchmarks
- `/humanoid-sdf-spike.html`, `/sdf-hull-spike.html`, `/sdf-shell-spike.html` — authoring spikes
- `/normal-gradient-check.html`, `/shared-wounds-probe.html`, `/bounded-wounds-bench.html` — diagnostic probes

## Build and test

- `npm run build` type-checks the project and builds the game and selected labs.
- `npm run typecheck` checks TypeScript alone.
- `npm run test:changed` runs nearby tests and the source guards.
- `npm test` runs the quick Vitest suite. CI runs the full suite.

## Development

See the [task board](TASKS.md) and [agent instructions](AGENTS.md).
The original sprite port was removed. The [dynamite and gibbing reference](docs/reference/legacy-dynamite-gibbing.md)
maps its historical code to the SDF implementation.
