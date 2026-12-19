// src/lab/sdf-zombie/webgpu/zombie-gpu/chunk-material.ts
//
// Bind reusable chunk materials to the state of the piece being drawn.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { type MarchUniforms, blankFaceTexture, defaultUniforms } from './uniforms';
import { type CrowdRecords, createCrowdRecords, MAX_CROWD_INSTANCES, allocateSlot } from '../crowd-records';
import type { PrevSource } from './depth-sources';
import type { SurfaceOutputOptions } from '../deferred-surface';
import { createDataTexture } from './wound-packing';
import { createFallbackHandVolumeTexture } from '../hand-volume';
import { texture, texture3D, uniform } from 'three/tsl';
import { createMarchMaterial } from './march-material';

/** Per-object inputs consumed by the one NodeMaterial shared by every gib.
 *
 * Three's object uniform group is rewritten before each draw. The update
 * callbacks below select this state from the mesh currently being rendered,
 * so simultaneous chunks share the expensive node graph while retaining
 * exclusive textures and values. */
export interface ChunkMaterialState {
  dataTexture: THREE.Texture;
  volumeTexture: THREE.Texture;
  uniforms: MarchUniforms;
  /** Crowd stage a (task 7c): the shared record slot this chunk writes its
   *  per-instance state into. */
  slot: number;
  /** The record buffer the slot lives in (the shared material's, or a
   *  private one-slot buffer for an isolated chunk view). */
  records: CrowdRecords;
  /** Per-draw base-slot config: x = 1 (one field), z = record slot. */
  instCfg: THREE.Vector4;
}

export const CHUNK_MATERIAL_STATE = '__sdfChunkMaterialState';

function chunkMaterialState(object: THREE.Object3D): ChunkMaterialState {
  const state = object.userData[CHUNK_MATERIAL_STATE] as ChunkMaterialState | undefined;
  if (!state) throw new Error('shared chunk material rendered without per-object state');
  return state;
}

type ObjectUpdatedNode = {
  onObjectUpdate(callback: (frame: { object: THREE.Object3D }) => unknown): unknown;
};

function bindObjectValue<T>(node: T, value: (state: ChunkMaterialState) => unknown): T {
  (node as unknown as ObjectUpdatedNode).onObjectUpdate(
    ({ object }) => value(chunkMaterialState(object)),
  );
  return node;
}

/** A single externally-owned march material for every simultaneously-live
 * gib chunk. Creating a fresh NodeMaterial per chunk makes Three rebuild the
 * complete WGSL node graph for each render object even when program keys
 * match; this object-update binding keeps that graph singular.
 *
 * M2 task 2: `options` selects the output mode. Surface mode (used by the
 * deferred game) emits the four named G-buffer attachments from the SAME
 * graph — the per-draw data rebinding below is what keeps two differently
 * bound chunks correct under one shared surface material. The per-draw
 * bound nodes are exposed (`dataNode`, `volumeNode`, `uniformNodes`) so a
 * test can perform exactly the rebinding a render performs:
 * `node.update({ object })` is the same callback the renderer invokes. */
export interface SharedChunkGpuMaterial {
  material: MeshBasicNodeMaterial;
  /** The per-draw bound data-texture node. */
  dataNode: { value: THREE.Texture; update: (frame: { object: THREE.Object3D }) => void };
  /** The per-draw bound volume-texture node. */
  volumeNode: { value: THREE.Texture; update: (frame: { object: THREE.Object3D }) => void };
  /** The per-draw bound base-slot node (x=1, z = the object's record slot). */
  instCfgNode: { value: THREE.Vector4; update: (frame: { object: THREE.Object3D }) => void };
  /** The seed uniform NODES — every one rebinds its .value per draw. */
  uniformNodes: MarchUniforms;
  /** Crowd stage a (task 7c): ONE record buffer shared by every chunk view;
   *  each view owns a distinct slot (chunks share the material's `inst` node,
   *  so they cannot own per-chunk buffers). */
  records: CrowdRecords;
  /** Lowest free record slot, or -1 when all `maxChunks` slots are taken. */
  allocSlot(): number;
  freeSlot(slot: number): void;
  dispose(): void;
}

export function createSharedChunkGpuMaterial(
  prev?: PrevSource,
  options?: SurfaceOutputOptions,
  /** Shared light list (plan 1, Task 12): the game's list storage node. Omitted, the zero
   *  fallback (each view's lightListCfg.x then stays 0). */
  lightList?: unknown,
): SharedChunkGpuMaterial {
  // These seeds establish the binding types before any chunk exists. They are
  // never sampled by a chunk draw: every node below swaps to the current
  // mesh's state through onObjectUpdate first.
  const seedFace = blankFaceTexture();
  const seedUniforms = defaultUniforms(seedFace);
  const { tex: seedData } = createDataTexture();
  const seedVolume = createFallbackHandVolumeTexture();
  // Crowd stage a (task 7c): ONE record buffer for every chunk, each chunk at
  // its own slot. Capacity defaults to the crowd maximum; the page passes its
  // own view cap (MAX_CHUNKS) so the pool can never under-allocate.
  const records = createCrowdRecords(options?.maxChunks ?? MAX_CROWD_INSTANCES);
  const freeSlots = new Set<number>();
  for (let i = 0; i < records.capacity; i++) freeSlots.add(i);

  for (const key of Object.keys(seedUniforms) as (keyof MarchUniforms)[]) {
    bindObjectValue(seedUniforms[key], state => state.uniforms[key].value);
  }
  const dataNode = bindObjectValue(texture(seedData), state => state.dataTexture);
  const volumeNode = bindObjectValue(texture3D(seedVolume), state => state.volumeTexture);
  // Per-draw base slot. The chunk's own instCfg vector is returned (never a
  // fresh allocation per draw) so the renderer's uniform write reads it.
  const instCfgNode = uniform(new THREE.Vector4(1, 0, 0, 0));
  bindObjectValue(instCfgNode, state => state.instCfg);
  const material = createMarchMaterial(
    dataNode, volumeNode, seedUniforms,
    undefined, undefined, undefined, undefined, undefined, prev,
    undefined, undefined, undefined, options?.output ?? 'lit', options?.shadowReceiver,
    undefined, undefined, undefined, undefined, undefined, undefined,
    { inst: records.node, instCfg: instCfgNode },
    lightList,
  );

  let disposed = false;
  return {
    material,
    dataNode: dataNode as unknown as SharedChunkGpuMaterial['dataNode'],
    volumeNode: volumeNode as unknown as SharedChunkGpuMaterial['volumeNode'],
    instCfgNode: instCfgNode as unknown as SharedChunkGpuMaterial['instCfgNode'],
    uniformNodes: seedUniforms,
    records,
    allocSlot() { return allocateSlot(freeSlots); },
    freeSlot(slot) {
      if (slot >= 0 && slot < records.capacity) freeSlots.add(slot);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      material.dispose();
      seedData.dispose();
      seedVolume.dispose();
      seedFace.dispose();
    },
  };
}
