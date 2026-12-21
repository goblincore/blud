// src/lab/sdf-zombie/gib-tear/slough.ts
//
// Stretch and thin flesh near the blast while holding back the head and skeleton.

import type { Primitive, Vec3 } from '../types';
import { add, len, normalize, scale, sub } from '../vec';
import type { RuptureRegion, TearState } from './contract';
import type { TearTuning } from './tuning';

/**
 * The slough weight for one region: bone and head are held back, and the
 * planner's `peel` flag scales the ribcage band. Bounded to [0, 1.6] so the
 * chest's weighting cannot blow the displacement past the tuning's intent.
 */
function regionSloughScale(region: RuptureRegion, tuning: TearTuning): number {
  if (region.kind === 'bone') return Math.max(0, Math.min(1, tuning.sloughBoneKeep));
  let s = 1 + tuning.peelSloughK * (region.peel ?? 0);
  if (region.limb === 'head') s *= tuning.sloughHeadKeep;
  return Math.max(0, Math.min(1.6, s));
}

/** The pull direction at a point: horizontal-radial from the blast combined
 *  with world-down, normalized. Never zero (the sag term is positive). */
function sloughPullDir(e: Vec3, at: Vec3, tuning: TearTuning): Vec3 {
  const ox = e[0] - at[0];
  const oz = e[2] - at[2];
  const r = Math.hypot(ox, oz);
  const nx = r > 1e-5 ? ox / r : 0;
  const nz = r > 1e-5 ? oz / r : 0;
  return normalize([nx * tuning.sloughOutM, -tuning.sloughSagM, nz * tuning.sloughOutM]);
}

interface SloughSample {
  /** Slough weight 0..~1.6 for this endpoint. */
  w: number;
  /** The displaced endpoint. */
  p: Vec3;
}

/** One endpoint's sloughed position AND its weight, so the caller can derive
 *  the within-prim stretch from the pair. */
function sloughSample(
  e: Vec3, at: Vec3, p: number, fall: number, scale: number, tuning: TearTuning,
): SloughSample {
  const ox = e[0] - at[0];
  const oy = e[1] - at[1];
  const oz = e[2] - at[2];
  const d = Math.sqrt(ox * ox + oy * oy + oz * oz);
  const falloff = tuning.sloughFalloffM > 1e-6 ? tuning.sloughFalloffM : 1e-6;
  // Exposure: 1 on the epicentre, decaying with distance. It sets BOTH the
  // displacement and the START of the endpoint's ramp — near flesh leads.
  const expo = Math.exp(-d / falloff);
  const start = Math.max(0, Math.min(0.95, (1 - expo) * tuning.sloughLead));
  const u = Math.max(0, Math.min(1, (p - start) / Math.max(1e-6, 1 - start)));
  const ramp = u * u * (3 - 2 * u);
  const w = expo * ramp * fall * scale;
  if (!(w > 0)) return { w: 0, p: e };
  // Horizontal radial from the blast; a point exactly on the blast axis has no
  // outward direction and simply drops.
  const r = Math.hypot(ox, oz);
  const nx = r > 1e-5 ? ox / r : 0;
  const nz = r > 1e-5 ? oz / r : 0;
  return {
    w,
    p: [
      e[0] + nx * tuning.sloughOutM * w,
      e[1] - tuning.sloughSagM * w,
      e[2] + nz * tuning.sloughOutM * w,
    ],
  };
}

/**
 * The sloughed version of one prim. `region` may be -1 (a prim no piece owns)
 * in which case nothing moves. Carve (`sub`) prims are never sloughed: they are
 * holes, not surface.
 *
 * STRETCH AND THINNING. Two ends driven by different weights pull the prim
 * apart; the radius thins as 1/sqrt(stretch), floored at `1 - sloughThinK`. A
 * point blob (a == b — the torso's spheres) has no two ends of its own, so it
 * is drawn into a short strand along the pull direction at the mean weight; its
 * radius thins by the same volume argument. Both are bounded by
 * `sloughStretchM`, so the flesh draws out rather than becoming a puddle.
 */
export function sloughPrim(
  q: Primitive,
  region: number,
  pieces: readonly RuptureRegion[],
  tear: TearState,
  tuning: TearTuning,
  p: number,
): Primitive {
  if (region < 0 || !(p > 0) || q.op === 'sub') return q;
  const piece = pieces[region];
  if (!piece) return q;
  const sloughScale = regionSloughScale(piece, tuning);
  const fall = Math.max(0, Math.min(1, tear.falloff));
  if (!(sloughScale > 0) || !(fall > 0)) return q;
  const sa = sloughSample(q.a, tear.at, p, fall, sloughScale, tuning);
  const sb = sloughSample(q.b, tear.at, p, fall, sloughScale, tuning);
  if (sa.w <= 0 && sb.w <= 0) return q;
  let a = sa.p;
  let b = sb.p;
  const rest = len(sub(q.b, q.a));
  let stretch: number;
  if (rest < 1e-4) {
    // A point blob: draw it out into a strand along the pull.
    const half = 0.5 * tuning.sloughStretchM * (sa.w + sb.w) * 0.5;
    if (half > 0) {
      const dir = sloughPullDir(q.a, tear.at, tuning);
      a = add(sa.p, scale(dir, half));
      b = add(sa.p, scale(dir, -half));
    }
    stretch = 1 + half / Math.max(1e-4, q.radius);
  } else {
    stretch = len(sub(b, a)) / rest;
  }
  const thin = Math.max(1 - tuning.sloughThinK, Math.min(1, 1 / Math.sqrt(Math.max(1, stretch))));
  let radius = q.radius;
  let radiusB = q.radiusB;
  if (thin < 1) {
    radius = q.radius * thin;
    if (radiusB !== undefined) radiusB = radiusB * thin;
  }
  return radiusB !== undefined ? { ...q, a, b, radius, radiusB } : { ...q, a, b, radius };
}
