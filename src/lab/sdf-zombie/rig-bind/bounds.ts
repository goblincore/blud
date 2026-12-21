// src/lab/sdf-zombie/rig-bind/bounds.ts
//
// Refit posed cluster spheres for culling, including bent primitives, boxes, shells and strands.

import type { ClusterInfo, Primitive, Vec3 } from '../types';
import { boxReach, shellReach, strandReach } from '../extent';
import { bendCtrl } from '../vec';

/**
 * Recompute every cluster's centre and radius from a POSED prim set.
 *
 * A cluster sphere is an OUTER bound: the march culls by it and the proxy box
 * is sized from it, so a bound left over a body whose prims have MOVED does not
 * draw a wrong shape — it CULLS, which presents as a round see-through hole
 * (extent.ts's header counts the eight sites that compute this recipe and warns
 * about a ninth). It is exported for exactly that reason: the hurt-box tear
 * (gib-tear.ts) displaces posed prims and needs the same refit, and two copies
 * of this arithmetic is how the ninth site happens.
 */
export function refitClusters(prims: Primitive[], clusters: ClusterInfo[]): ClusterInfo[] {
  return clusters.map(c => {
    const end = Math.min(prims.length, c.start + c.count);
    // Keep the original addition order while avoiding member slices and the
    // two temporary vectors previously allocated for every endpoint pair.
    let sx = 0, sy = 0, sz = 0, pts = 0;
    for (let i = c.start; i < end; i++) {
      const m = prims[i]!;
      sx += m.a[0] + m.b[0]; sy += m.a[1] + m.b[1]; sz += m.a[2] + m.b[2];
      pts += 2;
      if (m.bend !== undefined) {
        const ctrl = bendCtrl(m.a, m.b, m.bend);
        sx += ctrl[0]; sy += ctrl[1]; sz += ctrl[2]; pts++;
      }
    }
    const inv = 1 / (pts || 1);
    const center: Vec3 = [sx * inv, sy * inv, sz * inv];
    let radius = 0;
    const distance = (v: Vec3): number => {
      const x = v[0] - center[0], y = v[1] - center[1], z = v[2] - center[2];
      return Math.sqrt(x * x + y * y + z * z);
    };
    for (let i = c.start; i < end; i++) {
      const m = prims[i]!;
      const maxScale = Math.max(m.scale[0], m.scale[1], m.scale[2]);
      const rMax = Math.max(m.radius, m.radiusB ?? m.radius) * boxReach(m.box) * strandReach(m.strand);
      const reach = rMax * maxScale, shell = shellReach(m);
      radius = Math.max(radius, distance(m.a) + reach + shell);
      radius = Math.max(radius, distance(m.b) + reach + shell);
      if (m.bend !== undefined) radius = Math.max(radius, distance(bendCtrl(m.a, m.b, m.bend)) + reach + shell);
    }
    return { ...c, center, radius };
  });
}
