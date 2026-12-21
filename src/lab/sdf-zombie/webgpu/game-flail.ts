// src/lab/sdf-zombie/webgpu/game-flail.ts
//
// Spike flail controls, strike tuning and presentation for weapon slot one.
// See flail/README.md for combat and rendering paths.

export type { FlailDeps, FlailDebug, FlailWeapon, FlailImpactDebug } from './flail/contract';
export { FLAIL_FEEL, FLAIL_LOOK, FLAIL_BLOOD_LOOK } from './flail/tuning';
export { createFlail } from './flail/controller';
