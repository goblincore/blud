# Blud — Claude Code project context

Blood-inspired FPS. TypeScript + Three.js. (Rapier3D.js is used only by the
retired sprite game, not the active SDF FPS.)

**The active project is the SDF-rendered FPS** in
[`src/lab/sdf-zombie/`](src/lab/sdf-zombie) (the "lab" name is historical, not a
marker of obsolete code). The retired sprite/bestiary/arena/NotBlood game is
reference-only for behavior comparison (dynamite, gibbing).

## Start here

- **Status board:** [`TASKS.md`](TASKS.md) — the task wiki's front page: in flight, next, and an index
  of area pages under [`docs/tasks/`](docs/tasks/) (levels, characters, combat and gore, rendering,
  engineering, backlog). Keep the front page short; detail goes on the area pages.
- **Which module owns what (generated, one line per module):** [`docs/architecture/module-index.md`](docs/architecture/module-index.md)
- **Source map (current vs. proposed):** [`docs/architecture/repository-map.md`](docs/architecture/repository-map.md)
- **Legacy dynamite/gibbing reference:** [`docs/reference/legacy-dynamite-gibbing.md`](docs/reference/legacy-dynamite-gibbing.md)
- **Cross-harness agent context:** [`AGENTS.md`](AGENTS.md)
- **Making a character:** the `authoring-sdf-characters` skill
  ([SKILL.md](.claude/skills/authoring-sdf-characters/SKILL.md), "The default pipeline": SDF flesh, a baked body
  normal map, sculpted Blender kit mesh) and its [biomech-style.md](.claude/skills/authoring-sdf-characters/biomech-style.md).

## Running

| Command | Opens | Target |
| --- | --- | --- |
| `npm run dev` / `npm run dev:fps` | `/sdf-game.html?level=night-train` | Active SDF FPS (Night Train; bare `/sdf-game.html` is the ring testbed, god mode on) |
| `npm run dev:arena` | `/sdf-game.html?level=arena&spawn=zombie` | Test arena: one big lit room, one enemy, god mode. `?spawn=<character>` picks it; `` ` `` respawns, `-`/`=` cycle characters |
| `npm run dev:blood` | `/sdf-game.html?level=arena&spawn=zombie` | The arena for judging blood. The blood mix (baked burst, mist and droplets per hit; `?bloodmix=0` off, `__sdfGame.setBloodMix(true \| false \| 'slug' \| {...})`) and blood decals (`?surfaceblood=0` off; `__sdfGame.setSurfaceBlood(bool)`) are ON by default since 2026-12-08. Floor blood is baked paint by default (`?bloodpaint=0` for the old stains, `?bloodpaintlayers=N` starting layers; `__sdfGame.setBloodPaint(bool)`, stats `__sdfGame.bloodPaint()`) |
| `npm run dev:legacy` | `/index.html` | Retired legacy game |
| `npx vite` | *(no browser)* | Plain server for automation |

The retired game and the active FPS's *legacy rendering mode* are **different
concepts** — do not conflate them.

## Assets

- **Extracted Blood assets are dev placeholders only** — never commit, never
  ship. `.gitignore` enforces this for `public/assets/**/*-placeholder*`,
  `assets-source/blood-extracted/`, `public/assets/post-fx/` and
  `public/assets/map-research/`.
- The **active FPS** (`/sdf-game.html`) uses tracked `public/assets/lab/*` assets
  and needs no placeholder link. The **retired game** (`/index.html`) and the
  lab's post-fx path need dev assets: run
  [`scripts/link-dev-assets.sh`](scripts/link-dev-assets.sh) once per worktree to
  symlink the gitignored placeholders from the primary checkout into the worktree
  (it fills holes only; it does not extract for a fresh clone). The **WebGL lab**
  (`/sdf-lab.html`) post-fx additionally loads `/assets/post-fx/BLOOD.PAL.png`.

## Repo layout

| Path | Purpose |
| --- | --- |
| `src/lab/sdf-zombie/` | Active SDF game + character tools + WebGPU lab + benchmarks |
| `src/game/`, `src/sim/`, `src/main.ts` | Retired game + old NotBlood sim (reference only) |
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
