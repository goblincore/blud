// src/lab/sdf-zombie/webgpu/skeleton-spike/bone-fold.ts
//
// The distance to a set of bones: the hard minimum over their primitives, skipping every one that cannot win.
//
// A mesh extraction asks for it at tens of thousands of points, and a big segment has dozens of curved bones (the
// teratoma's trunk took 0.8 s of every load). A hard min has an exact short cut: a primitive whose lower bound is over
// the best so far cannot change the answer, so the value returned is the plain fold's, bit for bit.
//
// THE BOUND. sdPrimitive divides p and the axis by `scale`, measures |q - c| - r there (c on the axis, r <= rMax) and
// multiplies by the smallest scale. Dividing by `scale` shrinks a length by at most maxScale, and the axis (a segment,
// or a quadratic curve inside the triangle a, control, b) is inside the sphere C, R. So
//     sd >= ((|p - C| - R) / maxScale - rMax) * minScale.
// A box, a strand or a shell reaches past its radius or is not that formula: those are always evaluated.
import { sdPrimitive } from '../../body-field/primitive';
import { bendCtrl } from '../../vec';
import type { Primitive, Vec3 } from '../../types';

/** Slack on the skip (m): far over f64 rounding in either side of the bound. */
const SLACK = 1e-7;

export function boneFold(prims: readonly Primitive[]): (p: readonly [number, number, number]) => number {
  const n = prims.length;
  // Per prim: the centre C, then k0 and k1, so that it is skipped when |p - C| > k0 + k1 * best.
  const bound = new Float64Array(n * 5);
  prims.forEach((pr, i) => {
    const { a, b } = pr, pts: Vec3[] = pr.bend === undefined ? [a, b] : [a, b, bendCtrl(a, b, pr.bend)];
    const c = [0, 1, 2].map(k => (a[k]! + b[k]!) / 2);
    const R = Math.max(...pts.map(q => Math.hypot(q[0] - c[0]!, q[1] - c[1]!, q[2] - c[2]!)));
    const lo = Math.min(...pr.scale), hi = Math.max(...pr.scale);
    const plain = !pr.box && !pr.strand && !pr.shell && lo > 0;
    bound.set([c[0]!, c[1]!, c[2]!, plain ? R + hi * Math.max(pr.radius, pr.radiusB ?? pr.radius) + SLACK : Infinity, plain ? hi / lo : 0], i * 5);
  });
  // The last winner goes first: the next point is its neighbour, so the best starts low and skips most of the rest.
  let last = 0;
  return p => {
    if (n === 0) return Infinity;
    const q: Vec3 = [p[0], p[1], p[2]];
    const first = last;
    let d = sdPrimitive(q, prims[first]!);
    if (Number.isNaN(d)) d = Infinity;
    for (let i = 0, o = 0; i < n; i++, o += 5) {
      if (i === first) continue;
      const limit = bound[o + 3]! + bound[o + 4]! * d;
      if (limit < 0) continue;
      const x = q[0] - bound[o]!, y = q[1] - bound[o + 1]!, z = q[2] - bound[o + 2]!;
      if (x * x + y * y + z * z > limit * limit) continue;
      const sd = sdPrimitive(q, prims[i]!);
      if (sd < d) { d = sd; last = i; }
    }
    return d;
  };
}
