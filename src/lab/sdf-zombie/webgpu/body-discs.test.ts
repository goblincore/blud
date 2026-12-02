// src/lab/sdf-zombie/webgpu/body-discs.test.ts
import { describe, expect, it } from 'vitest';
import { bodyDiscs } from './body-discs';
import { makeLens } from './fisheye';

// A camera at the origin looking down -z: projection only, column-major. Depth rows do not matter here.
const FOV = 60, ASPECT = 4 / 3;
const F = 1 / Math.tan((FOV * Math.PI) / 360);
const VP = [F / ASPECT, 0, 0, 0, 0, F, 0, 0, 0, 0, -1, -1, 0, 0, -0.1, 0];
const FLAT = makeLens(FOV, FOV, ASPECT);                   // centre FOV = render FOV: the lens is off exactly

describe('bodyDiscs', () => {
  it('puts a sphere straight ahead at the screen centre, at its projected size', () => {
    const d = bodyDiscs([{ centre: [0, 0, -4], radius: 0.5 }], VP, F, FLAT);
    expect(d).toHaveLength(3);
    expect(d[0]).toBeCloseTo(0.5, 9);
    expect(d[1]).toBeCloseTo(0.5, 9);
    expect(d[2]).toBeCloseTo((0.5 * F) / 4 / 2, 9);          // NDC is two units tall: half of it in screen heights
  });

  it('has v at the top of the screen for a sphere above the view axis, u to the right for one to the right', () => {
    const [u, v] = bodyDiscs([{ centre: [1, 1, -4], radius: 0.1 }], VP, F, FLAT);
    expect(u!).toBeGreaterThan(0.5);
    expect(v!).toBeLessThan(0.5);
  });

  it('adds the margin to the radius', () => {
    const bare = bodyDiscs([{ centre: [0, 0, -4], radius: 0.5 }], VP, F, FLAT)[2]!;
    const padded = bodyDiscs([{ centre: [0, 0, -4], radius: 0.5 }], VP, F, FLAT, 0.25)[2]!;
    expect(padded / bare).toBeCloseTo(1.5, 9);
  });

  it('leaves out spheres behind the camera and spheres wholly off the screen', () => {
    expect(bodyDiscs([{ centre: [0, 0, 4], radius: 0.5 }], VP, F, FLAT)).toEqual([]);
    expect(bodyDiscs([{ centre: [40, 0, -4], radius: 0.5 }], VP, F, FLAT)).toEqual([]);
    expect(bodyDiscs([{ centre: [0, 0, -0.01], radius: 0.5 }], VP, F, FLAT)).toEqual([]);
  });

  it('keeps a sphere whose centre is off the screen but whose disc reaches in', () => {
    const edge = (4 * ASPECT) / F;                           // x at which a point 4 m ahead is on the right edge
    expect(bodyDiscs([{ centre: [edge + 0.2, 0, -4], radius: 0.5 }], VP, F, FLAT)).toHaveLength(3);
  });

  it('through the fisheye lens, magnifies the centre and moves off-centre content outward', () => {
    const lens = makeLens(FOV, 46, ASPECT);
    const flat = bodyDiscs([{ centre: [0, 0, -4], radius: 0.5 }, { centre: [0.8, 0, -4], radius: 0.1 }], VP, F, FLAT);
    const bent = bodyDiscs([{ centre: [0, 0, -4], radius: 0.5 }, { centre: [0.8, 0, -4], radius: 0.1 }], VP, F, lens);
    expect(bent[0]).toBeCloseTo(0.5, 9);
    expect(bent[2]!).toBeGreaterThan(flat[2]!);
    expect(bent[3]!).toBeGreaterThan(flat[3]!);
  });
});
