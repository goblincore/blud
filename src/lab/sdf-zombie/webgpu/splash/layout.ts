// src/lab/sdf-zombie/webgpu/splash/layout.ts
//
// Build seeded strand and sheet layouts and calculate the vertex budget per event.

import { clamp01, lerp, splashHash01, TAU } from './sampling';
import {
  IMPACT_SPLASH_CORE_RINGS, IMPACT_SPLASH_CORE_SECTORS, IMPACT_SPLASH_MAX_SHEETS,
  IMPACT_SPLASH_MAX_STRANDS, IMPACT_SPLASH_TUNING, type ImpactSplashTuning,
} from './tuning';

/** Golden angle: the azimuthal stride that spreads strands evenly WITHOUT
 *  lining them up into visible spokes (the old flower failure). */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export interface Strand {
  azimuth: number;      // rad, full circle
  cone: number;         // rad off the wound axis
  length: number;       // m
  radius: number;       // base radius, m
  roll: number;         // rad, tube rotation phase
  bend: number;         // lateral bend magnitude, m
  bendAzimuth: number;  // rad, bend direction
  delay: number;        // s, growth delay
  dissolveOffset: number; // 0..spread stagger
  seed: number;         // per-strand material cell seed
  mask: number;         // per-strand wetness 0..1
}

interface SheetFlake {
  azimuth: number;      // rad, span centre
  span: number;         // rad, azimuthal width (< 2pi: partial by design)
  cone0: number;        // rad, inner cone angle
  cone1: number;        // rad, outer cone angle
  radius: number;       // m, outer edge radius
  seed: number;
  mask: number;
}

/** Deterministic strand/sheet layout inside the hard caps. Pure in
 *  (seed, tuning). Exported count helpers let tests pin the budget. */
export function impactSplashStrandCount(tuning: ImpactSplashTuning = IMPACT_SPLASH_TUNING): number {
  return Math.max(1, Math.min(IMPACT_SPLASH_MAX_STRANDS, Math.round(tuning.strands)));
}

export function impactSplashSheetCount(tuning: ImpactSplashTuning = IMPACT_SPLASH_TUNING): number {
  return Math.max(0, Math.min(IMPACT_SPLASH_MAX_SHEETS, Math.round(tuning.sheets)));
}

/** Worst-case vertices one event can emit (strands + sheets + core sphere).
 *  The layer sizes its preallocated buffers from this; the per-frame builder
 *  never exceeds it (same tuning). */
export function impactSplashMaxVerticesPerEvent(
  tuning: ImpactSplashTuning = IMPACT_SPLASH_TUNING,
): number {
  const nS = impactSplashStrandCount(tuning);
  const nF = impactSplashSheetCount(tuning);
  const rings = Math.max(2, Math.round(tuning.strandSegments)) + 1;
  const sides = Math.max(3, Math.round(tuning.strandSides)) + 1;
  const band = Math.max(2, Math.round(tuning.radialSegments)) + 1;
  const span = Math.max(3, Math.round(tuning.angularSegments)) + 1;
  const core = (IMPACT_SPLASH_CORE_RINGS + 1) * (IMPACT_SPLASH_CORE_SECTORS + 1);
  return nS * rings * sides + nF * band * span + core;
}

export function buildStrands(seed: number, tuning: ImpactSplashTuning): Strand[] {
  const count = impactSplashStrandCount(tuning);
  const strands: Strand[] = [];
  for (let k = 0; k < count; k++) {
    const h = (n: number) => splashHash01(seed, k * 17 + n);
    const tight = h(1) < tuning.strandCoreFrac;
    // Bimodal cone placement: a dense inner jet cone plus wide outliers.
    const cone = tight
      ? lerp(tuning.strandConeInner, tuning.strandConeInner + 0.42, h(2))
      : lerp(tuning.strandConeInner + 0.42, tuning.strandConeOuter, h(2));
    // Golden-angle azimuth + jitter: even coverage, no visible spokes.
    const azimuth = k * GOLDEN_ANGLE + (h(3) - 0.5) * 0.9;
    const lenFrac = lerp(tuning.strandLengthMin, tuning.strandLengthMax, h(4));
    strands.push({
      azimuth,
      cone,
      length: tuning.radiusMax * lenFrac * (tight ? 1.0 : 0.72),
      radius: lerp(tuning.strandRadiusMin, tuning.strandRadiusMax, h(5)),
      roll: h(6) * TAU,
      bend: lerp(0.02, 0.11, h(7)),
      bendAzimuth: h(8) * TAU,
      delay: h(9) * tuning.strandDelaySec,
      dissolveOffset: h(10) * tuning.strandDissolveSpread,
      seed: splashHash01(seed, 7000 + k * 3),
      mask: clamp01(0.45 + 0.5 * h(11)),
    });
  }
  return strands;
}

export function buildSheets(seed: number, tuning: ImpactSplashTuning): SheetFlake[] {
  const count = impactSplashSheetCount(tuning);
  const flakes: SheetFlake[] = [];
  for (let k = 0; k < count; k++) {
    const h = (n: number) => splashHash01(seed, 900 + k * 23 + n);
    const cone0 = lerp(tuning.sheetConeMin, tuning.sheetConeMax, h(1));
    flakes.push({
      azimuth: h(2) * TAU,
      span: lerp(tuning.sheetSpanMin, tuning.sheetSpanMax, h(3)),
      cone0,
      cone1: cone0 + tuning.sheetConeBand,
      radius: tuning.radiusMax * tuning.sheetRadiusFrac * lerp(0.75, 1.1, h(4)),
      seed: splashHash01(seed, 7100 + k * 3),
      mask: clamp01(0.4 + 0.5 * h(5)),
    });
  }
  return flakes;
}
