# Blud — agent context

Blud is the SDF FPS. Start with the [task board](TASKS.md), the
[repository map](docs/architecture/repository-map.md) and the generated
[module index](docs/architecture/module-index.md).

## Where to start

- Game and tools live under [`src/lab/sdf-zombie/`](src/lab/sdf-zombie).
  The historical `lab` directory includes the production game.
- `npm run dev` and `/` open Night Train. The game entrypoint is
  `/sdf-game.html` → `webgpu/game-main.ts`. Plain `npx vite` opens no browser.
- For a gameplay change, start in the relevant **Game** section of the index.
  `webgpu/game-tick.ts` orders the simulation and `game-state-*.ts` owns its state.
  `level-materials/` holds procedural surfaces, including the panel worker.
- Character labs use `/sdf-lab.html` (WebGL) and `/sdf-lab-webgpu.html` (WebGPU).
- For generated skins and [Rooms](scripts/character-skin-lab/README.md#rooms-playtest),
  run `npm run dev:skins` to replay archived looks without a model. Use
  `npm run context -- character-skins` to trace a look from capture to shading.
- Run `npm run context -- fov` for live lens presets, Dynamic easing, weapon
  framing and movement. [Rooms](scripts/character-skin-lab/README.md#rooms-playtest)
  uses `&fov=dynamic` to opt in. Leave `res` unset for the trained upscaler.
- For first-person weapons, run `npm run context -- weapon-settings` for
  per-slot aim, markers, dead zone, round and speed. Edit defaults in
  `webgpu/game-weapon-settings.ts` and verify via **Esc → Weapon settings**.
  Dev playtests load the pistol (1) and machine gun (0 or X) by default.
  Set `pistol=1` or `machinegun=1` to start with one, or 0 to disable it.
  Production keeps both opt-in. The pistol uses free aim at 75%, hidden markers and
  hitscan Splash. G/C/E edit one weapon. Keep console overrides separate.
  Allow 0.9 s of player control for the first draw to finish racking before
  testing shots. Check `__sdfGame.pistol().rack` for time remaining.
  Run `npm run context -- pump-shotgun` for the
  [slot 2 pump](assets-source/weapons/pump/README.md) and shared flashes.
  Use `npm run context -- goblin-arms` for the hand assets, arm solver and
  [weapon-specific grips](docs/architecture/repository-map.md#first-person-weapons-and-wrists).
- **Enemies:** `npm run context -- soldier` covers his movement, firing, hits
  and temperaments, and `stalker` the imp on all fours. Use `enemy-ai` for
  minds, routes and getting stuck. See
  [Trace the soldier](docs/architecture/repository-map.md#trace-the-soldier) and
  [Trace the imp](docs/architecture/repository-map.md#trace-the-imp).
- **Active renderer:** WebGPU forward rendering, selected by default and named
  `legacy` in the switches. Start rendering work in `webgpu/game-render-forward.ts`.
  Deferred rendering (`?renderer=deferred`) is an inactive experiment.
- **Bodies as meshes:** `npm run context -- body-meshes`. Both are on by default.
  A dead body that lies still is drawn as a mesh (`?corpsemesh=0` turns all of it
  off). So is a living one (`?livemesh=0` off) once 2 or more are in view
  (`?livecrowd=N`, 0 = always), changing over only while unwatched. An enemy that is being
  sawn, or is wounded and near, stays marched. See
  [Trace a body mesh](docs/architecture/repository-map.md#trace-a-body-mesh).
  Judge and time rendering work with SD skins on, the default
  (`?enemySkins=original` turns them off).
- The sprite game and NotBlood simulation were removed. Look up old behavior
  with `git show d6d76867b:src/main.ts` or the [reference guide](docs/reference/legacy-dynamite-gibbing.md).

## Making a character

For the character file format run `npm run context -- blob-authoring`.
For geometry limits and bone containment run `npm run context -- body-field`.

New enemies and creatures follow ONE default pipeline:
- **flesh:** SDF prims in a `.blob`, kept few;
- **flesh detail:** a baked body normal map (`scripts/bake-body-normal.ts`, with limb regions);
- **machinery, bone and weapons:** sculpted Blender kit mesh from generator scripts (`kit_sculpt.py`), skinned
  by `scripts/blender-kit.ts`;
- **style:** after the demon skull, never boxes.

Start from the skill [`.claude/skills/authoring-sdf-characters/SKILL.md`](.claude/skills/authoring-sdf-characters/SKILL.md)
("The default pipeline"), then [`biomech-style.md`](.claude/skills/authoring-sdf-characters/biomech-style.md)
beside it. Existing WAM kits still drive the older cast; do not start new WAM kits.

## Finding and placing code

- **Find it:** [docs/architecture/module-index.md](docs/architecture/module-index.md)
  lists every module of the active tree with a one-line summary, grouped by
  area. Grep it before you grep the tree.
- **Narrow a task** with `npm run context -- "change how a chainsaw bite bleeds"`,
  `npm run context -- actor-damage` or a source path. A description opens the
  top local match. Use `--search "enemy losing a limb"` for alternatives,
  `--symbol createZombieActor` for definitions and `--list` for topics.
  Append `--callers`, `--deps` or `--tests` for a full list.
- **Review a branch** with `npm run context -- --changed`. The command shares
  Git and test selection with `test:changed`. For JSON use
  `npm run --silent context -- --changed --json`. See the
  [source map](docs/architecture/repository-map.md#find-the-code-for-a-task)
  for scope and [feature maps](scripts/context/features.ts) for reading order,
  constraints and manual checks.
- **Rank refactoring candidates** with `npm run context -- --hotspots`.
  The [scoring guide](docs/architecture/repository-map.md#find-refactoring-candidates)
  explains the game scope, `--all`, `--limit` and JSON score details.
- **Check for drift** with `npm run context -- --audit`. Review new modules
  without guides, test gaps and feature guidance that may need updating.
  Findings are advisory. Use `--base HEAD` to focus on uncommitted changes.
- **Public imports** stay at `validate.ts`, `blob-parse.ts`, `blob-compile.ts`,
  `rig-bind.ts`, `gait.ts`, `motion.ts`, `collapse.ts`,
  `webgpu/game-actor.ts`, `webgpu/game-flail.ts`, `webgpu/game-head-damage.ts`,
  `webgpu/game-spawn.ts`, `webgpu/game-chainsaw.ts`,
  `gib-parts.ts`, `gib-tear.ts`, `webgpu/skeleton-spike/mesh-renderer.ts`,
  `webgpu/explosion-vfx.ts`, `webgpu/impact-splash.ts`,
  `webgpu/goo-layer.ts`, `webgpu/post-aa.ts`, `webgpu/zombie-gpu.ts` and
  `webgpu/sdf-layer.ts`. See the
  [body field](src/lab/sdf-zombie/body-field/README.md),
  [blob parser](src/lab/sdf-zombie/blob-parse/README.md),
  [blob compiler](src/lab/sdf-zombie/blob-compile/README.md),
  [rig binding](src/lab/sdf-zombie/rig-bind/README.md),
  [gait](src/lab/sdf-zombie/gait/README.md),
  [motion](src/lab/sdf-zombie/motion/README.md),
  [collapse](src/lab/sdf-zombie/collapse/README.md),
  [actor](src/lab/sdf-zombie/webgpu/actors/README.md),
  [enemy spawning](src/lab/sdf-zombie/webgpu/spawn/README.md),
  [flail](src/lab/sdf-zombie/webgpu/flail/README.md),
  [head damage](src/lab/sdf-zombie/webgpu/head-damage/README.md),
  [chainsaw](src/lab/sdf-zombie/webgpu/chainsaw/README.md),
  [gib planning](src/lab/sdf-zombie/gib-parts/README.md),
  [rupture animation](src/lab/sdf-zombie/gib-tear/README.md),
  [skeleton meshes](src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/README.md),
  [explosions](src/lab/sdf-zombie/webgpu/explosion/README.md),
  [impact splashes](src/lab/sdf-zombie/webgpu/splash/README.md),
  [goo](src/lab/sdf-zombie/webgpu/goo/README.md),
  [post-processing](src/lab/sdf-zombie/webgpu/post-processing/README.md),
  [character GPU](src/lab/sdf-zombie/webgpu/zombie-gpu/README.md) and
  [SDF layer](src/lab/sdf-zombie/webgpu/sdf-layer/README.md) guides.
  Import siblings directly inside a directory. Update `scripts/subsystems.mjs`
  for changes to topics, entry paths or shared tests. Regenerate the guides
  and index together with the command below.
- **Every module starts with a header comment** whose first sentence says what
  the module owns (`// <path>`, a blank `//`, then the sentence). The index is
  generated from it. After adding, moving or re-describing a module, run
  `npx tsx scripts/module-index.ts`; `scripts/module-index.test.ts` fails
  otherwise.
- **Do not grow `webgpu/game-main.ts`.** A new feature goes in its own module
  beside it (as `game-flail.ts`, `game-axe.ts`, `game-head-split.ts` do): state
  in the matching `game-state-<slice>.ts`, logic in pure functions that take the
  `GameContext`, and only the wiring call in `game-main.ts`.
- **Name a module for what it holds**, not for how it was made (no new
  `-leaves`, `-misc`, `-2` files).

## Rules

- **Memory:** Every session starts by running **both** launcher commands:

  ```
  ~/.config/dualmem/bin/dualmem-run context "session context" --budget 3000
  ~/.config/dualmem/bin/dualmem-run context "session context" --budget 1500 --ns claude:infra
  ```

  Search memory **before** broad grep/glob exploration for how something works or
  where it lives. **Do not** create a `MEMORY.md` or a `/memory/` persistence.
  Record durable code facts with `--files` pinned to the source file(s).
- **Verification:** Run the verification appropriate to the change. Locally that is
  `npm run typecheck` and `npm run test:changed` (sibling tests, direct test imports,
  subsystem suites and source guards), or `npx vitest run <path>` for one area.
  A bare `npm test` is the quick suite: it leaves out the slow group (25 files that
  are 83% of the run time, listed as `SLOW_TESTS` in `vite.config.ts`). Naming a
  file always runs it, slow or not. **Do not run everything locally**
  (`npm run test:all`) unless asked: CI (`.github/workflows/ci.yml`) runs it on
  every push. After a
  push, read the result with `gh run list --branch <branch>` / `gh run view`. The
  GPU gates are not in CI; run the ones your change touches by hand. Coordinate any
  GPU / heavy job to avoid concurrent measurements; own and clean up only your
  own resources; respect user-authorized work and preserve unrelated edits.
- **Resource ownership:** Extracted Blood assets are **dev placeholders only** —
  never commit, never ship. `.gitignore` enforces this (`public/assets/**/*-placeholder*`,
  `assets-source/blood-extracted/`, `public/assets/post-fx/`,
  `public/assets/map-research/`). `scripts/link-dev-assets.sh` links them from the
  primary checkout into a worktree; it does not extract them for a fresh clone.
- **Plans:** start every implementation plan from
  [`docs/superpowers/plan-template.md`](docs/superpowers/plan-template.md) and
  carry its **Rules for every task** block into the plan. The key rule: game
  logic in pure, renderer-free, tested modules; load-bearing rendering in
  hand-written WGSL — the release is a Rust + wgpu port (production scope §4.6).

## Verdicts & constraints

- Prefer evidence over claims: run the verification, record the output, report
  limits honestly. Do not claim a full build/test/gameplay/GPU pass from
  lightweight checks.
- **Repo boundaries:** Don't merge/push or edit the primary checkout beyond the
  user-authorized scope of the current task; preserve unrelated edits. Transient
  task constraints (e.g. "no GPU, no build, no main-checkout edits" for a specific
  dispatch) belong in that task's dated plan/dev-notes, not here — this file sets
  durable guidance and does not add approval requirements for routine authorized
  development.

## Accepted skeleton default — 2026-09-08

Forward FPS actor skeletons now default to mesh in development and production.
Use `?skeleton=procedural` for the SDF reference; `?skeleton=volume` remains
dev-only. Deferred rendering and detached chunks retain procedural bones.
The mesh path lives in `webgpu/skeleton-spike/` despite the historical name.
Skull geometry/eye damage and material polish are accepted; stop further polish
unless requested. Torso cavity brightness remains a documented limitation.
See `docs/dev-notes/2026-09-07-skeleton-comparison/wrap-up.md`.

**Organs are mesh too — 2026-10-06 (owner decision).** On the mesh skeleton a zombie's organs are segment meshes
(`skeleton-spike/contract.ts` kind `'organ'`, `mesh-organ.ts`), drawn only where a wound reaches them, and the body
packs no inside-flesh row, so the march never calls `applyBones`. `?organs=sdf` (or `__sdfGame.setOrgans('sdf')`) keeps
them as field rows for A/B. `?skeleton=procedural`, deferred rendering and detached chunks keep SDF organs.
See `docs/superpowers/specs/2026-10-06-organs-mesh-design.md` and `docs/dev-notes/2026-10-06-organs-mesh/NOTES.md`.
Since 2026-10-07 the organ mesh is swept tubes, one per organ prim (`mesh-organ-tubes.ts`; `ORGAN_MESHES` in `mesh.ts`,
`__sdfGame.setOrganMesh('nets-5mm')` for the old extraction), and its surface detail (haustra, wrinkles, creases) is
shading over the per-vertex `organTube` coordinate, not geometry: `docs/dev-notes/2026-10-07-organs-lowpoly/NOTES.md`.
