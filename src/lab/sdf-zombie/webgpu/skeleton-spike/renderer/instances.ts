// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/instances.ts
//
// Allocate and grow split and light attributes and restrict GPU uploads to the active rows.

import * as THREE from 'three/webgpu';
import { NO_OWNER_PICKS } from '../../bone-instancer';
import { SPLIT_INSTANCE_ATTRS, SPLIT_INSTANCE_FLOATS } from '../mesh-split';
import { ensureSegmentMatrices } from '../segment-instance';

/** The geometry's per-instance `name` attribute (itemSize floats, `init` fill), at least `cap`
 *  instances (grown in step with the batch, contents kept). */
const ensureInstanced = (geometry: THREE.BufferGeometry, name: string, itemSize: number, init: number, cap: number): THREE.InstancedBufferAttribute => {
  const cur = geometry.getAttribute(name) as THREE.InstancedBufferAttribute | undefined;
  if (cur && cur.count >= cap) return cur;
  const next = new THREE.InstancedBufferAttribute(new Float32Array(cap * itemSize).fill(init), itemSize);
  next.setUsage(THREE.DynamicDrawUsage);
  if (cur) (next.array as Float32Array).set(cur.array as Float32Array);
  geometry.setAttribute(name, next);
  return next;
};
/** One flag per seated eye, including each split copy. Debris defaults to unlit. */
export const eyeGlowRows = (geometry: THREE.BufferGeometry, cap: number) =>
  ensureInstanced(geometry, 'iEyeGlow', 1, 0, cap);

/** A split geometry's records (mesh-split.ts packSplitInstance): ONE interleaved instance buffer of
 *  SPLIT_INSTANCE_FLOATS a row, read as the four vec4 attributes SPLIT_INSTANCE_ATTRS. One buffer, not four: the
 *  pipeline may bind 8 vertex buffers, and position, normal, meshFeature (an anatomical plate: uv in its place),
 *  the instance matrix (segment-instance.ts, one interleaved buffer too), iLights and iFill are six. At least `cap` rows (grown with the batch; the rows are
 *  rewritten every update). */
export const splitRows = (geometry: THREE.BufferGeometry, cap = 0): THREE.InstancedInterleavedBuffer => {
  const cur = (geometry.getAttribute(SPLIT_INSTANCE_ATTRS[0]) as THREE.InterleavedBufferAttribute | undefined)?.data as THREE.InstancedInterleavedBuffer | undefined;
  if (cur && cur.count >= cap) return cur;
  const next = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * SPLIT_INSTANCE_FLOATS), SPLIT_INSTANCE_FLOATS);
  next.setUsage(THREE.DynamicDrawUsage);
  if (cur) (next.array as Float32Array).set(cur.array as Float32Array);
  SPLIT_INSTANCE_ATTRS.forEach((name, k) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(next, 4, k * 4)));
  return next;
};
/** iLights (4 packed picks), iFill (1 float) and the instance matrix (identity), all sized to `cap` instances; a
 *  split batch's records with them. A plain debris mesh on a segment material takes one of each. */
export const ensureLights = (geometry: THREE.BufferGeometry, cap: number, split: boolean) => {
  ensureSegmentMatrices(geometry, cap);
  ensureInstanced(geometry, 'iLights', 4, NO_OWNER_PICKS, cap);
  ensureInstanced(geometry, 'iFill', 1, 1, cap);
  if (split) splitRows(geometry, cap);
};
/** Upload only the live instances (M3): the attribute is DynamicDrawUsage, so three uploads it
 *  every frame, whole, unless a range is set; r186's WebGPU backend honours BufferAttribute
 *  updateRanges (and clears them after the write). */
export const markLive = (attr: THREE.InstancedBufferAttribute | THREE.InstancedInterleavedBuffer, count: number, floats = (attr as THREE.InstancedBufferAttribute).itemSize) => {
  attr.clearUpdateRanges();
  attr.addUpdateRange(0, Math.max(count, 1) * floats);
  attr.needsUpdate = true;
};
