// src/lab/sdf-zombie/body-field/shell.ts
//
// Thin and clip a capsule field, including the rounded rim, warp and edge ruffle.

import type { Vec3 } from '../types';

const ZERO3: Vec3 = [0, 0, 0];

/**
 * Distance field of a thin clipped shell taken off a closed primitive's SDF
 * `dBase`, with a rounded rim. Mirrors the `sdShell` branch of mapBody in
 * march.wgsl.ts exactly — edit both in the same commit or click-to-shoot
 * drifts from what is drawn.
 *
 * `thickness` is the HALF-thickness. The sheet is `abs(dBase) - thickness`:
 * it occupies the `thickness`-wide band either side of the base surface. The
 * clip keeps the half-space where `dot(p, clipNormal) - clipOffset` is
 * NEGATIVE; `max(sheet, plane)` is the hard edge, and `rim` rounds it with
 * the rounded intersection `min(-rim, max) + length(max(vec2(sheet + rim,
 * plane + rim), 0))`: a quarter circle of radius `rim` in place of the corner,
 * both flat faces unmoved (rim == thickness is a bullnose hem). Until
 * 2026-10-27 this was `max(max, rim - length(vec2(sheet, plane)))`, which
 * hollows a groove along the edge instead of rounding it (the hood's
 * "layered" opening).
 *
 * CONSERVATIVENESS. `dBase` itself is the established scaled-space capsule
 * field (it under-reports by minScale for anisotropic prims), so `abs(dBase)
 * - thickness` under-reports the true sheet distance — never over-reports,
 * which is what a raymarcher needs. `dPlane` is an EXACT world-space plane
 * distance. Near the rim the dominant term becomes
 * `length(vec2(sheet + rim, plane + rim)) - rim`, whose gradient magnitude is
 * <= 1 where the two surfaces are near perpendicular (a well-cut cloth edge);
 * at a grazing cut it can exceed 1 and over-report by up to the rim radius.
 * rims are a few mm and the folded sheet dominates elsewhere, so the field
 * stays within the careful margin — the author's job is to cut the sheet close
 * to perpendicular, which is how cloth is actually cut.
 */
export function sdShellWrap(
  dBase: number, p: Vec3, thickness: number,
  clipNormal: Vec3, clipOffset: number, rim: number,
  warpAmp = 0, warpFreq: Vec3 = ZERO3, warpDrift: Vec3 = ZERO3, bodyAnchor: Vec3 = ZERO3, ruffle = 0,
): number {
  // WRINKLES. Three sines with offset phases so the pattern does not repeat
  // visibly along any axis, added to the BASE distance before the sheet is
  // taken -- warping the base makes the whole sheet undulate, where warping
  // the sheet would only roughen its faces.
  //
  // The frequency is PER AXIS. Zeroing one freezes that sine to a constant,
  // which is how a pleat is made: a skirt varies around the body and not down
  // it, and a single scalar frequency can only ever produce an egg-carton.
  //
  // Each partial derivative is at most |A|*|F_axis|, so the gradient grows by
  // up to |A| * length(F) and the result is divided by that to stay a
  // conservative bound. Isotropic (f,f,f) recovers the sqrt(3)*A*f this
  // started as. At warpAmp 0 the multiplier is exactly 1 and every term
  // vanishes, so an unwarped shell is bit-identical.
  let base = dBase;
  let lip = 1;
  const fLen = Math.hypot(warpFreq[0], warpFreq[1], warpFreq[2]);
  if (warpAmp !== 0 && fLen !== 0) {
    // WIND. `warpDrift` is a world-space offset in metres that the fold
    // lattice has travelled — the host accumulates wind velocity times time
    // and hands the result over, so nothing here needs a clock. Subtracting
    // it inside the sines drifts the WRINKLES through the world while the
    // sheet and its clip plane stay where the author put them.
    //
    // It costs the Lipschitz bound NOTHING: d/dx of sin(F*(x - c)) is still
    // F*cos(...), so a constant offset cannot change the spatial gradient.
    // Sway is therefore free of the pinch cap — only amplitude and frequency
    // buy into that.
    // BODY-ANCHORED. `bodyAnchor` is (rootShiftX, bodyYaw, rootShiftZ) — the
    // same triple noiseLocal takes for the body's surface noise, and for the
    // same reason: evaluated at the raw world point, the fold lattice is
    // fixed in the world and the character turns UNDERNEATH it, so the folds
    // swim across the cloth as she walks. Undoing the root shift and the body
    // yaw first attaches the pattern to her.
    //
    // The wind drift is subtracted BEFORE the transform, not after, which is
    // what keeps a breeze blowing in WORLD directions: noiseLocal is affine,
    // so local(p - drift) = local(p) - R(-yaw)*drift, and the drift gets
    // rotated into her frame for free. Subtracting it afterwards would nail
    // the wind to her hips and turn the breeze with her.
    const dx = p[0] - warpDrift[0], dy = p[1] - warpDrift[1], dz = p[2] - warpDrift[2];
    const lx = dx - bodyAnchor[0], lz = dz - bodyAnchor[2];
    const ch = Math.cos(bodyAnchor[1]), sh = Math.sin(bodyAnchor[1]);
    const qx = lx * ch - lz * sh, qy = dy, qz = lx * sh + lz * ch;
    base += warpAmp
      * Math.sin(warpFreq[0] * qx)
      * Math.sin(warpFreq[1] * qy + 1.3)
      * Math.sin(warpFreq[2] * qz + 2.6);
    lip = 1 + Math.abs(warpAmp) * fLen;
  }
  const d = Math.abs(base) - thickness;
  let dPlane = clipNormal[0] * p[0] + clipNormal[1] * p[1] + clipNormal[2] * p[2] - clipOffset;
  // RUFFLE (ShellParams.ruffle): the cut wanders 0..ruffle INTO the sheet on the warp's lattice, so the opening is
  // ragged. Only ever cuts deeper, so bounds fitted to the plain clip still hold.
  if (ruffle > 0 && fLen !== 0) {
    const dx = p[0] - warpDrift[0], dy = p[1] - warpDrift[1], dz = p[2] - warpDrift[2];
    const lx = dx - bodyAnchor[0], lz = dz - bodyAnchor[2];
    const ch = Math.cos(bodyAnchor[1]), sh = Math.sin(bodyAnchor[1]);
    const qx = lx * ch - lz * sh, qy = dy, qz = lx * sh + lz * ch;
    dPlane += ruffle * (0.5 + 0.25 * Math.sin(warpFreq[0] * qx + 0.7) + 0.25 * Math.sin(warpFreq[1] * qy + warpFreq[2] * qz + 2.1));
    lip = Math.max(lip, 1 + 0.25 * ruffle * (Math.abs(warpFreq[0]) + Math.hypot(warpFreq[1], warpFreq[2])));
  }
  return (Math.min(-rim, Math.max(d, dPlane)) + Math.hypot(Math.max(d + rim, 0), Math.max(dPlane + rim, 0))) / lip;
}
