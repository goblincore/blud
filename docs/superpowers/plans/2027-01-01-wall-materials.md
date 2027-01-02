# Wall materials and sparks Implementation Plan (step 3 of the bullet-time environment)

**Goal:** metal throws sparks and flakes, wood splinters, soft things scraps, and stone what it does now.

**Spec:** `docs/superpowers/specs/2027-01-01-bullet-time-environment-design.md`, sections 2 and 3.

**Architecture:** `wall-class.ts` (pure) names what each surface is made of, once, when the surfaces are indexed. The
hit carries it. `wall-debris.ts` varies shape, count, colour, dust and sparks by it. Sparks are a third launch-once ring,
drawn in the dust's last-in-frame pass.

Rules: as in [the trails plan](2027-01-01-bullet-trails.md).

## Tasks

- [x] **1. Wall classes.** `wall-class.ts` and its test: every sector surface kind and every material in a tracked level GLB
  has an entry; anything else is stone. `webgpu/game-surface-hits.ts` adds `wall` to a hit.
- [x] **2. Debris by material.** `wall-debris.ts` and tests: counts, shapes, tints, dust share, sparks.
- [x] **3. Drawing.** Tints and grain in `webgpu/wall-debris.wgsl.ts`; a spark streak; `late-world-pass.ts` takes several meshes.
- [x] **4. Look and cost.** `scripts/wall-debris-capture.mjs`: metal, wood and soft in Night Train, metal in the sector
  fixture, paired cost with sparks.
- [x] **5. Checks and docs.**
