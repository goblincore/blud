// src/lab/sdf-zombie/gait/phase.ts
//
// Advance the stride clock and derive seeded asymmetry, damage and stance timing.

import type { Vec3 } from '../types';
import type { GaitLimbs, GaitState, GaitSkew } from './contract';
import { type GaitProfile, SHAMBLE } from './profile';

export const TAU = Math.PI * 2;
export const Z: Vec3 = [0, 0, 0];

/** A fresh gait clock at t=0 with the given asymmetry seed. */
export function makeGaitState(seed: number): GaitState {
  return { time: 0, seed: seed >>> 0 };
}

/** Deterministic 32-bit string hash → [0, 1). */
function hash01(seed: number, key: string): number {
  let h = (seed >>> 0) ^ 0x9e3779b9;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 0xffffffff;
}

/** Seeded per-side/per-joint asymmetry in [-1, 1]. */
export function asym(seed: number, key: string): number {
  return hash01(seed, key) * 2 - 1;
}

function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

/** Splits a leg phase (radians) into stance/swing with progress 0..1 each. */
export function stanceProgress(phi: number, duty: number): { stance: boolean; u: number; v: number } {
  let p = (phi % TAU) / TAU;
  if (p < 0) p += 1;
  if (p < duty) return { stance: true, u: 0, v: p / duty };
  const swing = 1 - duty;
  return { stance: false, u: swing <= 0 ? 0 : (p - duty) / swing, v: 0 };
}

/** The swing's forward reach (x strideLen) for a gait that lands AHEAD
 *  (GaitProfile.landAhead = a): sin(pi u) blended toward a quarter wave, so
 *  it rises from 0, peaks, and sets down at `a` instead of at 0. */
export function arcAhead(u: number, a: number): number {
  return (1 - a) * Math.sin(Math.PI * u) + a * Math.sin(Math.PI * u / 2);
}

export function stridePhase(
  state: GaitState, skew: GaitSkew, dt: number, profile: GaitProfile, limbs?: GaitLimbs,
) {
  const time = state.time + Math.max(dt, 0);
  const s = state.seed;
  const T = profile;

  const missingL = !!skew.missing.legL;
  const missingR = !!skew.missing.legR;
  const woundedL = !!skew.wounded.legL;
  const woundedR = !!skew.wounded.legR;
  const missingArmL = !!skew.missing.armL;
  const missingArmR = !!skew.missing.armR;
  const woundedArmL = !!skew.wounded.armL;
  const woundedArmR = !!skew.wounded.armR;
  // Exactly one leg missing ⇒ hop-limp. Both or neither ⇒ regular gait.
  const hop = missingL !== missingR;
  const damage = clamp01(skew.damageMeter);
  const curves = !hop && limbs ? T.curves : undefined;

  // Master clock. Legs alternate π apart; sway/bob/rock derive from the same
  // phase so they never beat against the steps.
  const freq = T.strideFreq * (hop ? T.hopFreqScale : 1);
  // Recomputing time × frequency retimes the entire past when speed changes.
  // Keep the shamble's original arithmetic for its exact-pose contract.
  const cycles = profile === SHAMBLE ? undefined : (state.cycles ?? state.time * freq) + Math.max(dt, 0) * freq;
  const phiL = cycles === undefined ? time * freq * TAU : cycles * TAU;
  const phiR = phiL + Math.PI;

  // Per-side seeded asymmetry — no two bodies or sides swing identically.
  const aL = 1 + T.asymJitter * asym(s, 'legL');
  const aR = 1 + T.asymJitter * asym(s, 'legR');

  // Per-side stance duty — a wounded leg bears weight for less of the cycle
  // (the healthy side carries the extra). Both wounded ⇒ symmetric again.
  const duty = (side: 'L' | 'R'): number => {
    const w = side === 'L' ? woundedL : woundedR;
    const other = side === 'L' ? woundedR : woundedL;
    if (w && !other) return T.stanceDuty - T.woundedStanceShorten;
    if (!w && other) return T.stanceDuty + T.woundedStanceShorten;
    return T.stanceDuty;
  };
  return {
    time, s, T, cycles, limbs, curves, hop, damage, duty,
    missingL, missingR, woundedL, woundedR, missingArmL, missingArmR, woundedArmL, woundedArmR,
    aL, aR, phiL, phiR, forePhase: T.forePhase ?? 0.25,
  };
}

export type StridePhase = ReturnType<typeof stridePhase>;
