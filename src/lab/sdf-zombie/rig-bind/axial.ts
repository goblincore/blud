// src/lab/sdf-zombie/rig-bind/axial.ts
//
// Attach torso and head bone primitives to axial segments while excluding rigid skull rows from the second transform.

import type { BuildResult } from '../build-body';
import type { Primitive, Vec3 } from '../types';
import { add, len, normalize, scale as vscale, sub } from '../vec';
import type { JointIndex, BoneFrame, BoundRig } from './contract';
import { PENDULUM_CHAIN } from './joints';
import type { BindPrim } from './primitives';

export function bindBonePrims(
  body: BuildResult, positions: Vec3[], indexOf: JointIndex,
  bindPrim: BindPrim, ridesHead: (p: Primitive) => boolean,
): Pick<BoundRig, 'boneBinding' | 'boneFrames'> {
  // Joints of the unmirrored (centreline) bones: pelvis, spine, neck, skull.
  // Mirrored bones expand to `name.l` / `name.r` (mirror.ts), so the suffix is
  // the honest marker. Falls back to every joint when a body has none.
  // The `hem` bone is a CLOTH PENDULUM, not anatomy: it is unmirrored but
  // never axial. Its swinging tail must not anchor a rib, and its segment
  // must not frame one (the bride's pelvis bone sits exactly on it).
  const axialJoints: number[] = [];
  const axialSegs: { head: number; tail: number }[] = [];
  for (const [name, bone] of body.bones) {
    if (/\.[lr]$/.test(name) || name === 'hem' || PENDULUM_CHAIN.includes(name) || name === 'jaw') continue;
    const h = indexOf(bone.head), t = indexOf(bone.tail);
    if (!axialJoints.includes(h)) axialJoints.push(h);
    if (!axialJoints.includes(t)) axialJoints.push(t);
    if (h !== t) axialSegs.push({ head: h, tail: t });
  }
  const nearestSeg = (p: Vec3): { head: number; tail: number } | null => {
    let best: { head: number; tail: number } | null = null;
    let bestD = Infinity;
    for (const s of axialSegs) {
      const a = positions[s.head]!, b = positions[s.tail]!;
      const ab = sub(b, a), ap = sub(p, a);
      const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
      const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2));
      const d = len(sub(p, add(a, vscale(ab, t))));
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  };
  const bindAxial = (p: Vec3): number => {
    const pool = axialJoints.length > 0 ? axialJoints : positions.map((_, i) => i);
    let best = pool[0]!;
    let bestD = Infinity;
    for (const i of pool) { const d = len(sub(p, positions[i]!)); if (d < bestD) { bestD = d; best = i; } }
    return best;
  };

  /** The declared bone's segment for a `rigid` prim, or null (unknown or zero-length: no frame to ride). */
  const rigidOwn = (name: string): { head: number; tail: number } | null => {
    const own = body.bones.get(name);
    if (!own) return null;
    const h = indexOf(own.head), t = indexOf(own.tail);
    return h === t ? null : { head: h, tail: t };
  };

  // BONE prims: torso and head bones bind BOTH ends to the ONE joint nearest
  // the bone's midpoint, so a rib is rigid with its spine segment. Per-end
  // nearest-joint binding put a rib's tip on a hip or shoulder joint (zombie:
  // six torso bones spanned two joints) and the ribcage sheared apart under
  // the gait — invisible while bone was field-shaded inside cavities, obvious
  // once bone tubes drew it (owner, 2026-09-03). Limb bones legitimately span
  // two joints (upper arm: shoulder -> elbow) and keep the per-end bind.
  //
  // And the joint is the nearest AXIAL one — a joint of an unmirrored bone
  // (pelvis, spine, neck, skull), never a hip or shoulder. A real rib hoop
  // has its chord midpoint out at the flank (x ~0.08-0.15), which is nearer
  // the hip or shoulder joint than any spine joint; hips, shoulders and the
  // spine each take their own gait offsets (gait.ts hip drop, shoulder
  // sway/droop), so a rib bound there would shear off the cage exactly as
  // the per-end bind did. A rib belongs to a vertebra (2026-09-03 skeleton
  // re-author, which is what made hoops wide enough to need this).
  // ...UNLESS the bone is `rigid` on a declared bone (teratoma.blob, 2026-10-24): then it rides that bone's frame as
  // one piece, exactly like a `rigid` flesh prim, so a skull authored inside a rigid ball of flesh moves with it.
  // Bound to the nearest axial joint instead, a cyclops orbit round the eye (y 1.45-1.80 on a 1.45 m pelvis) bound
  // its upper half to the spine and neck stubs and swam against the flesh.
  const boneBinding = body.bonePrims.map(p => {
    if (p.limb !== 'torso' && p.limb !== 'head') return bindPrim(p);
    if (p.rigid && p.bone && rigidOwn(p.bone)) return bindPrim(p);
    const mid: Vec3 = [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2, (p.a[2] + p.b[2]) / 2];
    const j = bindAxial(mid);
    return { a: { point: j, offset: sub(p.a, positions[j]!) }, b: { point: j, offset: sub(p.b, positions[j]!) } };
  });

  const frames = new Map<number, BoneFrame>();
  body.bonePrims.forEach((p, i) => {
    if (p.limb !== 'torso' && p.limb !== 'head') return;
    // Skull-owned prims ride the rigid head instead — SAME membership
    // test as the rigid set in head-bind.ts, not a second copy of it. This was a
    // duplicated `a === b` shape check, and leaving it behind when the
    // rigid rule widened would have posed the goblin's nose bone twice.
    if (ridesHead(p)) return;
    const mid: Vec3 = [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2, (p.a[2] + p.b[2]) / 2];
    // A `rigid` bone takes its DECLARED bone's segment (boneBinding's rule above).
    const seg = (p.rigid && p.bone ? rigidOwn(p.bone) : null) ?? nearestSeg(mid);
    if (!seg) return;
    const h = positions[seg.head]!;
    frames.set(i, {
      head: seg.head, tail: seg.tail,
      restDir: normalize(sub(positions[seg.tail]!, h)),
      restA: sub(p.a, h), restB: sub(p.b, h),
    });
  });
  return { boneBinding, boneFrames: frames };
}
