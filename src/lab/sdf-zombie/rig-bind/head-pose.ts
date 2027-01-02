// src/lab/sdf-zombie/rig-bind/head-pose.ts
//
// Solve skull orientation, neck drift and jaw gape for the face, bones and kit.

import type { Vec3 } from '../types';
import type { Quat } from '../vec';
import type { RigPoint, RigState } from '../rig';
import { IK_TUNING, clampDir } from '../ik';
import { rotateYaw } from '../gait';
import { segmentQuat } from '../rig-frames';
import { JAW_MAX_GAPE, jawOrient, openAboutHinge } from '../jaw';
import type { MorphResult } from '../morph';
import { SQUASH_CENTRE_AT, squashPoint } from '../squash';
import { add, len, normalize, qMul, qRotate, scale as vscale, sub } from '../vec';
import type { HeadRigid, BoundRig } from './contract';
import { uprightRig } from './tilt';

/** Head-rigidity knobs — the loose-neck creature is a TUNING, not a code path. */
export const HEAD_RIGID_TUNING = {
  /** How far the rigid head's origin may follow the head point off the neck
   *  pivot (m). 0.01 ≈ rigid: a centimetre of flesh breathing, and whatever
   * the clamped rotation cannot express. Crank toward 0.10+ for the M5
   * loose-neck bestiary variant — the rotation clamp keeps it attached, so
   * cranking degrades gracefully into the dislocated-head horror instead of
   * detaching the face. */
  driftMax: 0.01,
} as const;

/** How far the skull follows the rig rather than its standing look cone:
 *  1 for a fallen soldier (headFollowsRig), else the corpse's ramp. */
export function headFollowOf(rig: RigState): number {
  return rig.headFollowsRig ? 1 : Math.min(1, Math.max(0, rig.headFollow ?? 0));
}

/** The skull direction: clamped to the look cone at 0, the rig's own at 1,
 *  blended between (a corpse's head lets go of the cone as it falls instead
 *  of snapping, and the painted face rides the same blend). */
function followDir(dir: Vec3, rest: Vec3, follow: number): Vec3 {
  if (follow >= 1) return dir;
  const clamped = clampDir(dir, rest, IK_TUNING.headMaxYaw, IK_TUNING.headMaxPitch);
  if (follow <= 0) return clamped;
  const m = add(scale3(clamped, 1 - follow), scale3(dir, follow));
  return len(m) < 1e-9 ? dir : normalize(m);
}
const scale3 = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k];

/**
 * The head cluster's one rigid transform for the current pose: rotate every
 * skull prim by the clamped pivot→tip rotation about the neck pivot, and let
 * the unit's origin trail the head point by at most HEAD_RIGID_TUNING.driftMax
 * beyond what the rigid prediction already explains.
 *
 * At rest this is the exact identity: clampedDir === restDir makes qFromTo the
 * identity quaternion and the tip prediction lands on the tip point, so the
 * drift vector is zero — bit-identical to the pre-rigid posed body.
 *
 * THE YAW MUST BE EXPLICIT (motion-polish task 5): the pivot→tip axis is
 * near-VERTICAL in every walking direction, so a bare qFromTo(restDir,
 * clamped) — the shortest arc between two near-vertical directions — carries
 * the head's pitch but ZERO azimuth: the body's 180° turn about the head's
 * long axis is invisible to it, and the face prims kept pointing the authored
 * way (nose lead 0.17 m walking +z but 0.02 m walking -z — quadrant-
 * dependent, the owner's "head turned around" screenshot). The rotation is
 * therefore composed as qMul(residual, qYaw): the known body turn first (the
 * exact rotateYaw quaternion), then the shortest-arc residual from the TURNED
 * rest direction to the clamped solve — the residual only ever expresses the
 * in-cone look-at tilt it can see.
 */
