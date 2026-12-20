// src/lab/sdf-zombie/webgpu/game-saw-tissue.test.ts
//
// Check the paired tissue meshes follow both parents, then stay separate and stop uploading after the tear.
import * as THREE from 'three/webgpu';
import { expect, it } from 'vitest';
import { ZOMBIE } from '../body';
import { buildBody, DEFAULT_BUILD_OPTS } from '../build-body';
import type { Vec3 } from '../types';
import { attachSawTissue } from './chainsaw/tissue';

const body = buildBody(ZOMBIE, DEFAULT_BUILD_OPTS);
function pair(n: Vec3 = [1, 0, 0]) {
  const left = new THREE.Group(), right = new THREE.Group();
  const tissue = attachSawTissue(body.prims, [0, 1.1, 0], n, left, right)!;
  const tick = () => { tissue.moved(1 / 60); tissue.moved(1 / 60); };
  const mesh = (group: THREE.Group) => group.getObjectByName('sawn-tissue') as THREE.Mesh;
  const lp = mesh(left).geometry.getAttribute('position') as THREE.BufferAttribute;
  const rp = mesh(right).geometry.getAttribute('position') as THREE.BufferAttribute;
  return { tissue, tick, lp, rp, left, right };
}

it('draws round strands on a level cut and leaves visible ends on both faces after they recoil', () => {
  const { left, right, tick, lp, rp } = pair([0, 1, 0]);
  left.matrix.makeTranslation(0, 0.075, 0);
  right.matrix.makeTranslation(0, -0.075, 0);
  tick();
  const normal = (left.getObjectByName('sawn-tissue') as THREE.Mesh).geometry.getAttribute('normal');
  const v = new THREE.Vector3();
  for (let i = 0; i < normal.count; i++) {
    expect(v.fromBufferAttribute(normal, i).length()).toBeCloseTo(1);
  }
  left.matrix.makeTranslation(0, 0.25, 0);
  right.matrix.makeTranslation(0, -0.25, 0);
  for (let i = 0; i < 38; i++) tick();
  const reach = (part: THREE.BufferAttribute, sign: number) =>
    Math.max(...Array.from({ length: part.count }, (_, i) => sign * (part.getY(i) - 1.1)));
  expect(reach(lp, -1)).toBeGreaterThan(0.06);
  expect(reach(rp, 1)).toBeGreaterThan(0.015);
});

it('meets at the same points through a moving gap, recoils, and sleeps on each parent', () => {
  const { tick, lp, rp, left, right } = pair();
  const nearGap = () => {
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    for (let i = 0; i < lp.count; i++) {
      a.fromBufferAttribute(lp, i).applyMatrix4(left.matrix);
      b.fromBufferAttribute(rp, i).applyMatrix4(right.matrix);
      if (a.distanceTo(b) < 0.01) return true;
    }
    return false;
  };
  left.matrix.makeTranslation(0.054, 0.01, 0);
  right.matrix.makeTranslation(-0.054, 0, 0);
  tick();
  expect(nearGap()).toBe(true);
  left.matrix.makeTranslation(0.205, 0, 0);
  right.matrix.makeTranslation(-0.205, 0, 0);
  for (let i = 0; i < 38; i++) tick();
  expect(nearGap()).toBe(false);
  expect(lp.array.every(Number.isFinite)).toBe(true);
  expect(rp.array.every(Number.isFinite)).toBe(true);
  const version = lp.version;
  tick();
  expect(lp.version).toBe(version);
});

it('early eviction ends the shared simulation and leaves no thread stretching into empty space', () => {
  const { tick, tissue, lp, left, right } = pair();
  left.matrix.makeTranslation(0.12, 0, 0);
  right.matrix.makeTranslation(-0.12, 0, 0);
  tick();
  tissue.release();
  const version = lp.version;
  for (let i = 0; i < lp.count; i++) expect(Math.abs(lp.getX(i))).toBeLessThan(0.065);
  tissue.release();
  tick();
  expect(lp.version).toBe(version);
});
