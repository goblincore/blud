// src/lab/sdf-zombie/webgpu/game-gib-step.ts
//
// Step gut ropes, detached chunks, mesh gibs and sprite pieces, then retire settled chunks.

import { withCtx, type GameContext } from './game-context';
import { fleshShrink } from '../flesh-bits';
import { chunkSettled, stepChunk } from '../gib-chunks';
import { stepGutRopes } from './game-bleed';
import { finishChunkBake } from './game-chunk-bake';
import { spawnScheduledGibs } from './game-gib-actor';
import { stepMelts } from './game-melter';
import { stepPendingGibImpulses } from './game-gib-spawn';
import { chunkCollidersAt } from './game-hit-trace';
import { kitRemainsGround } from './kit-remains-ground';
import { stepMeshGibs } from './game-mesh-gibs';
import { shotFixEnabled } from '../body-field';
import { prewarmTracer } from './game-weapon-rig';
import { stepSpritePieces } from './gib-sprite-pieces';

export function stepGibs(ctx: GameContext, dt: number, cdt: number): void {
  // Chunks: ballistic step + world-space field repack, lab contract.
  // With the bake seam on, a chunk that has come to rest is retired
  // from the sim HERE (chunkSettled fires only on a grounded,
  // spin-free, flat, sub-millimetre-per-frame chunk — see gib-chunks.ts
  // for the clause-by-clause "has already stopped" argument) and its
  // march proxy is replaced by a static mesh. Reverse iteration: bake
  // SPLICES entries out of liveChunks.
  const chunkTiming = ctx.telemetry.telemetry.begin();
  // GUT ROPES first, so stepBlood's skip of 'gut' droplets this frame
  // sees this frame's chain positions (see stepGutRopes).
  stepGutRopes(ctx, cdt);
  // Bodies whose pre-tear window has closed become pieces HERE — after the
  // actors stepped above (so the pieces take the pose the body was drawn
  // in) and before the chunk step (so their impulses are released in the
  // same frame they are born).
  spawnScheduledGibs(ctx, dt);
  // Melting bodies (game-melter.ts): their own clock, since a melting body no longer steps; bone groups let go
  // here, before the chunk step, like the gibs above.
  stepMelts(ctx, dt);
  // The staged release's due impulses, BEFORE the chunk step, so a piece
  // that goes this frame integrates at its launch velocity for the whole
  // frame rather than a frame late.
  stepPendingGibImpulses(ctx);
  finishChunkBake(ctx);
  for (let ci = ctx.bake.liveChunks.length - 1; ci >= 0; ci--) {
    const c = ctx.bake.liveChunks[ci]!;
    // Keep the exact settled snapshot visible while its worker runs.
    // No disappearance, and no pose drift between sampling and swap.
    if (ctx.bake.jobs.pendingId === c.id) {
      c.view.update(c.state); // repair view resets (e.g. bone-mode changes) without moving the snapshot
      continue;
    }
    if (c.tag === 'flesh') {
      // A FLESH BIT (flesh-bits.ts) is never baked: it lives FLESH_BITS.lifeS, shrinking into the floor over
      // the last shrinkS, then its view goes back to the spares.
      c.age = (c.age ?? 0) + cdt;
      const k = fleshShrink(c.age);
      if (k <= 0) {
        ctx.bake.liveChunks.splice(ci, 1);
        c.view.object.visible = false;
        ctx.bake.spareViews.push(c.view);
        continue;
      }
      if (k < 1) {
        c.shrinkY0 ??= c.state.pos[1];
        c.state = { ...c.state, shrink: k, pos: [c.state.pos[0], c.shrinkY0 - (1 - k) * c.state.radius * 0.8, c.state.pos[2]] };
        c.view.update(c.state);
        continue;
      }
      // Settled: nothing moves until the shrink, so no step and no row rewrite (upload) per frame.
      if (chunkSettled(c.state)) continue;
    }
    c.state = stepChunk(c.state, cdt, chunkCollidersAt(ctx, c.state.pos));
    c.view.update(c.state);
    c.attachment?.update(c.state, c.view.object.visible, cdt);
    // The bake can't represent a half-space. Keep these two views live in the same bounded pool.
    if (c.state.slice) continue;
    // A snapped eye and a flesh bit stay live pieces (never baked): tiny, and the eye keeps the eviction-last
    // guarantee.
    if (!c.tag && ctx.bake.enabled && ctx.bake.jobs.pendingId === null && !ctx.bake.jobs.error && chunkSettled(c.state)) {
      const t0 = performance.now();
      const data = c.view.bakeData();
      // Bone-only pieces retain their original SDF path.
      if (data.flesh.length > 0 && ctx.bake.jobs.submit(c.id, data)) {
        ctx.bake.input = data;
        ctx.bake.submitFrame = ctx.demo.simFrame;
        ctx.telemetry.telemetry.event('chunk-bake-request', { chunk: c.id, flesh: data.flesh.length, bones: data.bones.length });
      }
      ctx.bake.lastRequestMs = performance.now() - t0;
    }
  }
  // MESH GIBS (the head damage's modelled brain): the same stepChunk, dt and colliders as the SDF chunks.
  stepMeshGibs(ctx, cdt);
  ctx.gibs.kitRemains.step(cdt, ctx.gibs.kitRemains.moving ? kitRemainsGround(ctx) : null);
  ctx.boot.kitEye?.step(cdt);
  // A new sector meat material costs a build too. Still restore last step's forced meshes.
  const meatBuilt = ctx.boot.meatGib?.prewarm();
  const kitBuilt = ctx.boot.kitPrewarm?.step(!meatBuilt);
  const busy = meatBuilt || kitBuilt;
  // The pellet tracers' pipelines (game-weapon-rig.ts prewarmTracer), on a step the kit warm built nothing.
  const tracerBuilt = !busy && shotFixEnabled() && prewarmTracer(ctx);
  ctx.boot.levelPrewarm?.step(!busy && !tracerBuilt);
  // SPRITE PIECES, on the same clock and in the same block as the marched
  // ones — deliberately, because they are the same physics: `stepSpritePieces`
  // calls the same `stepChunk` with the same `chunkCollidersAt`, so a sprite
  // gib and a marched gib cannot disagree about where the wall is. What it
  // does NOT do is any of the bake: a settled sprite is parked, not retired
  // through a worker. Costs a loop over an empty array when the mode is off.
  if (ctx.vfx.spritePieces.live.length > 0 || ctx.vfx.spritePieces.rest.length > 0) {
    stepSpritePieces(ctx.vfx.spritePieces, {
      dt: cdt,
      cameraQuat: ctx.boot.handle.camera.quaternion,
      collidersAt: withCtx(ctx, chunkCollidersAt),
      liveCap: ctx.gibs.spriteLiveCap,
      restCap: ctx.gibs.spriteRestCap,
    });
  }
  ctx.telemetry.telemetry.end('chunks-and-guts', chunkTiming);
}
