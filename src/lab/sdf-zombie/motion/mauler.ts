// src/lab/sdf-zombie/motion/mauler.ts
//
// Transfer weight between the Mauler's feet and swing its hooked claws from the shoulder.

import { RAKE_TUNING } from '../attack';
import { rotateYaw } from '../gait';
import { solveHingeLeg } from '../ik';
import type { Vec3 } from '../types';
import { add, sub, lerp, qFromAxisAngle, qRotate, qMul } from '../vec';
import type { MotionInput } from './contract';
import type { Movement } from './locomotion';
import type { Stride } from './stride';
import { clamp, smooth01 } from './tuning';

const X: Vec3 = [1, 0, 0];
const Z: Vec3 = [0, 0, 1];

export function poseMauler(input: MotionInput, movement: Movement, stride: Stride, targets: Vec3[]) {
  const { idx, cfg, sig } = input;
  const { bodyYaw, blend, footwork, gaitProfile } = movement;
  const { phase } = stride.gait.pose;
  const fromBody = (v: Vec3) => rotateYaw(v, bodyYaw);
  const inBody = (v: Vec3) => rotateYaw(v, -bodyYaw);

  // Positive weight is on the left foot (+x). Travel and a pivot in place
  // both come from actual support. Only the treadmill has a free-running clock.
  const swing = footwork?.swing;
  const u = swing?.sec ? swing.age / swing.sec : 0;
  const support = footwork
    ? (swing?.side === 0 ? -1 : 1) * Math.sin(Math.PI * u)
    : Math.sin(phase * 2 * Math.PI) * blend;
  const lead = footwork
    ? clamp(inBody(sub(footwork.feet[0], footwork.feet[1]))[2] / .30, -1, 1)
    : Math.cos(phase * 2 * Math.PI) * blend;
  const breath = Math.sin(stride.gait.state.time * 3.4) * (1 - .8 * blend);

  const attack = cfg.attack?.variant === 'rake' ? cfg.attack : undefined;
  const p = attack?.phase ?? 0;
  const side = attack?.side === 'L' ? 1 : -1;
  const { windupEnd, strikeEnd, holdEnd } = RAKE_TUNING;
  const load = smooth01(p / windupEnd);
  const drive = smooth01((p - windupEnd) / (strikeEnd - windupEnd));
  const through = smooth01((p - strikeEnd) / (holdEnd - strikeEnd));
  const release = smooth01((p - holdEnd) / (1 - holdEnd));
  const coil = load - drive, hit = drive - through, follow = through - release;
  // Keep angular velocity through contact. The wrist crosses the midline
  // while the chest is at full extension and drops only once it has passed.
  const sweep = smooth01((p - windupEnd) / (holdEnd - windupEnd - .045));

  // At speed, the foot and opposite claw take the weight together. Lower
  // the chest between them, then rise to clear the hand on the return.
  // Use the eased locomotion blend so braking doesn't snap us upright.
  const bound = (footwork || cfg.forceSpeed !== undefined)
    ? smooth01((blend - .28) / .65) * (1 - load + release) : 0;
  const reach = footwork
    ? ((swing?.side ?? footwork.next) === 0 ? -1 : 1) * Math.cos(Math.PI * u)
    : Math.cos(phase * 2 * Math.PI);
  const loadArm = sig.missing[support > 0 ? 'armR' : 'armL'] ? 0 : bound * support;
  // The feet finish their steps under the swing. Let the shoulders lead
  // the punch rather than yawing the fist away with the next footfall.
  const strideWeight = 1 - load + release;
  const driveIn = blend * (coil + hit);
  const shift = fromBody([
    .046 * support - .068 * loadArm + side * (.052 * coil - .024 * hit - .064 * follow),
    (footwork ? -.018 * blend - gaitProfile.bobAmp * (blend - support * support) * (1 - bound) : 0)
      - bound * (.063 + .048 * support * support)
      - .066 * coil - .029 * hit - .095 * follow,
    -.052 * coil * (1 - blend) + .105 * hit + .056 * follow,
  ]);
  const hips = targets[idx.hips]!;
  const pitch = .072 * blend + .018 * breath + .298 * bound - .095 * coil + .14 * hit + .20 * follow + .05 * driveIn;
  const roll = -.066 * support + .216 * loadArm + side * (.16 * coil - .075 * hit - .155 * follow);
  const tilt = qMul(qFromAxisAngle(Z, roll), qFromAxisAngle(X, pitch));
  const twist = .13 * lead * (strideWeight - bound) + .21 * reach * bound + side * (.39 * coil - .40 * hit - .53 * follow);
  const chest = targets[idx.chest]!;
  const carried = (v: Vec3) => add(add(hips, shift), fromBody(qRotate(tilt, inBody(sub(v, hips)))));
  for (const joint of ['pelvis', 'hips', 'hipL', 'hipR'] as const) targets[idx[joint]] = add(targets[idx[joint]]!, shift);
  targets[idx.chest] = carried(chest);
  // Keep the face on the prey as the shoulders wind around it.
  for (const joint of ['neck', 'head'] as const) {
    targets[idx[joint]] = carried(add(chest, rotateYaw(sub(targets[idx[joint]]!, chest), twist * .22)));
  }
  // Counter-rotate at the neck to keep the eyes forward on the low pass.
  if (bound) {
    const neck = targets[idx.neck]!;
    const up = inBody(sub(targets[idx.head]!, neck));
    targets[idx.head] = add(neck, fromBody(qRotate(qFromAxisAngle(X, -.30 * bound), up)));
  }
  for (const limb of ['L', 'R'] as const) {
    const sign = limb === 'L' ? 1 : -1;
    const s = idx[`shoulder${limb}`], e = idx[`elbow${limb}`], h = idx[`hand${limb}`];
    const upper = inBody(sub(targets[e]!, targets[s]!));
    const fore = inBody(sub(targets[h]!, targets[e]!));
    targets[s] = carried(add(chest, rotateYaw(sub(targets[s]!, chest), twist)));
    const active = attack?.side === limb;
    const pendulum = -sign * (lead + support * .24) * gaitProfile.armSwing
      * (sig.wounded[`arm${limb}`] ? .48 : 1) * strideWeight;
    const raise = pendulum + .028 * breath + (active
      ? 1.23 * coil + 1.89 * hit + 1.16 * follow
      : .29 * coil - .35 * hit - .22 * follow);
    const bend = .67 * pendulum + (active
      ? 1.24 * coil + 1.03 * hit + .37 * follow
      : .15 * coil - .11 * hit + .08 * follow);
    const yaw = sign * (active
      ? .77 * (load - sweep) - 1.09 * (sweep - release)
      : .19 * hit + .17 * follow);
    const turn = (v: Vec3, angle: number) =>
      fromBody(rotateYaw(qRotate(qFromAxisAngle(X, -angle), v), yaw));
    targets[e] = add(targets[s]!, turn(upper, raise));
    targets[h] = add(targets[e]!, turn(fore, bend));
    if (bound && !sig.missing[`arm${limb}`]) {
      // Sweep out and forward on recovery, then drive down beside the
      // planted foot. The hook tips sit about 30 cm below the wrist.
      const lift = Math.max(0, sign * support);
      const wrist = add(movement.wander.pos, fromBody([
        sign * (.602 + .103 * lift), .312 + .248 * lift + .058 * reach * reach,
        .59 - sign * .264 * reach,
      ]));
      const plant = footwork?.feet[sign > 0 ? 1 : 0];
      // Hold the same point for the middle half of the opposite stance
      // (sin(pi/4) ~= .707), including both ends at 60 Hz.
      const contact = smooth01((-sign * support - .30) / .40);
      const mark = plant ? add(plant, fromBody([sign * .84, .313 - input.joints.groundY, .646])) : wrist;
      const target = lerp(targets[h]!, lerp(wrist, mark, contact), bound);
      // Retain the hanging arm's elbow plane as the Mauler slows into
      // the wind-up. Switching poles on the last step pops the elbow.
      const pole = lerp(sub(targets[e]!, targets[s]!), fromBody([sign * .28, 0, -.29]), bound);
      const arm = solveHingeLeg(targets[s]!, target, input.joints.arm[limb], pole);
      targets[e] = arm.knee;
      targets[h] = arm.foot;
    }
  }
}
