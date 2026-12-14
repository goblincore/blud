# Wounded Crowd Rendering Implementation Plan

> **For agentic workers:** implement task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Update 2026-12-14** · [Measurements, review and reproduction](../../dev-notes/2026-12-13-wounded-crowds/NOTES.md). Small numerical differences are acceptable after side-by-side visual review. Keep track of them so that changing coverage, silhouettes, normals and wound edges receive close inspection.

**Goal:** Reduce frame time in heavily wounded crowds while preserving full-density raymarching, visible detail and live deformation.

**Spec:** [Crater grid](../specs/2026-11-11-wound-crater-grid-design.md) — read it first, then the [sampling results](../../dev-notes/2026-12-13-sampling-mask/NOTES.md).

**Architecture:** Keep the CPU grid and posed wound rows as the reference. Add diagnostic counters to the compute walk and analyse them with pure offline functions. Test wound evaluation and clean traversal independently in WGSL.

**Tech Stack:** TypeScript, three.js WebGPU + TSL, WGSL string modules, Vitest,
headless-Chrome capture scripts (`scripts/*.mjs`).

## Rules for every task

- **Port-ready by construction (release is a Rust + wgpu port — production
  scope §4.6):**
  - Game logic goes in a **pure, renderer-free module with its own tests**
    (no `three` import; plain data in, plain data out — the `burn-state`,
    `burn-behaviour`, `burn-room-light` pattern). The renderer-facing module
    only reads that logic's output and writes uniforms/objects.
  - Rendering that matters goes in **hand-written WGSL** (`*.wgsl.ts` string
    modules). TSL node graphs are for thin glue (binding, blending), not for
    the effect itself.
  - State lives on `ctx` (`GameContext` slices) or inside a feature module —
    never as new `main()` bindings (`npm test -- game-context-coverage`).
  - Keep the simulation deterministic (seeded RNG, sim-time clocks, no
    wall-clock in logic) and console/capture seams in plain data.
- Work ONLY in your dispatch worktree. Never `git stash`. `node_modules` is
  symlinked — do not reinstall.
- **Targeted tests only** (`npm test -- <names>`, or `npm run test:changed`) plus `npm run typecheck`.
  Never the full suite locally: CI runs it on every push (`gh run list --branch <branch>`).
- **Headless capture only** — the in-app browser pane loses the WebGPU device.
  Capture scripts require `window.__warmGate.phase === 'ready'` and fail on
  renderer pipeline errors.
- **Prove visual and performance claims with a number** (crop luminance,
  frame-to-frame change, GPU ms, boot time) and look at the images yourself.
- **Boot time is a gate:** a change that touches shaders or materials reports
  cold-boot `drawOnce` against the base branch (fresh profile each run).
- WebGPU: alpha in `colorNode.w`, never `alphaHash`/`alphaTest`. Never toggle a
  light's `.visible`. Never sample the render target you are writing. In
  `march.wgsl.ts`'s positional uniform lists never put a `:` inside a comment.
- Kill anything you start outside a capture script in the same step.
- Extracted Blood assets are dev placeholders — never commit them.

**Outcome** · Keep the defaults. The 5 mm grid is the best lead for a small gain. Replay and manual review are complete for the tested scenes. Remaining checks below apply before promotion, including independent cold boots and visual coverage of special damage. The implementation uses individual rays and does not share results across lanes.

## Why this order

Use commit `501f1e684` as the measured reference. The [sampling study](../../dev-notes/2026-12-13-sampling-mask/NOTES.md) held the 22-zombie walk count at 87,408. With 417 wounds across six bodies every walk used `mapBody`, steps increased 12.4% and 4,845,780 wound rows passed the reach test. The 43 proposed omissions after the colour check accounted for 154 visits. Keep the resolution, T16, simulation and authored damage unchanged.

Treat the [20.10 versus 32.31 ms M3 measurement](../../dev-notes/2026-12-13-character-rendering-audit/NOTES.md) as context. Rebaseline on the test machine. The current defaults already include the crater grid, exact reach, analytic wound normals and cheaper probes. Keep `ngfast` off for the control. All proposed changes stay opt-in during evaluation.

