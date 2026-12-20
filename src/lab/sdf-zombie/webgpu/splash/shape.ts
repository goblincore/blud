// src/lab/sdf-zombie/webgpu/splash/shape.ts
//
// Evaluate crown growth, strand positions and local-to-world transforms shared by geometry and spray.

import type { Vec3 } from '../../types';
import { impactSplashDissolveAt } from './event';
import type { Strand } from './layout';
import { clamp01, smooth01, splashHash01, TAU } from './sampling';
import type { ImpactSplashTuning } from './tuning';

/** Time-dependent burst scales, all pure functions of elapsed time. */
export function burstScales(t: number, tuning: ImpactSplashTuning): {
  grow: number; curl: number; gravity: number; progress: number; dissolve: number;
} {
  const te = clamp01(t / Math.max(1e-6, tuning.expandSec));
  const grow = 1 - Math.pow(1 - te, 3); // ease-out: fast first, slowing into the cap
  const afterDroop = Math.max(0, t - tuning.droopStartSec);
  const curl = tuning.curlGain * afterDroop * afterDroop;
  const gravity = tuning.gravityGain * afterDroop * afterDroop;
  const progress = clamp01(t / Math.max(1e-6, tuning.lifetimeSec));
  const dissolve = impactSplashDissolveAt(progress);
  return { grow, curl, gravity, progress, dissolve };
}

/** Smooth 3D displacement field for the core lump: a pure function of the
 *  unit direction (so it is seamless on the sphere) and the seed. */
export function coreDisplacement(x: number, y: number, z: number, seed: number): number {
  const a = splashHash01(seed, 501) * TAU;
  const b = splashHash01(seed, 502) * TAU;
  const c = splashHash01(seed, 503) * TAU;
  return 0.72 + 0.28 * (
    0.5 * Math.sin(3.1 * x + a) * Math.sin(2.3 * y - b) +
    0.3 * Math.sin(4.2 * y + c) * Math.sin(2.9 * z + a) +
    0.2 * Math.sin(5.3 * z - b) * Math.sin(3.7 * x + c)
  );
}

/** World point of a strand tube vertex. Local frame: w = wound axis, u/v the
 *  perpendicular basis. Returns LOCAL coords; the caller applies the basis
 *  and the world sag. */
export function strandPoint(
  st: Strand, u: number, gamma: number,
  scales: { grow: number; curl: number }, tuning: ImpactSplashTuning,
  out: [number, number, number], outN: [number, number, number] | null,
  radiusScale = 1,
): void {
  // Centerline: decelerating arc along the cone direction + lateral bend +
  // curl-back toward the axis late (the reference fingers bend, not straight).
  const sinC = Math.sin(st.cone); const cosC = Math.cos(st.cone);
  const ax = Math.cos(st.azimuth) * sinC;
  const ay = Math.sin(st.azimuth) * sinC;
  const az = cosC;
  const L = st.length * scales.grow;
  const s = L * u * (1 - 0.30 * u); // decelerating arc: points cluster to the tip
  const bx = Math.cos(st.bendAzimuth); const by = Math.sin(st.bendAzimuth);
  const bend = st.bend * u * u;
  // Perpendicular part of the bend (projected off the cone axis).
  const dotB = bx * ax + by * ay + 0 * az;
  let px = (bx - ax * dotB); let py = (by - ay * dotB); let pz = -az * dotB;
  const pl = Math.hypot(px, py, pz) || 1;
  px /= pl; py /= pl; pz /= pl;
  const cx = ax * s + px * bend;
  const cy = ay * s + py * bend;
  const cz = az * s + pz * bend - scales.curl * u * u;
  // Radius profile: pinched root, clean taper, pinched tip. The growth gate
  // slides a soft window from the root to the tip so the strand EXTENDS.
  // A thin ligament ending in a rounded bead, rather than a conical spike.
  const taper = 0.42 * Math.pow(1 - u, 1.4)
    + 0.95 * Math.exp(-Math.pow((u - 0.88) / 0.085, 2));
  const root = smooth01(u / 0.10);
  const growGate = clamp01((growU(scales.grow, st, tuning) - u) / 0.10);
  const radius = st.radius * radiusScale * root * taper * growGate;
  // Tube frame: tangent from a finite difference of the centreline, then a
  // stable perpendicular pair rolled by the strand's roll phase.
  const u2 = Math.min(1, u + 0.02);
  const s2 = L * u2 * (1 - 0.30 * u2);
  const tx = ax * (s2 - s) + px * st.bend * (u2 * u2 - u * u);
  const ty = ay * (s2 - s) + py * st.bend * (u2 * u2 - u * u);
  const tz = az * (s2 - s) + pz * st.bend * (u2 * u2 - u * u);
  let tl = Math.hypot(tx, ty, tz);
  let Tx: number, Ty: number, Tz: number;
  if (tl > 1e-9) { Tx = tx / tl; Ty = ty / tl; Tz = tz / tl; }
  else { Tx = ax; Ty = ay; Tz = az; tl = 1; }
  // Reference perpendicular: whichever world axis is least aligned with T.
  let rx = 1, ry = 0, rz = 0;
  if (Math.abs(Tx) > 0.8) { rx = 0; ry = 1; }
  let nx = Ty * rz - Tz * ry, ny = Tz * rx - Tx * rz, nz = Tx * ry - Ty * rx;
  let nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  const bx2 = Ty * nz - Tz * ny, by2 = Tz * nx - Tx * nz, bz2 = Tx * ny - Ty * nx;
  const cg = Math.cos(gamma + st.roll); const sg = Math.sin(gamma + st.roll);
  const ox = nx * cg + bx2 * sg; const oy = ny * cg + by2 * sg; const oz = nz * cg + bz2 * sg;
  out[0] = cx + ox * radius; out[1] = cy + oy * radius; out[2] = cz + oz * radius;
  if (outN) { outN[0] = ox; outN[1] = oy; outN[2] = oz; }
}

/** Growth gate for a strand: how far the tip has extended, 0..1, including
 *  the strand's own delay (a staggered, burst-like extension). */
function growU(grow: number, st: Strand, tuning: ImpactSplashTuning): number {
  const delayFrac = clamp01(st.delay / Math.max(1e-6, tuning.strandGrowSec));
  const span = Math.max(1e-6, 1 - delayFrac);
  return clamp01((grow - delayFrac) / span);
}

export function worldFromLocal(
  origin: Vec3, basis: { u: Vec3; v: Vec3; w: Vec3 },
  lx: number, ly: number, lz: number, sag: number,
): [number, number, number] {
  return [
    origin[0] + basis.u[0] * lx + basis.v[0] * ly + basis.w[0] * lz,
    origin[1] + basis.u[1] * lx + basis.v[1] * ly + basis.w[1] * lz - sag,
    origin[2] + basis.u[2] * lx + basis.v[2] * ly + basis.w[2] * lz,
  ];
}

/** Rotate a local vector into world space (no translation, no sag). */
export function rotateToWorld(
  basis: { u: Vec3; v: Vec3; w: Vec3 },
  lx: number, ly: number, lz: number,
): [number, number, number] {
  return [
    basis.u[0] * lx + basis.v[0] * ly + basis.w[0] * lz,
    basis.u[1] * lx + basis.v[1] * ly + basis.w[1] * lz,
    basis.u[2] * lx + basis.v[2] * ly + basis.w[2] * lz,
  ];
}
