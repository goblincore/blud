// src/lab/sdf-zombie/webgpu/explosion-vfx.ts
//
// Public explosion effects API for the game, tuning controls and comparison lab.

export { burstAnchor, findFreeSlot, burstSeed, randomInUnitSphere } from './explosion/burst';
export type { BurstAnchor } from './explosion/burst';
export type { ExplosionVfx, LayerExtent } from './explosion/contract';
export { createExplosionVfx } from './explosion/effect';
export { stepEmber } from './explosion/embers';
export type { EmberState } from './explosion/embers';
export {
  clamp01, smoothstep01, fireEnvelope, capFireEnvelope, smokeEnvelope, ringEnvelope, lickEnvelope,
  coreIgnition, lightEnvelope,
} from './explosion/envelopes';
export type { FireSample, SmokeSample, RingSample, LickSample, CoreIgnition } from './explosion/envelopes';
export { extentQuartiles } from './explosion/extents';
export {
  makeExplosionLookUniforms, explosionLookColor, createExplosionLookMaterial,
} from './explosion/materials';
export type { ExplosionLayer, ExplosionLookUniforms } from './explosion/materials';
export { EXPLOSION_VFX_TUNING, EXPLOSION_VFX_LIMITS, clampTuning } from './explosion/tuning';
export type { ExplosionVfxTuning } from './explosion/tuning';
export { CURL_WARP_SAFE_RATIO, curlWarpGain } from './explosion/warp';
