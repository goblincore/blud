// src/lab/sdf-zombie/gait/joints.ts
//
// Map authored bone endpoints to gait joints in rig order and rotate offsets by body yaw.

import type { Vec3 } from '../types';
import type { BuildResult } from '../build-body';

/** One name per rig point. The first 17 are the PRIMARY joints (the zombie's
 *  authored bones). The rest are SECONDARY: extra rig points that richer
 *  skeletons have (a two- or three-bone spine, clavicles that start off the
 *  spine, hand and foot bones with free tips). A secondary joint carries a
 *  derived offset (rigid with its parent) — nothing in the gait is authored
 *  against it, so a body without one loses nothing. */
export type GaitJointName =
  | 'pelvis' | 'hips' | 'chest' | 'neck' | 'head'
  | 'shoulderL' | 'shoulderR' | 'elbowL' | 'elbowR' | 'handL' | 'handR'
  | 'hipL' | 'hipR' | 'kneeL' | 'kneeR' | 'footL' | 'footR'
  | 'spineA' | 'spineB' | 'clavicleL' | 'clavicleR'
  | 'handTipL' | 'handTipR' | 'toeL' | 'toeR'
  // The far end of a `toes` bone off the foot's tail: toes that lie flat while a long digitigrade foot leans over them (imp).
  | 'toeTipL' | 'toeTipR'
  // A CLOTH PENDULUM: the free end of a `hem` bone hanging off the pelvis.
  // No gait offset ever names it, so its target just rides the body's
  // translation and yaw while the Verlet rig swings it on its constraint —
  // which is exactly the lag a robe's skirt should have (cultist, 2026-09-23).
  | 'hem'
  // A PENDULUM CHAIN: further segments hung off the hem (bones `hem2` parent=hem, `hem3` parent=hem2; the
  // gutcrawler's rear, 2026-10-23). Each free end lags the one before, so a body wave (GaitProfile.undulate) runs
  // down it instead of swinging one rigid stick. Optional like `hem`. NOT `tail2`/`tail3`: the cyclops, dragon and
  // gargoyle have tail1..tail4 chains that are anatomy, not pendulums, and must not be caught by these names.
  | 'hem2' | 'hem3'
  // THE JAW: the tail of a `jaw` bone (bride, 2026-09-24). Kinematic, never a
  // Verlet point: motion.ts pins it to the head frame turned by the gape
  // about the hinge (jaw.ts); rig-bind.ts poses the `on jaw` prims from the
  // explicit gape scalar (rig.jawGape), not from this point. Optional like
  // `hem`: a body without the bone never names it.
  | 'jaw';

/** Every joint, primary first — the ORDER is the naming priority when two
 *  bone ends share a position (jointNamesForBody). */
export const GAIT_JOINTS: readonly GaitJointName[] = [
  'pelvis', 'hips', 'chest', 'neck', 'head',
  'shoulderL', 'shoulderR', 'elbowL', 'elbowR', 'handL', 'handR',
  'hipL', 'hipR', 'kneeL', 'kneeR', 'footL', 'footR',
  'spineA', 'spineB', 'clavicleL', 'clavicleR', 'handTipL', 'handTipR', 'toeL', 'toeR', 'toeTipL', 'toeTipR',
  'hem', 'hem2', 'hem3', 'jaw',
];

