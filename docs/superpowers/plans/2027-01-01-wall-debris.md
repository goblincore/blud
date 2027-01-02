# Wall debris Implementation Plan (step 2 of the bullet-time environment)

**Goal:** a round that hits a wall, floor or ceiling throws stone chunks that settle as rubble, and a cloud of dust.

**Spec:** `docs/superpowers/specs/2027-01-01-bullet-time-environment-design.md`, sections 2 and 3. Read it first. This
step is stone only: wall classes, sparks and the other materials are step 3.

**Architecture:** `wall-debris.ts` (pure) turns a hit into launch records in two rings. The shaders work out where each
piece is at the current world time, so nothing is simulated or uploaded per frame. `webgpu/game-surface-hits.ts` finds
where rounds land, for the marks and the debris.

## Rules for every task

As in [the trails plan](2027-01-01-bullet-trails.md): pure tested logic, WGSL effect, sim clock, no `DynamicDrawUsage`,
targeted tests, headless captures one page at a time, no commit until the owner asks.

## Tasks

- [x] **1. Surface hits.** Create `webgpu/game-surface-hits.ts` from the surface half of `webgpu/game-damage-marks.ts`.
  The round steps call `ctx.vfx.surfaceHits`. The marks' tests keep their assertions.
- [x] **2. Logic and tests.** Create `wall-debris.ts`, `wall-debris.test.ts` (counts, never into the wall, landing,
  blocked arcs, caps, dust merging, determinism, tuning) and `live-tuning.ts` (the validation the trails also use).
- [x] **3. Light.** Create `webgpu/debris-lights.ts` and its test: ambient, the torch and the four strongest lights at the
  last hit, from the shared light list, packed once a frame.
- [x] **4. Drawing.** Create `webgpu/wall-debris.wgsl.ts`, `webgpu/wall-debris-view.ts`, and `webgpu/late-world-pass.ts`
  (the trails' background-compiled last draw, now shared). Chunks go in the main scene. Dust goes in the last draw, under
  the trails: the SD skins paint over `lateScene`.
- [x] **5. Wiring.** Create `webgpu/game-wall-debris.ts`; `?walldebris=1`, `setWallDebris()`, `wallDebris()`,
  `clearWallDebris()`. Off by default.
- [x] **6. Look and cost.** Create `scripts/wall-debris-capture.{sh,mjs}`: a pellet volley and a slug through time, a
  volley 1.5 m away, rubble at rest, enemy rounds; paired timing with caps full; CPU for a 20-pellet hit.
- [x] **7. Checks and docs.** Typecheck, changed tests, context entry, module index, task page, dev note.
