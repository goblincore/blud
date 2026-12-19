// src/lab/sdf-zombie/dynamite-tuning.ts
//
// Sets the dynamite charge, throw speed, fuses and default practice bounds for first-person movement and flight.

// Inset a body radius from the edges of the 40 m practice arena.
// Level-specific bounds override these defaults.
export const BALLISTIC_BOUNDS = {
  minX: -19.5, maxX: 19.5,
  minZ: -19.5, maxZ: 19.5,
} as const;

// The speed band matches the original ThrowBundle range (about 3 to 68 m)
// under FLIGHT_TUNING gravity and drag. The pitch bias adds a lob above aim.
export const DYNAMITE_COOK = {
  maxChargeSec: 2,
  minVelocityMps: 6,
  maxVelocityMps: 28,
  fuseMaxSec: 2, // In-hand overcook and alt-fire drop.
  impactSafetyFuseSec: 5, // Fallback if primary fire never hits anything.
  pitchLobDeg: 30,
} as const;
