// src/lab/sdf-zombie/saw-spill.test.ts
//
// Check that spillage depends on real tube intersections and follows a moving anchor and the floor.
import { expect, it } from 'vitest';
import type { Vec3 } from './types';
import { add, basisFromAxis, dot, len, normalize, scale, sub } from './vec';
import { planSawSpill, stepSawSpill } from './saw-spill';

const up: Vec3 = [0, 1, 0], bar: Vec3 = [0, 0, -1];
const root: Vec3 = [2, 1.05, 3];
function loop(n: Vec3, offset = 0, radius = 0.022): Vec3[] {
  const { u, v } = basisFromAxis(n);
  return Array.from({ length: 12 }, (_, i) =>
    add(root, add(scale(u, offset + radius * Math.cos(i * Math.PI / 6)), scale(v, radius * Math.sin(i * Math.PI / 6)))));
}

it('ignores missed organs, grazing shavings, degenerate contours and overlapping openings', () => {
  expect(planSawSpill([], up, bar)).toBeUndefined();
  expect(planSawSpill([loop(up, 0, 0.005), [root, root, root]], up, bar)).toBeUndefined();
  const opening = loop(up);
  expect(planSawSpill([opening, opening, loop(up, 0.005)], up, bar)!.tubes).toHaveLength(1);
});

it('uses at most two distinct cut roots and chooses the same physical half for a reversed plane', () => {
  for (const n of [up, normalize([1, 1, 0]), normalize([1, 0, 0])]) {
    const sections = [loop(n), loop(n, 0.075), loop(n, -0.06)];
    const a = planSawSpill(sections, n, bar)!, b = planSawSpill(sections, scale(n, -1), bar)!;
    expect(a.tubes).toHaveLength(2);
    expect(a.positive).toBe(!b.positive);
    expect(dot(a.outward, b.outward)).toBeCloseTo(1);
    for (const tube of a.tubes) expect(dot(n, sub(tube.root, root))).toBeCloseTo(0);
    expect(len(sub(a.tubes[0]!.root, a.tubes[1]!.root))).toBeGreaterThan(0.05);
  }
});

it('feeds a coil out gradually and keeps its root seated when the heavy free end hits a raised or sunken floor', () => {
  for (const floor of [-4, 1.3]) {
    const { tubes, outward } = planSawSpill([loop(up)], up, bar)!;
    const tube = tubes[0]!;
    for (let i = 1; i <= 60; i++) {
      const pin: Vec3 = [root[0] + i * 0.003, Math.max(floor + 0.06, root[1] - i * 0.027) ,root[2]];
      stepSawSpill(tube, pin, outward, i / 60, 1 / 60, floor);
      const nodes = tube.chain.nodes;
      expect(nodes[0]!.pos).toEqual(pin);
      if (i === 1) expect(len(sub(nodes.at(-1)!.pos, pin))).toBeLessThan(0.15);
      if (i === 60 && floor < 0) expect(nodes.at(-1)!.pos[1]).toBeLessThan(-0.12);
      expect(nodes.slice(1).every(n => n.pos[1] >= floor + tube.radius)).toBe(true);
    }
  }
});
