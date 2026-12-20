// src/lab/sdf-zombie/webgpu/sdf-layer/resources.ts
//
// Construct the per-layer GPU resources in allocation order and share them across passes.

import type * as THREE from 'three/webgpu';
import type { SdfLayerOptions } from './contract';
import { createFrameState } from './frame-state';
import { createLayerHistory } from './history';
import { createMarchTargets } from './march-targets';
import { createFieldTargets } from './field-targets';
import { createDepthTargets } from './depth-targets';
import { createDepthSeed } from './depth-seed';
import { createScreenPasses } from './screen-passes';

export function createLayerResources(renderer: THREE.WebGPURenderer, options: SdfLayerOptions) {
  const frame = createFrameState(options);
  const history = createLayerHistory(options);
  const march = createMarchTargets(renderer, frame);
  const fields = createFieldTargets(frame);
  const depth = createDepthTargets(march);
  const seedPass = createDepthSeed(frame, history, march);
  const screens = createScreenPasses(frame, history, march, fields);
  return { renderer, frame, history, march, fields, depth, seedPass, screens };
}

export type LayerResources = ReturnType<typeof createLayerResources>;
