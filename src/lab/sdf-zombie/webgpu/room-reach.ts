// src/lab/sdf-zombie/webgpu/room-reach.ts
//
// How many rooms away one place is from another, by the ways a body could walk right now: 0 the same room, 1 the room
// joined to it by an open door (or a plain opening), Infinity anything farther or behind something shut.
//
// Noise travels by this (encounter-director.ts): gunfire used to wake everyone within 12 m, straight through walls, so
// enemies two rooms off ran in to join a fight they could not have heard (owner). Pure: no three.js, no DOM.

import type { Vec3 } from '../types';
import { SECTOR_HEADROOM_M, type SectorMap } from './sector-def';
import type { SectorGround } from './sector-ground';

/** Rooms from `from` to each place asked about. Doors are read when it is called, so make one per noise. */
export type RoomReach = (from: Vec3) => (to: Vec3) => number;

interface RoomBox { minX: number; maxX: number; minZ: number; maxZ: number }
interface Passage extends RoomBox { a: number; b: number; axis: 'x' | 'z' }
interface Solid { min: Vec3; max: Vec3 }

/** A gate across this much of a passage's width shuts it. */
const SHUTS = 0.7;

/** Whether a closed gate stands across a passage (anywhere along it, or just past either mouth). */
export function passageShut(t: Passage, closed: readonly Solid[]): boolean {
  const along = t.axis === 'x' ? 0 : 2, [lo, hi, w0, w1] = along === 0 ? [t.minX, t.maxX, t.minZ, t.maxZ] : [t.minZ, t.maxZ, t.minX, t.maxX];
  return closed.some(g => g.max[along]! > lo - 0.5 && g.min[along]! < hi + 0.5
    && Math.min(g.max[2 - along]!, w1) - Math.max(g.min[2 - along]!, w0) > (w1 - w0) * SHUTS);
}

/** ROOM LEVELS: rooms joined by passages, which closed gates shut. */
export function roomReach(roomAt: (p: Vec3) => number, passages: readonly Passage[], closedGates: () => readonly Solid[]): RoomReach {
  return from => {
    const here = roomAt(from), closed = closedGates();
    const joined = new Set(passages.filter(t => (t.a === here || t.b === here) && !passageShut(t, closed)).map(t => (t.a === here ? t.b : t.a)));
    return to => { const r = roomAt(to); return here <= 0 || r <= 0 ? Infinity : r === here ? 0 : joined.has(r) ? 1 : Infinity; };
  };
}

/** SECTOR LEVELS have no room list: a room is what can be walked without going through a doorway or into another lighting
 *  zone. Spreads out from the sector `from` stands in; going into a doorway, or from zone to zone, is one room farther.
 *  Shut doors and closets let nothing by. A ledge too high to climb does: it is in plain hearing. */
export function sectorReach(map: SectorMap, ground: Pick<SectorGround, 'sectorAt' | 'doors'>): RoomReach {
  const spread = sectorSpread(map, ground);
  return from => spread(ground.sectorAt(from[0], from[2]));
}

/** sectorReach from a whole sector rather than a place in it. */
export function sectorSpread(map: SectorMap, ground: Pick<SectorGround, 'sectorAt' | 'doors'>): (sector: number) => (to: Vec3) => number {
  const S = map.sectors, ways: { line: number; to: number }[][] = S.map(() => []);
  map.lines.forEach((l, line) => {
    if (l.back < 0 || l.impass || l.front === l.back) return;
    ways[l.front]!.push({ line, to: l.back });
    ways[l.back]!.push({ line, to: l.front });
  });
  const doorway = new Set((map.doors ?? []).map(d => d.sector));
  const open = (line: number, a: number, b: number) => {
    const door = ground.doors.lineDoor[line] ?? -1;
    return (door < 0 || ground.doors.open[door]! > 0) && Math.min(S[a]!.ceil, S[b]!.ceil) - Math.max(S[a]!.floor, S[b]!.floor) >= SECTOR_HEADROOM_M;
  };
  return start => {
    const away = new Map<number, number>();
    let ring = start >= 0 ? [start] : [];
    for (let rooms = 0; rooms <= 1; rooms++) {
      const next: number[] = [];
      for (let s = ring.pop(); s !== undefined; s = ring.pop()) {
        if (away.has(s)) continue;
        away.set(s, rooms);
        for (const { line, to } of ways[s]!) {
          if (away.has(to) || !open(line, s, to)) continue;
          // Out of a doorway costs nothing: going in was the step.
          const farther = doorway.has(to) || (!doorway.has(s) && S[to]!.zone !== S[s]!.zone);
          (farther ? next : ring).push(to);
        }
      }
      ring = next;
    }
    return to => away.get(ground.sectorAt(to[0], to[2])) ?? Infinity;
  };
}
