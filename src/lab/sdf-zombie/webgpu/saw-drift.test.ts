// src/lab/sdf-zombie/webgpu/saw-drift.test.ts
//
// Check that blade walk can be resisted and cannot spin or permanently offset the view.
import { describe, expect, it } from 'vitest';
import { NO_PULL, boneResponse, pulledAim, stepSawDrift, type SawLoad } from './chainsaw/drift';
import { growBite, openBite } from './chainsaw/cut';

const load: SawLoad = {
  chain: [1, 0, 0], age: 1, near: 0.5, smallTarget: false, distance: 0.45, yaw: 0, pitch: 0, frustum: { tanH: 1, tanV: 0.75 },
};

describe('chain pull', () => {
  it('tracks the chain in the camera frame and lets the player steer against it', () => {
    const drift = stepSawDrift(NO_PULL, load, 0.2);
    expect(drift.x).toBeGreaterThan(0.02);
    expect(drift.y).toBeCloseTo(0);
    expect(pulledAim({ x: -drift.x, y: 0 }, drift)).toEqual(NO_PULL);
    expect(pulledAim({ x: 1, y: 0 }, drift)).toEqual({ x: 1, y: 0 });
    const side = stepSawDrift(NO_PULL, { ...load, chain: [0, 0, 1], yaw: Math.PI / 2 }, 0.2);
    expect(side.x).toBeCloseTo(drift.x);
    const up = stepSawDrift(NO_PULL, { ...load, chain: [0, 1, 0] }, 0.2);
    expect(up.y).toBeGreaterThan(0);
    expect(stepSawDrift(up, { ...load, chain: [0, -1, 0] }, 0.2).y).toBeGreaterThan(0);
  });

  it('is bounded across frame rates, weaker on a limb and settles completely on release', () => {
    for (const fps of [30, 60, 144]) {
      let drift = NO_PULL;
      for (let i = 0; i < 4 * fps; i++) {
        drift = stepSawDrift(drift, { ...load, age: i / fps }, 1 / fps);
        expect(drift.x).toBeLessThan(0.081);
      }
      expect(drift.x).toBeGreaterThan(0.025);
      expect(stepSawDrift(NO_PULL, { ...load, smallTarget: true }, 0.3).x).toBeLessThan(0.030);
      expect(stepSawDrift(drift, null, 0)).toBe(drift);
      for (let i = 0; i < fps / 3; i++) drift = stepSawDrift(drift, null, 1 / fps);
      expect(drift).toBe(NO_PULL);
    }
  });

  it('binds, runs away and settles at a controllable load across frame rates', () => {
    expect(boneResponse(null)).toEqual({ brake: 0, run: 0 });
    expect(boneResponse(0.05)).toEqual({ brake: 1, run: 0 });
    expect(boneResponse(0.17)).toEqual({ brake: 0, run: 1 });
    expect(boneResponse(0.55)).toEqual(boneResponse(null));
    for (const smallTarget of [false, true]) {
      for (const fps of [30, 60, 144]) {
        const base = { ...load, smallTarget };
        const start = stepSawDrift(NO_PULL, base, 0.3);
        let drift = start, peak = 0;
        for (let i = 1; i <= fps; i++) {
          const t = i / fps;
          const bone = boneResponse(t);
          drift = stepSawDrift(drift, { ...base, bone, age: load.age + t }, 1 / fps);
          if (t >= 0.066 && t <= 0.08) expect(drift.x).toBeLessThan(start.x * 0.35);
          if (t > 0.1) peak = Math.max(peak, drift.x);
          expect(pulledAim({ x: -drift.x, y: 0 }, drift)).toEqual(NO_PULL);
        }
        expect(peak).toBeGreaterThan(smallTarget ? 0.054 : 0.145);
        expect(peak).toBeLessThan(smallTarget ? 0.073 : 0.19);
        expect(drift.x).toBeLessThan(0.55 * peak);
      }
    }
  });

  it('bounds the kick at extended limb reach without reducing close-contact torque', () => {
    const hit = { ...load, bone: boneResponse(0.17), distance: 1.31 };
    const far = stepSawDrift(NO_PULL, { ...hit, smallTarget: true }, 0.2);
    expect(far.x * hit.distance).toBeCloseTo(0.033, 3);
    expect(stepSawDrift(NO_PULL, { ...hit, smallTarget: true, distance: 0.45 }, 0.2).x).toBeGreaterThan(2 * far.x);
    expect(stepSawDrift(NO_PULL, hit, 0.2).x).toBeGreaterThan(0.14);
  });

  it('lets the teeth move across the skin without mistaking the motor for a diagonal drag', () => {
    const b = openBite(1, { point: [0, 1, 0], steer: [0, 1, 0], bar: [0, 0, -1] });
    const pulled = growBite(b, { point: [0.04, 1, 0], steer: [0, 1, 0], bar: b.bar }, 0.1).bite;
    expect(pulled.along).toBeNull();
    expect(pulled.last[0]).toBeCloseTo(0.04);
    const vertical = growBite(pulled, { point: [0.04, 1.03, 0], steer: [0, 1.03, 0], bar: b.bar }, 0.1).bite;
    expect(vertical.along).toEqual([0, 1, 0]);
  });
});
