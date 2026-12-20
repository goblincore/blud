// src/lab/sdf-zombie/collapse/ropes.ts
//
// Anchor limb chains and constrain maximum reach without straightening bent joints.
//
// JOINT-LIMIT NOTE (from a prior attempt's analysis): `RigConstraint` is an
// EQUALITY constraint — a hip↔foot constraint at full leg length forbids the
// knee from bending at all, so the crumple could never fold. Joint limits
// need a ONE-SIDED max-distance ("rope") constraint: correct only when
// dist > max, never pull apart (a bent limb is free; an over-straightened
// one is pulled back). stepRig doesn't support that, so the limits are our
// own typed list (RopeLimit {a, b, max}[]) built by collapseRopes from the
// rig's joint names + rest pose, and relaxed by relaxRopeConstraints.
//
// WHY ROPES AT ALL: bindRig constrains each bone (hip→knee, knee→foot, …)
// but the LEG CHAINS ARE NOT ANCHORED TO THE TORSO — hipL's only constraint
// is hipL↔kneeL, so while standing the legs hang on rest-pull alone. The
// moment collapse releases rest-pull, the legs fall off the body. The rope
// set therefore anchors hipL/hipR to the pelvis (hip↔hips) first, then adds
// the knee/elbow bend keepers (slack < 1 — a corpse keeps a slack bend
// instead of rigid plank limbs) and splay keepers (the body folds but does
// not starfish). The wiring also notes: bindRig pins the LOWEST point
// (footL) — release the pin when the fall starts, or the corpse crumples
// around the pinned foot.

import type { Vec3 } from '../types';
import type { GaitJointName } from '../gait';
import type { RigPoint } from '../rig';
import { len, sub } from '../vec';
import { COLLAPSE_TUNING } from './tuning';

/** A one-sided max-distance joint limit (a rope), in rig-point indices. */
export interface RopeLimit {
  a: number;
  b: number;
  /** Max allowed distance (m). Only dist > max is corrected; never pulled apart. */
  max: number;
}

// The rope set as joint-name pairs with their max-distance factors. Max is
// computed from the REST pose at build time: rest dist × factor.
const ROPE_SPEC: ReadonlyArray<{ a: GaitJointName; b: GaitJointName; factor: number }> = [
  // Anchors — the free-floating leg chains stay attached to the pelvis.
  // bindRig constrains each thigh only to its shin; hipL↔hips is NOT a rig
  // constraint, and collapse releases the rest-pull that held the legs on.
  { a: 'hipL', b: 'hips', factor: COLLAPSE_TUNING.anchorSlack },
  { a: 'hipR', b: 'hips', factor: COLLAPSE_TUNING.anchorSlack },
  // Clavicle anchors — a clavicle that starts OFF the spine (side= offset,
  // the goblin and soldier) has no rig constraint to the chest; the rest
  // pull held it there while standing, and collapse releases the rest pull.
  // collapseRopes skips names a body lacks, so the zombie is untouched.
  { a: 'clavicleL', b: 'chest', factor: COLLAPSE_TUNING.anchorSlack },
  { a: 'clavicleR', b: 'chest', factor: COLLAPSE_TUNING.anchorSlack },
  // Knee keepers — legs may fold freely but never fully straighten: a
  // corpse keeps a slack bend instead of rigid plank limbs.
  { a: 'hipL', b: 'footL', factor: COLLAPSE_TUNING.legSlack },
  { a: 'hipR', b: 'footR', factor: COLLAPSE_TUNING.legSlack },
  // Elbow keepers — same for the arms.
  { a: 'shoulderL', b: 'handL', factor: COLLAPSE_TUNING.armSlack },
  { a: 'shoulderR', b: 'handR', factor: COLLAPSE_TUNING.armSlack },
  // Splay keepers — the body folds but does not starfish.
  { a: 'hipL', b: 'hipR', factor: COLLAPSE_TUNING.splay },
  { a: 'shoulderL', b: 'shoulderR', factor: COLLAPSE_TUNING.splay },
];

/**
 * Builds the body's rope set from its joint names (gait's jointNamesForBody
 * output) and the rig's rest pose. Called once at bind time; the result is
 * constant for the body and passed into stepCollapse's signal each frame.
 * Ropes whose joints are absent from this body are skipped.
 */
export function collapseRopes(names: readonly GaitJointName[], restPose: readonly Vec3[]): RopeLimit[] {
  const out: RopeLimit[] = [];
  for (const spec of ROPE_SPEC) {
    const a = names.indexOf(spec.a);
    const b = names.indexOf(spec.b);
    const pa = a >= 0 ? restPose[a] : undefined;
    const pb = b >= 0 ? restPose[b] : undefined;
    if (!pa || !pb) continue;
    out.push({ a, b, max: len(sub(pa, pb)) * spec.factor });
  }
  return out;
}

/**
 * One pass of one-sided max-distance relaxation over the rig points: for
 * each rope, when dist(a, b) > max the endpoints are pulled together to
 * max the endpoints are pulled together, splitting the correction
 * half/half between FREE endpoints — the exact split stepRig's constraint
 * pass uses, pins included (a rope against a pinned end half-corrects per
 * pass, just like stepRig's equality constraints). Never pushes apart; a
 * bent limb (dist ≤ max) is untouched. The input is not mutated. Single
 * pass by design — task 4 runs it once AFTER stepRig each frame; repeated
 * passes would fight stepRig's equality constraints.
 */
export function relaxRopeConstraints(
  points: readonly RigPoint[],
  limits: readonly RopeLimit[],
): RigPoint[] {
  const out: RigPoint[] = points.map(p => ({
    pos: [p.pos[0], p.pos[1], p.pos[2]] as Vec3,
    prev: [p.prev[0], p.prev[1], p.prev[2]] as Vec3,
    pinned: p.pinned,
  }));

  for (const lim of limits) {
    const pa = out[lim.a];
    const pb = out[lim.b];
    if (!pa || !pb || lim.max <= 0) continue;
    const dx = pb.pos[0] - pa.pos[0];
    const dy = pb.pos[1] - pa.pos[1];
    const dz = pb.pos[2] - pa.pos[2];
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist <= lim.max || dist === 0) continue;
    const corr = ((dist - lim.max) / dist) * 0.5;
    if (!pa.pinned) pa.pos = [pa.pos[0] + dx * corr, pa.pos[1] + dy * corr, pa.pos[2] + dz * corr] as Vec3;
    if (!pb.pinned) pb.pos = [pb.pos[0] - dx * corr, pb.pos[1] - dy * corr, pb.pos[2] - dz * corr] as Vec3;
  }
  return out;
}
