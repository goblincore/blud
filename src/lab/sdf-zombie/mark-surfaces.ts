// The level surfaces damage marks can land on, renderer-free: triangle indexes with their transforms, swept by a
// segment in world space. A surface that slides (a door leaf, a lift) is swept where it stands now, and its marks are
// kept in its REST frame (slide 0), so they can be moved with it.
import type { Vec3 } from './types';
import { add, cross, dot, normalize, scale, sub } from './vec';
import { queryTriangles, sweepTriangles, type TriangleIndex } from './blood-surface';

/** Column-major 4x4, as three's Matrix4.elements. */
export type Mat4 = ArrayLike<number>;

export interface MarkSurface {
  index: TriangleIndex;
  /** The mesh's rest transform and its inverse. */
  toWorld: Mat4; toLocal: Mat4;
  /** Rest bounds in world space. */
  min: Vec3; max: Vec3;
  /** It moves or can vanish in play, so marks on it belong to it alone (never shared with the walls round it). */
  own: boolean;
  /** Full travel (m) and how much of it is out now: the surface stands at rest + slide x amount. */
  slide: Vec3; amount: number;
  /** Not standing now (an open gate, a blown barrel). */
  gone: boolean;
}

export interface MarkHit { surface: number; pos: Vec3; normal: Vec3; t: number }

export function applyPoint(m: Mat4, p: Vec3): Vec3 {
  return [m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!, m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!,
    m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!];
}

/** A local normal in world space: the inverse transpose, whose rows are the columns of `toLocal`. */
function worldNormal(toLocal: Mat4, n: Vec3): Vec3 {
  return normalize([toLocal[0]! * n[0] + toLocal[1]! * n[1] + toLocal[2]! * n[2],
    toLocal[4]! * n[0] + toLocal[5]! * n[1] + toLocal[6]! * n[2], toLocal[8]! * n[0] + toLocal[9]! * n[1] + toLocal[10]! * n[2]]);
}

/** The box of `index` under `toWorld`, for MarkSurface.min / max. */
export function worldBounds(index: TriangleIndex, toWorld: Mat4): { min: Vec3; max: Vec3 } {
  const lo = index.root.min, hi = index.root.max, c = applyPoint(toWorld, scale(add(lo, hi), 0.5)), h = scale(sub(hi, lo), 0.5);
  const e = [0, 1, 2].map(k => Math.abs(toWorld[k]!) * h[0] + Math.abs(toWorld[k + 4]!) * h[1] + Math.abs(toWorld[k + 8]!) * h[2]) as unknown as Vec3;
  return { min: sub(c, e), max: add(c, e) };
}

/** Where the surface stands now, as an offset from its rest frame. */
export const offsetOf = (s: MarkSurface): Vec3 => (s.amount === 0 ? [0, 0, 0] : scale(s.slide, s.amount));

const SLACK = 1e-5;
/** The first front face segment from -> to meets, where everything stands now; null when it is open all the way. */
export function sweepSurfaces(surfaces: readonly MarkSurface[], from: Vec3, to: Vec3): MarkHit | null {
  let best: MarkHit | null = null;
  for (let i = 0; i < surfaces.length; i++) {
    const s = surfaces[i]!;
    if (s.gone) continue;
    const o = offsetOf(s);
    let miss = false;
    for (let k = 0; k < 3 && !miss; k++) {
      const a = from[k]! - o[k]!, b = to[k]! - o[k]!;
      miss = Math.max(a, b) < s.min[k]! - SLACK || Math.min(a, b) > s.max[k]! + SLACK;
    }
    if (miss) continue;
    const hit = sweepTriangles(s.index, applyPoint(s.toLocal, sub(from, o)), applyPoint(s.toLocal, sub(to, o)), i);
    if (!hit || (best && hit.t >= best.t)) continue;
    best = { surface: i, t: hit.t, pos: add(from, scale(sub(to, from), hit.t)), normal: worldNormal(s.toLocal, hit.normal) };
  }
  return best;
}

/** Every triangle of `s` near the world-space box (rest frame), in world space with its unit normal. */
export function surfaceTriangles(s: MarkSurface, min: Vec3, max: Vec3, fn: (a: Vec3, b: Vec3, c: Vec3, n: Vec3) => void): void {
  for (let k = 0; k < 3; k++) if (max[k]! < s.min[k]! || min[k]! > s.max[k]!) return;
  const c = applyPoint(s.toLocal, scale(add(min, max), 0.5)), h = scale(sub(max, min), 0.5), m = s.toLocal;
  const e = [0, 1, 2].map(k => Math.abs(m[k]!) * h[0] + Math.abs(m[k + 4]!) * h[1] + Math.abs(m[k + 8]!) * h[2]) as unknown as Vec3;
  queryTriangles(s.index, sub(c, e), add(c, e), (p, q, r) => {
    const a = applyPoint(s.toWorld, p), b = applyPoint(s.toWorld, q), d = applyPoint(s.toWorld, r);
    const n = cross(sub(b, a), sub(d, a));
    if (dot(n, n) > 1e-16) fn(a, b, d, normalize(n));
  });
}