// Bone-name → joint-name table. Mirrored bones (suffix `.l`/`.r`) map to the
// sided names. The zombie's names (spine, upperArm, foreArm) and the newer
// `.blob` names (spine1/chest/spine2, upperarm/forearm/hand, foot) both
// resolve. A bone end absent here is a wiring error (makeMotionJoints nulls).
const JOINT_AT: Record<string, { head: string; tail: string }> = {
  pelvis:   { head: 'pelvis',   tail: 'hips' },
  spine:    { head: 'hips',     tail: 'chest' },
  spine1:   { head: 'hips',     tail: 'spineA' },
  chest:    { head: 'spineA',   tail: 'spineB' },
  spine2:   { head: 'spineB',   tail: 'chest' },
  neck:     { head: 'chest',    tail: 'neck' },
  skull:    { head: 'neck',     tail: 'head' },
  clavicle: { head: 'clavicle', tail: 'shoulder' },
  upperArm: { head: 'shoulder', tail: 'elbow' },
  upperarm: { head: 'shoulder', tail: 'elbow' },
  foreArm:  { head: 'elbow',    tail: 'hand' },
  forearm:  { head: 'elbow',    tail: 'hand' },
  hand:     { head: 'hand',     tail: 'handTip' },
  thigh:    { head: 'hip',      tail: 'knee' },
  shin:     { head: 'knee',     tail: 'foot' },
  foot:     { head: 'foot',     tail: 'toe' },
  toes:     { head: 'toe',      tail: 'toeTip' },
  // Cloth pendulum off the pelvis (see GaitJointName 'hem').
  hem:      { head: 'hips',     tail: 'hem' },
  // A tail chained off the hem (see GaitJointName 'hem2').
  hem2:    { head: 'hem',      tail: 'hem2' },
  hem3:    { head: 'hem2',    tail: 'hem3' },
  // The jaw carrier hangs off the skull's pivot (the neck joint) to the chin
  // (see GaitJointName 'jaw').
  jaw:      { head: 'neck',     tail: 'jaw' },
};

/** The joint names that carry a per-side suffix (centerline joints never do). */
const SIDED: ReadonlySet<string> = new Set([
  'clavicle', 'shoulder', 'elbow', 'hand', 'handTip', 'hip', 'knee', 'foot', 'toe', 'toeTip',
]);

/** Joint name for a resolved bone's head/tail, or null for unknown bones.
 *  e.g. jointForBoneEnd('thigh.l', 'tail') === 'kneeL'. */
export function jointForBoneEnd(bone: string, end: 'head' | 'tail'): GaitJointName | null {
  const dot = bone.lastIndexOf('.');
  const base = dot >= 0 ? bone.slice(0, dot) : bone;
  const side = dot >= 0 ? bone.slice(dot + 1) : '';
  const at = JOINT_AT[base]?.[end];
  if (!at) return null;
  if (side && SIDED.has(at)) return (at + side.toUpperCase()) as GaitJointName;
  return at as GaitJointName;
}

/** Same tolerance bindRig dedups rig points with. */
const KEY_EPS = 1e-4;

/** Joint names in rig-point order for a built body — the exact zip key for
 *  the wiring: `pose.offsets[names[i]]` applies to `rig.points[i]`'s target.
 *
 *  Dedup is by POSITION, exactly as bindRig does it: a bone's tail and its
 *  child's head are one rig point and get ONE name. When several bone ends
 *  share a position (the zombie's spine.tail, neck.head, clavicle.l.head and
 *  clavicle.r.head are all `chest`), the name earliest in GAIT_JOINTS wins —
 *  so `chest` beats `spineB` on the goblin, whose chest bone runs straight
 *  into the neck. A name is never used twice; a candidate already taken
 *  falls through to the next, and a point left nameless shows up as a
 *  count mismatch in makeMotionJoints (null), never as a scrambled pose. */
export function jointNamesForBody(body: BuildResult): GaitJointName[] {
  const positions: Vec3[] = [];
  const candidates: GaitJointName[][] = [];
  const indexOf = (p: Vec3): number => {
    for (let i = 0; i < positions.length; i++) {
      const q = positions[i]!;
      if (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < KEY_EPS) return i;
    }
    positions.push(p);
    candidates.push([]);
    return positions.length - 1;
  };
  for (const [boneName, bone] of body.bones.entries()) {
    for (const end of ['head', 'tail'] as const) {
      const i = indexOf(bone[end]);
      const name = jointForBoneEnd(boneName, end);
      if (name && !candidates[i]!.includes(name)) candidates[i]!.push(name);
    }
  }
  const rank = (n: GaitJointName) => GAIT_JOINTS.indexOf(n);
  const used = new Set<GaitJointName>();
  const names: GaitJointName[] = [];
  for (const cands of candidates) {
    const pick = cands.slice().sort((a, b) => rank(a) - rank(b)).find(n => !used.has(n));
    if (!pick) continue;
    used.add(pick);
    names.push(pick);
  }
  return names;
}

/** Rotates a body-local offset into world space for a given heading (yaw).
 *  heading 0 = facing +z, matching the body authoring (body.ts) and
 *  wander.ts's headingDir. */
export function rotateYaw(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return [v[0] * c + v[2] * sin, v[1], -v[0] * sin + v[2] * c];
}
