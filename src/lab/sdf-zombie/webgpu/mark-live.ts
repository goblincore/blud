// src/lab/sdf-zombie/webgpu/mark-live.ts
//
// Marks a CPU-written GPU buffer for upload, only the rows in use, and only when something was written.
//
// DO NOT give a buffer THREE.DynamicDrawUsage. Three r188's WebGPU renderer writes a dynamic attribute on every
// render call that draws it, changed or not (renderers/common/Attributes.js update), and a storage buffer on every
// DRAW that binds it. An update range does not prevent it: the first write clears the ranges, and the next pass
// writes the whole array. Without the hint a buffer is written once per needsUpdate, and that is enough: three's
// refresh check (NodeMaterialObserver) compares the versions of attributes, indexes and instance matrices.
// Every write path must therefore mark what it wrote.
import type * as THREE from 'three/webgpu';

/** Upload rows 0 to `count` - 1 of `attr` on its next draw. `floats`: the row's length (an interleaved buffer has no
 *  itemSize). The caller has rewritten every one of those rows: a range not yet uploaded is replaced, not kept. */
export const markLive = (attr: THREE.BufferAttribute | THREE.InstancedInterleavedBuffer, count: number, floats = (attr as THREE.BufferAttribute).itemSize): void => {
  attr.clearUpdateRanges();
  attr.addUpdateRange(0, Math.max(count, 1) * floats);
  attr.needsUpdate = true;
};
