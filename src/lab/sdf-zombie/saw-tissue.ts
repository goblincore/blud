// src/lab/sdf-zombie/saw-tissue.ts
//
// Places paired muscle and tendon roots inside a sawn torso and times their rupture as the two sides separate.
import { isSteepSlice } from './saw-slice';
import type { Primitive, Vec3 } from './types';
import { add, basisFromAxis, cross, dot, len, lerp, normalize, scale, sub } from './vec';
import { sdPrimitive } from './validate';

export interface TissueBridge {
  /** Point on the original blade plane. Both anatomy meshes use these coordinates before their chunk transform. */
  root: Vec3;
  radius: number;
  /** Distance across the open cut (m) and hard timeout (s), whichever is reached first. */
  span: number;
  limit: number;
  /** Fraction of the bridge that stays with the first piece. */
  split: number;
  phase: number;
}

/** Along a long split follow the spine. Across the waist follow the chain, even with a perfectly level bar. */
export function tissueAxes(n: Vec3, bar: Vec3) {
  if (isSteepSlice(n)) {
    const depth = normalize(cross([0, 1, 0], n));
    return { depth, along: cross(n, depth) };
  }
  const chain = cross(bar, n);
  const along = len(chain) > 1e-4 ? normalize(chain) : basisFromAxis(n).u;
  return { depth: cross(n, along), along };
}

/** The torso cores stack along the spine. Their projections collapse onto each other for a level cut.
 * Sample four sites across the width of the intersected flesh instead, picking the deepest core at each
 * site. The same sites feed the pulse of blood and the paired bundles. */
export function tissueRows(prims: readonly Primitive[], point: Vec3, n: Vec3, along: Vec3) {
  const cores = prims.filter(p => !p.dead && p.limb === 'torso' && (!p.op || p.op === 'add') && p.radius >= 0.10)
    .slice(0, 4).map(prim => {
      const mid = lerp(prim.a, prim.b, 0.5);
      const center = sub(mid, scale(n, dot(sub(mid, point), n)));
      return { prim, center };
    });
  if (isSteepSlice(n)) return cores;
  let lo = Infinity, hi = -Infinity;
  for (const { prim, center } of cores) {
    const clearance = -sdPrimitive(center, prim);
    if (clearance <= 0) continue;
    const s = dot(center, along);
    lo = Math.min(lo, s - clearance);
    hi = Math.max(hi, s + clearance);
  }
  if (lo >= hi) return [];
  const rows = [];
  for (const fraction of [0.12, 0.37, 0.62, 0.88]) {
    const s = lo + (hi - lo) * fraction;
    let best = 0;
    let row;
    for (const { prim, center } of cores) {
      const site = add(center, scale(along, s - dot(center, along)));
      const d = sdPrimitive(site, prim);
      if (d < best) { best = d; row = { prim, center: site }; }
    }
    if (row) rows.push(row);
  }
  return rows;
}

/** Sample a pair of bundles per row. A glancing cut may only have room for the thin members, or none at all. */
export function tissueBridges(prims: readonly Primitive[], point: Vec3, normal: Vec3, bar: Vec3 = [0, 0, -1]): TissueBridge[] {
  const n = normalize(normal);
  if (len(n) < 0.99) return [];
  const steep = isSteepSlice(n);
  const { depth, along } = tissueAxes(n, bar);
  const result: TissueBridge[] = [];
  for (const [row, { prim, center }] of tissueRows(prims, point, n, along).entries()) {
    for (const sign of [-1, 1]) {
      const phase = row * 4.18 + sign * 1.31;
      const clump = add(add(center, scale(depth, sign * (0.047 + 0.019 * Math.cos(phase)))),
        scale(along, (steep ? 0.035 : 0.012) * Math.sin(phase)));
      for (const i of [0, 1, 2]) {
        const phi = phase + 2.31 * i;
        const radius = i === 0 ? 0.025 + 0.007 * Math.sin(phi) : i === 1 ? 0.010 : 0.005;
        const root = i === 0 ? clump : add(clump, add(scale(along, i === 1 ? 0.026 : -0.032), scale(depth, 0.014 * Math.sin(phi))));
        // Test the actual tilted primitive behind both 6 mm cut surfaces. Leave some headroom for the root flare.
        if (sdPrimitive(add(root, scale(n, 0.012)), prim) > -radius ||
            sdPrimitive(sub(root, scale(n, 0.012)), prim) > -radius) continue;
        const strength = 0.5 + 0.5 * Math.sin(phase * 3.25 + i);
        result.push({
          root, radius, phase: phi, split: 0.50 + Math.sin(phi * 7) * 0.16,
          // Waist cuts open faster. Give their fibres extra reach before snapping.
          span: (steep ? 0.155 : 0.225) + 0.17 * strength + 0.045 * i, limit: 0.15 + 0.08 * strength + 0.02 * i,
        });
      }
    }
  }
  return result;
}

/** The time limit catches corners of the cut that briefly pivot together. */
export function tissueRuptures(bridge: TissueBridge, gap: number, age: number): boolean {
  return age >= bridge.limit || gap >= bridge.span;
}
