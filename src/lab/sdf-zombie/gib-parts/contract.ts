// src/lab/sdf-zombie/gib-parts/contract.ts
//
// Define the world-space pieces, source indices, cut links and options shared by the gib planners.

import type { ChunkKind } from '../gib-chunks';
import type { LimbId, Primitive, Vec3 } from '../types';
import type { Quat } from '../vec';

/** How the skeleton is released. `core` is the cost A/B against `all`. */
export type GibBoneRelease = 'all' | 'core' | 'off';

/** A cut between two pieces of the SAME body. `n` is the unit normal pointing
 *  from the piece that keeps the `-n` side toward the one that keeps `+n`. */
export interface GibCut {
  at: Vec3;
  n: Vec3;
  /**
   * How far each side may keep material PAST the plane, in metres — the
   * smooth-min fillet the cut is about to delete.
   *
   * A cut at exactly the plane under-covers the body by the blend radius. The
   * body's surface between two prims is the smin fillet, which belongs to
   * NEITHER prim: cut both sides on the plane and the fillet is gone, so the
   * union comes back up to a couple of centimetres thin at the flank — measured
   * at 2.2 cm on the torso, which is a visible waistline pinch at the frame the
   * body comes apart. Each side carving `blendK` past the plane puts the fillet
   * back (doubled, which is invisible, and gone the instant the pieces move).
   */
  overhang: number;
}

/** One piece of a gibbed body, in WORLD space (the same frame `gibAll` hands
 *  back), ready for `spawnChunkPiece`. */
export interface GibPiece {
  limb: LimbId;
  /** Stable key for asset lookup, priority, spin and telemetry, e.g. 'torso.chest' or 'bone.cage'. */
  part: string;
  /** 'bone' for a released skeleton group — picks the chunk's physics and its
   *  material (see spawnChunkPiece). */
  kind: ChunkKind;
  /** Flesh prims. EMPTY on a bone-only piece, which is what makes it one. */
  prims: Primitive[];
  /** Bone/organ rows. On a flesh piece this is empty: the skeleton is released
   *  as its own pieces, so nothing is left buried inside the meat. */
  bones: Primitive[];
  origin: Vec3;
  /** Split pieces leave this empty. A crater on the cut plane would eat the cap created in cuts.ts. */
  tornAt: Vec3[];
  /** Indices into the original body's flesh rows. The rupture follows these
   *  rows as the body moves. New cut caps have no source and follow the
   *  piece transform. Hand-built fixtures may omit the indices. */
  srcPrims?: number[];
  /** Indices into the body's own `bonePrims` for a bone/organ piece — the
   *  twin of `srcPrims`. Empty on a flesh piece. */
  srcBones?: number[];
  /** Scales the endpoint pull in gib-tear/slough.ts. The chest (1) pulls
   *  away from the cage faster than the abdomen and pelvis (-0.7).
   *  Other regions default to zero. */
  peel?: number;
  /**
   * Reach of this piece's own geometry from `origin`, metres. Feeds the
   * rupture's blast-driven spin (body-to-gib task 4): a smaller piece turns
   * faster for the same angular impulse. Filled by every planner.
   */
  radius?: number;
  /**
   * ORIENTATION HAND-OFF (body-to-gib task 4). The orientation the region was
   * last DRAWN with and the angular velocity that produced it. The chunk view
   * applies `spinQuat` to prims handed to it in the CLEAN frame — the prims
   * here are TRANSLATED by the region offset but deliberately NOT rotated,
   * because `reset`/`chunkPoint` rotate them itself. Baking the rotation into
   * the vertices and also setting the quaternion would rotate the piece twice.
   * Only the rupture sets these; a sever/melt piece leaves them undefined and
   * keeps the pre-existing random spawn tumble.
   */
  spinQuat?: Quat;
  spinAngVel?: Vec3;
}

/** A cut between two pieces of one plan, indexed by PIECE (not by prim), for
 *  the rupture's seam opening: the two sides separate along `n`. */
export interface GibCutLink {
  /** Piece that keeps the `-n` side. */
  a: number;
  /** Piece that keeps the `+n` side. */
  b: number;
  at: Vec3;
  n: Vec3;
  /** The cut's overhang in metres (`GibCut.overhang`) — each side keeps this
   *  much past the plane so the smin fillet is not deleted. Optional so
   *  hand-built test plans keep compiling; the offline gib asset carries it so
   *  a loader can reproduce the cut boundary, not just the plane. */
  overhang?: number;
}

/**
 * THE REUSABLE PIECE PLAN — one coherent representation of the separating
 * regions, prepared once from a clean posed body. `pieces` is what `gibParts`
 * always returned; `cuts` is the extra piece-to-piece adjacency the rupture
 * needs to open seams. Both the visualization and the chunk physics read the
 * same plan and the same region offsets, so the region drawn is the region
 * spawned (gib-tear.ts).
 */
export interface GibPlan {
  pieces: GibPiece[];
  cuts: GibCutLink[];
  /**
   * THE BODY'S OWN CRANIAL AXIS (torso centre toward head centre), in world
   * space. A piece's `peel` is applied along THIS, not along the blast push:
   * a bundle that lands beside or inside the body must still lift the chest
   * off the ribs along the body's axis, or the reveal changes with the throw.
   * Optional only so hand-built test plans keep compiling.
   */
  up?: Vec3;
}

/** One prim plus its index in the body array it came from. The partition runs
 *  on these so every piece can report its `srcPrims`/`srcBones`. */
export interface IdxPrim {
  p: Primitive;
  i: number;
}

export interface GibPartsOptions {
  /** Skeleton release. Default 'all'. */
  bones?: GibBoneRelease;
  /** Release the gut coil as its own piece. Default true. */
  organs?: boolean;
}

/** Options for the BLAST plan (`gibBlastPlan`), which is the default shape the
 *  tier planner and every blast use. Same knobs as `gibParts`, different
 *  defaults and a priority order — see gibBlastPlan. */
export interface GibBlastOptions extends GibPartsOptions {
  /** Include the optional gut coil after flesh and before extra long bones. Defaults to true. */
  organs?: boolean;
}

/** The tier the release ladder would choose, chosen ONCE up front. */
export interface GibTierPlan {
  plan: GibPlan;
  /** Graph label of the chosen shape — the same ids `gibActor` reports. */
  tier: string;
  /** How many chunk views this plan needs (what to reserve). */
  reserve: number;
}

export interface GibTierPlanOptions extends GibPartsOptions {
  /** The default parts mode keeps the highest-priority split pieces.
   *  Clusters mode releases whole limbs. The separate pieces mode has no
   *  source indices and bypasses this planner. */
  mode?: 'parts' | 'clusters';
  /** Blast point. Kept for API stability; the split plan's bounded degradation
   *  is a PRIORITY prefix (so the head and split anatomy survive) rather than a
   *  nearest-blast slice that can drop the head. */
  at?: Vec3;
}
