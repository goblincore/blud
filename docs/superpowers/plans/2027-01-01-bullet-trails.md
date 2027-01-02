# Bullet air trails Implementation Plan (step 1 of the bullet-time environment)

**Goal:** in bullet time, player and enemy rounds leave clear, rippling 3D trails that hold their perspective.

**Spec:** `docs/superpowers/specs/2027-01-01-bullet-time-environment-design.md`, section 1. Read it first.

**Architecture:** `bullet-trails.ts` (pure) keeps the trails and packs them into one small float table. One instanced
tube reads the table in its vertex shader and bends a copy of the frame in its fragment shader, both hand-written WGSL.
`webgpu/game-bullet-trails.ts` wires it to the tick, the URL and `__sdfGame`.

**Tech Stack:** TypeScript, three.js WebGPU + TSL glue, WGSL strings, Vitest, headless Chrome captures.

## Rules for every task

- Pure logic has no `three` import and its own tests; the effect is WGSL; TSL only binds.
- State lives in the feature module, reached through `ctx`. Time comes from the sim clock, never the wall clock.
- No `DynamicDrawUsage`. Leave other effects' buffer code alone (another session is auditing it).
- Targeted tests and `npm run typecheck` only. Headless captures, one page at a time; fail on GPU errors.
- No commit, push or PR until the owner asks.

## Tasks

- [x] **1. Logic and tests.** Create `src/lab/sdf-zombie/bullet-trails.ts`, `bullet-trails.test.ts`.
  `createBulletTrails()` gives `begin(rounds, now)` (before the rounds move: where new ones start), `end(rounds, now, eye)`
  (after: append, finish, expire), `pack(out, now)`, `clear()`, `stats()`. `applyBulletTrailTuning()` validates.
  Tests: spacing and thinning, ageing, player start distance, hitscan in one step, rounds that vanish, eviction, packing.
- [x] **2. Drawing.** Create `webgpu/bullet-trails.wgsl.ts`, `webgpu/bullet-trails-view.ts`: a 10 x 24 tube per trail,
  drawn last in the world draw (`game-render-frame.ts`; the SD skins cover `sdfLayer.lateScene`), invisible while no trail lives so the frame is not copied.
- [x] **3. Wiring.** Create `webgpu/game-bullet-trails.ts`; modify `webgpu/game-tick.ts` (around the two projectile
  steps), `webgpu/game-main.ts`, `webgpu/game-state-vfx.ts`, `webgpu/game-seams-fx.ts`, `webgpu/game-bullet-time.ts`
  (rounds leave the old ring only while trails are off). Off by default; `?bullettrails=1`, `setBulletTrails()`.
- [x] **4. Prove the frame copy.** Create `scripts/bullet-trails-capture.{mjs,sh}`. With zero bend the picture must equal
  the picture with trails off; with bend, no GPU errors and a visible, upright, depth-tested trail. If the copy is wrong,
  use the spec's fallback (a shift target read by the blit).
- [x] **5. Look and cost.** The same shot from the side, three-quarter and head on; the player's own volley; enemy rounds;
  old ring beside new trail. Paired on/off timing with 48 trails, with and without the focus lens.
- [x] **6. Checks and docs.** `npm run typecheck`, `npm run test:changed`, `scripts/context/features.ts`, the task page,
  a dev note with cost and captures.
