// src/lab/sdf-zombie/webgpu/explosion/extents.ts
//
// Measure the drawn bounds and height distribution of each layer without reading back GPU buffers.

import type { LayerExtent } from './contract';

interface ExtentAcc {
  count: number;
  min: [number, number, number];
  max: [number, number, number];
  sumY: number;
  ys: number[];
}

export function newExtentAcc(): ExtentAcc {
  return {
    count: 0,
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
    sumY: 0,
    ys: [],
  };
}

/**
 * Note one emitted quad's DRAWN extent, not just its centre.
 *
 * The distinction matters and it is the difference between two very different
 * answers to "is it a mushroom". A layer's centres can span 0.8 x 0.6 m while
 * the billboards drawn at them are 1.3 m across, so the centre box describes
 * the layout and the drawn box describes the SILHOUETTE — and the silhouette is
 * what the eye compares against the reference.
 *
 * `rx`/`ry` are half-extents in the billboard's own plane. A GROUND burst locks
 * the billboard's up axis to world +Y (see the cylindrical basis in update), so
 * `ry` is exactly vertical and `rx` is exactly horizontal; an airburst's basis
 * is the camera's, which this deliberately does not try to project. Both
 * extents are therefore exact for the ground case the plume exists for, and the
 * z box is written with `rx` on the same "roughly isotropic in xz" footing.
 */
export function noteQuad(
  a: ExtentAcc, cx: number, cy: number, cz: number, rx = 0, ry = 0,
): void {
  a.count++;
  if (cx - rx < a.min[0]) a.min[0] = cx - rx;
  if (cy - ry < a.min[1]) a.min[1] = cy - ry;
  if (cz - rx < a.min[2]) a.min[2] = cz - rx;
  if (cx + rx > a.max[0]) a.max[0] = cx + rx;
  if (cy + ry > a.max[1]) a.max[1] = cy + ry;
  if (cz + rx > a.max[2]) a.max[2] = cz + rx;
  a.sumY += cy;
  a.ys.push(cy);
}

/**
 * WHERE A LAYER'S MASS SITS: the mean height of its quads, and the mean height
 * of the bottom and top QUARTILES of them.
 *
 * Pure and exported so it can be tested. The quartiles are the whole point:
 * a bounding-box band split reorders between runs because one stray pixel
 * re-cuts the bands (measured on the frame-differential rig: the same arm read
 * cap/stem 7.45 and then 0.26), while a quartile of the SAMPLE SET cannot move
 * unless the distribution itself moves.
 */
export function extentQuartiles(ys: readonly number[]): {
  meanY: number; lowQuartileY: number; highQuartileY: number;
} {
  if (ys.length === 0) return { meanY: 0, lowQuartileY: 0, highQuartileY: 0 };
  const sorted = [...ys].sort((x, y) => x - y);
  const q = Math.max(1, Math.floor(sorted.length / 4));
  const mean = (arr: number[]) => arr.reduce((m, v) => m + v, 0) / Math.max(1, arr.length);
  return {
    meanY: mean(sorted),
    lowQuartileY: mean(sorted.slice(0, q)),
    highQuartileY: mean(sorted.slice(-q)),
  };
}

/** One layer's accumulated extents, as the seam reports them. */
export function extentOf(a: ExtentAcc): LayerExtent {
  if (a.count === 0) {
    return { count: 0, min: [0, 0, 0], max: [0, 0, 0], meanY: 0, lowQuartileY: 0, highQuartileY: 0 };
  }
  return { count: a.count, min: a.min, max: a.max, ...extentQuartiles(a.ys) };
}

export function createExtents() {
  return {
    halfHeight: 0,
    fire: newExtentAcc(), smoke: newExtentAcc(), ember: newExtentAcc(),
    ring: newExtentAcc(), lick: newExtentAcc(),
  };
}

export type Extents = ReturnType<typeof createExtents>;
