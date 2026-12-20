// src/lab/sdf-zombie/webgpu/saw-contact.test.ts
import { describe, expect, it } from 'vitest';
import { SAW, levelNormal, sawContact, type SawTrace } from './chainsaw/contact';
import type { Vec3 } from '../types';

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const EYE: Vec3 = [0, 1.6, 0];
/** A wall of flesh at z = -d: the trace hits it when the ray reaches it within `reach`. */
const wallAt = (d: number, id = 7): SawTrace => (o, dir, reach) => {
  if (dir[2] >= 0) return { actorId: -1, hit: null };
  const t = (-d - o[2]) / dir[2];
  return t <= reach ? { actorId: id, hit: [o[0] + dir[0] * t, o[1] + dir[1] * t, o[2] + dir[2] * t] } : { actorId: -1, hit: null };
};

describe('sawContact', () => {
  it('reports the actor, the point, the bar and the distance', () => {
    const c = sawContact(EYE, [0, 0, -1], 1, wallAt(0.6));
    expect(c).not.toBeNull();
    expect(c!.actorId).toBe(7);
    expect(c!.point[2]).toBeCloseTo(-0.6, 6);
    expect(c!.bar).toEqual([0, 0, -1]);
    expect(c!.dist).toBeCloseTo(0.6, 6);
  });

  it('does not bite beyond SAW.reach', () => {
    expect(sawContact(EYE, [0, 0, -1], 1, wallAt(SAW.reach + 0.05))).toBeNull();
    expect(sawContact(EYE, [0, 0, -1], 1, wallAt(SAW.reach - 0.05))).not.toBeNull();
  });

  it('accounts for the low grip at the waist and caps steep downward reach', () => {
    const down: Vec3 = [0, -0.4, -Math.sqrt(0.84)];
    const distance = (aim: Vec3, d: number) => sawContact(EYE, aim, 1, wallAt(-aim[2] * d));
    expect(distance(down, 1.01)?.dist).toBeCloseTo(1.01);
    expect(distance(down, 1.03)).toBeNull();
    const shin: Vec3 = [0, -0.89, -Math.sqrt(1 - 0.89 ** 2)];
    expect(distance(shin, 1.47)?.dist).toBeCloseTo(1.47);
    expect(distance(shin, 1.54)).toBeNull();
    expect(distance([0, -0.8, -0.6], 1.49)).toBeNull();
    expect(distance([0, 0.4, down[2]], 0.91)).toBeNull();
  });

  it('does not bite until the saw is pushed out past SAW.biteRev', () => {
    expect(sawContact(EYE, [0, 0, -1], SAW.biteRev - 0.01, wallAt(0.5))).toBeNull();
    expect(sawContact(EYE, [0, 0, -1], SAW.biteRev, wallAt(0.5))).not.toBeNull();
  });

  it('passes the eye, the aim and the reach to the trace', () => {
    const seen: { o: Vec3; d: Vec3; r: number }[] = [];
    const aim: Vec3 = [0.6, 0, -0.8];
    sawContact(EYE, aim, 1, (o, d, r) => { seen.push({ o, d, r }); return { actorId: -1, hit: null }; });
    expect(seen).toEqual([{ o: EYE, d: aim, r: SAW.reach }]);
  });

  it('the level normal is up, made perpendicular to a pitched bar', () => {
    expect(levelNormal([0, 0, -1])).toEqual([0, 1, 0]);
    const bar: Vec3 = [0, -0.6, -0.8];
    const n = levelNormal(bar);
    expect(len(n)).toBeCloseTo(1, 6);
    expect(dot(n, bar)).toBeCloseTo(0, 6);
    expect(n[1]).toBeGreaterThan(0);
  });

  it('a bar pointing straight up or down falls back to a normal across the view', () => {
    const n = levelNormal([0, -1, 0]);
    expect(len(n)).toBeCloseTo(1, 6);
    expect(dot(n, [0, -1, 0])).toBeCloseTo(0, 6);
  });

  it('the chain runs in the cut plane, across the bar, unit length', () => {
    const c = sawContact(EYE, [0, 0, -1], 1, wallAt(0.5))!;
    expect(len(c.chain)).toBeCloseTo(1, 6);
    expect(dot(c.chain, c.bar)).toBeCloseTo(0, 6);
    expect(dot(c.chain, c.normal)).toBeCloseTo(0, 6);
    // Level cut, looking down -z: the chain throws to the player's right (+x).
    expect(c.chain[0]).toBeCloseTo(1, 6);
  });

  it('takes a cut-plane normal from the caller (milestone 2), made perpendicular to the bar', () => {
    const c = sawContact(EYE, [0, 0, -1], 1, wallAt(0.5), [1, 0, -0.5])!;
    expect(dot(c.normal, c.bar)).toBeCloseTo(0, 6);
    expect(c.normal[0]).toBeCloseTo(1, 6);
  });
});
