// src/lab/sdf-zombie/gait/step.ts
//
// Compose root, leg and arm targets into the complete pose, including spine roll, tail and hem motion.

import type { Vec3 } from '../types';
import type { GaitLimbs, GaitState, GaitSkew, GaitStep } from './contract';
import type { GaitJointName } from './joints';
import { type ArmStyle, GAIT_TUNING, type GaitProfile, SHAMBLE } from './profile';
import { TAU, Z, stridePhase } from './phase';
import { rootMotion } from './root';
import { legTargets } from './legs';
import { armTargets } from './arms';

/**
 * One gait step: advances the clock by dt and produces the rest-pose target
 * pose for that instant. Pure and deterministic — same (state, skew, dt)
 * always yields the same pose.
 *
 * Wiring: add pose.rootOffset to the pelvis rig point's rest target
 * and pose.offsets[joint] to every other point's, rotated into world space by
 * the body yaw via rotateYaw. The rig integrates toward the targets,
 * so no further smoothing is needed here.
 *
 * `armStyle` selects the arm animation (GAIT_TUNING.armStyle is the default):
 * 'swing' counter-swings against the legs, 'reach' raises the arms,
 * 'carry' leaves them to motion/carry.ts and 'foreleg' plants front paws.
 */
export function stepGait(
  state: GaitState, skew: GaitSkew, dt: number,
  armStyle: ArmStyle = GAIT_TUNING.armStyle,
  profile: GaitProfile = SHAMBLE,
  limbs?: GaitLimbs,
): GaitStep {
  const phase = stridePhase(state, skew, dt, profile, limbs);
  const { time, s, T, cycles, hop, duty, aL, aR, phiL, phiR, forePhase,
    missingL, missingR, woundedL, woundedR, missingArmL, missingArmR } = phase;
  const { swayPhase, bobCurve, sway, bob, rootOffset } = rootMotion(phase);
  const { legA, legB } = legTargets(phase);
  const { armA, armB, foreStance, reach } = armTargets(phase, armStyle, swayPhase, bobCurve);

  // The crawl roll (GaitProfile.crawlRoll): -1 at the paw's mid-stance (weight on it), +1 at mid-swing.
  const rollAt = (legPhi: number, side: 'L' | 'R'): number => {
    let p = ((legPhi - forePhase * TAU) % TAU) / TAU;
    if (p < 0) p += 1;
    return -Math.cos(TAU * (p - duty(side) / 2));
  };
  const roll = (side: 'L' | 'R'): number =>
    armStyle === 'foreleg' && T.crawlRoll ? T.crawlRoll * rollAt(side === 'L' ? phiL : phiR, side) : 0;
  // The chest leans over the planted arm: toward +x (the left) when the right arm reaches.
  const rollShift = 0.25 * (roll('R') - roll('L'));
  // The body wave (GaitProfile.undulate): theta is 0 at the LEFT paw's mid-stance; +x is the left.
  const U = armStyle === 'foreleg' ? T.undulate ?? 0 : 0;
  const theta = TAU * ((((phiL - forePhase * TAU) % TAU) + TAU) % TAU / TAU - duty('L') / 2);
  const wave = (k: number, lag: number): number => U * k * Math.cos(theta - lag);
  const tailWave = (k: number, lag: number, lift: number): Vec3 => [wave(k, lag), U * lift * (1 + Math.cos(2 * theta - lag)), 0];

  const hip = (side: 'L' | 'R'): Vec3 => {
    const missing = side === 'L' ? missingL : missingR;
    const wounded = side === 'L' ? woundedL : woundedR;
    if (missing) return Z;
    // A QUADRUPED's hip joints ride the hips' bob: its rigid kit (the gibbet's beam, the hip sockets) shows the gap a
    // biped's blended flesh hides. Bipeds keep their exact pose (the gait pins), so the bob is added only for 'foreleg'.
    if (armStyle === 'foreleg') return [0.5 * sway * (side === 'L' ? aL : aR), (wounded ? -T.woundedHipDrop : 0) + bob * 0.9, 0];
    return [0.5 * sway * (side === 'L' ? aL : aR), wounded ? -T.woundedHipDrop : 0, 0];
  };

  const shoulder = (side: 'L' | 'R'): Vec3 => {
    const missing = side === 'L' ? missingArmL : missingArmR;
    const droop = missing ? -T.missingArmDrop : 0;
    const armsUp = hop && !missing ? T.hopArmsUp : 0;
    const reachLift = armStyle === 'reach' && !missing ? T.reachShoulderUp : 0;
    return [-sway * T.shoulderSway * (side === 'L' ? aL : aR), droop + armsUp + reachLift + roll(side), 0];
  };

  const offsets: Record<Exclude<GaitJointName, 'pelvis'>, Vec3> = {
    hips: [sway * 0.9 - wave(0.7, 0.7), bob * 0.9, 0],
    chest: [sway * 0.6 * T.upperSway + rollShift + wave(1, 0), bob * 0.6, 0],
    neck: [sway * 0.3 * T.upperSway, bob * 0.4, 0],
    // The head counter-bobs: it rises as the root dips.
    head: [-sway * 0.2 * T.upperSway, -bob * T.headBob, 0],
    shoulderL: shoulder('L'),
    shoulderR: shoulder('R'),
    elbowL: armA.elbow,
    elbowR: armB.elbow,
    handL: armA.hand,
    handR: armB.hand,
    hipL: hip('L'),
    hipR: hip('R'),
    kneeL: legA.knee,
    kneeR: legB.knee,
    footL: legA.foot,
    footR: legB.foot,
    // Secondary joints — rigid with their parents. Nothing is authored
    // against them; they exist so richer skeletons have a target per point.
    spineA: [sway * 0.75 * T.upperSway + wave(0.4, 0.3), bob * 0.75, 0],
    spineB: [sway * 0.65 * T.upperSway + rollShift + wave(1, 0), bob * 0.65, 0],
    clavicleL: [sway * 0.6 * T.upperSway + rollShift + wave(1, 0), bob * 0.6 + 0.5 * roll('L'), 0],
    clavicleR: [sway * 0.6 * T.upperSway + rollShift + wave(1, 0), bob * 0.6 + 0.5 * roll('R'), 0],
    handTipL: armA.hand,
    handTipR: armB.hand,
    toeL: legA.foot,
    toeR: legB.foot,
    toeTipL: legA.foot,
    toeTipR: legB.foot,
    // The cloth pendulum bobs with the hips but NEVER sways: the hips swing
    // side to side over a hem that stays put, and the Verlet constraint
    // between them tilts the skirt — the hem lagging the waist, as cloth does.
    // A hung mass (hemSwing): sideways a third of a stride behind the body's sway, fore-aft on every footfall, and
    // DROPPING a beat after each footfall (the meat lands after the frame does).
    hem: U ? tailWave(-1.6, 1.4, 0.2) : T.hemSwing
      ? [-T.hemSwing * Math.sin(swayPhase - TAU / 3), bob * 0.9 - 0.35 * T.hemSwing * Math.cos(T.bobPerStride * phiL - 1.4),
        0.7 * T.hemSwing * Math.cos(T.bobPerStride * phiL - 1.0)]
      : [0, bob * 0.9, 0],
    // The tail chained off the hem: the wave runs on down it, swinging wider and later at each segment.
    hem2: U ? tailWave(-2.6, 2.2, 0.35) : [0, bob * 0.9, 0],
    hem3: U ? tailWave(-3.6, 3.0, 0.5) : [0, bob * 0.9, 0],
    // Rigid with the head (motion.ts re-derives the jaw target from the
    // head frame anyway; this keeps the pre-override target sane).
    jaw: [-sway * 0.2 * T.upperSway, -bob * T.headBob, 0],
  };

  let p = (phiL % TAU) / TAU;
  if (p < 0) p += 1;
  return {
    state: cycles === undefined ? { time, seed: s } : { time, seed: s, cycles },
    pose: {
      rootOffset,
      offsets,
      reach,
      lean: T.torsoLean * Math.PI / 180,
      phase: p,
      stance: { legL: legA.stance, legR: legB.stance },
      ...(armStyle === 'foreleg' ? { foreStance } : {}),
      hop,
    },
  };
}
