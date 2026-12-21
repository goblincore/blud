// src/lab/sdf-zombie/gait/root.ts
//
// Compute pelvis translation, sway and bob for procedural steps, sampled clips and hops.

import type { Vec3 } from '../types';
import { len } from '../vec';
import { sampleCurve } from '../gait-curves';
import { TAU, asym, type StridePhase } from './phase';

export function rootMotion(phase: StridePhase) {
  const { time, s, T, limbs, curves, hop, damage, missingL, phiL, phiR } = phase;
  // Root: lateral sway, vertical bob (dips at footfalls), forward rock, and
  // the damage lurch. In hop state the bob beats once per surviving-leg
  // footfall, sways less, and leans toward the missing leg.
  const swayPhase = phiL * T.swayPerStride;
  const swayAmp =
    T.swayAmp *
    (1 + damage * T.damageSwayBoost) *
    (1 + T.asymJitter * asym(s, 'sway')) *
    (hop ? T.hopSwayScale : 1);
  const bobAmp = T.bobAmp * (1 - damage * T.damageBobScale) * (1 + T.asymJitter * asym(s, 'bob'));
  const survivor = missingL ? phiR : phiL;
  const bobCurve = hop ? (1 + Math.cos(survivor)) / 2 : (1 + Math.cos(T.bobPerStride * phiL)) / 2;
  const sway = swayAmp * Math.sin(swayPhase);
  const legLen = limbs ? len(limbs.L.thigh) + len(limbs.L.shin) : 0;
  const bob = curves
    ? sampleCurve(curves.hipsY, ((phiL % TAU) + TAU) % TAU / TAU) * legLen * (1 - damage * T.damageBobScale)
    : -bobAmp * (hop ? T.hopBobScale : 1) * bobCurve;
  const rock = T.rockAmp * bobCurve;
  const lurch =
    damage * T.damageLurchAmp * Math.sin(time * T.damageLurchFreq * TAU + asym(s, 'lurch') * Math.PI);
  const hopLean = hop ? (missingL ? -T.hopLean : T.hopLean) : 0;
  const rootOffset: Vec3 = [sway + hopLean, bob, rock + lurch];
  return { swayPhase, bobCurve, sway, bob, rootOffset };
}
