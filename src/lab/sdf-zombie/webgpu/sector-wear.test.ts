// src/lab/sdf-zombie/webgpu/sector-wear.test.ts

import { describe, expect, it } from 'vitest';
import type { SectorMap } from './sector-def';
import { bakeWear, borderOf, isGrowth, isGrowthSurface, isPool, RUST_RUNS, SHORE_M, signedDistance, type WearMap } from './sector-wear';

/** Three 10 m squares in a row: sludge, plain floor, growth. */
const sector = (glow: string | null, wall: string) => ({ floor: 0, ceil: 3, glow, materials: { floor: 'a', ceil: 'a', wall } });
const line = (a: number, b: number, front: number, back = -1) => ({ v: [a, b], front, back });
const map = {
  vertices: [[0, 0], [10, 0], [20, 0], [30, 0], [30, 10], [20, 10], [10, 10], [0, 10]],
  sectors: [sector('acid', 'rust'), sector(null, 'rust'), sector(null, 'paint-hive-sinew')],
  lines: [line(0, 1, 0), line(1, 2, 1), line(2, 3, 2), line(3, 4, 2), line(4, 5, 2), line(5, 6, 1), line(6, 7, 0), line(7, 0, 0), line(1, 6, 0, 1), line(2, 5, 1, 2)],
} as unknown as SectorMap;
const at = (m: WearMap, x: number, z: number, c: number) => m.data[(Math.floor((z - m.z0) / m.cell) * m.w + Math.floor((x - m.x0) / m.cell)) * 4 + c]!;

describe('sector-wear', () => {
  it('a border is the lines with one side in', () => {
    expect(borderOf(map, isPool)).toHaveLength(4);
  });
  it('distance is signed, and clamped to its reach', () => {
    const d = signedDistance(borderOf(map, isPool), 30, 10, 0, 0, 1, 3);
    expect(d[5 * 30 + 8]).toBeCloseTo(1.5);
    expect(d[5 * 30 + 11]).toBeCloseTo(-1.5);
    expect(d[5 * 30 + 25]).toBe(-3);
  });
  it('red is half at the shore, more inside; green is nothing in the growth and full far from it', () => {
    const m = bakeWear(map)!;
    expect(Math.abs(at(m, 10, 5, 0) - 127.5)).toBeLessThan(4);
    expect(at(m, 9, 5, 0)).toBeCloseTo(127.5 + 127.5 / SHORE_M, -1);
    expect(at(m, 15, 5, 0)).toBe(0);
    expect([at(m, 25, 5, 1), at(m, 5, 5, 1)]).toEqual([0, 255]);
    expect(at(m, 17, 5, 1)).toBeCloseTo(127, -1);
  });
  it('the womb grows as the hive does; the ward only rusts', () => {
    expect([sector(null, 'paint-womb-cord'), sector(null, 'paint-hive-rib'), sector(null, 'paint-ward-tile')].map(s => isGrowth(s as never))).toEqual([true, true, false]);
    expect(isGrowthSurface('paint-womb-floor')).toBe(true);
    const womb = { ...map, sectors: [map.sectors[0]!, map.sectors[1]!, sector(null, 'paint-womb-wall')] } as unknown as SectorMap;
    expect(at(bakeWear(womb)!, 25, 5, 1)).toBe(0);
    expect(RUST_RUNS['paint-ward-tile']).toBeGreaterThan(0.4);
    expect(RUST_RUNS['paint-ward-curtain'] ?? 0).toBe(0);
    expect(RUST_RUNS['paint-womb-wall'] ?? 0).toBe(0);
  });
  it('a level with neither has no map', () => {
    expect(bakeWear({ ...map, sectors: map.sectors.map(() => map.sectors[1]!) })).toBeNull();
  });
});
