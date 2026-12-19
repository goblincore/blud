// src/lab/sdf-zombie/webgpu/game-seams-explosions.ts
//
// Expose live detonations, overcooking and gib asset resets to the browser API.

import { clearSpritePieces } from './gib-sprite-pieces';
import { resetGibAssetCache } from './gib-asset-loader';
import { detonateAt, overcookInHand } from './game-dynamite-step';
import { createGibAssetRuntime } from './game-gib-setup';
import type { GameContext } from './game-context';

export function createExplosionSeams(ctx: GameContext) {
  return {
    // ——— DYNAMITE (slot 3) ————————————————————————————————————————————————
    /** The REAL detonation — the same call a thrown bundle makes, gibs and all.
     *  `explode` above stays the wound-only capture twin: this one displaces
     *  bodies and destroys them, so a still frame of it is not reproducible. */
    detonate: (x: number, y: number, z: number) => {
      const before = { actors: ctx.world.actors.length, chunks: ctx.bake.liveChunks.length };
      detonateAt(ctx, [x, y, z]);
      return {
        // `dynLastRadiusM`, NOT `explosionRadiusM()`: see that field's block —
        // the constant made every radius knob invisible to every rig.
        radiusM: ctx.dynamite.lastRadiusM,
        actorsBefore: before.actors,
        actorsAfter: ctx.world.actors.length,
        chunksBefore: before.chunks,
        chunksAfter: ctx.bake.liveChunks.length,
        gibbed: ctx.dynamite.gibbed,
        gibPieces: ctx.dynamite.gibPieces,
        lastBlastMs: ctx.dynamite.lastBlastMs,
      };
    },
    /** AUTOMATION: the in-hand overcook, without waiting out the fuse. */
    overcook: () => { overcookInHand(ctx); return { ok: true }; },
    resetGibAssets: () => {
      const dropped = clearSpritePieces(ctx.vfx.spritePieces);
      ctx.gibs.assetRuntime.dispose();
      resetGibAssetCache();
      ctx.gibs.assetRuntime = createGibAssetRuntime(ctx);
      return dropped;
    },
  };
}
