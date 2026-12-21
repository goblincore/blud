// src/lab/sdf-zombie/gib-parts/pieces.ts
//
// Measure piece origins and radii and build whole flesh pieces with their source indices.

import type { LimbId, Primitive, Vec3 } from '../types';
import { len, sub } from '../vec';
import type { GibPiece, IdxPrim } from './contract';

/** Bound the solid capsule endpoints for a piece. The large subtractive cut caps do not affect its reach. */
export function extentOf(prims: Primitive[], centre: Vec3): number {
  let r = 0;
  for (const p of prims) {
    if (p.op === 'sub') continue;
    const ms = Math.max(p.scale[0], p.scale[1], p.scale[2]);
    const rMax = Math.max(p.radius, p.radiusB ?? p.radius) * ms;
    for (const e of [p.a, p.b]) r = Math.max(r, len(sub(e, centre)) + rMax);
  }
  return r;
}

/** Mean of every endpoint — the same centre `cluster.center` uses, so a piece's
 *  physics seed and its spawn origin agree with the body's own bookkeeping. */
export function centroid(prims: Primitive[]): Vec3 {
  let x = 0, y = 0, z = 0, n = 0;
  for (const p of prims) for (const e of [p.a, p.b]) { x += e[0]; y += e[1]; z += e[2]; n++; }
  return n > 0 ? [x / n, y / n, z / n] : [0, 0, 0];
}

export function piece(limb: LimbId, part: string, ips: IdxPrim[], origin: Vec3, tornAt: Vec3[]): GibPiece {
  const prims = ips.map(x => x.p);
  return {
    limb, part, kind: 'limb', prims: ips.map(x => ({ ...x.p })), bones: [], origin, tornAt,
    radius: extentOf(prims, origin),
    srcPrims: ips.map(x => x.i), srcBones: [],
  };
}
