// src/lab/sdf-zombie/gait/legs.ts
//
// Generate knee and foot offsets and contacts from sampled curves or procedural strides.

import type { Vec3 } from '../types';
import { add, sub } from '../vec';
import { sampleCurve, sampleStance } from '../gait-curves';
import { TAU, Z, stanceProgress, arcAhead, type StridePhase } from './phase';

export function legTargets(phase: StridePhase) {
  const { T, limbs, curves, hop, damage, duty, missingL, missingR, woundedL, woundedR, aL, aR, phiL, phiR } = phase;
  const isSurvivor = (side: 'L' | 'R'): boolean => (missingL ? side === 'R' : side === 'L');

  // One leg: swing lifts and reaches forward, stance drags back. Missing leg
  // ⇒ no offsets at all (the flesh is gone; the collapsed state owns the body).
  const leg = (phi: number, side: 'L' | 'R'): { foot: Vec3; knee: Vec3; stance: boolean } => {
    const missing = side === 'L' ? missingL : missingR;
    if (missing) return { foot: Z, knee: Z, stance: false };
    const wounded = side === 'L' ? woundedL : woundedR;
    if (curves) {
      const c = side === 'L' ? curves.L : curves.R;
      const rest = side === 'L' ? limbs!.L : limbs!.R;
      const p = ((phiL % TAU) + TAU) % TAU / TAU; // the LEFT clock; the R curves are already half a cycle off
      const scaleA = (side === 'L' ? aL : aR) * (wounded ? T.woundedSwingScale : 1);
      const thigh = sampleCurve(c.thigh, p) * scaleA;
      const flex = Math.max(0, sampleCurve(c.knee, p) * scaleA);
      // Pitch the REST segment about x (the sagittal plane): x keeps the
      // body's lateral tilt, and the segment length is preserved exactly —
      // the plan's `[x, -L*cos, L*sin]` form overshoots by x²/L (~0.26 mm
      // here), which the length-preservation test rejects at 1e-6.
      const pitch = (v: Vec3, a: number): Vec3 => [
        v[0],
        v[1] * Math.cos(a) + v[2] * Math.sin(a),
        v[2] * Math.cos(a) - v[1] * Math.sin(a),
      ];
      const knee = pitch(rest.thigh, thigh);
      const shin = pitch(rest.shin, thigh - flex);
      const ankle = add(knee, shin);
      const restAnkle = add(rest.thigh, rest.shin);
      return {
        foot: sub(ankle, restAnkle),
        knee: sub(knee, rest.thigh),
        stance: sampleStance(c.stance, p),
      };
    }
    const sideScale =
      (side === 'L' ? aL : aR) *
      (wounded ? T.woundedSwingScale : 1) *
      (hop && isSurvivor(side) ? T.hopSwingScale : 1);
    const { stance: onGround, u, v } = stanceProgress(phi, duty(side));
    const swing = Math.sin(Math.PI * u);
    if (!onGround) {
      const lift = T.footLift * sideScale * (1 - damage * T.damageLiftScale);
      const reach = T.strideLen * sideScale * (T.landAhead ? arcAhead(u, T.landAhead) : swing);
      return {
        foot: [0, lift * swing, reach],
        // The knee tracks half the foot's reach PLUS a forward bow, so it
        // stays on the +z (forward) side of the hip→ankle line through the
        // whole swing — a human hinge, never a backward cow knee.
        knee: [0, T.kneeLift * swing, T.kneeTrack * reach + T.kneeBend * sideScale * swing],
        stance: false,
      };
    }
    return { foot: [0, 0, -T.footPush * sideScale * Math.sin(Math.PI * v)], knee: Z, stance: true };
  };

  return { legA: leg(phiL, 'L'), legB: leg(phiR, 'R') };
}
