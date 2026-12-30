// src/lab/sdf-zombie/motion/aim.ts
//
// Follow hands and feet with their tips, then aim the head and open the jaw.

import type { MotionInput } from './contract';
import type { Reaction } from './reaction';
import type { Movement } from './locomotion';
import type { Stride } from './stride';
import type { Pose } from './standing';
import type { Arms } from './carry';
import { type GaitJointName, rotateYaw } from '../gait';
import type { Vec3 } from '../types';
import { add, sub, normalize, scale, len, qFromAxisAngle, qRotate } from '../vec';
import { MOTION_TUNING } from './tuning';
import { isSoldierFamily } from '../motion-profile';
import { headingDir } from '../wander';
import { stepAim, IK_TUNING, clampDir } from '../ik';
import { isSwordVariant, jawGapeAt } from '../sword-swing';
import { isHoundVariant, houndGapeAt } from '../hound-attack';
import { KNEEL, kneelingFoot } from './agile';
import { jawTargetAt } from '../jaw';

export function poseAim(
  input: MotionInput,
  reaction: Reaction,
  movement: Movement,
  stride: Stride,
  pose: Pose,
  arms: Arms,
) {
  const { idx, state, sig, joints, cfg, dt, profile, havePoints, points } = input;
  const { collapsed } = reaction;
  const { bodyYaw, wander } = movement;
  const { attack } = stride;
  const { targets, before, shift } = pose;
  const { fistTipR } = arms;

  // --- secondary points follow their parents --------------------------------
  // Hand tips and toes are rigid with the hand/foot: whatever the arm and
  // plant overrides did to the parent, the child moves by the same delta.
  const follow = (child: GaitJointName, parent: GaitJointName, was: Vec3 | null) => {
    const ic = idx[child], ip = idx[parent];
    if (ic === undefined || ip === undefined || !was) return;
    targets[ic] = add(targets[ic]!, sub(targets[ip]!, was));
  };
  follow('handTipL', 'handL', before.handL);
  follow('handTipR', 'handR', before.handR);
  if (fistTipR && idx.handTipR !== undefined && idx.handR !== undefined)
    targets[idx.handTipR] = add(targets[idx.handR]!, fistTipR);
  follow('toeL', 'footL', before.footL);
  follow('toeR', 'footR', before.footR);
  follow('toeTipL', 'footL', before.footL);
  follow('toeTipR', 'footR', before.footR);
  if (movement.agile && movement.footwork && idx.toeR !== undefined) {
    const foot = targets[idx.footR!]!, up = kneelingFoot(movement.agile, movement.footwork.feet[1], targets[idx.pelvis!]!, bodyYaw);
    if (up > 0) targets[idx.toeR] = add(foot, qRotate(qFromAxisAngle(rotateYaw([1, 0, 0], bodyYaw), KNEEL.toe * up), sub(targets[idx.toeR]!, foot)));
  }

  // --- IK override 2: head aim (tracks the wander target / heading) --------
  // stepAim lays its chain out STRAIGHT along the solved direction, which
  // would also erase the authored hunch — so the aim is applied as a DELTA:
  // solved chain minus the same chain laid out along the authored (rest)
  // direction. Looking dead ahead reproduces the authored pose exactly.
  //
  // NECK PIVOT (motion-polish): the head rotates about the NECK joint, not
  // the chest. The old chest-rooted chain swung the head rest-target on a
  // chest→head lever (~0.32 m) — alone worth a quarter-metre of drift inside
  // the clamp cone — and the verlet skull constraint (length only, never
  // direction) then let the skull orbit the neck point to chase it: the
  // "loose neck". Rooting the aim at the neck bounds the target to a
  // rotation of the neck→head lever, and applyRig's rigid pass clamps the
  // POSED head to the same IK_TUNING cone regardless.
  let aim = state.aim;
  if (!collapsed && sig.headAlive && profile.headAim !== 'gait') {
    // The rest gaze direction turns WITH the body — during a damped turn the
    // clamp cone must be anchored to the applied yaw, not the authored +z.
    const restDir = rotateYaw(
      normalize(sub(joints.base[idx.head!]!, joints.base[idx.neck!]!)), bodyYaw);
    // The gaze target: the look-ahead point along the heading (the head
    // looks where the body walks and leads into turns) blended against the
    // fixed wander target by the gazeFollow gain — 0 keeps the old
    // pinned-gaze behaviour as a pure tuning.
    const gazeFollow = cfg.gazeFollow ?? MOTION_TUNING.gazeFollow;
    const ahead = add(wander.pos, scale(headingDir(cfg.faceHeading ?? wander.heading), MOTION_TUNING.gazeAhead));
    const pinned = wander.target ?? ahead;
    const t = add(scale(pinned, 1 - gazeFollow), scale(ahead, gazeFollow));
    const look: Vec3 = [t[0], joints.base[idx.head!]![1] + shift[1] - (movement.agileBody?.poseDrop ?? 0), t[2]];
    // The shotgun soldier's neck-to-skull axis is almost vertical. A
    // horizontal gaze otherwise drives it to the full downward stop and
    // buries the chin in the stock. Ease to a smaller tuck in combat,
    // leaving the physical rig cone and the recoil impulse independent.
    const braced = isSoldierFamily(profile) && profile.gunner?.weapon === 'shotgun' && stride.canHold
      && (cfg.faceHeading !== undefined || arms.carryUsed === profile.carries?.fire);
    const stepped = stepAim(aim, targets[idx.neck!]!, restDir, look, [joints.neck[1]], {
      maxYaw: IK_TUNING.headMaxYaw,
      // The Mauler's head points up in bind space. A full tuck points
      // the projected skull straight down as soon as pursuit starts.
      maxPitch: profile.melee?.kind === 'rake' ? .055 : braced ? .14 : IK_TUNING.headMaxPitch,
      turnRate: IK_TUNING.headTurnRate,
    }, dt);
    aim = stepped.state;
    const restHead = add(targets[idx.neck!]!, scale(restDir, joints.neck[1]));
    targets[idx.head!] = add(targets[idx.head!]!, sub(stepped.points[1]!, restHead));
    if (movement.agileBody) {
      // The look is added to a head that already leans with the trunk: turn the sum, and give it back its own length.
      const neck = targets[idx.neck!]!, nod = qFromAxisAngle(rotateYaw([1, 0, 0], bodyYaw), movement.agileBody.nod);
      targets[idx.head!] = add(neck, scale(normalize(qRotate(nod, sub(targets[idx.head!]!, neck))),
        len(sub(joints.base[idx.head!]!, joints.base[idx.neck!]!))));
    }
  }

  // --- the jaw (bride Task 12, jaw.ts) --------------------------------------
  // The jaw point is KINEMATIC: the head target's frame, opened about the
  // hinge by the sword swing's gape (sword-swing.ts jawGapeAt — wide on the
  // wind-up, snapped shut by the strike's end). Written after the head aim so
  // it rides the look; pinned in frame.ts (posePins). The gape itself travels to
  // rig-bind as the explicit scalar MotionFrame.jawGape (jaw.ts), never read
  // back off this point, which would be a step stale.
  // The frame is the head AS rig-bind POSES IT: the current rig points'
  // pivot->tip, clamped to the same IK_TUNING cone headTransform uses. Not
  // the targets: the aim lays the head target out along the gaze (tilted
  // ~40 degrees on the bride's upright skull), and the Verlet head point
  // chases it; only the clamp says where the drawn head is.
  let jawGape = 0;
  if (joints.jaw && idx.jaw !== undefined && idx.neck !== undefined && idx.head !== undefined) {
    const swingGape = attack && cfg.attack && profile.melee?.kind === 'sword' && isSwordVariant(cfg.attack.variant)
      ? jawGapeAt(cfg.attack.phase, cfg.attack.variant)
      : attack && cfg.attack && isHoundVariant(cfg.attack.variant) ? houndGapeAt(cfg.attack.phase, cfg.attack.variant) : 0;
    // The expression layer's gape (expression.ts) opens the jaw too; whichever is wider wins.
    jawGape = Math.max(swingGape, cfg.jawGape ?? 0);
    const at = (i: number): Vec3 => (havePoints ? points[i]!.pos : targets[i]!);
    const dir = clampDir(normalize(sub(at(idx.head), at(idx.neck))), rotateYaw(joints.jaw.restDir, bodyYaw),
      IK_TUNING.headMaxYaw, IK_TUNING.headMaxPitch);
    targets[idx.jaw] = jawTargetAt(joints.jaw, at(idx.neck), dir, bodyYaw, jawGape);
  }

  return { aim, jawGape };
}

export type Aiming = ReturnType<typeof poseAim>;
