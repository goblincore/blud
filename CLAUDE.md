# Blud — Claude Code project context

Blud is the SDF FPS under [`src/lab/sdf-zombie/`](src/lab/sdf-zombie).
This directory includes the game, labs, character tools and benchmarks.
The sprite port survives in Git history at `d6d76867b`. The FPS uses the
forward renderer by default (`legacy` in switches). Forward rendering is under
active development. Deferred rendering (`?renderer=deferred`) was an experiment
and is no longer under development.

## Start here

- **Status board:** [`TASKS.md`](TASKS.md) — the task wiki's front page: in flight, next, and an index
  of area pages under [`docs/tasks/`](docs/tasks/) (levels, characters, combat and gore, rendering,
  engineering, backlog). Keep the front page short; detail goes on the area pages.
- **Which module owns what (generated, one line per module):** [`docs/architecture/module-index.md`](docs/architecture/module-index.md)
- **Source map:** [`docs/architecture/repository-map.md`](docs/architecture/repository-map.md)
- **Legacy dynamite/gibbing reference:** [`docs/reference/legacy-dynamite-gibbing.md`](docs/reference/legacy-dynamite-gibbing.md)
- **Cross-harness agent context:** [`AGENTS.md`](AGENTS.md)
- **Making a character:** the `authoring-sdf-characters` skill
  ([SKILL.md](.claude/skills/authoring-sdf-characters/SKILL.md), "The default pipeline": SDF flesh, a baked body
  normal map, sculpted Blender kit mesh) and its [biomech-style.md](.claude/skills/authoring-sdf-characters/biomech-style.md).

## Running

| Command | Opens | Target |
| --- | --- | --- |
| `npm run dev:skins` | `/dream-looks.html#archive` | [Rooms and saved character skins](scripts/character-skin-lab/README.md#rooms-playtest). Use `npm run context -- character-skins` for the code path. |
| `npm run dev` / `npm run dev:fps` | `/sdf-game.html?level=night-train` | Active SDF FPS (Night Train; bare `/sdf-game.html` is the ring testbed, god mode on). Soldiers and zombies wear the SD skins by default (`&enemySkins=original` for the old look) |
| `npm run dev:arena` | `/sdf-game.html?level=arena&spawn=zombie` | Test arena: one big lit room, one enemy, god mode. `?spawn=<character>` picks it; `` ` `` respawns, `-`/`=` cycle characters |
| `npm run dev:blood` | `/sdf-game.html?level=arena&spawn=zombie` | The arena for judging blood. The blood mix (baked burst, mist and droplets per hit; `?bloodmix=0` off, `__sdfGame.setBloodMix(true \| false \| 'slug' \| {...})`) and blood decals (`?surfaceblood=0` off; `__sdfGame.setSurfaceBlood(bool)`) are ON by default since 2026-12-08. Floor blood is baked paint by default (`?bloodpaint=0` for the old stains, `?bloodpaintlayers=N` starting layers; `__sdfGame.setBloodPaint(bool)`, stats `__sdfGame.bloodPaint()`) |
| `/` or `/index.html` | `/sdf-game.html?level=night-train` | Defaults to Night Train and preserves an explicit level |
| `npx vite` | *(no browser)* | Plain server for automation |

Use `/sdf-game.html?fov=dynamic` for the motion-sensitive lens and **Esc → Field of view** for live tuning. **Esc → Debug → Player speed** (`?walk=5.5`, m/s; default 6.5) sets the walk speed. Run `npm run context -- fov` to trace lens and weapon easing.

For the [pump shotgun](assets-source/weapons/pump/README.md), run `npm run context -- pump-shotgun`.
For the [soldier](docs/architecture/repository-map.md#trace-the-soldier) (movement, firing, temperaments), run `npm run context -- soldier`. For the [imp](docs/architecture/repository-map.md#trace-the-imp) (all fours, leaps, hits), run `npm run context -- stalker`. For other enemies' behaviour use `enemy-ai`.
For [enemies drawn as meshes](docs/architecture/repository-map.md#trace-a-body-mesh) (on by default; `?livemesh=0` leaves only the dead, `?corpsemesh=0` none), run `npm run context -- body-meshes`.
For [first-person grips and wrist joints](docs/architecture/repository-map.md#first-person-weapons-and-wrists), run `npm run context -- goblin-arms`.

## Assets

The FPS uses tracked assets in `public/assets/lab/` and `public/assets/levels/`.
`scripts/link-dev-assets.sh` links optional development assets and converted
Doom levels from the primary checkout. Extracted assets stay local. See
[setup](README.md#setup) for the WebGL palette and other optional assets.

## Repo layout

| Path | Purpose |
| --- | --- |
| `src/lab/sdf-zombie/` | Active SDF game + character tools + WebGPU lab + benchmarks |
| `src/lab/dev-save.ts` | Vite authoring endpoints |
| `docs/game/` | Game design and content: vision, production scope, the flat, per-level design + tasks |
| `docs/superpowers/specs/` | Design specs (one per direction change) |
| `docs/superpowers/plans/` | Implementation plans (one per milestone) |
| `docs/tuning-sources.md`, `docs/tuning-sources-gibs.md` | NotBlood value sources |
| `docs/dev-notes/` | Ad-hoc dev notes |
| `public/` | Static web assets served by Vite |

## Guardrails

- Extracted Blood assets: dev placeholders only, never commit/ship.
- Prefer focused tests; don't claim a build/test/GPU pass from lightweight checks.
- **Do not run the full test suite locally.** Run `npm run typecheck` and
  `npm run test:changed` (the tests beside the files your branch changed), or
  `npx vitest run <path>`. CI runs everything on every push
  (`.github/workflows/ci.yml`); read it with `gh run list --branch <branch>`.
  A bare `npm test` is the quick suite (slow group left out); `npm run test:all`
  is everything. The GPU gates are not in CI.
- Plans start from [`docs/superpowers/plan-template.md`](docs/superpowers/plan-template.md):
  logic in pure renderer-free modules, rendering in hand-written WGSL (release
  is a Rust + wgpu port).
- When in doubt, update `TASKS.md` to reflect new state.
