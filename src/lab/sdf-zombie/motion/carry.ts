// src/lab/sdf-zombie/motion/carry.ts
//
// Solve weapon carry, grip, support hand and flailing arm targets.

import type { MotionInput } from './contract';
import type { Reaction } from './reaction';
import type { Movement } from './locomotion';
import type { Stride } from './stride';
import type { Pose } from './standing';
import { rotateYaw, type GaitJointName } from '../gait';
import { add, scale, sub, qRotate, qFromAxisAngle, normalize, len, qMul } from '../vec';
import {
  type GunPose, type CarryName, CARRIES, type CarrySpec, armPivot, gunPoseFromArm, alignElbow, gunPoint,
  GUN_GRIP,
} from '../carry';
import type { Vec3 } from '../types';
import { isSwordVariant, swordCarryAt } from '../sword-swing';
import { smooth01, Z, SOLVE, FLAIL_TOSSUP_RAD } from './tuning';
import { solveChain } from '../ik';

export function poseCarry(input: MotionInput, reaction: Reaction, movement: Movement, stride: Stride, pose: Pose) {
  const { idx, profile, state, cfg, dt, sig, havePoints, points, joints } = input;
  const { soldierStagger, collapsed, staggerDuration, stagger, flail } = reaction;
  const { bodyYaw, rw, blend, agileBody } = movement;
  const { armStyle, canHold, fireHold, attack, gait } = stride;
  const { targets, armPresence } = pose;

  // --- carry-style arms: the right arm authored, the left hand IK'd --------
  if (soldierStagger.hunchWeight > 0) {
    const hunch = rotateYaw([0, -.10, .14], bodyYaw);
    for (const name of ['chest', 'neck', 'head', 'shoulderL', 'shoulderR'] as const) {
      const i = idx[name];
      if (i !== undefined) targets[i] = add(targets[i]!, scale(hunch, soldierStagger.hunchWeight));
    }
  }
  let gun: GunPose | null = null;
  let carryUsed: CarryName | null = null;
  /** prop.fistOnGrip: the right hand tip's offset from the wrist, laid along
   *  the grip line — re-applied after tip follow in aim.ts. */
  let fistTipR: Vec3 | null = null;
  /** A live sword swing, or the two-handed sword carry, pins both arms to
   *  their targets (frame.posePins). */
  let swordArmPins = false;
  const carries = profile.carries;
  const broadSoldierOpen = soldierStagger.active && !soldierStagger.state.fullOpen && soldierStagger.variant === 1
    && soldierStagger.state.level !== 'small';
  let carryPose = state.carryPose;
  let carryTargetPose = state.carryTargetPose;
  let soldierStaggerCarry = state.soldierStaggerCarry;
  let soldierStaggerSupport = state.soldierStaggerSupport;
  let soldierStaggerGunYaw = state.soldierStaggerGunYaw ?? 0;
  let soldierStaggerGunYawBase = state.soldierStaggerGunYawBase ?? 0;
  let soldierFullArmBase = state.soldierFullArmBase;
  if (!soldierStagger.active) {
    soldierStaggerGunYaw = 0;
    soldierStaggerGunYawBase = 0;
  }
  if (armStyle === 'carry' && carries && !collapsed && canHold) {
    const carryName: CarryName = cfg.carryOverride
      // Breaking into a run, he brings the gun in rather than sprint with it shouldered.
      ?? (fireHold > 0 && !(agileBody && movement.footwork && rw >= 0.5) ? carries.fire : (rw >= 0.5 ? carries.run : carries.walk));
    carryUsed = carryName;
    // Firing as he walks, the shoulder hold is a hip hold (soldier-poses.ts).
    const wanted = CARRIES[agileBody && cfg.firePose === 'hip' && carryName === carries.fire ? 'hipFire' : carryName];
    // A SWORD SWING owns the carry (sword-swing.ts): the track pose, UNSMOOTHED
    // — the swing is authored motion, and the exp(-9 dt) chase below would lag
    // a 0.9 s sweep by a third of its arc. Its phase-0 and phase-1 poses are
    // the walk guard exactly, so entering and leaving needs no blend.
    const swordSwing = attack && cfg.attack && profile.melee?.kind === 'sword'
      && isSwordVariant(cfg.attack.variant)
      ? swordCarryAt(cfg.attack.phase, cfg.attack.variant, CARRIES[carries.walk])
      : null;
    // Pinned for the whole two-handed carry, not only the swing (Task 11): in
    // the guard the soft rest pull let the solved arms lag their targets by
    // up to 14 cm whenever she turned or set off (measured in the game), and
    // with the sword seated on the solved fist the left hand then came off
    // Fore_Hand. The one-handed run (swordTrail) keeps its free left arm.
    swordArmPins = swordSwing !== null || (profile.melee?.kind === 'sword' && !wanted.oneHanded);
    const previous = carryTargetPose ?? wanted;
    const amount = 1 - Math.exp(-9 * dt);
    const mix = (a: number, b: number) => a + (b - a) * amount;
    carryTargetPose = swordSwing ?? {
      right: { pitch: mix(previous.right.pitch, wanted.right.pitch), yaw: mix(previous.right.yaw, wanted.right.yaw), fold: mix(previous.right.fold, wanted.right.fold) },
      gunPitch: mix(previous.gunPitch, wanted.gunPitch),
      gunYaw: mix(previous.gunYaw ?? 0, wanted.gunYaw ?? 0),
      leftPole: [mix(previous.leftPole[0], wanted.leftPole[0]), mix(previous.leftPole[1], wanted.leftPole[1]), mix(previous.leftPole[2], wanted.leftPole[2])],
      // A hand is on the prop or it is not — snap to the wanted carry's flag.
      ...(wanted.oneHanded ? { oneHanded: wanted.oneHanded } : {}),
      ...(wanted.rightPole ? { rightPole: wanted.rightPole } : {}),
    };
    if (soldierStagger.state.serial !== (state.soldierStagger?.serial ?? 0)) {
      soldierStaggerCarry = state.carryPose ?? state.carryTargetPose ?? wanted;
      soldierStaggerGunYawBase = soldierStaggerGunYaw;
      soldierFullArmBase = {};
      for (const side of ['L', 'R'] as const) {
        if (sig.missing[`arm${side}`]) continue;
        const shoulder = havePoints ? points[idx[`shoulder${side}`]]!.pos : targets[idx[`shoulder${side}`]]!;
        const elbow = havePoints ? points[idx[`elbow${side}`]]!.pos : targets[idx[`elbow${side}`]]!;
        const hand = havePoints ? points[idx[`hand${side}`]]!.pos : targets[idx[`hand${side}`]]!;
        soldierFullArmBase[side] = { elbow: rotateYaw(sub(elbow, shoulder), -bodyYaw),
          hand: rotateYaw(sub(hand, shoulder), -bodyYaw) };
      }
      if (!sig.missing.armL) {
        const shoulder = havePoints ? points[idx.shoulderL]!.pos : targets[idx.shoulderL]!;
        const hand = havePoints ? points[idx.handL]!.pos : targets[idx.handL]!;
        soldierStaggerSupport = rotateYaw(sub(hand, shoulder), -bodyYaw);
      }
    }
    const carry: CarrySpec = {
      right: { ...carryTargetPose.right },
      gunPitch: carryTargetPose.gunPitch,
      gunYaw: carryTargetPose.gunYaw ?? 0,
      leftPole: [...carryTargetPose.leftPole],
      ...(carryTargetPose.oneHanded ? { oneHanded: carryTargetPose.oneHanded } : {}),
      ...(carryTargetPose.rightPole ? { rightPole: carryTargetPose.rightPole } : {}),
    };
    if (soldierStagger.active && soldierStaggerCarry) {
      const w = soldierStagger.armWeight;
      const duration = staggerDuration(soldierStagger.state);
      const hold = 1 - smooth01((soldierStagger.state.age - duration * .65) / (duration * .35));
      const open = soldierStagger.state.level === 'small' ? .06
        : soldierStagger.state.level === 'medium' ? .11 : .16;
      const broadOpen = broadSoldierOpen;
      const variantOpen = broadOpen ? .98 : open * ([.82, 1, 1.16][soldierStagger.variant] ?? 1);
      carry.right.pitch = soldierStaggerCarry.right.pitch * hold + carryTargetPose.right.pitch * (1 - hold);
      const heldYaw = soldierStaggerCarry.right.yaw * hold + carryTargetPose.right.yaw * (1 - hold);
      carry.right.yaw = heldYaw - variantOpen * w;
      soldierStaggerGunYaw = soldierStaggerGunYawBase * hold - (broadOpen ? variantOpen * w : 0);
      carry.right.fold = soldierStaggerCarry.right.fold * hold + carryTargetPose.right.fold * (1 - hold)
        - variantOpen * (broadOpen ? .2 : .45) * w;
      carry.gunPitch = soldierStaggerCarry.gunPitch * hold + carryTargetPose.gunPitch * (1 - hold);
    }
    carryPose = carry;
    // The shot drives the upper arm back and folds the elbow by more, so the stock stays in and the muzzle climbs.
    if (agileBody && agileBody.arm !== 0) {
      const held = carry.right;
      carry.right = { ...held, pitch: held.pitch - agileBody.arm, fold: held.fold + 1.35 * agileBody.arm };
      carryPose = { ...carry, right: held };
    }
    // Off balance (motion/stumble.ts): the gun arm is flung out and up, the gun going with it.
    const openR = agileBody?.openR ?? 0, openL = agileBody?.openL ?? 0;
    if (openR > 0.01) {
      const held = carry.right, up = 0.3 + 0.35 * agileBody!.wave;
      carry.right = { pitch: held.pitch + up * openR, yaw: held.yaw - 0.95 * openR, fold: held.fold * (1 - 0.45 * openR) };
      carryPose = { ...carry, right: held };
      soldierStaggerGunYaw -= 0.95 * openR;
    }
    const right = rotateYaw([1, 0, 0], bodyYaw);
    const pelvisX = joints.base[idx.pelvis!]![0];
    const restSeg = (a: GaitJointName, b: GaitJointName) =>
      rotateYaw(sub(joints.base[idx[b]!]!, joints.base[idx[a]!]!), bodyYaw);
    // Right arm: rotations about the shoulder target (sway/stagger/lean ride it).
    if (!sig.missing.armR) {
      const iS = idx.shoulderR!, iE = idx.elbowR!, iH = idx.handR!;
      const inward = joints.base[iS]![0] < pelvisX ? 1 : -1;
      const r = armPivot(targets[iS]!, restSeg('shoulderR', 'elbowR'), restSeg('elbowR', 'handR'),
        carry.right, right, inward, armPresence);
      targets[iE] = add(r.elbow, rotateYaw(stagger.offsets.elbowR ?? Z, bodyYaw));
      targets[iH] = add(r.hand, rotateYaw(stagger.offsets.handR ?? Z, bodyYaw));
      const pitchAxis = Math.abs(soldierStaggerGunYaw) > 1e-9
        ? qRotate(qFromAxisAngle([0,1,0], soldierStaggerGunYaw * armPresence * inward), right)
        : right;
      // The grip seats in the FIST, `gripReach` past the wrist along the
      // forearm (motion-profile.ts). Same direction, so the aim is unchanged.
      const reachPast = profile.prop?.gripReach ?? 0;
      const fist = reachPast > 0
        ? add(targets[iH]!, scale(normalize(sub(targets[iH]!, targets[iE]!)), reachPast))
        : targets[iH]!;
      // gunYaw is OUTWARD-positive (carry.ts); world +y rotation toward +x is
      // inward for this arm when inward = +1, hence the sign.
      gun = gunPoseFromArm(targets[iE]!, fist, pitchAxis, carry.gunPitch, profile.prop?.scale, -inward * (carry.gunYaw ?? 0) * armPresence);
      // The FIST CLOSES ON THE GRIP (prop.fistOnGrip): the hand bone lies
      // along the forearm, the line the grip was just seated on, instead of
      // keeping its rest hang. The tip follow pass only TRANSLATES the hand
      // tip, so a raised forearm (the bride's high guard) otherwise leaves the
      // fist hanging 4 cm below the wrist while the grip rides above it.
      if (profile.prop?.fistOnGrip && idx.handTipR !== undefined) {
        const handLen = len(sub(joints.base[idx.handTipR]!, joints.base[iH]!));
        fistTipR = scale(normalize(sub(targets[iH]!, targets[iE]!)), handLen);
      }
      // Keep the authored wrist/gun orientation, then swivel the elbow out
      // of the vest. The shoulder and grip do not move, nor do arm lengths.
      const rp = carry.rightPole;
      targets[iE] = alignElbow(targets[iS]!, targets[iE]!, targets[iH]!,
        rotateYaw(rp ? [-inward * rp[0], rp[1], rp[2]] : [-inward, -1, 0.3], bodyYaw));
    }
    // One-handed carry (the ogre's drag): the left arm is free. It swings about
    // its shoulder counter to the left leg — a rotation, never a displacement,
    // so both segments keep their lengths (see the reach pose in standing.ts).
    if (carry.oneHanded && !sig.missing.armL) {
      const iS = idx.shoulderL!, iE = idx.elbowL!, iH = idx.handL!;
      const inwardL = joints.base[iS]![0] < pelvisX ? 1 : -1;
      const swing = carry.oneHanded.leftSwing * Math.sin(2 * Math.PI * gait.pose.phase) * blend;
      const r = armPivot(targets[iS]!, restSeg('shoulderL', 'elbowL'), restSeg('elbowL', 'handL'),
        { pitch: swing, yaw: 0, fold: Math.max(0, swing) * 0.6 }, right, inwardL, 1);
      targets[iE] = add(r.elbow, rotateYaw(stagger.offsets.elbowL ?? Z, bodyYaw));
      targets[iH] = add(r.hand, rotateYaw(stagger.offsets.handL ?? Z, bodyYaw));
    }
    // Left arm: FABRIK onto the fore-end, elbow poled outward.
    if (gun && !sig.missing.armL && !carry.oneHanded) {
      const iS = idx.shoulderL!, iE = idx.elbowL!, iH = idx.handL!;
      // The prop's own support-hand locator when it has one (the chaingun's
      // top carry handle), else the shared fore-end.
      const grip = gunPoint(gun, profile.prop?.foreHand ?? GUN_GRIP.foreHand);
      let target = grip;
      if (soldierStagger.active && soldierStaggerSupport) {
        const base = add(targets[iS]!, rotateYaw(soldierStaggerSupport, bodyYaw));
        const duration = staggerDuration(soldierStagger.state);
        const recover = smooth01((soldierStagger.state.age - duration * .65) / (duration * .35));
        const lag = smooth01((soldierStagger.state.age - [.04, .08, .12][soldierStagger.variant]!) / .16);
        const broadOpen = broadSoldierOpen;
        const w = soldierStagger.armWeight * lag * (soldierStagger.state.level === 'small' ? .18 : broadOpen ? 1.2 : .32);
        const opened = add(base, rotateYaw([
          broadOpen ? .80 : [.07, .10, .13][soldierStagger.variant]!, broadOpen ? -.12 : [-.015, -.03, .005][soldierStagger.variant]!, -.025,
        ], bodyYaw));
        const held = [base[0] + (grip[0] - base[0]) * recover, base[1] + (grip[1] - base[1]) * recover,
          base[2] + (grip[2] - base[2]) * recover] as Vec3;
        target = [held[0] + (opened[0] - base[0]) * w, held[1] + (opened[1] - base[1]) * w,
          held[2] + (opened[2] - base[2]) * w];
        const fromGrip = sub(target, grip);
        const maxOpen = broadOpen ? .90 : .07;
        if (len(fromGrip) > maxOpen) target = add(grip, scale(normalize(fromGrip), maxOpen));
      }
      if (openL > 0.01) {
        const out = Math.sign(joints.base[iS]![0] - pelvisX) || 1;
        const flung = add(targets[iS]!, rotateYaw([out * 0.46, -0.1 - 0.24 * agileBody!.wave, 0.16], bodyYaw));
        const w = smooth01(openL * 1.25);
        target = add(scale(target, 1 - w), scale(flung, w));
      }
      const chain = solveChain([targets[iS]!, targets[iE]!, targets[iH]!], joints.arm.L, target, SOLVE);
      const pole = rotateYaw(carry.leftPole, bodyYaw);
      const elbow = alignElbow(chain[0]!, chain[1]!, chain[2]!, pole);
      targets[iE] = add(elbow, rotateYaw(stagger.offsets.elbowL ?? Z, bodyYaw));
      targets[iH] = add(chain[2]!, rotateYaw(stagger.offsets.handL ?? Z, bodyYaw));
    }
  }

  // FLAIL ARCH (profile.flail.arch): the chest arches and the head whips BACK
  // with the throw (the cultist's; the soldier's arch is 0 — unchanged).
  if (!collapsed && soldierStagger.active && soldierStagger.state.fullOpen && flail.arch > 0) {
    const back = rotateYaw([0, 0.02, -flail.arch], bodyYaw);
    for (const [name, k] of [['chest', 0.6], ['neck', 1], ['head', 1.6], ['shoulderL', 0.7], ['shoulderR', 0.7]] as const) {
      const i = idx[name];
      if (i !== undefined) targets[i] = add(targets[i]!, scale(back, k * soldierStagger.armWeight));
    }
  }
  if (!collapsed && soldierStagger.active && soldierStagger.state.fullOpen && soldierFullArmBase) {
    const carriedGun = gun;
    let fullGunRotation: ReturnType<typeof qFromAxisAngle> | null = null;
    for (const side of ['L', 'R'] as const) {
      const base = soldierFullArmBase[side];
      if (!base || sig.missing[`arm${side}`]) continue;
      const sign = side === 'L' ? 1 : -1;
      const lag = side === 'L' && flail.lagL ? smooth01((soldierStagger.state.age - .08) / .22) : 1;
      const w = soldierStagger.armWeight * lag;
      const lift = side === 'R' ? flail.liftR : flail.liftL;
      const qAbduct = qFromAxisAngle([0,0,1], -sign * flail.abduct * w);
      const qLift = qFromAxisAngle([1,0,0], lift * w);
      // Aim, low carry and an already-reacting pose start at different yaw.
      // Rotate toward one body-local side target instead of adding a fixed arc,
      // which could carry a low-held gun through and behind the shoulder.
      const fullRaisedHand = qRotate(qFromAxisAngle([1,0,0], lift),
        qRotate(qFromAxisAngle([0,0,1], -sign * flail.abduct), base.hand));
      const fromYaw = Math.atan2(fullRaisedHand[0], fullRaisedHand[2]);
      let yawDelta = Math.atan2(Math.sin(sign * flail.yawOut - fromYaw), Math.cos(sign * flail.yawOut - fromYaw));
      // A TOSS-UP GOES OUTWARD. A target almost straight opposite the hand (the cultist's left hand on his gun:
      // 3.140 rad away) is as far one way round as the other, and the shorter way was picked on a hair: 0.0016 rad
      // made that arm fling out wide, and a hand 2 cm over swung it across the chest instead (2026-11-12, when a rig
      // fix moved his resting hand). Within FLAIL_TOSSUP_RAD of opposite, the arm goes round its own side.
      if (Math.PI - Math.abs(yawDelta) < FLAIL_TOSSUP_RAD) yawDelta = sign * Math.abs(yawDelta);
      const qOut = qFromAxisAngle([0,1,0], yawDelta * w);
      const qLocal = qMul(qOut, qMul(qLift, qAbduct));
      const rotateFull = (v: Vec3) => qRotate(qLocal, v);
      const iS = idx[`shoulder${side}`]!, iE = idx[`elbow${side}`]!, iH = idx[`hand${side}`]!;
      const shoulder = targets[iS]!;
      const fullElbow = add(shoulder, rotateYaw(rotateFull(base.elbow), bodyYaw));
      const fullHand = add(shoulder, rotateYaw(rotateFull(base.hand), bodyYaw));
      targets[iE] = fullElbow;
      targets[iH] = fullHand;
      if (side === 'R') {
        const qBody = qFromAxisAngle([0,1,0], bodyYaw);
        const qBodyInv = qFromAxisAngle([0,1,0], -bodyYaw);
        fullGunRotation = qMul(qBody, qMul(qLocal, qBodyInv));
      }
    }
    if (!sig.missing.armR && carryPose) {
      if (carriedGun && fullGunRotation) {
        gun = { ...carriedGun };
        const grip = targets[idx.handR!]!;
        gun.quat = qMul(fullGunRotation, carriedGun.quat);
        gun.root = add(gun.root, sub(grip, gunPoint(gun, GUN_GRIP.gripHand)));
      }
    }
  }

  return {
    fistTipR, gun, carryPose, carryTargetPose, soldierStaggerCarry, soldierStaggerSupport,
    soldierStaggerGunYaw, soldierStaggerGunYawBase, soldierFullArmBase, swordArmPins, carryUsed, oneHanded: !!carryTargetPose?.oneHanded,
  };
}

export type Arms = ReturnType<typeof poseCarry>;
