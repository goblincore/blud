// src/lab/sdf-zombie/rig-bind/contract.ts
//
// Rest offsets, rigid frames and point indices shared by binding and posing.

import type { Vec3 } from '../types';
import type { RigState } from '../rig';
import type { JawRest } from '../jaw';

export type JointIndex = (p: Vec3) => number;

/** Which rig point an endpoint follows, and its fixed offset from that point. */
export interface EndpointBind { point: number; offset: Vec3 }
export interface PrimBind {
  a: EndpointBind;
  b: EndpointBind;
  /** Arm endpoint insets rotate with their bone, including at full extension. */
  armFrame?: { head: number; tail: number; restDir: Vec3 };
  /** A torso prim's trunk bone (spine, pelvis), or a hand's or a foot's own bone: its offset and shape turn with the
   *  bone as far as the corpse's headFollow lets go (applyRig), so a lying body's flesh lies with it, or
   *  always where the rig says trunkFollows (a living body on all fours). Standing (follow 0) it is unused. `lat` (a trunk prim): the width line it rolls with, R -> L, and that line at rest. */
  lieFrame?: { head: number; tail: number; restDir: Vec3; lat?: readonly [number, number]; restLat?: Vec3 };
  /** A POINT prim's (a == b) declared bone, when it has a segment and no armFrame: the frame its skin noise and body
   *  normal map turn with (applyRig stamps it as a noise-only pose orient, orient-shape.ts). A point prim has no axis
   *  for restPoint to swing, so without it the noise stayed unrotated while the limb turned. */
  noiseFrame?: { head: number; tail: number; restDir: Vec3 };
}

/**
 * The head as ONE RIGID UNIT (motion-polish fix, X1.22 playtest).
 *
 * bindRig's nearest-joint rule maps the face prims (cranium/jaw/brow/nose)
 * to whichever of the neck/head points each endpoint happens to sit nearest —
 * so when the head rig point orbits the neck (the verlet skull constraint
 * holds only the LENGTH, never the direction), prims bound to different
 * points shear apart: the brow stretches up to 16 cm out of the cranium, the
 * owner's "horn". The rigid pass instead derives a single transform from the
 * two skull rig points every applyRig and applies it to every skull-owned
 * prim: rotation about the neck pivot, clamped to the same IK_TUNING cone the
 * look-at uses, plus a bounded translation.
 */
export interface HeadRigid {
  /** Rig point index of the neck pivot (skull bone head). */
  pivot: number;
  /** Rig point index of the skull tip (skull bone tail). */
  tip: number;
  /** Bind-time unit direction pivot→tip — the rest gaze direction. */
  restDir: Vec3;
  /** Bind-time pivot-relative tip offset (restDir × skull length). */
  restTip: Vec3;
  /** Skull-owned prims, pivot-relative rest endpoints keyed by prim index. */
  prims: Map<number, { a: Vec3; b: Vec3 }>;
  /**
   * Skull-owned BONE prims (wound pass r2), same rule and same frame — a
   * derived cranium bone is a head-limb sphere and would shear off the face
   * under per-endpoint nearest-joint binds, the exact bug the rigid pass
   * exists to prevent. Keyed by index into body.bonePrims.
   */
  bones: Map<number, { a: Vec3; b: Vec3 }>;
  /** THE JAW (jaw.ts), when the body has a `jaw` bone: its rig point, its
   *  rest geometry, and which of `prims`/`bones` are `on jaw` — those are
   *  opened about the hinge by the gape before the head's rotation. */
  jaw?: { point: number; rest: JawRest; prims: Set<number>; bones: Set<number> };
}

/**
 * A torso/head BONE prim's rigid frame: the axial rig segment (pelvis, spine,
 * neck) it belongs to, and its rest endpoints relative to that segment's head.
 * Posed as ONE rotation + translation derived from the segment's two rig
 * points, so the whole ribcage turns with the spine instead of each rib
 * translating with whichever joint it was nearest (owner, 2026-09-03: "the
 * ribcage has a top and bottom half and they shear" — a point-bind carries no
 * rotation, so the moment the spine tilted, ribs bound to the chest point and
 * ribs bound to the hips point slid past each other).
 */
export interface BoneFrame {
  head: number;
  tail: number;
  /** Bind-time unit direction head→tail. */
  restDir: Vec3;
  restA: Vec3;
  restB: Vec3;
}

export interface BoundRig {
  rig: RigState;
  binding: PrimBind[];
  /** Parallel to body.bonePrims — the same nearest-joint machinery. */
  boneBinding: PrimBind[];
  /** Torso/head bone prims keyed by index: posed rigidly from an axial segment. */
  boneFrames: Map<number, BoneFrame>;
  /** Null when the body has no `skull` bone or no skull-owned spheres. */
  head: HeadRigid | null;
  /** Extremity tips (hand and foot bone tails) held RIGID to their anchor
   *  joint — see pinTips. Empty for bodies without hand/foot bones. */
  tips: RigidTip[];
}

/**
 * A hand tip or toe: a leaf rig point that nothing in the gait drives. Left
 * free, it is a verlet point on a length constraint — it sags under gravity
 * and swings in the stride, so a boot posed from ankle→toe (rig-frames.ts)
 * pitched toe-down while the flesh foot, bound to the ankle, stayed level,
 * and the heel slid out under the boot (owner, 2026-09-05). Pinned, it is the
 * anchor plus its yawed rest offset every step: boot and flesh agree, the
 * gun's grip frame stops jiggling.
 */
export interface RigidTip {
  point: number;
  anchor: number;
  /** Bind-time tip − anchor, body-local (yaw 0). */
  rest: Vec3;
}
