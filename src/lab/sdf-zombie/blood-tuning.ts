// src/lab/sdf-zombie/blood-tuning.ts
//
// Sets droplet trails, landing splats and radial bursts for the blood simulation.

// FX_27 trail timing and velocity inheritance come from callback.cpp and fx.cpp.
// Gravity, drag and size use the SDF simulation's metre and second units.
export const BLOOD_TRAIL = {
  emitHz: 20,
  velScale: 1 / 256,
  lifetimeSec: 4,
  gravity: 5,
  airdrag: 0.5,
  size: 0.22,
} as const;

export const BLOOD_SPLAT = {
  spreadM: 0.35,
  secondChance: 0xB000, // Probability out of 65536 of stamping another pool.
} as const;

export const GIB_BURST = {
  count: 10,
  speedMin: 3,
  speedMax: 8,
  lifetimeSec: 4,
} as const;
