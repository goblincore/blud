// src/lab/sdf-zombie/webgpu/machinegun-motion.ts
//
// Shape the belt ripple and bolt exposure from the automatic's shot timing.

import { MG_MAX_RPM } from './machinegun-cycle';

const SETTLE = 0.5;
export const SHOT_HISTORY = Math.ceil((SETTLE * MG_MAX_RPM) / 60) + 1;

// Propagate tension from the feed to the box. Keep previous shots alive so
// the bottom of the loop can still be moving out as the next link pulls in.
export function beltWave(shots: readonly { age: number }[], along: number) {
  let displacement = 0;
  for (const shot of shots) {
    const t = shot.age - along * 0.128;
    if (t <= 0 || shot.age >= SETTLE) continue;
    displacement += Math.sin(t * 41) * Math.exp(-10 * t) * (1 - (shot.age / SETTLE) ** 2);
  }
  return Math.tanh(1.6 * displacement);
}

// The receiver is the reference frame. Cap exposure through frame stalls,
// and leave slow movement or frozen frames completely sharp.
export function boltExposure(previous: number, current: number, dt: number) {
  if (dt <= 0) return 0;
  const span = (previous - current) * Math.min(0.85, 0.024 / dt);
  return Math.abs(span) < 0.002 ? 0 : span;
}
