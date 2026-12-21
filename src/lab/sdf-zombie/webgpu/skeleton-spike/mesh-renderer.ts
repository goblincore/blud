// src/lab/sdf-zombie/webgpu/skeleton-spike/mesh-renderer.ts
//
// Public API for the forward game's instanced skeleton, eye and organ meshes.

export { BATCH_IDLE_UPDATES, PREWARM_PER_UPDATE } from './renderer/batches';
export type { SegmentMeshRenderer } from './renderer/contract';
export { createSegmentMeshRenderer } from './renderer/setup';
export { SEGMENT_MATERIALS } from './renderer/surfaces';
export { segmentDrawn, segmentNeeded, organNeeded } from './renderer/visibility';
