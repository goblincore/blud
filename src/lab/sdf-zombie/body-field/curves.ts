// src/lab/sdf-zombie/body-field/curves.ts
//
// Measure tapered capsules and quadratic Bézier sweeps, including the straight and degenerate cases.

import type { Vec3 } from '../types';
import { dot, len, scale as vscale, sub } from '../vec';

/**
 * Exact SDF of a round cone — a capsule whose radius runs from `r1` at `a` to
 * `r2` at `b`. iq's construction; must match sdRoundConeW in march.wgsl.ts.
 *
 * Reached only when the primitive actually tapers. An untapered prim keeps the
 * plain capsule branch in sdPrimitive, which matters for more than speed: with
 * `r1 === r2` this formula is mathematically identical but NOT bit-identical,
 * and `characters/zombie-blob.test.ts` pins the shipped zombie against
 * `makeZombie()` to 0.1 mm. Routing every existing primitive through a new
 * expression to gain nothing is how a "no-op refactor" moves a whole cast.
 *
 * The value of the taper is the degenerate case the capsule cannot express:
 * `r2 = 0` is a TRUE POINT. Smooth-min rounds every tip it touches, so before
 * this the sharpest thing authorable was a small sphere.
 */
export function sdRoundCone(p: Vec3, a: Vec3, b: Vec3, r1: number, r2: number): number {
  const ba = sub(b, a);
  const l2 = ba[0] ** 2 + ba[1] ** 2 + ba[2] ** 2;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  // Degenerate: the two ends coincide, so there is no axis to taper along and
  // the shape is just the larger sphere. Guarding here rather than trusting the
  // divisions below, which would produce NaN and poison the whole fold.
  if (l2 < 1e-12) return len(sub(p, a)) - Math.max(r1, r2);
  const il2 = 1 / l2;
  const pa = sub(p, a);
  const y = pa[0] * ba[0] + pa[1] * ba[1] + pa[2] * ba[2];
  const z = y - l2;
  const x: Vec3 = [pa[0] * l2 - ba[0] * y, pa[1] * l2 - ba[1] * y, pa[2] * l2 - ba[2] * y];
  const x2 = x[0] ** 2 + x[1] ** 2 + x[2] ** 2;
  const y2 = y * y * l2;
  const z2 = z * z * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}

/**
 * Closest-point parameters t of a quadratic Bezier to p — ALL clamped
 * candidates, not just the nearest. iq's exact construction (shadertoy
 * MlKcDD): the closest point of d(t) = b·t² + c·t + d solves a cubic, here
 * put in depressed form and solved by Cardano's discriminant — one real
 * root, or three by the trigonometric method.
 *
 * The CALLER evaluates distance-minus-radius at every candidate plus both
 * endpoints and keeps the minimum. That is deliberate conservatism: the true
 * SDF of a variable-radius sweep is min-over-t of (dist(t) − r(t)), and its
 * minimiser is NOT the geometrically closest t when the radius changes fast,
 * so evaluating only at the closest t can OVERESTIMATE — which punches holes
 * in a raymarcher. Candidates of |d(t)| plus the ends are still only a subset
 * of G's own stationary points, so this is closer-to-correct, not provably
 * exact; see sdBentCone for the honest statement.
 *
 * MUST match sdBezierT in march.wgsl.ts; this field backs click-to-shoot.
 * f32 on the GPU and f64 here agree only to packing precision, which is what
 * every other mirror in this project accepts.
 */
const clamp01 = (u: number): number => Math.max(0, Math.min(1, u));

function sdBezierTs(p: Vec3, A: Vec3, B: Vec3, C: Vec3): number[] {
  const a = sub(B, A);
  const b: Vec3 = [A[0] - 2 * B[0] + C[0], A[1] - 2 * B[1] + C[1], A[2] - 2 * B[2] + C[2]];
  const dv = sub(A, p);

  const kk = 1 / dot(b, b);
  const kx = kk * dot(a, b);
  const ky = kk * (2 * dot(a, a) + dot(dv, b)) / 3;
  const kz = kk * dot(dv, a);

  // Depressed cubic u³ + p·u + q = 0, with t = u − kx.
  const pp = ky - kx * kx;
  const qq = kx * (2 * kx * kx - 3 * ky) + kz;
  const h = qq * qq + 4 * pp ** 3;

  if (h >= 0) {
    // One real root: the squared distance falls monotonically to it and rises
    // after, so the clamped root covers the interior — but the caller still
    // checks the endpoints, because outside [0,1] either end can win once the
    // RADIUS term joins the objective.
    // The |p| ~ 0 branch is iq's numerical-stability fix: with pp near zero,
    // (±sqrt(h) − q)/2 cancels catastrophically.
    const h2 = Math.sqrt(h);
    let x1 = (h2 - qq) / 2;
    let x2 = (-h2 - qq) / 2;
    if (Math.abs(pp) < 1e-4 && qq !== 0) {
      const k = pp ** 3 / qq;
      x1 = k;
      x2 = -k - qq;
    }
    const u1 = Math.sign(x1) * Math.abs(x1) ** (1 / 3);
    const u2 = Math.sign(x2) * Math.abs(x2) ** (1 / 3);
    return [clamp01(u1 + u2 - kx)];
  }
  // Three real roots, by the trigonometric method.
  const z = Math.sqrt(-pp);
  const v = Math.acos(Math.max(-1, Math.min(1, qq / (pp * z * 2)))) / 3;
  const m = Math.cos(v);
  const n = Math.sin(v) * 1.7320508075688772;
  return [clamp01((m + n) * z - kx), clamp01(-(m + n) * z - kx), clamp01((n - m) * z - kx)];
}

