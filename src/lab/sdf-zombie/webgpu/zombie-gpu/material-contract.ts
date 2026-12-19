// src/lab/sdf-zombie/webgpu/zombie-gpu/material-contract.ts
//
// Describe march result swizzles, surface classes, shadow and segment-volume bindings.

import type * as THREE from 'three/webgpu';

/**
 * Swizzle accessors on a wgslFn result.
 *
 * three 0.185 types wgslFn's return as a plain Node, which has no `.xyz` or
 * `.w` on it even though the node system supplies them at runtime. Casting
 * through a named shape records which components march-material.ts reads.
 */
export type Swizzled = { xyz: unknown; w: unknown };

/** The level-shadow TextureNode createMarchMaterial attaches to its material
 *  (perf round 2 task 7). `.value` is rebound to the twin light's real
 *  depthTexture once three has rendered it — the same live-rebind mechanism
 *  as setFaceTexture. */
export interface MaterialWithLevelShadowTex {
  levelShadowTex: { value: THREE.Texture };
}
export interface MaterialWithSegmentVolume {
  segVolumeAtlas: { value: THREE.Texture };
  segVolumeMeta: { value: THREE.Texture };
}
/** Surface-mode march materials carry the packed emission-class uniform
 *  (M2 task 2): base class + shadow receiver bit, flippable at runtime via
 *  `.value` without rebuilding the pipeline. `surfaceKind` is the same
 *  value, frozen at construction, for route diagnostics. */
export interface MaterialWithSurfaceClass {
  surfaceClass: { value: number };
  surfaceKind: number;
}
/** The same handle, as the view exposes it. */
export interface LevelShadowTexHandle {
  value: THREE.Texture;
}
