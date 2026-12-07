// src/lab/sdf-zombie/webgpu/march/saw-walls.test.ts
//
// THE SAW'S WALLS (saw-walls.ts). Text and arithmetic only; the GPU proof is scripts/chainsaw-gate.mjs.
import { describe, expect, it } from 'vitest';
import { CUT, CUT_SHADE } from '../../cut-wound';
import { SAW_CALIBRE, SAW_CUT } from '../saw-cut';
import { SAW_WALL, SAW_WALL_MOTION, sawAgeOverride, sawWallGrowth, sawWallPeakHeight, sawWallReach, sawWallsOn } from './saw-walls';

describe('the saw walls flag', () => {
  it('is on unless ?saw=plain', () => {
    expect(sawWallsOn('')).toBe(true);
    expect(sawWallsOn('?level=arena')).toBe(true);
    expect(sawWallsOn('?saw=plain')).toBe(false);
    expect(sawWallsOn('?saw=walls')).toBe(true);
  });
  it('?sawage pins the age for stills', () => {
    expect(sawAgeOverride('')).toBeNull();
    expect(sawAgeOverride('?sawage=0.6')).toBe(0.6);
    expect(sawAgeOverride('?sawage=-1')).toBeNull();
    expect(sawAgeOverride('?sawage=x')).toBeNull();
  });
});

describe('the rise and settle', () => {
  it('starts at nothing, overshoots to at most peak, and settles at 1', () => {
    expect(sawWallGrowth(0)).toBe(0);
    let top = 0;
    for (let t = 0; t <= 3; t += 0.005) top = Math.max(top, sawWallGrowth(t));
    expect(top).toBeGreaterThan(1.1);
    expect(top).toBeLessThanOrEqual(SAW_WALL_MOTION.peak + 1e-9);
    expect(sawWallGrowth(3)).toBeCloseTo(1, 3);
  });
});

describe('the reach', () => {
  it('the tallest wall is a few centimetres at the saw\'s kerf', () => {
    const h = sawWallPeakHeight(SAW_CALIBRE.kerf);
    expect(h).toBeGreaterThan(0.05);
    expect(h).toBeLessThan(0.09);
  });
  it('at its peak the wall stays inside the cut\'s own reach (2 half-lengths) for every saw cut', () => {
    // A saw cut's half-length runs from the still slot's to CUT.maxLen's; stampCut clamps the kerf to the half-length.
    for (let half = SAW_CUT.startLen / 2; half <= CUT.maxLen / 2 + 1e-9; half += 0.005) {
      const kerf = Math.min(SAW_CALIBRE.kerf, CUT_SHADE.kerfPerHalfLen * half);
      expect(sawWallReach(half, kerf), `half ${half.toFixed(3)}`).toBeLessThan(2 * half * 0.92);   // 8% margin
    }
  });
});