/**
 * A capsule swept along a quadratic Bezier from `a` through control point
 * `c` to `b`, radius lerping r1 → r2 along the curve parameter. MUST match
 * coneBend in march.wgsl.ts.
 *
 * APPROXIMATE, deliberately and openly: the exact SDF of a variable-radius
 * sweep is min-over-t of (dist(t) − r(t)), whose stationary points differ
 * from the pure-distance ones solved above. Evaluating at those candidates,
 * both ends, quarters, and a short local refinement around the running best
 * bounds the error by how much the radius moves across the final refinement
 * step — small for the gentle tapers characters author — and errs toward
 * OVERestimating distance outside, never toward swallowing the solid. What
 * absorbs the residual: the march's relaxed tracer detects and retracts
 * overshoots, and steps inside the silhouette shell are under-relaxed. Do
 * not tighten this into "exact" without solving G's own cubic; a wrong
 * "exact" here eats horn tips silently.
 *
 * THE DEGENERATE CASE IS NOT OPTIONAL. With a collinear control point the
 * curve coefficient b = a − 2c + end is the zero vector, kk = 1/dot(b,b) is
 * infinity, and the whole thing returns NaN — and ONE NaN in a smooth-min
 * fold takes the entire body with it, presenting as a vanished character
 * rather than an error. Fall back to the straight round cone whenever the
 * control point hugs the chord; there sdRoundCone IS the exact answer, so
 * the fallback costs nothing but the test.
 */
/** Point on the quadratic Bezier `a + e1 t + e2 t²`. */
function bezAt(a: Vec3, e1: Vec3, e2: Vec3, t: number): Vec3 {
  return [
    a[0] + e1[0] * t + e2[0] * t * t,
    a[1] + e1[1] * t + e2[1] * t * t,
    a[2] + e1[2] * t + e2[2] * t * t,
  ];
}

/** The curve's derivative at t. */
function bezDp(e1: Vec3, e2: Vec3, t: number): Vec3 {
  return [e1[0] + 2 * e2[0] * t, e1[1] + 2 * e2[1] * t, e1[2] + 2 * e2[2] * t];
}

/** sdBentCone's objective: distance to the curve point at t minus the lerped radius. */
function bezG(q: Vec3, a: Vec3, e1: Vec3, e2: Vec3, r1: number, r2: number, t: number): number {
  return len(sub(q, bezAt(a, e1, e2, t))) - (r1 + (r2 - r1) * t);
}

export function sdBentCone(q: Vec3, a: Vec3, b: Vec3, c: Vec3, r1: number, r2: number): number {
  // Curve coefficient of the quadratic term, a − 2c + b. Its magnitude is
  // twice the curve's worst deviation from the chord, so dot(bb,bb) under
  // 1e-12 means straight to far below authoring precision.
  const bb: Vec3 = [a[0] - 2 * c[0] + b[0], a[1] - 2 * c[1] + b[1], a[2] - 2 * c[2] + b[2]];
  if (dot(bb, bb) < 1e-12) return sdRoundCone(q, a, b, r1, r2);
  // Coincident ends collapse the curve toward the control point; the cubic
  // solve survives it, but the straight fallback reads better and matches
  // sdRoundCone's own guard.
  const ab2 = dot(sub(b, a), sub(b, a));
  if (ab2 < 1e-12) return sdRoundCone(q, a, b, r1, r2);

  const e1 = vscale(sub(c, a), 2);           // 2(B − A)
  const e2 = bb;                             // A − 2B + C
  // Pass 1: every cubic root, both ends, and quarters. Passes 2-3 refine
  // locally around the best so far (steps 1/8 then 1/32) — the objective's
  // own minimiser drifts off the pure-distance candidates where the taper is
  // steep, and these two passes chase it. Monotone: the min can only improve.
  let best = Infinity;
  let bestT = 0;
  const ts = [...sdBezierTs(q, a, c, b), 0, 0.25, 0.5, 0.75, 1];
  for (const t of ts) {
    const v = bezG(q, a, e1, e2, r1, r2, t);
    if (v < best) { best = v; bestT = t; }
  }
  for (const step of [0.125, 0.03125]) {
    for (const dt of [-step, 0, step]) {
      const t = Math.max(0, Math.min(1, bestT + dt));
      const v = bezG(q, a, e1, e2, r1, r2, t);
      if (v < best) { best = v; bestT = t; }
    }
  }
  // Pass 4, NEWTON POLISH: a Newton step on the squared distance from the best t, then one on g, each kept only if
  // it lowers g — the mirror of coneBend's (march/primitives.wgsl.ts, which has the why: the f32 cubic is
  // ill-conditioned on a nearly straight bend). Here in f64 the cubic is fine, but the 1/32 grid stops short on a
  // steeply tapered bend (up to ~1.7e-4 m on bloatmaw before this pass).
  {
    const D = sub(q, bezAt(a, e1, e2, bestT)), dP = bezDp(e1, e2, bestT);
    const f2 = dot(dP, dP) - 2 * dot(D, e2);
    const t = f2 > 0 ? Math.max(0, Math.min(1, bestT + dot(D, dP) / f2)) : bestT;
    const v = bezG(q, a, e1, e2, r1, r2, t);
    if (v < best) { best = v; bestT = t; }
  }
  {
    const D = sub(q, bezAt(a, e1, e2, bestT)), dP = bezDp(e1, e2, bestT);
    const L = Math.max(len(D), 1e-9), dDp = dot(D, dP);
    const g2 = (dot(dP, dP) - 2 * dot(D, e2)) / L - dDp * dDp / (L * L * L);
    const t = g2 > 0 ? Math.max(0, Math.min(1, bestT - (-dDp / L - (r2 - r1)) / g2)) : bestT;
    best = Math.min(best, bezG(q, a, e1, e2, r1, r2, t));
  }
  return best;
}
