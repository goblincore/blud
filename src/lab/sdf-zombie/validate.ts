// src/lab/sdf-zombie/validate.ts
//
// Public CPU body field, shader limits, validation and rest-space noise.
// See body-field/README.md for ownership and focused checks.

export type { ValidateOpts, Body } from './body-field/contract';
export {
  MAX_PRIMS, BASE_PRIM_STRIDE, PRIM_STRIDE_STEP, primStride,
  bodyPrimStride, MAX_CLUSTERS, BONE_SEG_MAX, MAX_CLUSTER_PRIMS,
} from './body-field/limits';
export { sdPrimitive } from './body-field/primitive';
export { sdShellWrap } from './body-field/shell';
export { smin, sminChamfer, sdGroove, smax } from './body-field/blend';
export { sdBody, sdBodyClosed, nearestPrim } from './body-field/distance';
export type { FleshIndex } from './body-field/flesh-index';
export { fleshIndex, solidsNear, fleshAbove } from './body-field/flesh-index';
export { BONE_CONTAINMENT_MARGIN, checkBoneContainment, breachSamples, boneBreach } from './body-field/containment';
export { validateBody, clusterCore } from './body-field/validation';
export { hash13, noise3, fbm, restSpacePoint, surfaceNoise } from './body-field/noise';
