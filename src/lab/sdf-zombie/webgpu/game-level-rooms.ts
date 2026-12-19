// src/lab/sdf-zombie/webgpu/game-level-rooms.ts
//
// Runtime helpers for the active level (Level Format v1 — spec
// docs/superpowers/specs/2026-09-23-level-format-design.md). Each takes the
// GameContext explicitly, like the other game-*-leaves.ts modules.

import type { Vec3 } from '../types';
import { type GameContext } from './game-context';
import type { RoomDef } from './game-level';

/** Rebuild the collider list in place from the level's static boxes, its
 *  closed gates and its standing barrels (plan 3b). In place: movers hold the
 *  array reference for the session. */
export function refreshGateColliders(ctx: GameContext): void {
  const w = ctx.world;
  w.colliders.length = 0;
  w.colliders.push(...w.level.staticColliders, ...w.level.gateColliders(w.openGates), ...(w.barrels?.liveBoxes() ?? []));
}

/** Open an authored level's gate by id: it stops colliding and its mesh hides.
 *  False for the ring, an unknown id, or a gate already open. */
export function openGate(ctx: GameContext, id: string): boolean {
  const w = ctx.world;
  const def = w.level.def;
  if (!def || w.openGates.has(id) || !def.gates.some(g => g.id === id)) return false;
  w.openGates.add(id);
  refreshGateColliders(ctx);
  const mesh = w.gateMeshes.get(id);
  if (mesh) mesh.visible = false;
  return true;
}

/** The level's room id at the player, or -1 in a tunnel / the void. */
export function roomIdAt(ctx: GameContext, x: number, z: number): number {
  const key = ctx.world.level.keyAt(x, z);
  return ctx.world.level.rooms.find(r => r.name === key)?.id ?? -1;
}

/** Light lists need a room even in a tunnel. Use the nearest room centre outside any room. */
export function lightingRoomIdAt(ctx: GameContext, x: number, z: number): number {
  const key = ctx.world.level.keyAt(x, z);
  const inRoom = ctx.world.level.rooms.find(r => r.name === key);
  if (inRoom) return inRoom.id;
  // Tunnel and doorway surfaces: the nearest room by centre (dynRoom's rule).
  let best = ctx.world.level.rooms[0]!, bestD = Infinity;
  for (const r of ctx.world.level.rooms) {
    const cx = (r.minX + r.maxX) / 2, cz = (r.minZ + r.maxZ) / 2;
    const d = (cx - x) ** 2 + (cz - z) ** 2;
    if (d < bestD) { bestD = d; best = r; }
  }
  return best.id;
}

/** Highest room ceiling in the level (world-space y, floor + height): the bundle/gib ceiling fallback for a
 *  point inside no enclosure. */
export function levelCeilingM(ctx: GameContext): number {
  return Math.max(...ctx.world.level.rooms.map(r => ((r as { floor?: number }).floor ?? 0) + r.height))   // LevelRoom has a floor, the ring's RoomDef is at 0;
}

/** A room's spawn positions in the active level, in spawn order. Not the
 *  ring's `spawnPoints(room)`: that reads the ring's own table by room id, and
 *  authored levels reuse ids 1, 2, … for different rooms. */
export function roomSpawnPoints(ctx: GameContext, room: RoomDef): Vec3[] {
  return ctx.world.level.spawnList().filter(s => s.room.id === room.id).map(s => [...s.pos] as Vec3);
}