Work sequentially. Paths under `webgpu/` below are relative to `src/lab/sdf-zombie/`. Put measurements, commands, hashes and findings in `docs/dev-notes/2026-12-13-wounded-crowds/` as work proceeds. Coordinate headless runs via `/tmp/blud-gpu-timing.lock`, using the ownership and cleanup pattern in the sampling study. Never time a diagnostic build as a candidate.

## Task 1 — Reproduce the baseline and measure useful wound work

**Files** · Extend `scripts/native-spike/sampling-capture.mjs` and `sampling-report.mjs` beside it. Create `scripts/native-spike/wound-work.mjs` and `wound-work.test.ts`. For diagnostic counters use `webgpu/march/fields/wounds.wgsl.ts`, its adjacent tests and `webgpu/march/body/blocks/loop/debug-counters.wgsl.ts`. Keep the normal shader text unchanged with diagnostics off.

- [x] Start with a failing test for the mode 13 and 23 decoder. Include a hit near a wound, a walked miss, a culled lane and a partly active edge workgroup. Reject unaligned passes and dimensions. Decode each in-rect pixel as follows.

```js
function walkSample(mode13, mode23) {
  const [, rows, packed] = mode13
  const [lean, , stepsAndHit] = mode23
  if (packed % 2000 !== stepsAndHit) throw Error('unaligned walk counters')
  if (!packed) return null
  return { steps: packed % 1000, hit: packed >= 1000, near: packed >= 3000,
    rows, generalWithoutRows: lean === 0 && rows === 0 }
}
```

