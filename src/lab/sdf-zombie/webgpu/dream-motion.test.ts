import { expect, it } from 'vitest';
import { packMotion, snapshotActor, FRAME_FLOATS } from './dream-motion';
import { qRotate, type Quat } from '../vec';
import type { ClusterInfo } from '../types';

const head = (x: number): ClusterInfo => ({
  id: 0, limb: 'head', center: [x, 1.7, 1], radius: .18, start: 0, count: 1, alive: true,
});

it('keeps the capture immutable, even when the rig reuses its arrays', () => {
  const region = head(1), q: Quat = [0, 0, 0, 1];
  const center: [number, number, number] = [1, 1.7, 1];
  region.center = center;
  const shot = snapshotActor(12, [region], 0, q);
  center[0] = 3;
  q[1] = 1;
  expect(shot.regions[0]?.center[0]).toBe(1);
  expect(shot.regions[0]?.orientation).toEqual([0, 0, 0, 1]);
});

it('resolves actors by ID and regions by limb across a change of draw order', () => {
  const shot = [snapshotActor(40, [head(1)], 0, null), snapshotActor(5, [head(3)], 0, null)];
  const now = [snapshotActor(5, [head(1)], Math.PI / 2, null),
    snapshotActor(40, [{ ...head(2), limb: 'torso' }, head(3)], 0, null),
    snapshotActor(6, [head(4)], 0, null)];
  const f = new Float32Array(FRAME_FLOATS);
  packMotion(f, now, shot);
  expect(f[33]).toBe(4);
  expect([0, 1, 2, 3].map(i => f[36 + 12 * i + 7])).toEqual([2, -1, 1, -1]);
  expect(f[40]).toBe(3);
  expect(f[64]).toBe(1);
  const q = Array.from(f.slice(44, 48)) as Quat;
  expect(qRotate(q, [1, 0, 0])[2]).toBeCloseTo(1);
});

it('drops missing or severed parts instead of attaching prior faces to them', () => {
  const f = new Float32Array(FRAME_FLOATS);
  const missing = snapshotActor(40, [{ ...head(1), alive: false }], 0, null);
  packMotion(f, [missing], []);
  expect(f[33]).toBe(0);
});
