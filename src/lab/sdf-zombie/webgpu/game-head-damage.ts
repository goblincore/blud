// src/lab/sdf-zombie/webgpu/game-head-damage.ts
//
// Melee and projectile head damage for live actors.
// See head-damage/README.md for hit handling and the attachment lifecycle.

export type {
  HeadHitFeel, HeadDamageDeps, HeadDamageDebug, HeadDamageLeaf, BurstDebug,
} from './head-damage/contract';
export { HEAD_LEAF } from './head-damage/tuning';
export { regionRayStart, regionCarve } from './head-damage/craters';
export { createHeadDamage } from './head-damage/controller';
