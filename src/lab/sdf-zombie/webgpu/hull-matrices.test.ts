// src/lab/sdf-zombie/webgpu/hull-matrices.test.ts
//
// Compare the packed hull matrices to the previous Three.js transforms.

import { expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { writeHullMatrices } from './hull-matrices';
import type { Vec3 } from '../types';

it('matches the full instance buffer through truncation and reuse', () => {
  const actual = new THREE.InstancedMesh(undefined, undefined, 8);
  const expected = new THREE.InstancedMesh(undefined, undefined, 8);
  const m = new THREE.Matrix4();
  for (const count of [0, 7, 2, 8]) {
    const spheres = Array.from({ length: 8 }, (_, i) => ({
      centre: [i * 0.83, -count, count - i] as Vec3, radius: (i + count) * 0.057,
    }));
    for (const inset of [1, 0.9356]) {
      writeHullMatrices(actual.instanceMatrix.array as Float32Array, spheres, count, inset);
      for (let i = 0; i < count; i++) {
        const { centre, radius } = spheres[i]!;
        const r = radius / inset;
        expected.setMatrixAt(i, m.makeScale(r, r, r).setPosition(...centre));
      }
      expect(actual.instanceMatrix.array).toEqual(expected.instanceMatrix.array);
    }
  }
});
