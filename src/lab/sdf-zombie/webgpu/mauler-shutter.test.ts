// src/lab/sdf-zombie/webgpu/mauler-shutter.test.ts
//
// Verify Mauler limb exposure from joint positions without a renderer.

import { describe, expect, it } from 'vitest';
import { maulerSweeps } from './mauler-shutter';
import type { Vec3 } from '../types';

const view = {
  matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1],
  height: 540, focal: 540,
};

function pose(x = 0, z = -3) {
  const points: Vec3[] = [[0,.7,z], [.49,1.35,z], [.6,.95,z], [x,.65,z]];
  return { names: ['hips','shoulderL','elbowL','handL'], points };
}

describe('Mauler shutter', () => {
  it('keeps static poses sharp even under a new camera and resolution', () => {
    const moved = { ...view, matrix: [...view.matrix], focal: 980, height: 980 };
    moved.matrix[12] = .7;
    expect(maulerSweeps(pose(), pose(), 16, moved)).toEqual([]);
    expect(maulerSweeps(pose(.002), pose(), 16, view)).toEqual([]);
  });

  it('starts a fresh history on spawn, long frames, teleports and time resets', () => {
    expect(maulerSweeps(pose(.2), undefined, 16, view)).toEqual([]);
    for (const dt of [-10,0,145]) expect(maulerSweeps(pose(.2), pose(), dt, view)).toEqual([]);
    expect(maulerSweeps(pose(.2, -1), pose(), 16, view)).toEqual([]);
    expect(maulerSweeps(pose(.2, .3), pose(0, .3), 16, view)).toEqual([]);
  });

  it('ramps a fast rake from stationary elbow to moving hooks and caps the trace', () => {
    const strokes = maulerSweeps(pose(.4), pose(), 16, view);
    expect(strokes).toHaveLength(1);
    const [ax, ay, bx, by] = strokes[0]!.velocity;
    expect(Math.hypot(ax,ay)).toBe(0);
    expect(bx).toBeCloseTo(18);
    expect(by).toBeCloseTo(0);
    expect(maulerSweeps(pose(-.4), pose(), 16, view)[0]!.velocity[2]).toBeCloseTo(-18);
  });

  it('uses exposure time independent of frame rate and scales it with resolution', () => {
    const length = (x: number, dt: number, scale: number) => maulerSweeps(pose(x), pose(), dt, {
      ...view, focal: view.focal*scale, height: view.height*scale,
    })[0]!.velocity[2];
    const width = length(.04, 16, 1);
    expect(width).toBeGreaterThan(2);
    expect(length(.08, 32, 1)).toBeCloseTo(width);
    expect(length(.04, 16, 2)).toBeCloseTo(2 * width);
  });
});
