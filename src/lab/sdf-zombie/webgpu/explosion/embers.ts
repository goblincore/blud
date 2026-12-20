// src/lab/sdf-zombie/webgpu/explosion/embers.ts
//
// Integrate ember positions and velocities with gravity and linear drag.

/** Sparks fall harder than g: they are light, small, and read as thrown heat. */
export const EMBER_GRAVITY_MPS2 = -11;
/** Linear drag on sparks, 1/s — they die of air, not of gravity. */
export const EMBER_DRAG = 2.0;

/** A ballistic ember, mutated in place by {@link stepEmber}. */
export interface EmberState {
  px: number; py: number; pz: number;
  vx: number; vy: number; vz: number;
}

/**
 * Semi-implicit Euler with linear drag — the ember half of "ballistic".
 * Velocity is damped, then gravity applied, then position integrated with the
 * NEW velocity, so a step never adds energy. No allocation: the caller owns a
 * fixed pool.
 */
export function stepEmber(
  e: EmberState, dtSec: number, gravityMps2: number, drag: number,
): void {
  const damp = Math.max(0, 1 - drag * dtSec);
  e.vx *= damp;
  e.vz *= damp;
  e.vy = e.vy * damp + gravityMps2 * dtSec;
  e.px += e.vx * dtSec;
  e.py += e.vy * dtSec;
  e.pz += e.vz * dtSec;
}
