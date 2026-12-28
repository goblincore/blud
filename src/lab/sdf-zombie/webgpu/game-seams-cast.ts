// src/lab/sdf-zombie/webgpu/game-seams-cast.ts
//
// Expose crowd selection, actor spawns, wound tuning and flesh appearance to the browser API.

import { fleshLookNamed } from './flesh-look';
import type { Vec3 } from '../types';
import { setFirePose } from '../soldier-poses';
import { setTemperament } from '../soldier-temperament';
import { roomSpawnPoints } from './game-level-rooms';
import { minPairDistance } from '../crowd';
import type { WoundTuningValues } from './wound-panel';
import { woundTuningNow } from './game-wound-vfx';
import { playerRoomId } from './game-player-input';
import { rebuildCast, setFleshLook, spawnEnemy } from './game-spawn';
import { arenaRespawn } from './game-arena';
import { applyWoundTuning } from './game-wound-tuning';
import type { GameContext } from './game-context';

/** Ground radius the crowd separates zombies at — the same 0.35 m the
 *  player's soft-obstacle boxes already use, so the two agree. */
const ZOMBIE_RADIUS = 0.35;

export function createCastSeams(ctx: GameContext) {
  return {
    /** Every soldier fires in this one pose: 'stand', 'low', 'kneel' or 'hip'. No argument: back to picking. */
    setFirePose,
    /** Every soldier takes this lean at once: 'rush', 'flank' or 'plant'. No argument: each his own again. */
    setTemperament,
    /** CROWD STAGE A: switch between the per-body path and one draw per
     *  character type (?crowd=1 at boot). BOTH directions rebuild the cast:
     *  view.rebind leaves a view's own material pointing at the crowd type's
     *  record buffer, so a plain detach cannot restore the per-body path, and
     *  a fresh spawn is the only honest way back (Task 5 note). `?crowd=0` is
     *  the cheaper canonical opt-out — it never attaches at all. */
    setCrowd(on: boolean) {
      if (on === ctx.crowd.on) return;
      ctx.crowd.on = on;
      rebuildCast(ctx);
    },
    /** Smallest centre-to-centre distance between any two zombies (m).
     *  Two 0.35 m bodies touch at 0.70; below that they are interpenetrating. */
    crowdMinDist: () => minPairDistance(ctx.world.actors.map(a => {
      const p = a.pose().pos;
      return { x: p[0], z: p[2], r: ZOMBIE_RADIUS, mobile: true };
    })),
    /** Wound pass r2's tuning surface (wound-panel.ts). The key names are
     *  the panel's WOUND_KEYS — the table the COPY button emits from — so a
     *  pasted COPY always round-trips. Partial: only the keys present are
     *  applied (the panel's per-slider set() sends exactly one). The ramp
     *  trio, the viscera pair and organAmp are live uniform writes; gutSize,
     *  spillChance and the spring pair govern ropes/rolls from now on;
     *  boneRatio rebuilds the cast and drops on-body wounds (documented in
     *  rebuildCast and the slider's tooltip).
     *  Returns the applied record PLUS the live surfCfg3 uniform from body
     *  1, so a caller can confirm the record actually reached the field —
     *  the verify-the-panel-drives-the-shader check, one call, no guessing. */
    setWoundTuning(o: Partial<WoundTuningValues>) {
      applyWoundTuning(ctx, o);
      return woundTuningNow(ctx);
    },
    /** P3 capture: replace every actor with the default cast (fresh, unwounded bodies). */
    resetCast: () => { rebuildCast(ctx); return ctx.world.actors.length; },
    /** The TEST ARENA's respawn (game-arena.ts), for automation: `step` characters on (0 = the same one); returns the enemy's name. */
    arena: (step = 0) => { arenaRespawn(ctx, step); return ctx.boot.spawnOverride ?? 'zombie'; },
    /** A FLESH LOOK (flesh-look.ts): a named set of material values over every body's own, live. `null` = off.
     *  Returns the look in force, its values, and the zombie's own material, for a fit against it. */
    setFleshLook: (name: string | null) => {
      const look = setFleshLook(ctx, name);
      return { look, values: fleshLookNamed(look), base: { ...ctx.vfx.flesh } };
    },
    spawnDebugCharacter: (name: string, start?: Vec3) => {
      const rooms = ctx.world.level.rooms;
      const room = rooms.find(r => r.id === playerRoomId(ctx)) ?? rooms[0]!;
      const starts = roomSpawnPoints(ctx, room);
      // The game's own debug seam keeps the modulo default; crowdGridPoints()
      // callers pass an explicit point (perf 7f). An authored room with no
      // spawns falls back to its centre.
      const chosen = start ?? starts[ctx.world.actors.filter(a => a.room === room.id).length % starts.length]
        ?? [(room.minX + room.maxX) / 2, 0, (room.minZ + room.maxZ) / 2] as Vec3;
      const errs: string[] = [];
      const actor = spawnEnemy(ctx, name, room, chosen, errs);
      ctx.world.actors.push(actor);
      // A LATE BODY NEEDS A HULL (late-spawn fix, 2026-09-21). The shell is on
      // by default and the march DISCARDS every pixel no outer-hull instance
      // covers (shellOut <= 0, hull-bounds.wgsl.ts). While the cast is frozen
      // (?frozen=1, freeze(true) — every capture rig and harness) the hulls
      // build ONCE per frozen stretch; a body added after that build had no
      // instance, so it rasterised and marched nothing, forever. Invalidate
      // the one-shot build so the next tick rebuilds it with this body in it.
      // Unfrozen play rebuilds every tick and never needed this.
      ctx.render.frozenHullBuilt = false;
      if (errs.length > 0) console.error(`[sdf-game] spawnDebugCharacter(${name}):`, errs.join(' | ')) ;
      return { id: actor.id, room: room.id, errors: errs };
    },
  };
}
