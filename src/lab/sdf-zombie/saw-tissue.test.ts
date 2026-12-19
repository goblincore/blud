// src/lab/sdf-zombie/saw-tissue.test.ts
//
// Verify that torn tissue grows from actual posed flesh, with staggered rupture during the split.
import { expect, it } from 'vitest';
import { ZOMBIE } from './body';
import { buildBody, DEFAULT_BUILD_OPTS } from './build-body';
import { add, cross, dot, len, normalize, scale, sub } from './vec';
import { sdPrimitive } from './validate';
import { tissueAxes, tissueBridges, tissueRuptures } from './saw-tissue';
import type { Vec3 } from './types';

const body = buildBody(ZOMBIE, DEFAULT_BUILD_OPTS);
const at: Vec3 = [0.02, 1.1, 0];

for (const [name, n, bar] of [
  ['steep', normalize([1, 0.2, -0.39]), [0, 0, -1]],
  ['horizontal', [0, 1, 0], [0, 0, -1]],
  ['diagonal', normalize([1, 1, 0]), [0, 0, -1]],
  ['side-on', [0, 1, 0], [-1, 0, 0]],
] as const) {
  it('spreads roots across the ' + name + ' split with flesh behind each end', () => {
    const roots = tissueBridges(body.prims, at, n, bar);
    expect(roots.length).toBeGreaterThan(10);
    expect(roots.length).toBeLessThanOrEqual(24);
    const width = roots.map(b => dot(b.root, normalize(cross(bar, n))));
    expect(Math.max(...width) - Math.min(...width)).toBeGreaterThan(0.14);
    for (const { root, radius } of roots) {
      expect(dot(sub(root, at), n)).toBeCloseTo(0);
      for (const sign of [-1, 1]) {
        const p = add(root, scale(n, sign * 0.012));
        expect(body.prims.some(prim => prim.limb === 'torso' && sdPrimitive(p, prim) <= -radius)).toBe(true);
      }
    }
  });
}

it('keeps a stable basis if the aim swings normal to the plane as the body recoils', () => {
  const { depth, along } = tissueAxes([0, 1, 0], [0, 1, 0]);
  expect(len(depth)).toBeCloseTo(1);
  expect(len(along)).toBeCloseTo(1);
  expect(dot(depth, along)).toBeCloseTo(0);
});

it('rejects misses, degenerate cuts and dead primitives', () => {
  const n: Vec3 = [1, 0, 0];
  expect(tissueBridges(body.prims, at, [0, 0, 0])).toHaveLength(0);
  expect(tissueBridges(body.prims, [0, 3, 0], [0, 1, 0])).toHaveLength(0);
  expect(tissueBridges(body.prims, [1, 1, 0], n)).toHaveLength(0);
  expect(tissueBridges(body.prims.map(p => ({ ...p, dead: true })), at, n)).toHaveLength(0);
});

it('lets weaker fibres snap first and breaks even at a hinge or a large step', () => {
  const roots = tissueBridges(body.prims, at, [1, 0, 0]);
  expect(roots.some(b => tissueRuptures(b, 0.12, 0.07))).toBe(false);
  const broken = roots.filter(b => tissueRuptures(b, 0.23, 0.14));
  expect(broken.length).toBeGreaterThan(0);
  expect(broken.length).toBeLessThan(roots.length);
  expect(roots.every(b => tissueRuptures(b, 0, 0.28))).toBe(true);
  expect(roots.every(b => tissueRuptures(b, 0.48, 0.01))).toBe(true);
});
