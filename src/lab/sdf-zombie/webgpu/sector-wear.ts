// src/lab/sdf-zombie/webgpu/sector-wear.ts
//
// WHERE A SECTOR LEVEL IS WORN (owner, 2027-01-01: "more unique grime"): one small map over the level's x and z, baked at
// load, of how far each spot is from two things. The sludge shader foams along a pool's shore with it; the wear shader
// (sector-wear.wgsl.ts) eats walls and floors beside a pool and lets the growth creep out of the rooms it has taken.
//   red    signed distance to the nearest pool's shore: 0.5 on it, more inside, full scale SHORE_M either way
//   green  distance from the growth: 0 in it, 1 at GROWTH_M or more
//
// Pure: no three.js, no DOM.

import type { SectorDef, SectorMap, XZ } from './sector-def';

export const SHORE_M = 3.2;
export const GROWTH_M = 6;
/** Metres to a texel, and the most texels a side: a level too wide for it gets coarser ones. */
export const WEAR_CELL_M = 0.12;
export const WEAR_MAX = 1024;

export interface WearMap { data: Uint8Array; w: number; h: number; x0: number; z0: number; cell: number }

export const isPool = (s: SectorDef): boolean => s.glow === 'acid' || s.glow === 'nukage';
/** A surface that is growth itself: it takes rooms over, and is never stained or overgrown. */
export const isGrowthSurface = (kind: string): boolean => kind.startsWith('paint-hive-') || kind.startsWith('paint-womb-');
export const isGrowth = (s: SectorDef): boolean => isGrowthSurface(s.materials.wall);

/** The border of the sectors `is` picks: the lines with one of them on exactly one side. */
export function borderOf(map: SectorMap, is: (s: SectorDef) => boolean): [XZ, XZ][] {
  const has = (i: number) => i >= 0 && is(map.sectors[i]!);
  return map.lines.filter(l => has(l.front) !== has(l.back)).map(l => [map.vertices[l.v[0]]!, map.vertices[l.v[1]]!]);
}

/** Signed distance (m, positive inside) from a closed border, clamped to +-reach, at every texel's middle. */
export function signedDistance(border: readonly (readonly [XZ, XZ])[], w: number, h: number, x0: number, z0: number, cell: number, reach: number): Float32Array {
  const d = new Float32Array(w * h).fill(reach);
  for (const [a, b] of border) {
    const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
    const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - reach - x0) / cell)), i1 = Math.min(w - 1, Math.ceil((Math.max(a[0], b[0]) + reach - x0) / cell));
    const k0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - reach - z0) / cell)), k1 = Math.min(h - 1, Math.ceil((Math.max(a[1], b[1]) + reach - z0) / cell));
    for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) {
      const x = x0 + (i + 0.5) * cell - a[0], z = z0 + (k + 0.5) * cell - a[1];
      const t = Math.min(1, Math.max(0, (x * dx + z * dz) / l2));
      const q = Math.hypot(x - dx * t, z - dz * t);
      if (q < d[k * w + i]!) d[k * w + i] = q;
    }
  }
  // Inside or out, a row at a time: an odd number of borders to the left.
  for (let k = 0; k < h; k++) {
    const z = z0 + (k + 0.5) * cell;
    const at = border.filter(([a, b]) => (a[1] > z) !== (b[1] > z)).map(([a, b]) => a[0] + (z - a[1]) * (b[0] - a[0]) / (b[1] - a[1])).sort((p, q) => p - q);
    for (let i = 0, n = 0; i < w; i++) {
      while (n < at.length && at[n]! < x0 + (i + 0.5) * cell) n++;
      if (n % 2 === 0) d[k * w + i] = -d[k * w + i]!;
    }
  }
  return d;
}

/** Null on a level with neither pools nor growth. */
export function bakeWear(map: SectorMap): WearMap | null {
  const pools = borderOf(map, isPool), growth = borderOf(map, isGrowth);
  if (!pools.length && !growth.length) return null;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of map.vertices) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const cell = Math.max(WEAR_CELL_M, (x1 - x0) / (WEAR_MAX - 2), (z1 - z0) / (WEAR_MAX - 2));
  x0 -= cell; z0 -= cell;
  const w = Math.ceil((x1 - x0) / cell) + 1, h = Math.ceil((z1 - z0) / cell) + 1;
  const shore = signedDistance(pools, w, h, x0, z0, cell, SHORE_M), taken = signedDistance(growth, w, h, x0, z0, cell, GROWTH_M);
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = Math.round((shore[i]! / SHORE_M * 0.5 + 0.5) * 255);
    data[i * 4 + 1] = Math.round(Math.min(1, Math.max(0, -taken[i]! / GROWTH_M)) * 255);
    data[i * 4 + 3] = 255;
  }
  return { data, w, h, x0, z0, cell };
}

/** How readily each wall rusts (0..1); a surface not named here does not run, and a screen or lit panel is never worn. */
export const RUST_RUNS: Readonly<Record<string, number>> = {
  'paint-base-rib': 0.9, 'paint-base-panel': 0.5, 'paint-base-console': 0.4,
  'paint-ward-tile': 0.6, 'paint-ward-plaster': 0.7, 'paint-ward-cabinet': 0.5, 'paint-ward-door': 0.5, metalSheet: 1, concreteSlab: 0.8, techPanel: 0.6, rustBrick: 0.5,
};
