// src/lab/sdf-zombie/explosion-tuning.ts
//
// Sets blast damage, concussion launch, gib threshold and the ground versus air burst cutover.

export const BU_PER_METER = 256;

// Standard TNT bundle, NotBlood actor.cpp explodeInfo[1]. Radius is in
// Build units. The original dmgType field carries the concussion impulse.
export const EXPLOSION_STANDARD = {
  radius: 150,
  damage: 20,
  damageRange: 10,
  impulse: 900,
  quake: 160,
} as const;

export const GIB_THRESHOLD = 160; // Single-hit damage for immediate dismemberment.
export const GROUND_BURST_THRESHOLD_M = 0.6;
export const EXPLOSION_VFX_HEIGHT_SCALE = 0.42; // Visual half-height relative to blast radius.

// Keep a visible upward kick even at the edge of the blast.
export const EXPLOSION_LAUNCH = {
  velocityScale: 0.028, // Impulse to m/s, about 25 m/s at point blank.
  upwardBias: 0.5,
  falloffFloor: 0.45,
  minUpKickMps: 6,
} as const;
