import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bladeRollForWorldPlane, GRIP_MIN, GRIP_MAX, makeSawAngle, sawAngleNormal, stepSawRoll, stepSawAngle } from './chainsaw/angle';
import { biteSeg, openBite } from './chainsaw/cut';
import type { Vec3 } from '../types';

const aim = (x: number, y: number): Vec3 => { const n = Math.hypot(x, y, 1); return [x/n, y/n, -1/n]; };
describe('automatic saw plane', () => {
  it('holds the level orientation on still aim and sub-threshold jitter', () => {
    let s = stepSawAngle(makeSawAngle(), aim(0, 0), 1/60);
    s = stepSawAngle(s, aim(0.0001, 0.0001), 1/60);
    expect(s.angle).toBe(0);
  });
  it('turns toward a vertical drag, holds it on release, and treats reverse motion as the same plane', () => {
    let s = stepSawAngle(makeSawAngle(), aim(0, 0), 1/60);
    for (let i = 1; i <= 40; i++) s = stepSawAngle(s, aim(0, i * 0.01), 1/60);
    expect(Math.abs(s.angle)).toBeGreaterThan(1.4);
    const before = s.angle;
    s = stepSawAngle(s, aim(0, 0.4), 1/60);
    expect(s.angle).toBe(before);
    s = stepSawAngle(s, aim(0, 0.39), 1/60);
    expect(Math.abs(Math.abs(s.angle) - Math.abs(before))).toBeLessThan(0.05);
  });
  it('uses the chosen initial plane for the wound and keeps it perpendicular to the bar', () => {
    const bar = aim(0.2, 0.1), normal = sawAngleNormal(bar, Math.PI / 4);
    const cut = biteSeg(openBite(1, { point: [0, 1, 0], bar, normal }));
    expect(cut.normal[0]).toBeCloseTo(normal[0]);
    expect(cut.normal[1]).toBeCloseTo(normal[1]);
    expect(cut.normal[2]).toBeCloseTo(normal[2]);
    expect(cut.normal.reduce((v, n, i) => v + n * bar[i]!, 0)).toBeCloseTo(0);
  });
  it('aligns the actual blade normal through a non-uniformly scaled view-model parent', () => {
    const parent = new THREE.Object3D();
    parent.rotation.set(0.15, -0.2, 0.1);
    parent.scale.set(0.65, 0.65, 1);
    const saw = new THREE.Object3D(); parent.add(saw);
    saw.rotation.set(0.44, 0.35, 1.4);
    parent.updateMatrixWorld(true);
    const face = new THREE.Vector3(1, 0, 0).applyQuaternion(saw.quaternion);
    const axis = new THREE.Vector3(0, 0, -1).applyQuaternion(saw.quaternion);
    const target = new THREE.Vector3(-0.6, 0.62, -0.51).normalize();
    const roll = bladeRollForWorldPlane(face.toArray() as Vec3, axis.toArray() as Vec3,
      target.toArray() as Vec3, parent.matrixWorld.elements);
    expect(roll).not.toBeNull();
    saw.rotateOnAxis(new THREE.Vector3(0, 0, -1), roll!);
    saw.updateWorldMatrix(true, false);
    const e = saw.matrixWorld.elements;
    const worldAxis = new THREE.Vector3(-e[8]!, -e[9]!, -e[10]!).normalize();
    const worldNormal = new THREE.Vector3(e[4]!, e[5]!, e[6]!).cross(new THREE.Vector3(e[8]!, e[9]!, e[10]!)).normalize();
    const desired = target.clone().addScaledVector(worldAxis, -target.dot(worldAxis)).normalize();
    expect(Math.abs(worldNormal.dot(desired))).toBeGreaterThan(0.99999);
  });
});

it('turns the whole tool within arm reach, including circles, release and a quick re-press', () => {
  const carry = 0.16;
  let roll = { angle: carry, goal: carry };
  const step = (target: number, rev = 1, held = true) => {
    const next = stepSawRoll(roll, target, carry, rev, held, 1 / 60);
    expect(next.angle).toBeGreaterThanOrEqual(GRIP_MIN);
    expect(next.angle).toBeLessThanOrEqual(GRIP_MAX);
    expect(Math.abs(next.angle - roll.angle)).toBeLessThanOrEqual(0.201);
    if (held) expect(Math.abs(Math.cos(next.goal - target))).toBeCloseTo(1);
    roll = next;
  };
  for (const sign of [1, -1]) {
    for (let i = 1; i <= 360; i++) step(sign * i * Math.PI / 60);
    for (const angle of [Math.PI / 2, -Math.PI / 4, Math.PI / 4, 0]) {
      for (let i = 0; i < 20; i++) step(angle);
      expect(Math.abs(Math.cos(roll.angle - angle))).toBeCloseTo(1);
    }
  }
  for (let i = 0; i < 9; i++) step(0, 1 - i / 18, false);
  for (let i = 0; i < 6; i++) step(2.25, 0.5 + i / 10);
  for (let i = 0; i <= 18; i++) step(0, 1 - i / 18, false);
  expect(roll.angle).toBeCloseTo(carry);
});

it('keeps the same grip near the equivalent-plane boundary', () => {
  let roll = { angle: 2.39, goal: 2.39 };
  for (const a of [2.43, 2.36, 2.4]) {
    roll = stepSawRoll(roll, a - Math.PI, 0.16, 1, true, 0.016);
    expect(roll.angle).toBeCloseTo(a);
  }
});
