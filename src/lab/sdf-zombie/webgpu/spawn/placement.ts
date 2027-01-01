// src/lab/sdf-zombie/webgpu/spawn/placement.ts
//
// Choose the floor, room bounds and furniture for a spawn and cache floater navigation by map and body.

import { FLOATER_BODIES, createFloaterSpace, type FloaterBody, type FloaterSpace } from '../floater-move';
import { sectorSightBlocker } from '../sector-ray';
import type { SectorGround } from '../sector-ground';
import type { SectorMap } from '../sector-def';
import type { GameContext } from '../game-context';
import type { Vec3 } from '../../types';
import { FLAT_GROUND, type LevelGround } from '../level-ground';
import type { RoomDef } from '../game-level';
import type { ActiveLevel } from '../active-level';
import type { FlyerWorld } from '../../flyer-brain';

export function spawnPlacement(level: ActiveLevel, room: RoomDef, spawnAt: Vec3) {
  // SECTOR LEVELS: the feet stand on the floor under the spawn point (standingFloor; a point off the
  // map keeps its own y), and the actor's motion follows the floor from there. Room levels stand on
  // FLAT_GROUND: the point as given and no ground handed to the actor, so nothing about them changes.
  const ground = level.ground;
  const sectorGround = ground !== FLAT_GROUND ? ground : null;
  const floorHere = sectorGround ? sectorGround.floorAt(spawnAt[0], spawnAt[2]) : NaN;
  const start: Vec3 = Number.isFinite(floorHere) ? [spawnAt[0], floorHere, spawnAt[2]] : spawnAt;
  const enc = level.enclosureFor(room.name)!;
  const roomFurniture = level.furniture
    .filter(f => f.room === room.id)
    .map(f => ({ min: [f.minX, 0, f.minZ] as Vec3, max: [f.maxX, f.height, f.maxZ] as Vec3 }));
  return { sectorGround, start, enc, roomFurniture };
}

export function spawnNavigation(ctx: GameContext, name: string, sectorGround: LevelGround | null) {
  // A FLOATER on a sector level (floater-move.ts, Doom's MF_FLOAT): it routes over the floater space's
  // grid (walls and low openings only) and floats; room levels keep the ground body.
  const floatSpace = sectorGround && ctx.world.level.def?.sectors && FLOATER_BODIES[name]
    ? floaterSpaceFor(ctx, ctx.world.level.def.sectors, sectorGround as SectorGround, FLOATER_BODIES[name]!) : null;
  return {
    ...(sectorGround ? { ground: sectorGround } : {}),
    ...(floatSpace ? { floater: floatSpace } : {}),
    ...(sectorGround && ctx.world.level.def?.sectors
      ? { sectorSight: sectorSightBlocker(ctx.world.level.def.sectors, sectorGround as SectorGround) } : {}),
    navigation: floatSpace ? floatSpace.navigation : ctx.world.encounterNav,
  };
}

/** What a FLYER (flyer-brain.ts) may fly through: on a sector level its floater space, on a room level the encounter
 *  grid's clearances under the room's own ceiling. */
export function spawnFlight(ctx: GameContext, nav: ReturnType<typeof spawnNavigation>): FlyerWorld {
  const space = 'floater' in nav ? nav.floater : undefined, { navigation } = nav;
  const clear = (a: Vec3, b: Vec3) => navigation.canTravel(a, b);
  if (space) return { clear, opening: (x, z) => navigation.canStand([x, 0, z]) ? space.opening(x, z) : null };
  const { rooms, tunnels } = ctx.world.level;
  const over = (x: number, z: number) => [...rooms, ...tunnels].find(r => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ);
  return { clear, opening: (x, z) => {
    const r = navigation.canStand([x, 0, z]) ? over(x, z) : undefined;
    return r ? { floor: 0, ceil: r.height } : null;
  } };
}

/** One floater space per sector map and body (its grid takes a few hundred ms: built at the first spawn). */
const floaterSpaces = new WeakMap<SectorMap, Map<FloaterBody, FloaterSpace>>();
function floaterSpaceFor(ctx: GameContext, map: SectorMap, ground: SectorGround, body: FloaterBody): FloaterSpace {
  let byBody = floaterSpaces.get(map);
  if (!byBody) floaterSpaces.set(map, byBody = new Map());
  let space = byBody.get(body);
  if (!space) {
    const t0 = performance.now();
    space = createFloaterSpace(map, ground, ctx.world.level.rooms, ctx.world.level.staticColliders, body);
    console.info(`[floater-nav] built in ${(performance.now() - t0).toFixed(1)} ms`);
    byBody.set(body, space);
  }
  return space;
}
