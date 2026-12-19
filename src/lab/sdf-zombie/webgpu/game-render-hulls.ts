// src/lab/sdf-zombie/webgpu/game-render-hulls.ts
//
// Build the occlusion, shadow and shell hulls and configure the depth pass.

import { OCCLUDER_LAYER, SHADOW_HULL_LAYER, SHELL_LAYER, SHELL_EXIT_LAYER } from './sdf-layer';
import { createOuterHull } from './shell-hull-outer';
import { createOccluderHull } from './occluder-hull';
import { GAME_LEVEL_SHADOW } from './game-spawn';
import type { GameContext } from './game-context';

export function setupHulls(ctx: GameContext): void {
  const { scene } = ctx.boot.handle;
  ctx.render.occluderHull = createOccluderHull();
  ctx.render.occluderHull.object.layers.set(OCCLUDER_LAYER);
  scene.add(ctx.render.occluderHull.object);
  // The inflated shadow-casting twin (see occluder-hull.ts). castShadow and
  // the layer are already set in the factory; spelled out here to sit beside
  // the occlusion hull's wiring, where the next reader will look first.
  //
  // NOTE it rides SHADOW_HULL_LAYER, NOT the occluder layer — which is why
  // the pre-pass being switched off below does not cost us character
  // shadows. The two hulls are twins in shape only; they have opposite
  // biases (shrunk to stay inside the body vs inflated to close the gaps
  // between spheres) and now opposite fates.
  ctx.render.occluderHull.shadowObject.layers.set(SHADOW_HULL_LAYER);
  ctx.render.occluderHull.shadowObject.castShadow = true;
  scene.add(ctx.render.occluderHull.shadowObject);
  // DEFERRED MODE: the occlusion hull and its inflated shadow twin are
  // march/composite helpers, never G-buffer or forward content — the shadow
  // module finds the twin through its SHADOW_HULL_LAYER membership instead.
  ctx.boot.deferredApi?.router.register(ctx.render.occluderHull.object, 'exclude');
  ctx.boot.deferredApi?.router.register(ctx.render.occluderHull.shadowObject, 'exclude');

  // INNER-HULL OCCLUDER OFF (2026-09-01): it measured as worth nothing, and its
  // CPU rebuild is not free. (Its distance decay, the original reason, was fog,
  // fixed 2026-09-04.) __sdfGame.setOccluder still turns it on for A/B.
  ctx.render.sdfLayer.setOccluderEnabled(false);
  // KIT OCCLUSION ON (2026-10-26): opaque kit cloth bounds the march's tMax, so
  // flesh under trousers and boots is neither marched to the skin nor shaded
  // (kit-occluder.ts; KIT_OCCLUDER_LAYER). ?kitocc=0 / __sdfGame.setKitOccluder.
  ctx.render.sdfLayer.setKitOccluderEnabled(new URLSearchParams(location.search).get('kitocc') !== '0');

  /** Live seam state for the setter/getter; read by the per-frame pose
   *  block. Frames cannot fire mid-main (sync boot), so the let below is
   *  initialised before any draw — the same reasoning the blob comment
   *  above relies on. */
  ctx.lighting.levelShadowEnabled = GAME_LEVEL_SHADOW > 0.5;

  // The conservative OUTER hull (shell-hull-outer.ts). Default OFF: it is a
  // measurement instrument until the march consumes it, and rasterising it
  // for nothing is pure cost.
  ctx.world.outerHull = createOuterHull();
  ctx.world.outerHull.entryObject.layers.set(SHELL_LAYER);
  ctx.world.outerHull.exitObject.layers.set(SHELL_EXIT_LAYER);
  scene.add(ctx.world.outerHull.entryObject);
  scene.add(ctx.world.outerHull.exitObject);
  ctx.boot.deferredApi?.router.register(ctx.world.outerHull.entryObject, 'exclude');
  ctx.boot.deferredApi?.router.register(ctx.world.outerHull.exitObject, 'exclude');
  // SHELL ON BY DEFAULT (owner visual pass, 2026-08-31). Worth -40%/-54%
  // frame time (room 4/3) at real-render parity below the same-state noise
  // floor. The hull is populated by the frame loop before the first draw
  // (tick runs ahead of drawFn), so no first-frame dropout. __sdfGame
  // .setShell(false) is the kill switch.
  ctx.render.sdfLayer.setShellEnabled(true);
}

export function configureDepthPasses(ctx: GameContext): void {
  /** Close-up task 3: the quarter-resolution depth prepass — a coarse march
   *  of the same field at one texel per 4x4 SDF-pixel block (~1/16 of the
   *  marching work), whose first cone-touch distance the full-res ray starts
   *  from. The start is a PROVABLE lower bound on every block ray's own
   *  first surface (DEPTH_PREPASS_MARCH carries the proof), so too-aggressive
   *  a start is not a tuning risk — but it is the failure mode that DELETES
   *  geometry, silently and range-dependently, exactly like the exit bound's
   *  historical body deletion. So this ships OFF until the task-3 census
   *  (zero missing bodies at 0.5/3/9 m, zero missing thin geometry) and the
   *  interleaved bench EARN the flip — a timing table alone is not evidence:
   *  the exit bound once "won" 0.28 ms by deleting 4 of 9 bodies.
   *  `__sdfGame.setDepthPrepass()` flips it live for A/B; OFF is bit-identical
   *  to the pre-task-3 march (the fetch hands back 0 and the max() folds). */
  // BACK TO 0 (2026-09-09). Flipped to 1 for one owner look pass and REVERTED
  // the same day: the geometry deletion this comment warned about was "very
  // noticeable" in play, exactly the failure the task-3 census exists to catch.
  // That is now an owner-observed result, not a hypothesis — do not flip it
  // again without first passing the census (zero missing bodies at 0.5/3/9 m,
  // zero missing thin geometry). `__sdfGame.setDepthPrepass()` still flips it
  // live for anyone who wants to reproduce the artifact.
  const GAME_DEPTH_PREPASS = 0;
  /** Perf round 2, task 5: front-to-back per-body passes, gated and bounded
   *  by the depth nearer passes already recorded at each pixel.
   *  Parity-proven by 5b (rooms 3/4 + staged overlap: a-vs-b at/below the
   *  capture noise floor; residual = sub-pixel fringe on occluded
   *  silhouettes) — the gate is CORRECT.
   *
   *  DEFAULT 0, not 1 (task 5b): the bench A/B measured the pass structure
   *  itself as a net LOSS at 3-4 bodies — per-body sub-passes each pay a
   *  full-target blit plus a renderer.render() scene walk (sdf-layer's pass-2
   *  loop), ~6-7 ms/frame more than the single-pass march in the run's two
   *  clean paired reps (r3 walk 9.09/8.59 off vs 15.80/15.84 on; r4 rep0
   *  agrees), dwarfing the baseline legs' own 5% spread. The skipped
   *  hidden-fragment marches are smaller than that overhead at these body
   *  counts. Task 9 re-takes on a quiet machine; if it resolves positive at
   *  higher body counts, flip back here. `__sdfGame.setDepthGate()` flips it
   *  live for A/B. */
  const GAME_DEPTH_GATE = 0;
  ctx.render.sdfLayer.setDepthGate(GAME_DEPTH_GATE > 0.5);
  ctx.render.sdfLayer.setDepthPreEnabled(GAME_DEPTH_PREPASS > 0.5);
}
