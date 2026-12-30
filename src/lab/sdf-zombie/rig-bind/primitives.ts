// src/lab/sdf-zombie/rig-bind/primitives.ts
//
// Assign rigid, rolling and noise frames to flesh and limb primitives.

import type { BuildResult } from '../build-body';
import type { Primitive, Vec3 } from '../types';
import { len, normalize, sub } from '../vec';
import type { JointIndex, PrimBind } from './contract';
import { armBoneName, ARM_BONE_RE } from './joints';
import type { BindEnd } from './endpoints';

export type BindPrim = (p: Primitive) => PrimBind;

export function primitiveBinder(body: BuildResult, positions: Vec3[], indexOf: JointIndex, bindEnd: BindEnd): BindPrim {
  /** The rig points of the width line a trunk prim rolls with, [L, R]: the shoulders (upper arms' heads) for the
   *  spine and chest bones, the hips (thighs' heads) for the pelvis bone. Null when the body has no such pair. */
  const trunkWidthLine = (b: BuildResult, pelvis: boolean): [number, number] | null => {
    const names = pelvis ? [b.bones.get('thigh.l'), b.bones.get('thigh.r')]
      : [armBoneName(b, 'upper', 'l'), armBoneName(b, 'upper', 'r')].map(n => n ? b.bones.get(n) : undefined);
    if (!names[0] || !names[1]) return null;
    const l = indexOf(names[0].head), r = indexOf(names[1].head);
    return l === r ? null : [l, r];
  };
  return (p: Primitive): PrimBind => {
    // `rigid`: both ends ride the DECLARED bone as one piece — offsets from
    // its head joint, turned by its segment rotation (the same frame an arm
    // endpoint uses). A zero-length bone has no rotation to give, so it falls
    // through to the per-endpoint bind.
    // `stub`: a limb prim the saw cut short (plane-sever.ts) binds the same way. Its cut end sits mid-bone, nearest
    // no joint it belongs to, and outside the arms an endpoint's offset turns with the body yaw alone: a shin cut at
    // its middle left its cut end hanging under the knee while the bone swung (8.8 cm off a 0.2 m swing).
    const own = (p.rigid || p.stub) && p.bone ? body.bones.get(p.bone) : undefined;
    if (own) {
      const h = indexOf(own.head), t = indexOf(own.tail);
      if (h !== t) {
        const origin = positions[h]!;
        return { a: { point: h, offset: sub(p.a, origin) }, b: { point: h, offset: sub(p.b, origin) },
          armFrame: { head: h, tail: t, restDir: normalize(sub(own.tail, own.head)) } };
      }
    }
    const binding: PrimBind = { a: bindEnd(p.a, p.bone), b: bindEnd(p.b, p.bone) };
    const bone = p.bone && ARM_BONE_RE.test(p.bone) ? body.bones.get(p.bone) : undefined;
    if (bone) binding.armFrame = { head: indexOf(bone.head), tail: indexOf(bone.tail),
      restDir: normalize(sub(bone.tail, bone.head)) };
    const lies = !bone && p.bone && ((p.limb === 'torso' && !/\.[lr]$/.test(p.bone)) || /^(hand|foot|toes)/i.test(p.bone));
    const own2 = lies ? body.bones.get(p.bone!) : undefined;
    if (own2 && indexOf(own2.head) !== indexOf(own2.tail)) {
      binding.lieFrame = { head: indexOf(own2.head), tail: indexOf(own2.tail), restDir: normalize(sub(own2.tail, own2.head)) };
      // THE TRUNK ROLLS WITH ITS SHOULDERS (owner playtest 2026-11-05: in a blown-away death "the shoulder arm often
      // separate[s] from the body"). The lying trunk turned by the bone's shortest swing, which knows where the spine
      // points but not its roll about it: a corpse rolled onto its side or twisted mid-tumble kept its wide chest
      // flesh rolled the old way while the shoulder points the arms hang from went with the body. Probe, 48 deaths:
      // the shoulder point stood 8-13 cm outside the torso flesh at some moment in every one (1.6 cm standing), up to
      // 9.5 cm at rest. A trunk prim now turns with its whole frame: its bone and the width line it rides (the
      // shoulders, or the hips for the pelvis bone).
      const lat = p.limb === 'torso' ? trunkWidthLine(body, own2 === body.bones.get('pelvis')) : null;
      if (lat) {
        const restLat = sub(positions[lat[0]]!, positions[lat[1]]!);
        if (len(restLat) > 1e-6) binding.lieFrame = { ...binding.lieFrame, lat: [lat[1], lat[0]], restLat: normalize(restLat) };
      }
    }
    const own3 = !bone && p.bone && len(sub(p.a, p.b)) === 0 ? body.bones.get(p.bone) : undefined;
    if (own3 && indexOf(own3.head) !== indexOf(own3.tail)) binding.noiseFrame = { head: indexOf(own3.head),
      tail: indexOf(own3.tail), restDir: normalize(sub(own3.tail, own3.head)) };
    return binding;
  };
}
