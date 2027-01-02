// src/lab/sdf-zombie/webgpu/active-level.ts
//
// THE ACTIVE LEVEL. Everything in the game that used to read the ring's
// globals (ROOMS, TUNNELS, FURNITURE, PLAYER_START, levelColliders(), ...)
// reads one of these instead, from ctx.world.level. Two implementations:
//   ringLevel()      — the testbed, delegating to game-level.ts unchanged
//   authoredLevel()  — a parsed Level Format v1 file
// Pure: no three.js.

import type { Box, EnclosureWalls } from '../ambient';
import type { Vec3 } from '../types';
import {
  FURNITURE, PLAYER_START, ROOMS, TUNNELS, enclosureKeyAt, enclosureOf, levelColliders, levelSurfaces,
  spawnPoints, type Aabb, type FurnitureDef, type RoomDef, type TunnelDef,
  slotCharacter,
} from './game-level';
import {
  enclosureKeyIn, enclosureOfIn, gateColliders, layoutColliders, layoutSurfaces,
  roomAtPoint, type Capability, type LevelDef, type LevelSurfaceSet, type PortalDef, type SpawnKind,
} from './level-def';
import { FLAT_GROUND, type LevelGround } from './level-ground';
import { zoneName } from './sector-def';
import { buildSectorGround } from './sector-ground';

/** Capabilities the web engine can load today (spec §8). */
export const ENGINE_CAPABILITIES: ReadonlySet<Capability> = new Set<Capability>(['windows', 'open-sky', 'void', 'portals', 'art', 'sectors']);

export function missingCapabilities(def: LevelDef, supported: ReadonlySet<Capability>): Capability[] {
  return def.requires.filter(c => !supported.has(c));
}

export interface LevelSpawn { id: string; kind: SpawnKind; room: RoomDef; pos: Vec3; face?: number | undefined; perch?: true | string | undefined }

export interface ActiveLevel {
  /** 'ring' for the testbed, else the authored level id. */
  id: string;
  /** The parsed level, or null for the ring. */
  def: LevelDef | null;
  rooms: readonly RoomDef[];
  tunnels: readonly TunnelDef[];
  furniture: readonly FurnitureDef[];
  playerStart: { x: number; y: number; z: number; yaw: number; pitch: number };
  /** Walls, headers, lintels, furniture, solids: never changes after load. */
  staticColliders: Aabb[];
  surfaces: LevelSurfaceSet;
  keyAt(x: number, z: number): string;
  enclosureFor(key: string): { box: Box; walls: EnclosureWalls } | null;
  gateColliders(open: ReadonlySet<string>): Aabb[];
  /** Void v1 §3: portals; empty for the ring. */
  portals: readonly PortalDef[];
  /** What bodies stand on (level-ground.ts): FLAT_GROUND for the ring and room levels. */
  ground: LevelGround;
  /** Enemies to spawn at load, in spawn order. */
  spawnList(): LevelSpawn[];
}

export function ringLevel(): ActiveLevel {
  const s = levelSurfaces();
  return {
    id: 'ring',
    def: null,
    rooms: ROOMS,
    tunnels: TUNNELS,
    furniture: FURNITURE,
    playerStart: { ...PLAYER_START, y: 0 },
    staticColliders: levelColliders(),
    surfaces: { planes: s.planes, boxes: s.boxes, gates: [], windows: [], skyline: null },
    keyAt: enclosureKeyAt,
    enclosureFor: enclosureOf,
    gateColliders: () => [],
    portals: [],
    ground: FLAT_GROUND,
    spawnList: () => ROOMS.flatMap(room => spawnPoints(room).map((pos, index) => ({
      id: `ring-${room.id}-${index}`,
      kind: slotCharacter(room, index),
      room,
      pos,
    }))),
  };
}

export function authoredLevel(def: LevelDef): ActiveLevel {
  return {
    id: def.id,
    def,
    rooms: def.rooms,
    tunnels: def.tunnels,
    furniture: def.furniture,
    playerStart: { ...def.playerStart },
    staticColliders: layoutColliders(def),
    surfaces: layoutSurfaces(def),
    keyAt: (x, z) => enclosureKeyIn(def, x, z),
    enclosureFor: key => enclosureOfIn(def, key),
    gateColliders: open => gateColliders(def, open),
    portals: def.portals,
    ground: FLAT_GROUND,
    spawnList: () => def.spawns.flatMap(s => {
      const room = roomAtPoint(def, s.pos[0], s.pos[2]);
      return room ? [{ id: s.id, kind: s.kind, room, pos: s.pos, face: s.face, perch: s.perch }] : [];
    }),
  };
}

/** A sector level (spec 2026-10-24 §6): the sectors are its ground and its walls; its zone rooms
 *  carry lighting, probes and keys but no wall colliders (only the level's box solids collide). */
export function sectorActiveLevel(def: LevelDef): ActiveLevel {
  const map = def.sectors;
  if (!map) throw new Error(`level ${def.id}: not a sector level`);
  const ground = buildSectorGround(map);
  return {
    ...authoredLevel(def),
    staticColliders: layoutColliders({ ...def, rooms: [], tunnels: [] }),
    keyAt: (x, z) => {
      const s = ground.sectorAt(x, z);
      return s < 0 ? 'void' : zoneName(map.sectors[s]!.zone);
    },
    ground,
    // Rooms are the zones' bounding boxes, which overlap on sector levels: the sector under the
    // spawn decides its room, as it does keyAt.
    spawnList: () => def.spawns.flatMap(sp => {
      const si = ground.sectorAt(sp.pos[0], sp.pos[2]);
      if (si < 0) return [];
      const name = zoneName(map.sectors[si]!.zone);
      const room = def.rooms.find(r => r.name === name);
      return room ? [{ id: sp.id, kind: sp.kind, room, pos: sp.pos, face: sp.face, perch: sp.perch }] : [];
    }),
  };
}
