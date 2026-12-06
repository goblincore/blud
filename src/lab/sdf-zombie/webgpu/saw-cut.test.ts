// src/lab/sdf-zombie/webgpu/saw-cut.test.ts
import { describe, expect, it } from 'vitest';
import { CUT } from '../cut-wound';
import type { Vec3 } from '../types';
import { SAW_CUT, biteSeg, growBite, openBite, type SawBite, type SawSample } from './saw-cut';

const BAR: Vec3 = [0, 0, -1];
const at = (x: number, y = 1.2): SawSample => ({ point: [x, y, 0], bar: BAR });
const len = (s: { a: Vec3; b: Vec3 }) => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]);
const hold = (b: SawBite, sec: number, s: SawSample = at(0)): SawBite => {
  for (let i = 0; i < Math.round(sec * 60); i++) b = growBite(b, s, 1 / 60).bite;
  return b;
};

describe('a still bite', () => {
  it('opens at the start depth and length, level, across the bar', () => {
    const s = biteSeg(openBite(7, at(0)));
    expect(s.depth).toBe(SAW_CUT.startDepth);
    expect(len(s)).toBeCloseTo(SAW_CUT.startLen, 6);
    expect(Math.abs(s.normal[1])).toBeCloseTo(1, 6);       // a level plane
    expect(s.a[1]).toBeCloseTo(1.2, 6);
    expect(s.b[1]).toBeCloseTo(1.2, 6);
    expect(Math.abs(s.b[0] - s.a[0])).toBeCloseTo(SAW_CUT.startLen, 6);   // the slot runs across the bar
    expect(s.view).toEqual(BAR);
  });

  it('deepens at depthRate and stops at CUT.maxDepth', () => {
    const b = hold(openBite(7, at(0)), 0.2);
    expect(b.depth).toBeCloseTo(SAW_CUT.startDepth + SAW_CUT.depthRate * 0.2, 4);
    expect(hold(b, 2).depth).toBe(CUT.maxDepth);
  });

  it('jitter under minDrag stays level and the start length', () => {
    const b = growBite(openBite(7, at(0)), at(0.01, 1.21), 1 / 60).bite;
    const s = biteSeg(b);
    expect(Math.abs(s.normal[1])).toBeCloseTo(1, 6);
    expect(len(s)).toBeCloseTo(SAW_CUT.startLen, 6);
  });
});

describe('a dragged bite', () => {
  it('lengthens along the drag and tilts the plane to hold the drag and the bar', () => {
    const b = growBite(openBite(7, at(0, 1.2)), at(0, 1.4), 1 / 60).bite;   // dragged straight up
    const s = biteSeg(b);
    expect(len(s)).toBeCloseTo(0.2 + SAW_CUT.startLen, 6);
    expect(Math.abs(s.normal[0])).toBeCloseTo(1, 6);       // cross(up, bar): a vertical plane
    const d: Vec3 = [s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]];
    expect(d[0] * s.normal[0] + d[1] * s.normal[1] + d[2] * s.normal[2]).toBeCloseTo(0, 6);
  });

  it('ignores drag along the bar (pushing in is depth, not length)', () => {
    const b = growBite(openBite(7, at(0)), { point: [0, 1.2, -0.1], bar: BAR }, 1 / 60).bite;
    expect(len(biteSeg(b))).toBeCloseTo(SAW_CUT.startLen, 6);
  });

  it('closes the cut at CUT.maxLen and opens the next where it ended, fresh', () => {
    let b = hold(openBite(7, at(0)), 0.3);
    const g = growBite(b, at(CUT.maxLen), 1 / 60);          // drag + startLen > maxLen
    expect(g.closed).toBe(true);
    expect(g.bite.closed).toBe(1);
    expect(g.bite.depth).toBe(SAW_CUT.startDepth);
    expect(g.bite.first).toEqual(at(CUT.maxLen).point);
    b = g.bite;
    expect(len(biteSeg(b))).toBeCloseTo(SAW_CUT.startLen, 6);
  });

  it('the last cut of a bite stops lengthening at CUT.maxLen and keeps deepening', () => {
    let b = openBite(7, at(0));
    for (let i = 1; i < SAW_CUT.cutsPerBite; i++) b = growBite(b, at(i * CUT.maxLen), 1 / 60).bite;
    expect(b.closed).toBe(SAW_CUT.cutsPerBite - 1);
    const d0 = b.depth;
    const g = growBite(b, at(SAW_CUT.cutsPerBite * CUT.maxLen + 1), 1 / 60);
    expect(g.closed).toBe(false);
    expect(len(biteSeg(g.bite))).toBeCloseTo(CUT.maxLen, 6);
    expect(g.bite.depth).toBeGreaterThan(d0);
  });
});
