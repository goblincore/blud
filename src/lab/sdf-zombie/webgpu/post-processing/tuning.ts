// src/lab/sdf-zombie/webgpu/post-processing/tuning.ts
//
// Define default anti-aliasing settings and the slider limits for smear and tape effects.

import type { VhsTerms } from '../post-vhs';

/** The owner-approved defaults: FXAA on, modest smear, nearest upscale. */
export const POST_AA_DEFAULTS = {
  fxaa: true,
  smear: 0.25,
  sharpUpscale: false,
} as const;

/** Panel slider ceiling — 0.6 is heavy ghosting, beyond is a smear trail. */
export const POST_AA_SMEAR_MAX = 0.6;

/**
 * The club-mutant slider ranges, copied from SoftPostFxPipeline.ts's setters
 * (the port's source of truth). `setVhsTerm` clamps to these so a console
 * override can never push a term outside what the source pipeline accepted.
 */
export const VHS_TERM_RANGES: Record<keyof VhsTerms, readonly [number, number]> = {
  intensity: [0, 1],
  blurAmount: [0, 1],
  noiseAmount: [0, 0.25],
  gradeAmount: [0, 1],
  warpAmount: [0, 20],
  warpFrequency: [0, 20],
  warpSpeed: [0, 5],
  chromaAmount: [0, 10],
  chromaJitter: [0, 10],
  motionThreshold: [0, 1],
  chromaBurstChance: [0, 1],
  chromaBurstStrength: [0, 2],
  chromaBurstRate: [0, 60],
};
