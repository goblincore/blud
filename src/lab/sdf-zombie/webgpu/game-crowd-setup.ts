// src/lab/sdf-zombie/webgpu/game-crowd-setup.ts
//
// Select the crowd path, configure early depth and initialize draw state before spawning actors.

import type { ZombieGpuView } from './zombie-gpu';
import type { CrowdType } from './crowd-type';
import type { GameContext } from './game-context';

export function setupCrowd(ctx: GameContext): void {
  // ---- CROWD STAGE A (?crowd=1) -------------------------------------------
  // Declared ABOVE the draw callback for the same hoisting reason the cull
  // state is (see the cullCounts comment): the callback closes over these, and
  // a frame that renders before the boot reaches a later declaration throws
  // "Cannot access before initialization" and silently skips the crowd path.
  // DEFAULT FLIP (task 8, 2026-09-14): the merged crowd march is the shipped
  // path. `?crowd=0` (or `__sdfGame.setCrowd(false)`) opts out to the per-body
  // path; `?crowd=1` is still accepted as a no-op. The distance-crowd bench
  // (docs/dev-notes/2026-09-13-merged-crowd-march-stage-a.md, `## Distance
  // crowd`) is the evidence: crowd-quad beats per-body at every n = 8..24 at
  // both SDF scales, and 24 completes at ship scale under the frame guard.
  ctx.crowd.param = new URLSearchParams(location.search).get('crowd');
  // Stage a-2 dispatch: one screen quad per type (`quad`) or one instanced
  // proxy box per body (`boxes`).
  // DEFAULT DISPATCH = QUAD (owner's call, 2026-10-08). Under boxes every
  // body's box runs the merged march over its pixels' whole tile list, so
  // overlapping boxes march the same pixel once each and frag_depth blocks
  // early-Z: about 10 ms a body in view, linear. Live timeDraws on the bench's
  // distance scene (docs/dev-notes/2026-10-08-native-wgpu-spike/NOTES.md):
  // 4 bodies 31 vs 17 ms, 12 bodies 109 vs 24, 24 bodies 237 vs 38. The quad
  // pays about 3 ms at 2 bodies (16 vs 19) and ties with none — the few-body
  // recording that made boxes the default on 2026-09-15
  // (docs/dev-notes/2026-09-14-crowd-firefight-cost.md, Task 5) measured that
  // end of the range. `?crowddispatch=boxes` keeps the boxes reachable.
  ctx.crowd.dispatch = new URLSearchParams(location.search).get('crowddispatch') === 'boxes'
    ? 'boxes' : 'quad';
  // DEFAULT = CROWD (2026-09-15). The 2026-09-14 revert to per-body rested on
  // a bench whose legs fought different fights (the `setCrowd` respawn
  // confound, fixed in sdf-game-bench.mjs). On matched fights the crowd march
  // beats per-body on the owner's real room-1 run and keeps its 8..24-body
  // wins. `?crowd=0` opts out.
  ctx.crowd.on = ctx.crowd.param !== '0';
  // STAGE-3 COMPATIBILITY: the refine twins and the cone pass are unsupported
  // under the crowd march (they read per-body state the instance record does
  // not carry; stage 3 turns refine into a fullscreen record-reading pass). A
  // boot that asks for either falls back to per-body for its whole life,
  // warns once, and records why in crowdInfo().fallbackReason.
  // `sdfLayer.coneEnabled` is the cone pass's own gate — it ships off and has
  // no boot flag yet, so in practice only `?refine=1` triggers this today.
  ctx.crowd.fallbackReason = null;
  if (ctx.crowd.on && (ctx.render.refineWanted || ctx.render.sdfLayer.coneEnabled)) {
    ctx.crowd.fallbackReason = ctx.render.refineWanted ? 'refine twin requested (?refine=1)' : 'cone pass requested';
    ctx.crowd.on = false;
    console.warn('[crowd] refine/cone twins are not supported under the crowd march (stage 3); falling back to per-body for this boot');
  }
  // EARLY-Z is crowd-only: with the crowd path off for good (`?crowd=0`, or the refine/cone
  // fallback above) there is nothing to draw as a front batch, so report it OFF here (earlyzInfo,
  // the bench's state guard) instead of "on" with no effect. Types created later by a runtime
  // setCrowd(true) are then built without front meshes, consistently.
  if (ctx.crowd.earlyz.on && !ctx.crowd.on) {
    ctx.crowd.earlyz.on = false;
    ctx.crowd.earlyz.reason = 'crowd path off (stage 1 is crowd-only)';
    console.warn(`[earlyz] off for this boot: ${ctx.crowd.earlyz.reason}`);
  }
  // EARLY-Z level-depth seed: waits for the final crowd decision above and for the deferred and
  // accumulation guards (a per-body boot gets no seed quad).
  if (ctx.crowd.earlyz.on && ctx.crowd.on) ctx.render.sdfLayer.setEarlyzSeed(ctx.boot.handle.scene);
  /** One CrowdType per character registry name; lazily created on first spawn. */
  ctx.crowd.types = new Map<string, CrowdType>();
  /** The first attached view per type — the source of the per-frame per-TYPE
   *  uniform values (lighting rig, spot, level shadow, probes). A same-name
   *  view, so its per-type statics match; the FIRST attaches in room order and
   *  pins the type's room uniforms for stage a (cross-room crowds are a known
   *  gap — see the crowd dev note). */
  ctx.crowd.sourceView = new Map<CrowdType, ZombieGpuView>();
  /** Types whose shared segVolume atlas/meta were bound from the first actor. */
  ctx.crowd.volumeBound = new Set<CrowdType>();
  ctx.crowd.segMetaWarned = false;
  ctx.crowd.refineWarned = false;
  /** TASK-6 DIAGNOSTIC LIGHT CLOCK state — see setLightClockFrozen in the
   *  __sdfGame seam. Freezes the practical flicker phase at the freeze
   *  instant; default OFF, gate-only. DECLARED HERE (before setDrawFn)
   *  because the flicker block reads it and the render loop arms before
   *  main() finishes — the same TDZ rule chunkObjects obeys. */
  ctx.lighting.clockFrozen = false;
  ctx.lighting.flickerClockFrozenAt = 0;
  /** Flashlight bounce spot gain (P4 step 1): 1 = the physically-derived disc
   *  irradiance; ?bouncespot=0 pins the bit-identical path. Default 0 since the
   *  GPU gather lights the level with the beam itself (P4 step 2);
   *  ?bouncespot=1 or setBounceSpot brings the analytic disc back.
   *
   *  DECLARED HERE for the same TDZ rule as lightClockFrozen above: the legacy
   *  lighting branch of the draw callback reads it, and the loop draws while
   *  boot is still awaiting the upscale model. Measured, not guessed — with
   *  `flashAge` hoisted this was the very next `Cannot access ... before
   *  initialization` the page threw. */
  ctx.lighting.bounceSpotParam = new URLSearchParams(location.search).get('bouncespot');
  ctx.lighting.bounceSpotGain = ctx.lighting.bounceSpotParam === null ? 0 : Math.max(0, Number(ctx.lighting.bounceSpotParam) || 0);
  /** THE BOOT-FRAME GATE. `handle.setDrawFn` arms this callback here, ~4700
   *  lines before main() finishes, and boot then AWAITS (the upscale model
   *  fetch, the weapon GLB, the arms GLB) — so the loop draws frames while
   *  most of the state below this point is still in its temporal dead zone.
   *  Every such frame threw `Cannot access '<x>' before initialization` and
   *  drew nothing; the owner saw one at boot (`flashAge`), and behind it stood
   *  `bounceSpotGain`, `player`, `roomProbes`, `bakedChunkMat`, `flashLight` —
   *  measured one at a time, each surfacing only once the one before it was
   *  fixed. Hoisting works for a `let`; `player` and `roomProbes` are `const`s
   *  with real initializers and cannot move. So the gate: no frame draws until
   *  main() has built everything the callback reads (set right before the
   *  `window.__sdfGame` seam). Nothing is lost — those frames drew nothing
   *  anyway — and the loader covers the canvas for all of it. */
  ctx.boot.drawReady = false;
  /** One-shot boot marks around the FIRST skeleton-mesh sync, so a startup
   *  probe can attribute the cold-blocking extraction without a per-frame
   *  allocation. Set once; never cleared (a rebuild's re-extraction is
   *  reported by SegmentMeshCache.stats() instead). */
  ctx.render.meshSyncMarked = false;
}
