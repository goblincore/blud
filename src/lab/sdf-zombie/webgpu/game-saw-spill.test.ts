// src/lab/sdf-zombie/webgpu/game-saw-spill.test.ts
//
// Verify the spill mesh follows a falling cut, comes to rest and stops uploading.
import * as THREE from 'three/webgpu';
import { expect, it } from 'vitest';
import type { Vec3 } from '../types';
import { attachSawSpill } from './game-saw-spill';

const up: Vec3 = [0, 1, 0], bar: Vec3 = [0, 0, -1];

it('adds no draw if the saw missed the gut', () => {
  const a = new THREE.Group(), b = new THREE.Group();
  expect(attachSawSpill([], up, bar, a, b)).toBeUndefined();
  expect(a.children.length + b.children.length).toBe(0);
});

it('keeps both coils in one draw on the correct half and stops updating after settling', () => {
  const a = new THREE.Group(), b = new THREE.Group();
  const loops = [-0.047, 0.047].map(x => Array.from({ length: 9 }, (_, i): Vec3 =>
    [x + 0.022 * Math.sin(i * Math.PI * 2 / 9), 1, 0.022 * Math.cos(i * Math.PI * 2 / 9)]));
  const spill = attachSawSpill(loops, up, bar, a, b)!;
  expect(spill.group).toBe(a);
  expect(a.children).toHaveLength(1);
  expect(b.children).toHaveLength(0);
  const mesh = a.children[0] as THREE.Mesh;
  const p = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const n = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
  spill.moved(0);
  const start = p.array.slice();
  for (let i = 0; i < 120; i++) {
    a.matrix.makeRotationY(Math.min(0.9, i / 45)).setPosition(0, -Math.min(0.85, i / 48), 0.1);
    spill.moved(1 / 60);
  }
  expect(p.array).not.toEqual(start);
  expect(p.array.every(Number.isFinite)).toBe(true);
  expect(n.array.every(Number.isFinite)).toBe(true);
  expect(mesh.geometry.index!.array.every(index => index < p.count)).toBe(true);
  expect(mesh.frustumCulled).toBe(true);
  expect(mesh.geometry.boundingSphere!.radius).toBeLessThan(0.5);
  const version = p.version;
  spill.moved(1 / 30);
  expect(p.version).toBe(version);
});
