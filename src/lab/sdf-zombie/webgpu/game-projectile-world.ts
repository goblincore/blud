// src/lab/sdf-zombie/webgpu/game-projectile-world.ts
//
// Sector collision shared by player rounds and enemy projectiles.

import type { GameContext } from './game-context';
import type { Vec3 } from '../types';
import { sectorSegmentHit, type SectorHit } from './sector-ray';
import type { SectorGround } from './sector-ground';

/** Where segment a→b first meets a SECTOR level's walls, floors or ceilings (sector-ray.ts), or null
 *  (always null on room levels). `a` must be inside the level: a start in the void or exactly on a
 *  one-sided wall line is a hit at t 0. Every caller starts from the last frame's open end, or on a
 *  round's first step from the shooter's eye (the player's eye; an enemy round's launchFrom). Rockets
 *  and bile still start at their muzzle / mouth. */
export function sectorWorldHit(ctx: GameContext, a: Vec3, b: Vec3): SectorHit | null {
  const map = ctx.world.level.def?.sectors;
  return map ? sectorSegmentHit(map, ctx.world.level.ground as SectorGround, a, b) : null;
}
