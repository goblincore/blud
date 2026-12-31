// src/lab/sdf-zombie/webgpu/corpse-mesh-plan.ts
//
// Fit the extraction grid round a dead body's bound spheres, and say why a body cannot be converted.

export interface Bounds { centre: [number, number, number]; half: [number, number, number] }

/** Box round the posed group spheres. Blends push flesh a little past them, hence pad. */
export function groupBounds(groups: readonly { center: ArrayLike<number>; radius: number }[], pad: number): Bounds {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const g of groups) for (let i = 0; i < 3; i++) {
    lo[i] = Math.min(lo[i]!, g.center[i]! - g.radius);
    hi[i] = Math.max(hi[i]!, g.center[i]! + g.radius);
  }
  const at = (f: (i: number) => number) => [f(0), f(1), f(2)] as [number, number, number];
  return { centre: at(i => (lo[i]! + hi[i]!) / 2), half: at(i => (hi[i]! - lo[i]!) / 2 + pad) };
}

/** Holes of one cell a finished mesh may keep. Two or so in twenty thousand quads turn up where the field folds. */
export const MAX_HOLES = 8;
/** [overflow, cellVerts, soupVerts, dropped] as the args kernel writes them. */
export function extractionFault(meta: ArrayLike<number>): string | null {
  if (meta[0]) return 'more surface than the buffers hold';
  if (!meta[1] || !meta[2]) return 'no surface found';
  if (meta[3]! > MAX_HOLES) return `${meta[3]} quads lost a corner`;
  return null;
}

/** One number for a whole pose. Moving any joint by a hair changes it. */
export function poseKey(points: readonly ArrayLike<number>[]): number {
  let k = 0;
  for (const p of points) for (let i = 0; i < 3; i++) k = k * 1.000123 + p[i]! * (i + 1.618);
  return k;
}
