// src/lab/sdf-zombie/webgpu/zombie-gpu.ts
//
// Expose the WebGPU character and chunk views, march materials and shared bindings. See zombie-gpu/README.md.

// Preserve Three's node allocation order. The existing surface chain allocates its
// nodes before the forward march entries, even when only forward rendering is used.
import './deferred-sdf';

export { marchNormalRead, marchAnchorRead, marchMotionRead } from './march-private-reads';
export { SHIP_REFOLD_MODE, WOUND_EXACT_BIT, SHIP_COUNTS2_Z, CONE_DEPTH_RANGE } from './zombie-gpu/defaults';
export type { ZombieGpuView, GpuViewOpts } from './zombie-gpu/body-contract';
export {
  marchBurnRead, detailFieldFn, LIVE_SCAN, setOptimizedMarch, marchBody, refineBody,
} from './zombie-gpu/march-entries';
export {
  tickMotionFrame, setMotionOutAll, setEdgeOutAll, setWoundedLean, setFleshShader,
} from './zombie-gpu/frame-controls';
export {
  type BodyNormalMap, blankBodyNormalTexture, blankFaceTexture, defaultUniforms, type ViewTileBinding,
  type MarchUniforms, type RefineTail, refineTailUniforms,
} from './zombie-gpu/uniforms';
export { fallbackLightListNode } from './zombie-gpu/fallbacks';
export {
  coneFetchNode, occFetchNode, shellFetchNode, prevFetchNode, quadTileEmptyNode, type LastFrameSource,
  type PrevSource, type ShellSource, type OccluderSource, createConeUniforms, type ConeUniforms,
  type ConeSource, createDepthPreUniforms, type DepthPreUniforms, type DepthPreSource, createRefineUniforms,
  type RefineUniforms, type RefineSource,
} from './zombie-gpu/depth-sources';
export {
  type CrowdMaterialHandles, type CrowdMaterialSources, recordWoundCount, writeViewRecord,
  createCrowdMaterial,
} from './zombie-gpu/crowd-material';
export type { MaterialWithSurfaceClass, LevelShadowTexHandle } from './zombie-gpu/material-contract';
export { type MarchRayOverride, createMarchMaterial } from './zombie-gpu/march-material';
export { type SharedChunkGpuMaterial, createSharedChunkGpuMaterial } from './zombie-gpu/chunk-material';
export {
  createDataTexture, type WriteWoundsLayout, WOUND_FLAG, woundFlagBits, writeWounds, crownGridFloors,
  woundReachBound,
} from './zombie-gpu/wound-packing';
export { createZombieGpuView } from './zombie-gpu/body-view';
export { type ChunkGpuView, type ChunkGpuBakeData, CHUNK_FRESNEL, createChunkGpuView } from './zombie-gpu/chunk-view';