- [x] Regenerate the four reference captures using the [existing commands](../../dev-notes/2026-12-13-sampling-mask/NOTES.md#reproduce). Group screen-aligned 8 × 8 blocks with at least one active lane. For the reference damaged crowd, check 18,455 general-path zero-row rays, 117,516 steps on them, and 283 of 1,426 active groups containing only such active rays (15,856 rays). Investigate differences before comparing optimizations. These are retrospective counts.
- [x] Add separate diagnostic passes for candidate rows, rows past reach, flag and owner exclusions, evaluations changing distance, rim or crown, near-state changes, and changes to owner, raiser, threat and amplitude state. Separate base folds, owner re-evaluations and post-hit work. Account for early continues. Outcome flags can overlap. Never infer dispensability from unchanged distance alone.
- [x] Measure how often adjacent steps test the same slot and wound. Count by grid occupancy, hit near damage, hit elsewhere and miss. Reconcile the walk with mode 13. Check that the normal raw target remains identical when recording side data.
- [x] Compare the reference clean and damaged crowd with light damage, equal totals concentrated versus spread over more bodies, the solo case, and deterministic moving actors. Record actual landed and listed counts. Report CPU grid refresh/upload separately from GPU work. Save the baseline and commit the instrumentation and tests.

**Choose the next task.** Start with Task 2 if row work can be eliminated safely. If almost every tested row has a necessary effect, start with Task 3. Compare each experiment to the same control before combining any wins.

## Task 2 — Reduce work inside populated wound cells

**Files** · Inspect `wound-grid.ts`, `webgpu/zombie-gpu.ts`, `webgpu/march/crown-flag.ts` and `webgpu/march/body/blocks/setup/wound-list.wgsl.ts`. Test in `wound-grid.test.ts` and `webgpu/march/fields/wounds.wgsl.test.ts`. Limit the first shader experiment to the walk in `webgpu/march/fields/wounds.wgsl.ts`.

- [x] Use the Task 1 breakdown to pick one redundant operation. Start with ordinary uncrowned round wounds. Write a failing pure reference test comparing the original ordered fold and proposed exclusion at the reach boundary and on both sides. Include overlapping rows, slab caps, lip offsets, the near flag and all ownership state.
- [x] Prototype a diagnostic-only predicate before loading expensive metadata or doing rim math. For each proposed rejection run the original operation anyway and count differences in distance **and** state. Reject the predicate on any discrepancy. Keep the original path for unproved cases, including cuts, crowns, burns, torn rims and unsupported deformations.
- [x] Require a conservative argument for the exact bound. Preserve grid order, pose freshness, cap behavior and fallback lists. If changing reach, review the CPU union, grid builder, ray preload and shader fold together. Do not shrink shared shading bounds to accelerate the walk.
- [x] Only then test the early exit with diagnostics stripped. Record rows and loads avoided separately from timing. If the extra checks erase the gain, record the result and keep the baseline. Run Task 4 gates and commit results.

## Task 3 — Recover the clean walk on provably unaffected rays

**Files** · `webgpu/march/lean-walk.wgsl.ts` and adjacent unit and wiring tests, `webgpu/march/fields/wound-grid.wgsl.ts`, `webgpu/march/body/trace.wgsl.ts`, `webgpu/march/map-body.wgsl.ts`. Read the [existing clean-walk proof](../specs/2026-11-09-march-lean-walk-design.md) first.

- [ ] Add failing tests for an unaffected foreground body overlapping a damaged one, a ray starting inside a hull, a cell-boundary graze and a missing or stale grid. Preserve every existing exclusion other than the blanket wound-count check.
- [x] Count only at first. For every live slot intersect its conservative wound bounds with the **entire possible walk interval**. Start with the existing union sphere. If it is too broad, measure occupied grid cells with conservative padding. Use the general path when validity or coverage is uncertain. Prove that the path handles the shader's actual sample positions, including any overshoot or retraction.
- [x] The current lean decision precedes the final ray window. Place any interval-dependent test after the required bounds exist, leaving earlier probes unchanged. First measure how many groups qualify from individual ray proofs. A shared group test must enclose every participating ray and candidate slot. Avoid barriers behind divergent early returns.
- [x] Compare the prediction with the full walk and record false accepts, recovered rays, steps and coherent groups. Establish field and state equivalence before enabling `mapLean` for those rays. Keep the full post-hit material path and all other gates. Never consult hidden samples at runtime. Apply Task 4 gates and commit the result even if the experiment is rejected.

## Task 4 — Verify each candidate and make the decision

**Files** · Reuse `scripts/native-spike/frame-breakdown.mjs` and the capture driver. Add paired-run analysis and tests beside them if needed. Record a per-candidate verdict in the experiment notes.

- [x] Run targeted tests, `npm run typecheck` and `npm run test:changed`. Regenerate the module index with `npx tsx scripts/module-index.ts` if module summaries change. Check the flag-off shader against the original.
- [ ] Hold camera, seed, animation tick, light clock, jitter and wound order fixed. Compare raw colour, depth, coverage, normals, ownership and near-miss payloads. Review moving crops for fresh wounds, overlapping limbs, raised edges, cuts, open head splits, exposed internals and disocclusion. Include cell limits, overflow and the no-grid fallback. Inspect discrepancies manually. Reject visible quality losses.
- [ ] Use the [timing harness](../../dev-notes/2026-12-13-character-rendering-audit/NOTES.md#repeating-the-timings) in normal mode with sampling diagnostics off. Suggested starting protocol is eight paired blocks per scene, alternating AB and BA with eight warmup and 32 timed frames per block. Repeat in a second session and establish noise with control versus control. Measure the paired median change and win count for compute march, GPU span and fenced frame. Check p95 frame time, CPU uploads and cold boot separately. Keep overlapping timings separate.
- [x] Advance only if the heavy and moving crowds improve reproducibly beyond control noise in march and whole-frame time without losing detail or regressing clean scenes, slow frames or boot. If both experiments pass, test their combination anew. Keep inconclusive variants off. Commit the comparison and decision.

## Deferred option — cache reusable local data

If repeated visits dominate after both experiments, cost a limb-local cache of **ordered candidate IDs** before caching actual field values. Include the payoff per reuse, memory, update bandwidth and invalidation for pose changes, new wounds, caps, owner changes, splits, detachment and melting. Compare to the current cached grid and [previous baked volume](../specs/2026-11-11-baked-wound-volume-design.md). Start a separate experiment only with a measured reason and a correct fallback.
