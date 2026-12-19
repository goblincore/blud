// src/lab/sdf-zombie/webgpu/game-blood-step.ts
//
// Advance bleeding, trails, surface blood, splats and impact effects.

import type { GameContext } from './game-context';
import { woundEmitAnchorAndNormal } from '../bleed-registry';
import { emitTrails, spawnWoundDroplets, stepBlood } from '../blood-sim';
import { chunkSettled } from '../gib-chunks';
import { stepBloodMixMarks } from './game-blood-mix';
import { debrisGround, seatBloodSpawn } from './game-hit-trace';
import { woundStreamId } from './game-wound-streams';
import { trailStreamId } from './game-wound-vfx';
import { rngStreams } from './rng';

/** Keeps sprite trail-emitter ids out of the chunk ids' range — `emitTrails`
 *  keys its per-emitter clock by id and the two sequences both start at 1. */
const SPRITE_TRAIL_ID_BASE = 0x4000_0000;
/** ...and the flying MESH gibs' (game-meat-gib.ts's torn meat) out of both. */
const MESH_TRAIL_ID_BASE = 0x2000_0000;

export function stepGameBlood(ctx: GameContext, cdt: number): void {
  const bloodTiming = ctx.telemetry.telemetry.begin();
  ctx.vfx.surfaceBlood?.advance(cdt);
  // BLEED — emitters spray (anchors recomputed from the CURRENT posed
  // prims, so droplets ride the walking body), flying chunks trail, and
  // the sim settles into splats. Runs even with the wander frozen: it is
  // a cosmetic sim exactly like the pellets and chunks above (a frozen
  // capture that fired still bleeds), and posed() is always current.
  if (ctx.vfx.bleedEnabled) {
    ctx.vfx.bleedClock += cdt;
    for (const e of ctx.vfx.bleed.live(ctx.vfx.bleedClock)) {
      const a = ctx.world.actors.find(q => q.id === e.bodyId);
      if (!a) { ctx.vfx.bleed.evictForBody(e.bodyId); continue; }
      const { anchor, normal } = woundEmitAnchorAndNormal(a.posed().prims, e.wound, a.pose().yaw, a.posed().split);
      // Sector levels (plan 3b): the wound's drops start inside the level and know the body's floor (one probe
      // per emitter per frame). Room levels: the anchor itself, no floor field.
      const seat = seatBloodSpawn(ctx, a, anchor);
      e.acc = spawnWoundDroplets(
        ctx.vfx.bloodSim, e.kind, ctx.vfx.bleedClock - e.bornAt, seat.pos, normal, cdt, e.acc, rngStreams.bleed,
        woundStreamId(ctx, e.wound), undefined, seat.floorY,
      );
    }
    // EVERY FLYING PIECE IS AN EMITTER, IN EITHER RENDER MODE. The owner,
    // playing the sprite mode: "there are no blood trails — the blood trails
    // should be in there as before." They were not: this call took only
    // `liveChunks`, which is EMPTY by construction in sprite mode (a sprite
    // piece has no marched view), so a sprite blast threw gore that trailed
    // nothing. The trail is a property of the PIECE, not of how it is drawn,
    // so both lists feed it.
    //
    // THE TWO ID SPACES ARE OFFSET, and that is load-bearing rather than
    // tidiness: `emitTrails` keys its per-emitter emission clock by id
    // (`sim.clocks[s.id]`), and chunk ids and sprite ids are INDEPENDENT
    // sequences that both start at 1. Merged raw, chunk 3 and sprite 3 would
    // share one clock, so a page that gibbed in one mode and then the other
    // would have the two pieces stealing each other's emission phase —
    // trails appearing and vanishing on the wrong bodies.
    emitTrails(
      ctx.vfx.bloodSim,
      [
        ...ctx.bake.liveChunks.map(c => ({
          id: c.id, pos: c.state.pos, vel: c.state.vel, stream: trailStreamId(ctx, c.id),
        })),
        // LIVE ONLY, not `rest`: the marched path's equivalent of a parked
        // sprite is a BAKED piece, and a baked piece is out of `liveChunks`
        // and therefore no longer trails. A stationary emitter would just
        // stack drops on one spot forever.
        //
        // The id is offset by SPRITE_TRAIL_ID_BASE so the two id sequences —
        // both of which start at 1 — cannot collide; `trailStreamId` is then
        // given the OFFSET id, so a sprite piece and a chunk never share an
        // emission stream either (the same separation, one layer down).
        ...ctx.vfx.spritePieces.live.map(p => ({
          id: SPRITE_TRAIL_ID_BASE + p.id, pos: p.state.pos, vel: p.state.vel,
          stream: trailStreamId(ctx, SPRITE_TRAIL_ID_BASE + p.id),
        })),
        // TORN MEAT (game-meat-gib.ts, owner 2026-10-24: "they should have blood trails"): a flying meat chunk is a
        // mesh gib, in neither list above. The chainsaw's ('saw-meat') leave them too. Flying only: a settled one would stack drops on one spot.
        ...ctx.gibs.meshGibs.filter(g => (g.tag === 'meat' || g.tag === 'saw-meat') && g.id !== undefined && !chunkSettled(g.state)).map(g => ({
          id: MESH_TRAIL_ID_BASE + g.id!, pos: g.state.pos, vel: g.state.vel,
          stream: trailStreamId(ctx, MESH_TRAIL_ID_BASE + g.id!),
        })),
      ],
      cdt, rngStreams.bleed,
    );
    const sbT = ctx.telemetry.telemetry.begin();
    stepBlood(ctx.vfx.bloodSim, cdt, rngStreams.bleed, undefined,
      ctx.vfx.surfaceBlood?.enabled ? ctx.vfx.surfaceBlood : undefined, debrisGround(ctx) ?? undefined);
    ctx.telemetry.telemetry.end('blood:step', sbT);
    const bvT = ctx.telemetry.telemetry.begin();
    // Re-pose every instance from sim state (billboards track the camera
    // even frozen — same contract as the lab's always-sync).
    ctx.vfx.bloodView.sync(ctx.vfx.bloodSim, ctx.boot.handle.camera);
    ctx.telemetry.telemetry.end('blood:view-sync', bvT);
  }
  ctx.vfx.surfaceBlood?.sync();
  ctx.telemetry.telemetry.end('blood-simulation-and-sync', bloodTiming);
  ctx.telemetry.telemetry.lap('region', 'tick:post-blood');
  // The optional impact crown advances even with bleed off, so an event
  // already in flight finishes instead of freezing mid-burst.
  ctx.panels.impactSplashLayer?.step(cdt);
  // BLOOD MIX (opt-in): the baked burst's pieces land as stains or splats, on the same game clock. Nothing
  // is pending with the switch off.
  if (ctx.panels.bloodMixPending.length > 0) stepBloodMixMarks(ctx, cdt);
}
