// src/lab/sdf-zombie/gib-tear/spin.ts
//
// Derive repeatable angular velocities and rotate each primitive around its region pivot.

import type { Primitive, Vec3 } from '../types';
import { add, cross, len, normalize, qMul, qNormalize, qRotate, scale, sub, type Quat } from '../vec';
import type { RupturePlan, TearState } from './contract';
import { ruptureProgress } from './progress';
import { TEAR_TUNING, type TearTuning } from './tuning';

/**
 * One region's spin schedule: a unit world axis and a signed angular speed.
 * The displayed rotation is `qFromAxisAngle(axis, rate * age)` — LINEAR in age,
 * i.e. a constant angular velocity, which is the torque-free motion an
 * impulsive blast torque produces. That linearity is what makes the hand-off
 * exact: the sample at the release age is a valid state of the very rotation
 * the live chunk continues at the same rate.
 */
export interface RegionSpin {
  axis: Vec3;
  rate: number;
}

/** FNV-1a-style deterministic hash → a stable 0..1 value for a string salt.
 *  The spin variation must be PURE and repeatable (capture rigs compare runs),
 *  so per-region asymmetry is seeded from the region's name and index rather
 *  than Math.random. */
function hash01(key: string, salt: number): number {
  let h = (2166136261 ^ Math.imul(salt >>> 0, 2654435761)) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= h >>> 15; h = Math.imul(h, 2246822507) >>> 0;
  h ^= h >>> 13; h = Math.imul(h, 3266489909) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/**
 * THE BLAST TORQUE, per region. Pure and deterministic — the same
 * (plan, tear, tuning) always gives the same spins, and progress 0 (or a zero
 * falloff) gives zero rate for every region, so the onset pose is untouched.
 *
 * The axis is a blend of two things, which is what keeps it COHERENT rather
 * than either synchronous or noisy:
 *
 *   blast-coherent  — the radial-plane tumble `radial x up` a body blown apart
 *                     by a blast actually shows: the piece cartwheels away
 *                     from the epicentre, not about it;
 *   seeded           — a stable per-region direction from the region's own name
 *                     and index, so no two pieces share an axis.
 *
 * The magnitude is the peak rate scaled by the blast falloff, by the region's
 * geometry (a smaller reach spins faster for the same angular impulse —
 * `sqrt(refReach / reach)`), and by a seeded 0.6..1.5 variation. Bones and the
 * head damp it further: the skeleton should still read as a ribcage in the gap
 * and the face should stay recognizable.
 */
export function ruptureSpins(
  plan: RupturePlan,
  tear: TearState,
  tuning: TearTuning = TEAR_TUNING,
): RegionSpin[] {
  const p = ruptureProgress(tear.age, tuning.sec);
  const fall = Math.max(0, Math.min(1, tear.falloff));
  const n = plan.pieces.length;
  if (p <= 0 || fall <= 0) return new Array(n).fill({ axis: [0, 1, 0] as Vec3, rate: 0 });
  const up = plan.up && len(plan.up) > 1e-6 ? normalize(plan.up) : ([0, 1, 0] as Vec3);
  const coherence = Math.max(0, Math.min(1, tuning.spinCoherence));
  const out: RegionSpin[] = new Array(n);
  for (let r = 0; r < n; r++) {
    const region = plan.pieces[r]!;
    const off = sub(region.origin, tear.at);
    const dist = len(off);
    // A region exactly ON the blast point has no radial direction; the body's
    // up is the only stable substitute (same fallback as `ruptureOffsets`).
    const radial = dist < 1e-5 ? up : scale(off, 1 / dist);
    // radial x up — the cartwheel axis of a radial blast. Degenerates when the
    // radial is parallel to the body axis, where any perpendicular is as good.
    let coh = cross(radial, up);
    if (len(coh) < 1e-4) {
      const seedAxis: Vec3 = Math.abs(radial[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      coh = cross(radial, seedAxis);
    }
    coh = normalize(coh);
    const key = `${region.part ?? region.limb}#${r}`;
    let seeded = normalize([
      hash01(key, 1) * 2 - 1,
      hash01(key, 2) * 2 - 1,
      hash01(key, 3) * 2 - 1,
    ]);
    if (len(seeded) < 1e-6) seeded = coh;
    let axis = normalize(add(scale(coh, coherence), scale(seeded, 1 - coherence)));
    if (len(axis) < 1e-6) axis = coh;
    const reach = Math.max(0.03, region.radius ?? 0.15);
    const geom = Math.max(0.55, Math.min(1.8, Math.sqrt(0.16 / reach)));
    const vary = 0.6 + hash01(key, 7) * 0.9;
    let rate = tuning.spinRadPerSec * fall * geom * vary;
    if (region.kind === 'bone') rate *= tuning.boneSpin;
    if (region.limb === 'head') rate *= tuning.headSpin;
    out[r] = { axis, rate };
  }
  return out;
}

/**
 * RIGIDLY ROTATE ONE PRIM about `pivot` by `q` (the region transform, minus the
 * translation). Everything the region can carry rotates:
 *
 *   a/b            the endpoints, about the pivot;
 *   orient         composed `q * orient`, so a non-spherical prim's scale
 *                  basis and the rigged head frame turn with the region;
 *   bend           the Bezier control DISPLACEMENT (mid-relative, world axes)
 *                  rotates as a vector — no pivot;
 *   shell.clip     the world-space clip normal rotates as a vector.
 *
 * `orient` is only written when the prim is actually orientation-sensitive
 * (non-uniform scale, box, shell, or already oriented). A capsule or sphere is
 * fully described by its endpoints, so leaving `orient` identity there keeps
 * the shader on its cheap `sdPrim` path.
 */
export function rotatePrimAbout(p: Primitive, q: Quat, pivot: Vec3): Primitive {
  const rot = (v: Vec3): Vec3 => add(pivot, qRotate(q, sub(v, pivot)));
  const out: Primitive = { ...p, a: rot(p.a), b: rot(p.b) };
  if (p.bend !== undefined) out.bend = qRotate(q, p.bend);
  const sensitive = p.orient !== undefined
    || p.scale[0] !== p.scale[1] || p.scale[1] !== p.scale[2]
    || p.box !== undefined || p.shell !== undefined;
  if (sensitive) out.orient = qNormalize(p.orient ? qMul(q, p.orient) : q);
  if (p.shell) out.shell = { ...p.shell, clipNormal: qRotate(q, p.shell.clipNormal) };
  return out;
}
