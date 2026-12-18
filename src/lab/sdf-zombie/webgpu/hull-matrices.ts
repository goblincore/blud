// src/lab/sdf-zombie/webgpu/hull-matrices.ts
//
// Write uniform-scale sphere transforms into a dedicated Three.js instance buffer.

import type { Vec3 } from '../types';

// InstancedMesh initializes every slot to identity. These hulls only ever
// translate and uniformly scale, so the ten invariant entries stay intact.
export function writeHullMatrices(
  out: Float32Array, spheres: readonly { centre: Vec3; radius: number }[], count: number, inset = 1,
): void {
  for (let i = 0; i < count; i++) {
    const { centre, radius } = spheres[i]!;
    const offset = i * 16;
    out[offset] = out[offset + 5] = out[offset + 10] = radius / inset;
    out[offset + 12] = centre[0];
    out[offset + 13] = centre[1];
    out[offset + 14] = centre[2];
  }
}
