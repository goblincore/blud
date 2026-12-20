// src/lab/sdf-zombie/webgpu/sdf-layer/shader-nodes.ts
//
// Construct the shared WGSL nodes in declaration order, including the checker edge dependency.

import { wgslFn } from 'three/tsl';
import { COMPOSITE_WGSL } from './composite.wgsl';
import { TEMPORAL_ACCUM_WGSL } from './temporal.wgsl';
import { CHECKER_ACCUM_WGSL, CHECKER_EDGE_READ_WGSL, CHECKER_MERGE_WGSL } from './checker.wgsl';
import { FIELD_INTERLEAVE_WGSL } from './interleave.wgsl';

export const composite = wgslFn(COMPOSITE_WGSL);
export const temporalAccum = wgslFn(TEMPORAL_ACCUM_WGSL);
export const checkerAccum = wgslFn(CHECKER_ACCUM_WGSL);
export const readCkEdge = wgslFn(CHECKER_EDGE_READ_WGSL, [checkerAccum] as never);
export const checkerMerge = wgslFn(CHECKER_MERGE_WGSL);

export const fieldInterleave = wgslFn(FIELD_INTERLEAVE_WGSL);
