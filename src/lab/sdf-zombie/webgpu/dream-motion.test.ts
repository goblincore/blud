import { expect, it } from 'vitest';
import { packMotion, poseZombieLimbs, snapshotActor, poseWounds, FRAME_FLOATS, WOUND_DATA, WOUND_RANGES } from './dream-motion';
import { qRotate, type Quat } from '../vec';
import type { ClusterInfo, Primitive, ResolvedBone, Vec3 } from '../types';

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
  expect([0, 1, 2, 3].map(i => f[36 + 16 * i + 7])).toEqual([2, -1, 1, -1]);
  expect(f[40]).toBe(3);
  expect(f[72]).toBe(1);
  const q = Array.from(f.slice(44, 48)) as Quat;
  expect(qRotate(q, [1, 0, 0])[2]).toBeCloseTo(1);
});

it('drops missing or severed parts instead of attaching prior faces to them', () => {
  const f = new Float32Array(FRAME_FLOATS);
  const missing = snapshotActor(40, [{ ...head(1), alive: false }], 0, null);
  packMotion(f, [missing], []);
  expect(f[33]).toBe(0);
});

it('tracks elbow rotation independently and keeps the captured forearm tag after a sever', () => {
  const bones = new Map<string, ResolvedBone>([
    ['upperArm.l', { head: [0, 2, 0], tail: [0, 1, 0] }],
    ['foreArm.l', { head: [0, 1, 0], tail: [0, 0, 0] }],
  ]);
  function pose(hand: Vec3, intact: boolean) {
    const arm: ClusterInfo = { ...head(0), limb: 'armL' };
    const actor = snapshotActor(0, intact ? [head(0), arm] : [arm], 0, null);
    poseZombieLimbs(actor, bones, {
      names: ['shoulderL', 'elbowL', 'handL'], points: [[0, 2, 0], [0, 1, 0], hand],
    }, 0);
    return actor;
  }
  const capture = pose([0, 0, 0], true);
  const hand: [number, number, number] = [0, 1, 1];
  const bent = pose(hand, false);
  hand[2] = 5;
  expect(bent.regions.map(r => r.bone)).toEqual(['upperArm.l', 'foreArm.l']);
  const out = new Float32Array(FRAME_FLOATS);
  packMotion(out, [bent], [capture]);
  expect(out[43]).toBe(0x21);
  expect(out[59]).toBe(0x31);
  expect([...out.slice(44, 48)]).toEqual([0, 0, 0, 1]);
  expect([...out.slice(64, 68)]).toEqual([0, 0, 0.5, 1]);
  const q = Array.from(out.slice(60, 64)) as Quat;
  expect(qRotate(q, [0, 0, 1])[1]).toBeCloseTo(-1);
});

const torsoPrim = (x: number): Primitive => ({
  a: [x, 1, 0], b: [x, 1, 0], radius: 0.15, scale: [1, 1, 1],
  orient: [0, 0, 0, 1], blendK: 0.02, limb: 'torso', cluster: 1,
});

it('reveals a moving crown only on its live actor and clears the range on respawn', () => {
  const clean = snapshotActor(0, [head(0), { ...head(0), limb: 'torso' }], 0, null);
  const other = snapshotActor(1, [head(1)], 0, null);
  const hit = (x: number) => ({ ...clean, wounds: poseWounds([torsoPrim(x)], [{
    primIdx: 0, local: [0, 0, 0.15], radius: 0.09, crown: true, type: 'blast', ageSec: 0,
  }], 0) });
  const out = new Float32Array(FRAME_FLOATS);
  packMotion(out, [hit(2), other], [other, clean]);
  const range = (i: number) => [...out.slice(WOUND_RANGES + 4*i, WOUND_RANGES + 4*i + 2)];
  expect([range(0), range(1), range(2)]).toEqual([[0, 1], [0, 1], [1, 1]]);
  expect(out[WOUND_DATA]).toBe(2);
  expect(out[WOUND_DATA + 2]).toBeCloseTo(0.15);
  expect(out[WOUND_DATA + 3]).toBeGreaterThan(0.09);
  packMotion(out, [hit(3)], [hit(2)]);
  expect(out[WOUND_DATA]).toBe(3);
  packMotion(out, [clean], [hit(3)]);
  expect([range(0), range(1)]).toEqual([[0, 0], [0, 0]]);
});

it('uses a narrow segment for blade wounds and discards missing anchors', () => {
  const cut = { primIdx: 0, local: [0, 0, 0] as Vec3, radius: 0.25, type: 'blast' as const,
    ageSec: 0, shape: 'cut' as const, cutDir: [1, 0, 0] as Vec3, kerf: 0.01 };
  const masks = poseWounds([torsoPrim(0)], [cut, { ...cut, primIdx: 4 }], 0);
  expect(masks).toHaveLength(1);
  expect(masks[0]?.halfAxis).toEqual([0.25, 0, 0]);
  expect(masks[0]?.radius).toBeLessThan(0.04);
});
