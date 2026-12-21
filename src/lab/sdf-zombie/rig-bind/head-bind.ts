// src/lab/sdf-zombie/rig-bind/head-bind.ts
//
// Collect rigid skull and hinged jaw primitives and identify which bone rows share their transform.

import type { BuildResult } from '../build-body';
import type { Vec3 } from '../types';
import { jawRestOf } from '../jaw';
import { len, normalize, sub } from '../vec';
import type { JointIndex, HeadRigid } from './contract';
import { KEY_EPS } from './joints';
import type { BindEnd } from './endpoints';

export function bindHead(body: BuildResult, positions: Vec3[], indexOf: JointIndex, bindEnd: BindEnd) {
  const jawBone = body.bones.get('jaw');
  const jawTip = jawBone ? indexOf(jawBone.tail) : -1;
  // The rigid head frame: skull-owned prims ride ONE transform derived from
  // the skull rig points, not per-endpoint nearest-joint binds. The neck-flesh
  // capsule (spanning chest→neck) deliberately stays per-endpoint: rigidly
  // rotating it would tear its chest end loose.
  //
  // MEMBERSHIP IS SHAPE-BLIND, and was not (fixed 2026-09-06). The rule used
  // to be head-limb SPHERES (a === b at rest), justified as "exactly the face
  // prims face.ts emits" — true of face.ts, and false of every face authored
  // in a .blob. The goblin's ears, hooked nose and lip blobs carry a `tip=`,
  // so a !== b, so all four fell through to per-endpoint nearest-joint binds;
  // when the skull rotated on the neck the cranium turned and the FACE DID
  // NOT. The owner found it by eye ("the prims on the head/face don't move
  // with the rest of the head", and "he looks fine if you turn movement off"),
  // and ELEVEN of the sixteen shipped characters are affected — the ZOMBIE is
  // one of the few that is not, which is why no gate saw it: he is what every
  // capture in this repo renders.
  //
  // What actually distinguishes a face prim from the neck capsule is not its
  // SHAPE but WHERE ITS ENDS LIVE: both of a face prim's ends sit on the skull
  // segment, while the neck capsule has one end down at the chest. So a prim
  // joins when both endpoints bind to a skull rig point. Spheres stay in
  // unconditionally, exactly as before — that keeps the change ADDITIVE, so a
  // body whose head prims are all spheres (the zombie, and every pixel
  // baseline taken of him) is provably unmoved. See rig-bind.test.ts, which
  // pins the zombie's rigid set to precisely his head spheres.
  const skull = body.bones.get('skull');
  const skullPts = skull ? new Set([indexOf(skull.head), indexOf(skull.tail)]) : null;
  /** Does this prim ride the ONE rigid head transform? Shared by the rigid
   *  set built below and by boneFrames in axial.ts, which must agree with it
   *  exactly — a bone prim posed BOTH rigidly and axially is posed twice. */
  // `on jaw` prims ride the head TOO (then the gape, in headTransform): the
  // jaw is part of the rigid head that also hinges.
  const ridesHead = (p: { limb: string; a: Vec3; b: Vec3; bone?: string }): boolean =>
    skullPts !== null
    && p.limb === 'head'
    && ((jawBone !== undefined && p.bone === 'jaw')
      || len(sub(p.a, p.b)) < KEY_EPS
      || (skullPts.has(bindEnd(p.a, p.bone).point) && skullPts.has(bindEnd(p.b, p.bone).point)));
  let head: HeadRigid | null = null;
  if (skull) {
    const pivot = indexOf(skull.head);
    const tip = indexOf(skull.tail);
    const prims = new Map<number, { a: Vec3; b: Vec3 }>();
    body.prims.forEach((p, i) => {
      if (ridesHead(p))
        prims.set(i, { a: sub(p.a, positions[pivot]!), b: sub(p.b, positions[pivot]!) });
    });
    // Bones follow the SAME membership rule as the face prims above.
    const bones = new Map<number, { a: Vec3; b: Vec3 }>();
    body.bonePrims.forEach((p, i) => {
      if (ridesHead(p))
        bones.set(i, { a: sub(p.a, positions[pivot]!), b: sub(p.b, positions[pivot]!) });
    });
    if (prims.size > 0 || bones.size > 0) {
      const restTip = sub(positions[tip]!, positions[pivot]!);
      head = { pivot, tip, restDir: normalize(restTip), restTip, prims, bones };
      if (jawBone) {
        const jp = new Set<number>(), jb = new Set<number>();
        body.prims.forEach((p, i) => { if (p.bone === 'jaw' && prims.has(i)) jp.add(i); });
        body.bonePrims.forEach((p, i) => { if (p.bone === 'jaw' && bones.has(i)) jb.add(i); });
        head.jaw = { point: jawTip, rest: jawRestOf(skull.head, skull.tail, jawBone.tail, jawBone.jawHinge), prims: jp, bones: jb };
      }
    }
  }
  return { head, ridesHead };
}
