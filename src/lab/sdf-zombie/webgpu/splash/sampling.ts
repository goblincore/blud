// src/lab/sdf-zombie/webgpu/splash/sampling.ts
//
// Sample deterministic splash variation and interpolate motion and mask values.

/** Stable 32-bit hash of (seed, draw index) in [0,1). A pure function of its
 *  inputs: the same seed reproduces the same burst on every machine and every
 *  build, and nothing accumulates hidden RNG state between frames. */
export function splashHash01(seed: number, i: number): number {
  let h = (seed | 0) ^ Math.imul(i | 0, 374761393);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function clamp01(v: number): number { return v < 0 ? 0 : v > 1 ? 1 : v; }
export function smooth01(t: number): number { const c = clamp01(t); return c * c * (3 - 2 * c); }
export function lerp(a: number, b: number, t: number): number { return a + (b - a) * t; }
export const TAU = Math.PI * 2;
