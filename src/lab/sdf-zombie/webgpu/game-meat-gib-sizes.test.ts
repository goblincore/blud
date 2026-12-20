// src/lab/sdf-zombie/webgpu/game-meat-gib-sizes.test.ts
//
// The meat pre-warm builds the scaled copies a body can throw (game-meat-gib.ts meatSizesFor): every bucket a throw can
// land in must be among them, or that bucket is cloned in the frame of the hit again.
import { describe, expect, it } from 'vitest';
import { meatSize, meatSizesFor, meatWarmPasses, sawMeatSizes, sawWarmPerKey, warmSizesFor } from './game-meat-gib';
import { MEAT_WARM_PER_KEY } from '../meat-pool';
import { SAW_MEAT_GIB_CAP } from './game-mesh-gibs';
import { SAW_FLESH } from './chainsaw/cut';
import { FLESH_BITS } from '../flesh-bits';
import type { GoreTuning } from '../gore-tuning';

describe('meatSizesFor', () => {
  it('holds every bucket a throw can land in', () => {
    const gore = { chunks: { pellet: { count: [0.35, 2] as const, scale: 1.3 }, slug: { count: [6, 9] as const, scale: 2.2 } } } as unknown as GoreTuning;
    const sizes = new Set(meatSizesFor(gore).map(s => s.toFixed(3)));
    for (const c of Object.values(gore.chunks!)) {
      if (!c) continue;
      for (let k = 0; k <= 200; k++) {
        const r = (FLESH_BITS.size[0] + (FLESH_BITS.size[1] - FLESH_BITS.size[0]) * k / 200) * c.scale;
        expect(sizes.has(meatSize(r).toFixed(3))).toBe(true);
      }
    }
  });
  it('is empty for a body that throws none', () => {
    expect(meatSizesFor(null)).toEqual([]);
    expect(meatSizesFor({} as GoreTuning)).toEqual([]);
  });
});

describe('sawMeatSizes', () => {
  it('holds every bucket the saw can throw, on any body', () => {
    const sizes = sawMeatSizes();
    expect(sizes.length).toBeGreaterThan(0);
    for (const s of sizes) expect(Math.abs(s / 0.02 - Math.round(s / 0.02))).toBeLessThan(1e-6);
    const set = new Set(sizes.map(s => s.toFixed(3)));
    for (let k = 0; k <= 200; k++) {
      const r = (FLESH_BITS.size[0] + (FLESH_BITS.size[1] - FLESH_BITS.size[0]) * k / 200) * SAW_FLESH.scale;
      expect(set.has(meatSize(r).toFixed(3))).toBe(true);
    }
    expect(warmSizesFor(null, true)).toEqual(sizes);
  });
  it('a body with craters of its own warms both', () => {
    const gore = { chunks: { slug: { count: [6, 9] as const, scale: 2.2 } } } as unknown as GoreTuning;
    const all = new Set(warmSizesFor(gore, true).map(s => s.toFixed(3)));
    for (const s of [...meatSizesFor(gore), ...sawMeatSizes()]) expect(all.has(s.toFixed(3))).toBe(true);
  });
  it('until the chainsaw has been equipped no body warms the saw\'s buckets', () => {
    const gore = { chunks: { slug: { count: [6, 9] as const, scale: 2.2 } } } as unknown as GoreTuning;
    expect(warmSizesFor(null, false)).toEqual([]);
    expect(warmSizesFor(gore, false)).toEqual(meatSizesFor(gore));
  });
  it('a body\'s own crater buckets come before the saw\'s', () => {
    const gore = { chunks: { slug: { count: [6, 9] as const, scale: 2.2 } } } as unknown as GoreTuning;
    const own = meatSizesFor(gore);
    expect(warmSizesFor(gore, true).slice(0, own.length)).toEqual(own);
  });
});

describe('meatWarmPasses', () => {
  const gore = { chunks: { slug: { count: [6, 9] as const, scale: 2.2 } } } as unknown as GoreTuning;
  it('is the craters\' pass alone until the chainsaw has been equipped', () => {
    expect(meatWarmPasses(gore, false, 8)).toEqual([{ sizes: meatSizesFor(gore), perKey: MEAT_WARM_PER_KEY }]);
    expect(meatWarmPasses(null, false, 8)).toEqual([{ sizes: [], perKey: MEAT_WARM_PER_KEY }]);
  });
  it('adds the saw\'s pass after the craters\' once it has, on a body with no craters too', () => {
    for (const g of [gore, null]) {
      const p = meatWarmPasses(g, true, 8);
      expect(p).toHaveLength(2);
      expect(p[0]).toEqual({ sizes: meatSizesFor(g), perKey: MEAT_WARM_PER_KEY });
      expect(p[1]).toEqual({ sizes: sawMeatSizes(), perKey: sawWarmPerKey(8) });
    }
  });
  it('between them the passes cover every bucket warmSizesFor names', () => {
    for (const saw of [false, true]) {
      const got = new Set(meatWarmPasses(gore, saw, 8).flatMap(p => p.sizes).map(s => s.toFixed(3)));
      expect(got).toEqual(new Set(warmSizesFor(gore, saw).map(s => s.toFixed(3))));
    }
  });
});

describe('sawWarmPerKey', () => {
  it('covers a full saw pool plus the chunk being thrown, round-robin over the variants', () => {
    for (const variants of [1, 3, 8, 16]) {
      // The worst case: SAW_MEAT_GIB_CAP live and one more taken, consecutive in the round-robin, all in one bucket.
      const live = new Map<number, number>();
      for (let k = 0; k <= SAW_MEAT_GIB_CAP; k++) live.set(k % variants, (live.get(k % variants) ?? 0) + 1);
      expect(sawWarmPerKey(variants)).toBe(Math.max(...live.values()));
    }
    expect(sawWarmPerKey(0)).toBeGreaterThanOrEqual(1);
  });
});
