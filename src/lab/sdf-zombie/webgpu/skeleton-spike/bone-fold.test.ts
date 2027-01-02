import { describe, expect, it } from 'vitest';
import { boneFold } from './bone-fold';
import { createSkeletonSources } from './contract';
import { extractHullSoup, fitHullGrid } from '../surface-nets-cpu';
import { sdPrimitive } from '../../body-field/primitive';
import { bindRig } from '../../rig-bind';
import { buildBody, DEFAULT_BUILD_OPTS } from '../../build-body';
import { compileBlob } from '../../blob-compile';
import { parseBlob } from '../../blob-parse';
import type { Primitive, Vec3 } from '../../types';
import teratoma from '../../characters/teratoma.blob?raw';
import zombie from '../../characters/zombie.blob?raw';

const plain = (prims: readonly Primitive[]) => (p: readonly [number, number, number]) => {
  let d = Infinity;
  for (const pr of prims) { const sd = sdPrimitive([p[0], p[1], p[2]], pr); if (sd < d) d = sd; }
  return d;
};
const sourcesOf = (src: string, character: string) => {
  const body = buildBody(compileBlob(parseBlob(src)), DEFAULT_BUILD_OPTS);
  return createSkeletonSources(body, bindRig(body), { character, organs: true });
};

describe('boneFold', () => {
  it.each([['teratoma', teratoma], ['zombie', zombie]])('is the plain minimum exactly, inside and out: %s', (name, src) => {
    let points = 0;
    for (const s of sourcesOf(src, name)) {
      const want = plain(s.prims!), got = boneFold(s.prims!), { min, max } = s.bounds;
      // A walk over and round the bounds, with jumps, so the remembered winner is often the wrong one.
      for (let i = 0; i < 400; i++) {
        const f = [i * 0.618034, i * 0.754878, i * 0.569840].map(x => (x % 1) * 1.6 - 0.3);
        const p: Vec3 = [0, 1, 2].map(k => min[k]! + (max[k]! - min[k]!) * f[k]!) as unknown as Vec3;
        expect(got(p)).toBe(want(p));
        points++;
      }
    }
    expect(points).toBeGreaterThanOrEqual(400);
  });

  it('always evaluates a box, a strand or a shell, and is Infinity over nothing', () => {
    const base = sourcesOf(zombie, 'zombie')[0]!.prims![0]!;
    const at = (x: number, more: Partial<Primitive>): Primitive => ({ ...base, bend: undefined, radiusB: undefined, a: [x, 0, 0], b: [x, 0.1, 0], radius: 0.1, scale: [1, 1, 1], ...more });
    const prims = [at(0, {}), at(0.3, { box: { round: 0 } }), at(-0.2, { scale: [0.2, 1, 3] })];
    for (let i = 0; i < 500; i++) {
      const p: Vec3 = [((i * 0.618) % 1) - 0.5, ((i * 0.755) % 1) - 0.5, ((i * 0.57) % 1) - 0.5];
      expect(boneFold(prims)(p)).toBe(plain(prims)(p));
    }
    expect(boneFold([])([0, 0, 0])).toBe(Infinity);
  });

  it('extracts the same mesh of the teratoma trunk, for a fraction of the evaluations it replaced', () => {
    const s = sourcesOf(teratoma, 'teratoma').find(x => x.segment === 'axial:0-1')!, { min, max } = s.bounds;
    const centre = [0, 1, 2].map(k => (min[k]! + max[k]!) / 2) as unknown as Vec3, half = [0, 1, 2].map(k => (max[k]! - min[k]!) / 2) as unknown as Vec3;
    const grid = fitHullGrid(centre, half, 0.03, 0);
    const t0 = performance.now(), a = extractHullSoup(plain(s.prims!), grid, 0, 1);
    const t1 = performance.now(), b = extractHullSoup(p => s.distance(p), grid, 0, 1), t2 = performance.now();
    console.info(`trunk at 3 cm: plain ${(t1 - t0).toFixed(0)} ms, bounded ${(t2 - t1).toFixed(0)} ms, ${s.prims!.length} bones`);
    expect(b.vertCount).toBe(a.vertCount);
    expect(b.positions.slice(0, b.vertCount * 3)).toEqual(a.positions.slice(0, a.vertCount * 3));
  });
});
