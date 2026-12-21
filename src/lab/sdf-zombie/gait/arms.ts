// src/lab/sdf-zombie/gait/arms.ts
//
// Generate arm swing, reach rotations and front paw contacts on the stride clock.

import type { Vec3 } from '../types';
import type { ReachPose } from './contract';
import type { ArmStyle } from './profile';
import { TAU, Z, stanceProgress, arcAhead, type StridePhase } from './phase';

export function armTargets(phase: StridePhase, armStyle: ArmStyle, swayPhase: number, bobCurve: number) {
  const { T, damage, duty, missingArmL, missingArmR, woundedArmL, woundedArmR, aL, aR, phiL, phiR, forePhase } = phase;
  // One FRONT LEG ('foreleg' style): the leg function's swing/stance shape on
  // the same-side hind clock delayed by forePhase, so the four feet fall in
  // sequence instead of in pairs. The paw (the hand joint) lifts and reaches
  // in the swing and drags back in the stance; motion.ts locks it to the
  // floor while it is planted. The elbow tracks the reach but bows BACKWARD.
  const elbowBow = T.elbowBow ?? T.kneeBend;
  const foreStance = { armL: false, armR: false };
  const foreleg = (legPhi: number, side: 'L' | 'R', sideScale: number): { elbow: Vec3; hand: Vec3 } => {
    const { stance: onGround, u, v } = stanceProgress(legPhi - forePhase * TAU, duty(side));
    if (side === 'L') foreStance.armL = onGround; else foreStance.armR = onGround;
    if (onGround) return { elbow: Z, hand: [0, 0, -T.footPush * sideScale * Math.sin(Math.PI * v)] };
    const swing = Math.sin(Math.PI * u);
    const lift = T.footLift * sideScale * (1 - damage * T.damageLiftScale);
    const reach = T.strideLen * sideScale * (T.landAhead ? arcAhead(u, T.landAhead) : swing);
    return {
      hand: [0, lift * swing, reach],
      elbow: [0, 0.6 * lift * swing, T.kneeTrack * reach - elbowBow * sideScale * swing],
    };
  };

  // One arm. 'swing': the hand swings opposite the ipsilateral leg.
  // 'reach': NO offsets here — the pivot spec (below) drives the arm, so the
  // chain rotates rigidly about the shoulder instead of dragging it out of
  // the torso. Missing arm ⇒ no offsets either way (the shoulder droop in step.ts
  // carries the visual); a wounded arm swings less or reaches less high.
  const arm = (legPhi: number, side: 'L' | 'R'): { elbow: Vec3; hand: Vec3 } => {
    const missing = side === 'L' ? missingArmL : missingArmR;
    if (missing) return { elbow: Z, hand: Z };
    const wounded = side === 'L' ? woundedArmL : woundedArmR;
    const aSide = side === 'L' ? aL : aR;
    if (armStyle === 'foreleg') return foreleg(legPhi, side, aSide * (wounded ? T.woundedSwingScale : 1));
    if (armStyle !== 'swing') return { elbow: Z, hand: Z };
    const boost = (side === 'L' ? missingArmR : missingArmL) ? T.missingArmSwingBoost : 1;
    const sideScale = aSide * boost * (wounded ? T.woundedArmSwingScale : 1);
    const swing = Math.sin(Math.PI * stanceProgress(legPhi, duty(side)).u);
    return {
      elbow: [0, T.elbowFlex * 0.4 * sideScale * swing, T.elbowFlex * 0.7 * sideScale * swing],
      hand: [0, 0, -T.armSwing * sideScale * swing],
    };
  };

  // The reach pivot spec: pitch per side (wounded arms reach less, missing
  // arms not at all), a shared forearm droop, and the bob/sway beat as ONE
  // rigid shift for the whole arm.
  let reach: ReachPose | undefined;
  if (armStyle === 'reach') {
    const raiseL = missingArmL ? 0 : (woundedArmL ? T.woundedArmSwingScale : 1) * aL;
    const raiseR = missingArmR ? 0 : (woundedArmR ? T.woundedArmSwingScale : 1) * aR;
    reach = {
      pitchL: T.reachPitch * raiseL,
      pitchR: T.reachPitch * raiseR,
      drop: T.reachElbowDrop,
      shift: [T.reachSwayAmp * Math.sin(swayPhase), -T.reachBobAmp * bobCurve, 0],
    };
    if (T.reachSwing) {
      // The foot's place along its stride, +1 front to -1 back: it goes back through the stance and forward through
      // the swing. The arm on its side swings the other way.
      const foot = (phi: number, side: 'L' | 'R'): number => {
        const p = stanceProgress(phi, duty(side));
        return p.stance ? Math.cos(Math.PI * p.v) : -Math.cos(Math.PI * p.u);
      };
      reach.swing = { L: -T.reachSwing * raiseL * foot(phiL, 'L'), R: -T.reachSwing * raiseR * foot(phiR, 'R') };
    }
  }

  return { armA: arm(phiL, 'L'), armB: arm(phiR, 'R'), foreStance, reach };
}