export function headTransform(
  h: HeadRigid, pos: readonly RigPoint[], bodyYaw = 0, followRig = 0, jawGape = 0,
  morphed: ReadonlyMap<number, MorphResult> | null = null, squash: Vec3 | null = null,
): {
  origin: Vec3;
  prims: Map<number, { a: Vec3; b: Vec3 }>;
  bones: Map<number, { a: Vec3; b: Vec3 }>;
  /** The clamped rigid rotation — applyRig also stamps it as prim.orient. */
  q: Quat;
  /** The jaw prims' rotation (q with the gape) and which prims/bones take it. */
  jawQ: Quat;
  jawPrims: ReadonlySet<number>;
  jawBones: ReadonlySet<number>;
  /** The squash this frame (centre, pivot-relative, and axes), or null. */
  squash: { c: Vec3; s: Vec3 } | null;
} {
  const { origin, q, gape } = headPose(h, pos, bodyYaw, followRig, jawGape);
  const jaw = h.jaw;
  // Squashed, the jaw opens about the SQUASHED hinge: the squashed head is then exactly a head authored that way, the lip line
  // stays the seam at every gape.
  const sq = squash ? { c: vscale(h.restTip, SQUASH_CENTRE_AT), s: squash } : null;
  const jawRest = jaw && sq ? { ...jaw.rest, hinge: squashPoint(jaw.rest.hinge, sq.c, sq.s) } : jaw?.rest;
  const open = (i: number, set: ReadonlySet<number> | undefined, v: Vec3): Vec3 =>
    gape !== 0 && jawRest && set?.has(i) ? openAboutHinge(jawRest, v, gape) : v;
  const squashed = (v: Vec3): Vec3 => sq ? squashPoint(v, sq.c, sq.s) : v;

  // A morphed prim's rest endpoints move first (morph.ts), then the squash (squash.ts) takes the whole head: then the gape opens
  // them about the hinge and the head turns them, so a morphed lip still drops with the jaw and turns with the head. Unmorphed,
  // unsquashed prims take the exact old arithmetic.
  const prims = new Map<number, { a: Vec3; b: Vec3 }>();
  h.prims.forEach((rest, i) => {
    const m = morphed?.get(i);
    const ra = squashed(m ? add(rest.a, m.da) : rest.a);
    const rb = squashed(m ? add(rest.b, m.db) : rest.b);
    prims.set(i, { a: qRotate(q, open(i, jaw?.prims, ra)), b: qRotate(q, open(i, jaw?.prims, rb)) });
  });
  const bones = new Map<number, { a: Vec3; b: Vec3 }>();
  h.bones.forEach((rest, i) => bones.set(i, {
    a: qRotate(q, open(i, jaw?.bones, squashed(rest.a))), b: qRotate(q, open(i, jaw?.bones, squashed(rest.b))) }));
  return { origin, prims, bones, q, jawQ: jawOrient(q, gape),
    jawPrims: jaw?.prims ?? EMPTY_SET, jawBones: jaw?.bones ?? EMPTY_SET, squash: sq };
}
const EMPTY_SET: ReadonlySet<number> = new Set();

/** The rigid head's pose this frame: the unit's origin, its clamped rotation and the clamped gape (headTransform's first half;
 *  kitFrames poses the kit's jaw bone from the SAME numbers). */
export function headPose(
  h: HeadRigid, pos: readonly RigPoint[], bodyYaw: number, followRig: number, jawGape: number,
): { origin: Vec3; q: Quat; gape: number } {
  const pivot = pos[h.pivot]!.pos;
  const tip = pos[h.tip]!.pos;
  const dir = normalize(sub(tip, pivot));
  // The cone anchor turns with the body: at yaw 0 this is exactly h.restDir.
  const rest = bodyYaw === 0 ? h.restDir : rotateYaw(h.restDir, bodyYaw);
  const clamped = followDir(dir, rest, followRig);
  // qMul(a, b) applies b first: the body turn, then the in-cone residual.
  const q = segmentQuat(h.restDir, clamped, bodyYaw);

  // Translation: the neck pivot plus a bounded share of the drift the rigid
  // rotation does not explain (verlet lag, gait bob, whatever pulled the head
  // point). Bounded, not zero, so the head keeps a little life — and so the
  // loose-neck variant is a slider rather than a code path.
  const drift = sub(tip, add(pivot, qRotate(q, h.restTip)));
  const d = len(drift);
  const origin = d > HEAD_RIGID_TUNING.driftMax
    ? add(pivot, vscale(drift, HEAD_RIGID_TUNING.driftMax / d))
    : pivot;

  // THE GAPE (rig.jawGape, from motion.ts): the `on jaw` prims open about
  // the hinge in the head's REST frame, then turn with the head. No jaw: shut.
  const gape = h.jaw && Number.isFinite(jawGape) ? Math.max(0, Math.min(JAW_MAX_GAPE, jawGape)) : 0;
  return { origin, q, gape };
}

/**
 * The rigid head's CURRENT clamped rotation (the same quaternion applyRig
 * poses the face with), for consumers outside the pose path — the face
 * texture projection un-rotates by it so the painted face rides the skull.
 * Null when the body has no skull (gibbed).
 */
export function headQuatOf(bound: BoundRig, bodyYaw = 0): Quat | null {
  const tilt = bound.rig.tilt;
  if (tilt) { const q = headQuatOf(uprightRig(bound, tilt), bodyYaw); return q && qMul(tilt, q); }
  const h = bound.head;
  if (!h) return null;
  const pivot = bound.rig.points[h.pivot]!.pos;
  const tip = bound.rig.points[h.tip]!.pos;
  // Same composition as headTransform (the painted face must ride the SAME
  // rotation the skull masses were posed with): explicit body yaw first,
  // then the in-cone residual off the TURNED rest direction.
  const rest = bodyYaw === 0 ? h.restDir : rotateYaw(h.restDir, bodyYaw);
  const clamped = followDir(normalize(sub(tip, pivot)), rest, headFollowOf(bound.rig));
  return segmentQuat(h.restDir, clamped, bodyYaw);
}
