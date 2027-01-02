import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../types';
import { ROOMS, TUNNELS } from './game-level';
import { createEncounterNavigation } from './encounter-navigation';
import { passageShut, roomReach, sectorReach } from './room-reach';
import type { SectorMap } from './sector-def';
import { buildSectorGround } from './sector-ground';

const mid = (id: number): Vec3 => { const r = ROOMS.find(q => q.id === id)!; return [(r.minX + r.maxX) / 2, 0, (r.minZ + r.maxZ) / 2]; };

describe('rooms away on a room level', () => {
  const nav = createEncounterNavigation(ROOMS, TUNNELS, []);
  it('counts rooms walked, not metres through the wall', () => {
    const from = roomReach(nav.roomAt, TUNNELS, () => [])(mid(1));
    expect([1, 2, 3, 4].map(r => from(mid(r)))).toEqual([0, 1, Infinity, 1]);
  });
  it('a gate across the passage parts two rooms; one beside it does not', () => {
    const t = TUNNELS.find(q => q.name === 'tunnel-1-2')!;
    const gate = { min: [-0.1, 0, t.minZ] as Vec3, max: [0.1, 2, t.maxZ] as Vec3 };
    expect(roomReach(nav.roomAt, TUNNELS, () => [gate])(mid(1))(mid(2))).toBe(Infinity);
    expect(passageShut(t, [{ ...gate, max: [0.1, 2, t.minZ + 0.2] }])).toBe(false);
  });
});

/** Four 4 m squares in a row, x 0..16, all ONE lighting zone unless told otherwise; square 1 is a doorway if `door`. */
function row(o: { zones?: number[]; door?: boolean } = {}): SectorMap {
  const X = [0, 4, 8, 12, 16];
  const vertices = [...X.map(x => [x, 0]), ...X.map(x => [x, 4])] as [number, number][];
  const wall = (a: number, b: number, front: number, back = -1) => ({ v: [a, b] as [number, number], front, back, door: null, exit: false });
  const lines = [0, 1, 2, 3].flatMap(i => [wall(i, i + 1, i), wall(i + 6, i + 5, i)]);
  lines.push(wall(5, 0, 0), wall(4, 9, 3));
  for (let i = 1; i < 4; i++) lines.push(wall(i, i + 5, i - 1, i));
  const faces = [lines.length - 3, lines.length - 2] as const;
  return {
    vertices, lines,
    sectors: [0, 1, 2, 3].map(i => ({ floor: 0, ceil: 3, light: 1, special: null, zone: o.zones?.[i] ?? 0, materials: { floor: 'a', ceil: 'a', wall: 'a' } })),
    ...(o.door ? { doors: [{ id: 'd', sector: 1, faces, a: [6, 0], b: [6, 4], width: 4, depth: 4, height: 3, speed: 3, wait: 4, zones: [0, 0], style: 'split' }] } : {}),
  } as unknown as SectorMap;
}
const at = (x: number): Vec3 => [x, 0, 2];

describe('rooms away on a sector level', () => {
  it('a shut door parts two rooms that share a lighting zone; open, they are joined', () => {
    const map = row({ door: true }), ground = buildSectorGround(map), reach = sectorReach(map, ground);
    expect(reach(at(2))(at(10))).toBe(Infinity);
    ground.doors.open[0] = 1;
    expect(reach(at(2))(at(10))).toBe(1);
    expect(reach(at(10))(at(2))).toBe(1);
    expect(reach(at(2))(at(3))).toBe(0);
  });
  it('one zone on is a room away, two is out of reach', () => {
    const map = row({ zones: [0, 1, 1, 2] }), from = sectorReach(map, buildSectorGround(map))(at(2));
    expect([2, 6, 10, 14].map(x => from(at(x)))).toEqual([0, 1, 1, Infinity]);
  });
  it('a shut closet lets nothing by until it opens', () => {
    const map = row(), reach = sectorReach(map, buildSectorGround(map));
    map.sectors[1]!.ceil = 0;
    expect(reach(at(2))(at(10))).toBe(Infinity);
    map.sectors[1]!.ceil = 3;
    expect(reach(at(2))(at(10))).toBe(0);
  });
});
