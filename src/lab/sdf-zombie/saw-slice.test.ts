// src/lab/sdf-zombie/saw-slice.test.ts
//
// The blade plane, physics contacts, and rendered half-spaces agree as a piece moves.
import { describe, it, expect } from 'vitest';
import { ZOMBIE } from './body';
import { buildBody, DEFAULT_BUILD_OPTS } from './build-body';
import { chunkPoint, makeChunk, squashFactors, stepChunk } from './gib-chunks';
import { add, cross, dot, len, normalize, qFromAxisAngle, scale } from './vec';
import { planSlice, signedSide, torsoSliceProgress, touchesTorso, worldSlice } from './saw-slice';
import type { Vec3 } from './types';

const body = buildBody(ZOMBIE, DEFAULT_BUILD_OPTS);
const at: Vec3 = [0, 1.01, 0], bar: Vec3 = [0, 0, -1], up: Vec3 = [0, 1, 0];
describe('live torso cut', () => {
  it('needs both sustained contact and a deep kerf', () => {
    expect(torsoSliceProgress(0.15, 0.3, 1, 0)).toBeCloseTo(0.5);
    expect(torsoSliceProgress(0.055, 3, 1, 0)).toBeCloseTo(0.5);
    expect(torsoSliceProgress(0.11, 0.6, 1, 0)).toBe(1);
    expect(torsoSliceProgress(0.15, 0.6, 0.7, 0)).toBeLessThan(1);
    expect(torsoSliceProgress(0.15, 1.1, 0.7, 0)).toBe(1);
  });
  it('requires time, depth and actual travel for lengthwise cuts', () => {
    expect(torsoSliceProgress(0.15, 5, 0, 0)).toBe(0);
    expect(torsoSliceProgress(0.15, 5, 0, 0.07)).toBeCloseTo(0.5);
    expect(torsoSliceProgress(0.15, 1.2, 0, 0.2)).toBeLessThan(1);
    expect(torsoSliceProgress(0.13, 2, 0, 0.2)).toBeLessThan(1);
    expect(torsoSliceProgress(0.15, 1.6, 0, 0.14)).toBe(1);
  });
  it('rejects a miss and a degenerate plane without retiring a body', () => {
    expect(planSlice(body.prims, [0, 0.48, 0], up, bar, [1, 0, 0])).toBeNull();
    expect(planSlice(body.prims, [0, 3, 0], up, bar, [1, 0, 0])).toBeNull();
    expect(planSlice(body.prims, at, [0, 0, 0], bar, [1, 0, 0])).toBeNull();
  });
  it('allows a second seat only on live torso flesh, never the chin or a hand', () => {
    expect(touchesTorso(body.prims, at)).toBe(true);
    expect(touchesTorso(body.prims, [0, 1.65, 0])).toBe(false);
    expect(touchesTorso(body.prims.map(p => ({ ...p, dead: true })), at)).toBe(false);
  });
  it('drops dead limbs, keeps the head on top and supports both sides only by surviving flesh', () => {
    const prims = body.prims.map(p => p.limb === 'armL' ? { ...p, dead: true } : p);
    const { halves: [a, b], loose } = planSlice(prims, at, up, bar, [1, 0, 0])!;
    expect(loose.map(p => p.limb)).toEqual(['armR']);
    expect(loose[0]!.side).toBe(-1);
    expect(b.prims.some(p => p.limb === 'armR')).toBe(false);
    expect(a.prims.some(p => p.limb === 'head')).toBe(true);
    expect(b.prims.some(p => p.limb === 'head')).toBe(false);
    for (const h of [a, b]) {
      expect(h.prims.some(p => p.dead)).toBe(false);
      expect(h.support.length).toBeGreaterThan(1);
      for (const s of h.support) expect(signedSide(s.c, h.plane) + s.r).toBeLessThan(1e-6);
    }
  });
  it('opens a vertical tear progressively and carries the fibre direction through a tumble', () => {
    const { halves: [a, b] } = planSlice(body.prims, at, [1, 0, 0], bar, [0, -1, 0])!;
    expect(a.velocity[0] - b.velocity[0]).toBeGreaterThan(0.9);
    expect(a.velocity[0] - b.velocity[0]).toBeLessThan(1.6);
    expect(Math.abs(a.velocity[1] - b.velocity[1])).toBeGreaterThan(0.2);
    expect(Math.abs(len(a.spin) - len(b.spin))).toBeGreaterThan(0.3);
    const c = makeChunk('torso', a.origin, a.velocity, 1, up);
    c.quat = qFromAxisAngle(normalize([1, 0, 1]), 1.2);
    c.squash = 0.42;
    const face = worldSlice(c, a.plane);
    expect(len(face.up!)).toBeCloseTo(1);
    expect(dot(face.up!, face.normal)).toBeCloseTo(0);
  });
  for (const n of [up, normalize([1, 1, 0]), [1, 0, 0] as Vec3]) {
    it('keeps the plane and the moving cut coplanar for ' + n.join(','), () => {
      const { halves } = planSlice(body.prims, at, n, bar, cross(bar, n))!;
      expect(dot(halves[0].plane.normal, halves[1].plane.normal)).toBeCloseTo(-1);
      for (const h of halves) {
        let c = makeChunk('torso', h.origin, h.velocity, 1, up, () => 0.5, 'limb', { angVel: h.spin }, h.support);
        c.slice = h.plane;
        expect(signedSide(at, worldSlice(c, c.slice))).toBeCloseTo(0.006);
        c = stepChunk(c, 1 / 60);
        c.quat = qFromAxisAngle(normalize([1, 2, -3]), 1.1);
        c.squash = 0.42;
        const { sx, sy, sz } = squashFactors(c), plane = worldSlice(c, c.slice!);
        const toWorld = (p: Vec3) => chunkPoint(c, p, sx, sy, sz);
        expect(len(plane.normal)).toBeCloseTo(1);
        expect(len(plane.up!)).toBeCloseTo(1);
        expect(dot(plane.up!, plane.normal)).toBeCloseTo(0);
        for (const t of [bar, cross(bar, n)]) expect(signedSide(toWorld(add(h.plane.center, t)), plane)).toBeCloseTo(0);
        expect(signedSide(toWorld(add(h.plane.center, scale(h.plane.normal, -0.05))), plane)).toBeLessThan(0);
      }
    });
  }
});
