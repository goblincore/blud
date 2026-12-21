// src/lab/sdf-zombie/gib-tear/contract.ts
//
// Describe the blast, the regions and their cut links, and the frame reused at release.

import type { BuildResult } from '../build-body';
import type { Primitive, Vec3 } from '../types';
import type { Quat } from '../vec';

/** A live rupture: where the blast was, how hard it hit, how long it has run. */
export interface TearState {
  at: Vec3;
  /** The resolver's falloff at this body, 0..1 — a grazing blast barely moves. */
  falloff: number;
  age: number;
  /** The posed body's prims when the plan was cut — `regionDrift`'s reference (TearTuning.followPose). */
  refPrims?: readonly Primitive[];
}

/** The slice of a gib piece the rupture needs: an identity, a centre and the
 *  source indices of the prims/bones it owns. `GibPiece` satisfies it. */
export interface RuptureRegion {
  origin: Vec3;
  limb: string;
  /** Stable label ('torso.chest', 'bone.cage', …). The spin axis varies by it,
   *  so two regions of the same limb must not share one. Optional for
   *  hand-built plans. */
  part?: string;
  /** Reach of this region's own geometry from `origin`, metres. Feeds the spin
   *  magnitude: a smaller piece turns faster for the same angular impulse.
   *  Optional (defaults to a mid-body reach) so hand-built plans compile. */
  radius?: number;
  /** The chunk kind the region will become ('limb' | 'bone' | …). Only 'bone'
   *  matters to the rupture (it lags AND spins less); typed as string so a
   *  `GibPiece`'s `ChunkKind` is assignable without a wider coupling. */
  kind: string;
  srcPrims?: number[];
  srcBones?: number[];
  /** Region weight applied to the endpoint pull in slough.ts. */
  peel?: number;
}

/** A cut between two regions, `a` keeping the `-n` side, indexed by region. */
export interface RuptureCut {
  a: number;
  b: number;
  at: Vec3;
  n: Vec3;
}

/** The reusable region plan: the pieces plus the cuts between them. A
 *  `gib-parts.ts` `GibPlan` satisfies this structurally. */
export interface RupturePlan {
  pieces: readonly RuptureRegion[];
  cuts: readonly RuptureCut[];
  /** The body's own cranial axis — the head's attachment frame and the axis a
   *  peaking slough is measured against. */
  up?: Vec3;
}

/** The body the march should draw this frame, plus the per-region transforms
 *  it was built with — the exact tuple the chunk spawn reuses. */
export interface RuptureFrame {
  body: BuildResult;
  offsets: Vec3[];
  /** Per-region orientation at the displayed age (identity at onset). */
  quats: Quat[];
  /** Per-region angular velocity, rad/s (zero at onset) — the derivative the
   *  live chunk continues with. */
  angVels: Vec3[];
  /**
   * THE SLOUGHED SOURCE GEOMETRY, before any rigid region motion: flesh in
   * `posed.prims` order, bone/organ in `posed.bonePrims` order. The release
   * retargets each piece's sourced prims through these (`retargetGibPieces`)
   * so the spawned chunk carries the geometry that was last drawn instead of
   * snapping back to the clean pose. Identity (same reference) at progress 0.
   */
  deformedPrims: readonly Primitive[];
  deformedBones: readonly Primitive[];
  /** Per-region travel of the POSE since the plan was cut (`regionDrift`); present only with `followPose`. */
  drift?: Vec3[];
}
