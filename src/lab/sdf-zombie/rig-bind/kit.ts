// src/lab/sdf-zombie/rig-bind/kit.ts
//
// Pose skinned kit frames using the same jaw transform as the rigid head.

import type { BuildResult } from '../build-body';
import type { Vec3 } from '../types';
import { boneFrames, type BoneFrame3 } from '../rig-frames';
import { jawOrient, openAboutHinge } from '../jaw';
import { SQUASH_CENTRE_AT, squashAxes, squashMove, squashPoint } from '../squash';
import { add, qRotate, scale as vscale, sub } from '../vec';
import type { BoundRig } from './contract';
import { headFollowOf, headPose } from './head-pose';
import { poseRotations } from './rotations';
import { tiltFrames, uprightRig } from './tilt';

/**
 * The per-bone frames a skinned KIT is posed with (character-view.ts -> kit-overlay.ts `pose`): rig-frames.ts `boneFrames`, except
 * the `jaw` bone of a body whose rigid head has a jaw, which takes the `on jaw` prims' own transform (goblin expressions Task 14,
 * the cinematic goblin's mesh lower teeth).
 *
 * WHY. A frame is a bone's head point plus the shortest arc that turns its rest direction onto its posed one, ABOUT THAT HEAD. The
 * jaw prims instead open about the per-body HINGE by the gape scalar and then turn with the head (headTransform), and the jaw bone's
 * head is the skull pivot, 1.4 cm below and 2.1 cm in front of the goblin's hinge: kit vertices on the jaw drifted 1.3-3.9 mm off
 * the lip in the motion path at gapes 0.1-0.5, and in the lab's statue path (where only applyRig sees the gape) they did not open
 * at all. Here the jaw frame is `pos = origin + qHead * openAboutHinge(jawHead - pivot)`, `quat = qHead * qGape` (jawOrient), so
 * `pos + quat * (v - jawHead)` IS the jaw prims' transform of every rest point v (a rigid motion is fixed by one point and its
 * rotation). Pass the bound applyRig is given (the gape on `rig.jawGape`).
 *
 * With rigidSkull, the helmet also rides headPose. All other bones keep their boneFrames transforms.
 *
 * THE SQUASH (Task 18, squash.ts): the kit's rigid parts do not scale with the head; they RIDE it. With a squash weight the `skull`
 * and `jaw` frames move by the squash's move at the mouth (the centroid of the `on jaw` prims' rest midpoints, where the teeth
 * are), and the jaw opens about the squashed hinge as the prims do, so the teeth stay in the squashed mouth (a tooth 3-4 cm off
 * the middle is then off by the squash's spread there, 2-4 mm sideways: they do not widen).
 */
export function kitFrames(body: BuildResult, bound: BoundRig, bodyYaw: number, rigidSkull = false): Map<string, BoneFrame3> {
  const tilt = bound.rig.tilt;
  if (tilt) return tiltFrames(kitFrames(body, uprightRig(bound, tilt), bodyYaw, rigidSkull), tilt);
  const frames = boneFrames(body, bound, bodyYaw);
  // A living body on all fours (rig.trunkFollows): its trunk flesh rolls with the shoulders and hips (applyRig), and the
  // kit on the chest and pelvis must take that same turn, or it slides off the hide as he twists (12 cm on the imp).
  if (bound.rig.trunkFollows) {
    const { trunkRotation } = poseRotations(bound.rig.points, bodyYaw, 1);
    const done = new Set<string>();
    body.prims.forEach((p, i) => {
      const lie = bound.binding[i]?.lieFrame, was = p.bone ? frames.get(p.bone) : undefined;
      if (!lie?.lat || !was || done.has(p.bone!)) return;
      done.add(p.bone!);
      frames.set(p.bone!, { pos: was.pos, quat: trunkRotation(lie) });
    });
  }
  const h = bound.head, jawBone = body.bones.get('jaw'), skull = body.bones.get('skull');
  if (!h || !skull) return frames;
  const poseJaw = h.jaw && jawBone && frames.has('jaw');
  if (!rigidSkull && !poseJaw) return frames;
  const { origin, q, gape } = headPose(h, bound.rig.points, bodyYaw, headFollowOf(bound.rig), bound.rig.jawGape ?? 0);
  // Exposed faces use the clamped head pose. A helmet on the raw tip can
  // swing down over the eyes when the heavy carry pulls the neck forward.
  if (rigidSkull) frames.set('skull', { pos: origin, quat: q });
  if (!poseJaw || !h.jaw || !jawBone) return frames;
  const s = squashAxes(bound.rig.morphs?.squash);
  let hinge = h.jaw.rest;
  let shift: Vec3 = [0, 0, 0];
  if (s) {
    const c = vscale(h.restTip, SQUASH_CENTRE_AT);
    hinge = { ...hinge, hinge: squashPoint(hinge.hinge, c, s) };
    let mx = 0, my = 0, mz = 0, n = 0;
    for (const i of h.jaw.prims) {
      const r = h.prims.get(i);
      if (!r) continue;
      mx += (r.a[0] + r.b[0]) / 2; my += (r.a[1] + r.b[1]) / 2; mz += (r.a[2] + r.b[2]) / 2; n++;
    }
    if (n > 0) shift = squashMove([mx / n, my / n, mz / n], c, s);
    const sk = frames.get('skull');
    if (sk) frames.set('skull', { pos: add(sk.pos, qRotate(sk.quat, shift)), quat: sk.quat });
  }
  const at = openAboutHinge(hinge, s ? add(sub(jawBone.head, skull.head), shift) : sub(jawBone.head, skull.head), gape);
  frames.set('jaw', { pos: add(origin, qRotate(q, at)), quat: jawOrient(q, gape) });
  return frames;
}
