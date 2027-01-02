# Deeper bullet holes Implementation Plan (step 4 of the bullet-time environment)

**Goal:** bullet holes and slug craters read as real holes: depth that shifts as you move, lit from where the lights are,
and different in stone, metal, wood and soft surfaces.

**Spec:** `docs/superpowers/specs/2027-01-01-bullet-time-environment-design.md`, section 4.

**Architecture:** `mark-atlas.ts` (pure) draws 24 hole tiles (4 wall classes x 4 small + 2 slug): depth, slope, and how
fresh the broken material is. The mark shader steps the view ray into the depth, then multiplies the frame by the tile's
tint times (light on the bent surface / light on the flat wall). `webgpu/hit-light.ts` is the light feed the debris
already had, split out so both read one copy. Light direction and strength are found per vertex, so a pixel only does
five dot products.

Rules: as in [the trails plan](2027-01-01-bullet-trails.md). Off by default until the look is accepted
(`?markrelief=1`, `__sdfGame.setMarkRelief(bool)`); with it off the old holes are drawn by the old code. Soot is unchanged.

Judged in test rooms only: Night Train is being removed. None had wood or anything soft, so this adds
`fixtures/materials` (one bay each of stone, metal, wood and flesh).

## Tasks

- [x] **1. Atlas.** `mark-atlas.ts` and tests: neutral tile edges (mips cannot bleed), a deep dark middle, class differences,
  same bytes every time, bake time.
- [x] **2. Marks know their wall.** `damage-marks.ts`: the tile and stretch in the packed vertex; wood splits along its grain.
- [x] **3. Light feed.** Split `webgpu/hit-light.ts` out of the debris view and game module; debris looks the same.
- [x] **4. Drawing.** Parallax and relief in `webgpu/damage-marks.wgsl.ts` and its view; switch and seam.
- [x] **5. Look and cost.** `fixtures/materials`, `scripts/mark-relief-capture.mjs`: old against new, head on and from the
  side, each material; paired cost with the ring full; boot time.
- [x] **6. Checks and docs.**
