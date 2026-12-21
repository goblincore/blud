// src/lab/sdf-zombie/body-field/primitive.ts
//
// Evaluate one oriented, scaled primitive and dispatch to the matching shape and shell fields.

import type { Primitive, Vec3 } from '../types';
import { sdStrand, strandLipschitz } from '../strand';
import { orientShapesField } from '../orient-shape';
import { add, bendCtrl, cross, len, scale as vscale, sub } from '../vec';
import { sdRoundCone, sdBentCone } from './curves';
import { sdShellWrap } from './shell';

/**
 * Rounded box. `e` is the half-extent BEFORE rounding and `r` the corner
 * radius; the caller insets `e` by `r` so the total half-extent is
 * unchanged (`e + r === radius`).
 *
 * Mirrors `sdRoundBox` in march.wgsl.ts exactly — edit both in the same
 * commit or click-to-shoot drifts from what is drawn.
 */
function sdRoundBox(p: Vec3, e: Vec3, r: number): number {
  const qx = Math.abs(p[0]) - e[0];
  const qy = Math.abs(p[1]) - e[1];
  const qz = Math.abs(p[2]) - e[2];
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0))
    + Math.min(Math.max(qx, qy, qz), 0) - r;
}

// The hot field helpers below are MODULE-LEVEL functions, not closures built per
// call: tsx (and any esbuild build with keepNames) wraps every named closure in
// a `__name` call each time it is created, which was ~1/6 of a bake-side
// buildBody profile. Same expressions, so the field is bit-identical.

/** `x` rotated about `mid` by the quaternion with vector part `u` and scalar `w`. */
function rotAbout(x: Vec3, mid: Vec3, u: Vec3, w: number): Vec3 {
  const v = sub(x, mid);
  const t = vscale(cross(u, v), 2);
  return add(mid, add(v, add(vscale(t, w), cross(u, t))));
}

/** Distance from p to one primitive, matching the shader's ellipsoid capsule. */
export function sdPrimitive(p: Vec3, prim: Primitive): number {
  let qv: Vec3 = p;
  let av = prim.a;
  let bv = prim.b;
  // The bent branch rotates its control point with the same conjugate — the
  // curve is defined in the prim's frame exactly as the endpoints are.
  let cv = prim.bend === undefined ? undefined : bendCtrl(prim.a, prim.b, prim.bend);
  // Per-prim orientation, the exact CPU mirror of sdPrimO in march.wgsl.ts:
  // conjugate rotation about the prim midpoint BEFORE the scale-divide, so a
  // rig-posed face ellipsoid's squash turns with the head. The WGSL hoists
  // the choice between sdPrim and sdPrimO to a cluster flag purely as a
  // texture-fetch optimisation — sdPrimO on an identity quat runs sdPrim's
  // exact op sequence, so this per-prim branch is bit-identical to both.
  // A noise-only orient (a rig-stamped point sphere, orient-shape.ts) leaves the field as it is: the pack keeps
  // its cluster on the plain sdPrim path, so the mirror skips the rotation too.
  const o = prim.orient;
  if (o && Math.abs(1 - o[3]) > 1e-6 && orientShapesField(prim)) {
    const mid = vscale(add(prim.a, prim.b), 0.5);
    const u: Vec3 = [-o[0], -o[1], -o[2]]; // conjugate: negate the vector part
    const w = o[3];
    qv = rotAbout(qv, mid, u, w);
    av = rotAbout(av, mid, u, w);
    bv = rotAbout(bv, mid, u, w);
    if (cv !== undefined) cv = rotAbout(cv, mid, u, w);
  }
  const inv: Vec3 = [1 / prim.scale[0], 1 / prim.scale[1], 1 / prim.scale[2]];
  const q: Vec3 = [qv[0] * inv[0], qv[1] * inv[1], qv[2] * inv[2]];
  const a: Vec3 = [av[0] * inv[0], av[1] * inv[1], av[2] * inv[2]];
  const b: Vec3 = [bv[0] * inv[0], bv[1] * inv[1], bv[2] * inv[2]];
  const ab = sub(b, a), ap = sub(q, a);
  const abLen2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  const t = abLen2 === 0 ? 0 : Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / abLen2));
  const closest = add(a, vscale(ab, t));
  const minScale = Math.min(prim.scale[0], prim.scale[1], prim.scale[2]);
  // STRAND before every other branch (hairlock, 2026-09-05): a strand prim
  // is its own field construction — the bundle of windowed tangent capsules
  // in strand.ts — and box/shell are rejected on it at compile time, so it
  // cannot belong to any branch below. The result is divided by the
  // Lipschitz bound BOTH fields compute with the same formula: the fold and
  // the wobble lift |grad| past 1, and the division restores the bound the
  // sphere tracer needs, at the cost of shorter steps near hair.
  if (prim.strand) {
    const cScaled: Vec3 | undefined = cv === undefined
      ? undefined : [cv[0] * inv[0], cv[1] * inv[1], cv[2] * inv[2]];
    const r2 = prim.radiusB ?? -1;
    const raw = sdStrand(q, a, b, cScaled, prim.radius, r2, prim.strand);
    return raw * minScale / strandLipschitz(a, b, cScaled, prim.radius, r2, prim.strand);
  }
  // Bent before tapered: a curved horn of CONSTANT radius is legitimate, so
  // the bend branch cannot sit below the untapered shortcut.
  let base: number;
  // BOX FIRST: bend= and r2= are both rejected on a box at compile time, so a
  // box can never reach the bent or tapered branches below — testing it first
  // states that, and keeps the capsule paths textually untouched.
  if (prim.box) {
    // Half-extents are `radius` in the SCALE-DIVIDED frame, which is
    // `radius * scale` in world — the same semi-axes a capsule gets.
    const e = prim.radius * (1 - prim.box.round);
    base = sdRoundBox(sub(q, closest), [e, e, e], prim.radius * prim.box.round) * minScale;
  } else if (cv !== undefined) {
    const c: Vec3 = [cv[0] * inv[0], cv[1] * inv[1], cv[2] * inv[2]];
    base = sdBentCone(q, a, b, c, prim.radius, prim.radiusB ?? prim.radius) * minScale;
  } else if (prim.radiusB === undefined || prim.radiusB === prim.radius) {
    base = (len(sub(q, closest)) - prim.radius) * minScale;
  } else {
    base = sdRoundCone(q, a, b, prim.radius, prim.radiusB) * minScale;
  }
  // A SHELL thins the closed base capsule to a sheet and clips it against a
  // plane with a rounded rim — the exact construction in sdShellWrap. Only
  // when the prim carries `shell` params; every other prim keeps the bare
  // capsule field bit-identical, which is what the zombie pin demands.
  if (prim.shell) {
    const { thickness, clipNormal, clipOffset, rim, warpAmp, warpFreq, ruffle } = prim.shell;
    return sdShellWrap(base, p, thickness, clipNormal, clipOffset, rim, warpAmp, warpFreq, undefined, undefined, ruffle);
  }
  return base;
}
