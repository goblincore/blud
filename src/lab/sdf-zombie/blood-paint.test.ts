import { describe, expect, it } from 'vitest';
import { PAINT, createPaintStore, ensureTile, floorFrame, frameKey, encodeWet, wetAge, takeChanges, clearPaint } from './blood-paint';

const texel = (s: ReturnType<typeof createPaintStore>, layer: number, x: number, y: number) => (layer * s.res * s.res + y * s.res + x) * 2;

describe('floor tiles', () => {
  it('keys 0.5 m squares by x, z and the floor height bucket, negative coordinates included', () => {
    const f = floorFrame([-0.01, 0, 0.74]);
    expect([f.i, f.j, f.h]).toEqual([-1, 1, 0]);
    expect(f.origin).toEqual([-0.5, 0, 0.5]);
    expect(frameKey(floorFrame([0.1, 0, 0.1]))).not.toBe(frameKey(floorFrame([0.1, 0.4, 0.1])));
    expect(frameKey(floorFrame([0.1, 0.01, 0.1]))).toBe(frameKey(floorFrame([0.1, 0, 0.1])));
  });
});

describe('the store', () => {
  it('reserves 64 layers and nothing else up front', () => {
    const s = createPaintStore();
    expect(s.capacity).toBe(PAINT.initialLayers);
    expect(s.texels.length).toBe(PAINT.initialLayers * PAINT.res * PAINT.res * 2);
    expect(s.tiles.size).toBe(0);
  });
  it('gives each new tile the next layer, the same tile on the same key, and reports the change once', () => {
    const s = createPaintStore();
    const a = ensureTile(s, floorFrame([0.1, 0, 0.1]), 5)!, b = ensureTile(s, floorFrame([0.6, 0, 0.1]), 5)!;
    expect([a.layer, b.layer]).toEqual([0, 1]);
    expect(ensureTile(s, floorFrame([0.2, 0, 0.2]), 6)).toBe(a);
    expect(s.base[0]).toBe(5);
    const c = takeChanges(s);
    expect(c.added.map(t => t.layer)).toEqual([0, 1]); expect(c.dirty.sort()).toEqual([0, 1]); expect(c.grew).toBe(false);
    expect(takeChanges(s)).toEqual({ added: [], dirty: [], grew: false });
  });
  it('doubles when full and keeps what was painted', () => {
    const s = createPaintStore({ initialLayers: 2 });
    ensureTile(s, floorFrame([0.1, 0, 0.1]), 0); s.texels[texel(s, 0, 3, 4)] = 77;
    ensureTile(s, floorFrame([0.6, 0, 0.1]), 0); ensureTile(s, floorFrame([1.1, 0, 0.1]), 0);
    expect(s.capacity).toBe(4); expect(s.texels.length).toBe(4 * s.res * s.res * 2);
    expect(s.texels[texel(s, 0, 3, 4)]).toBe(77);
    expect(takeChanges(s).grew).toBe(true);
  });
  it('stops at maxTiles (phase A: drops; fade and reuse is phase B)', () => {
    const s = createPaintStore({ initialLayers: 1, maxTiles: 2 });
    ensureTile(s, floorFrame([0.1, 0, 0.1]), 0); ensureTile(s, floorFrame([0.6, 0, 0.1]), 0);
    expect(ensureTile(s, floorFrame([1.1, 0, 0.1]), 0)).toBeNull();
    expect(s.dropped).toBe(1); expect(s.capacity).toBe(2);
  });
  it('clears to empty', () => {
    const s = createPaintStore({ initialLayers: 1 });
    ensureTile(s, floorFrame([0.1, 0, 0.1]), 0); ensureTile(s, floorFrame([0.6, 0, 0.1]), 0);
    clearPaint(s);
    expect(s.tiles.size).toBe(0); expect(s.byLayer.length).toBe(0); expect(s.texels.every(v => v === 0)).toBe(true);
    expect(takeChanges(s).added).toEqual([]);
  });
});

describe('wet time', () => {
  it('rounds up into 0.25 s steps after the tile base, so a fresh texel is at or just under age 0', () => {
    const s = createPaintStore(); ensureTile(s, floorFrame([0.1, 0, 0.1]), 10);
    expect(encodeWet(s, 0, 10)).toBe(1);
    expect(encodeWet(s, 0, 20)).toBe(40);
    const age = wetAge(s, 0, encodeWet(s, 0, 20.1), 20.1)!;
    expect(age).toBeLessThanOrEqual(0); expect(age).toBeGreaterThan(-PAINT.timeStep);
    expect(wetAge(s, 0, 0, 20)).toBeNull(); // 0 is dry
  });
  it('rebases a tile painted more than 63 s after its base: same ages, and old texels drop to dry', () => {
    const s = createPaintStore(); ensureTile(s, floorFrame([0.1, 0, 0.1]), 0);
    const old = texel(s, 0, 0, 0), recent = texel(s, 0, 1, 0);
    s.texels[old + 1] = encodeWet(s, 0, 1);        // landed at t = 1
    s.texels[recent + 1] = encodeWet(s, 0, 50);    // landed at t = 50
    const before = wetAge(s, 0, s.texels[recent + 1]!, 100)!;
    const g = encodeWet(s, 0, 100);                // forces the rebase
    expect(s.base[0]).toBeCloseTo(38, 6);
    expect(g).toBe(248);
    expect(s.texels[old + 1]).toBe(0);
    expect(wetAge(s, 0, s.texels[recent + 1]!, 100)).toBeCloseTo(before, 6);
    expect(takeChanges(s).dirty).toContain(0);
  });
});
