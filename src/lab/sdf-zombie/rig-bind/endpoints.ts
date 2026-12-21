// src/lab/sdf-zombie/rig-bind/endpoints.ts
//
// Resolve a primitive endpoint to the nearest eligible joint using bone adjacency.

import type { BuildResult } from '../build-body';
import type { Vec3 } from '../types';
import { jointForBoneEnd } from '../gait';
import { len, sub } from '../vec';
import type { JointIndex, EndpointBind } from './contract';
import { PENDULUM_CHAIN } from './joints';

/** Gait joints a limb SWINGS — bindable only by prims on that limb's own
 *  bones (see endpointBinder). */
const DISTAL_JOINT_RE = /^(elbow|hand|handTip|knee|foot|toe)[LR]$/;

export type BindEnd = (p: Vec3, bone?: string) => EndpointBind;

export function endpointBinder(body: BuildResult, positions: Vec3[], indexOf: JointIndex): BindEnd {
  // DISTAL JOINTS belong to their own limb (fixed 2026-09-24). An endpoint
  // used to bind to the nearest rig point of the WHOLE body, so a prim that
  // ends near another limb's elbow, wrist, hand or knee followed THAT joint:
  // the bride's 10 cm inner-thigh drip ended 19 cm from the hanging hand tip
  // and nearer to it than to the hip or knee, so the drip's low end rode the
  // hand. At rest nothing shows; the moment the arm swings, the prim is a
  // 45 cm, 2.4 mm-thick capsule from thigh to hand, and the march draws it —
  // dark-red lines in the air either side of her, while the rest-body CPU
  // field (and blob:render-check) sees nothing. A 6 cm drip ended nearer
  // the hip, which is why shortening it "fixed" it. The audit of the cast
  // (rig-bind.test.ts) found the same bind on minotaur's thigh (-> hand),
  // schoolgirl and schoolgirl-alt torso (-> wrist / hand), female's belly
  // (-> knee) and cyclops' head and torso (-> elbow).
  //
  // The rule: a prim may bind to a DISTAL gait joint (elbow, hand, handTip,
  // knee, foot, toe — the ones the gait swings — and anything past them)
  // only when that joint is an end of the prim's own bone or of a bone
  // sharing a joint with it. Roots (shoulder, clavicle, hip) stay open to
  // everyone: torso flesh riding the shoulder sway is intended, and the
  // shipped cast depends on it. A prim with no bone keeps the old
  // whole-body nearest.
  const distal = new Set<number>();
  const boneEnds = new Map<string, [number, number]>();
  for (const [name, bone] of body.bones) {
    const h = indexOf(bone.head), t = indexOf(bone.tail);
    boneEnds.set(name, [h, t]);
    for (const [end, j] of [['head', h], ['tail', t]] as const) {
      const n = jointForBoneEnd(name, end);
      if (n && DISTAL_JOINT_RE.test(n)) distal.add(j);
    }
  }
  // Everything BEYOND a distal joint is distal too — fingers, claws, a spur
  // off the heel. The gait names none of them (cyclops' c_in/c_mid/c_out
  // claws), and without this the fix above only moved cyclops' fang tips
  // from his elbow to his claw tip.
  for (let grew = true; grew;) {
    grew = false;
    for (const [h, t] of boneEnds.values())
      if (distal.has(h) && !distal.has(t)) { distal.add(t); grew = true; }
  }
  // The HEM PENDULUM's free end swings like a distal joint, and further: it
  // is cloth, so only the garments on the hem bone (and bones sharing its
  // hip joint) may ride it. The bride's stocking tops (thigh prims at
  // y 0.78) ended nearer the hem tail (y 0.64, on the centreline) than the
  // hip or knee, and in a walk rose off the leg as tubes to the swinging
  // hem (2026-09-24).
  const hemPendulum = body.bones.get('hem');
  if (hemPendulum) distal.add(indexOf(hemPendulum.tail));
  for (const t of PENDULUM_CHAIN) { const b = body.bones.get(t); if (b) distal.add(indexOf(b.tail)); }
  // The JAW point is stricter still: ONLY prims declared `on jaw` may bind
  // to it. The upper lip ends 7 cm from it and 10 cm from the skull pivot,
  // so a nearest-point bind would hang the upper lip (and the nose, and the
  // throat stigmata) on the jaw; and the jaw shares the skull's pivot, so the
  // bone-ring rule above would still let every skull prim reach it.
  const jawBone = body.bones.get('jaw');
  const jawTip = jawBone ? indexOf(jawBone.tail) : -1;
  const ringCache = new Map<string, Set<number>>();
  const boneRing = (bone: string): Set<number> | null => {
    const own = boneEnds.get(bone);
    if (!own) return null;
    let ring = ringCache.get(bone);
    if (!ring) {
      ring = new Set(own);
      for (const [h, t] of boneEnds.values())
        if (own.includes(h) || own.includes(t)) { ring.add(h); ring.add(t); }
      ringCache.set(bone, ring);
    }
    return ring;
  };
  return (p: Vec3, bone?: string): EndpointBind => {
    const ring = bone ? boneRing(bone) : null;
    let best = 0;
    let bestD = Infinity;
    positions.forEach((q, i) => {
      if (ring && distal.has(i) && !ring.has(i)) return;
      if (i === jawTip && bone !== 'jaw') return;
      const d = len(sub(p, q)); if (d < bestD) { bestD = d; best = i; }
    });
    return { point: best, offset: sub(p, positions[best]!) };
  };
}
