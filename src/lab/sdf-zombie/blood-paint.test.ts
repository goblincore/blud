import { describe, expect, it } from 'vitest';
import { PAINT, createPaintStore, ensureTile, floorFrame, frameKey, encodeWet, wetAge, takeChanges, clearPaint, brushAt, brushExtent, blendThickness, paintStamp, prepareBrush, tileOverlay, emptyOverlay } from './blood-paint';
import { indexTriangles } from './blood-surface';
import type { Stamp } from './blood-spatter';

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
  it('never has zero layers, and grows by at least one', () => {
    const s = createPaintStore({ initialLayers: 0 });
    expect(s.capacity).toBe(1);
    ensureTile(s, floorFrame([0.1, 0, 0.1]), 0); ensureTile(s, floorFrame([0.6, 0, 0.1]), 0);
    expect(s.capacity).toBe(2);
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
    expect(s.texels[texel(s, 0, 5, 5) + 1]).toBe(0); // a dry texel stays dry
    expect(wetAge(s, 0, s.texels[recent + 1]!, 100)).toBeCloseTo(before, 6);
    expect(takeChanges(s).dirty).toContain(0);
  });
});

const stamp = (over: Partial<Stamp> = {}): Stamp => ({
  pos: [0.25, 0, 0.25], normal: [0, 1, 0], kind: 'floor', dir: [1, 0, 0],
  radius: 0.05, shape: 'splat', length: 0, seed: 0.37, ...over,
});

describe('the brush', () => {
  it('a splat is thickest at the core and empty well outside', () => {
    const s = stamp();
    expect(brushAt(s, 0, 0)).toBeGreaterThan(0.95);
    expect(brushAt(s, 0.5 * s.radius, 0)).toBeLessThan(brushAt(s, 0, 0));
    expect(brushAt(s, 3 * s.radius, 0)).toBe(0);
    expect(brushAt(s, 0, -3 * s.radius)).toBe(0);
  });
  it('a streak runs forward along dir, thinning to the tail, with nothing behind the head', () => {
    const s = stamp({ shape: 'streak', length: 0.2 });
    expect(brushAt(s, 0.1, 0)).toBeGreaterThan(0);
    expect(brushAt(s, 0.18, 0)).toBeLessThan(brushAt(s, 0.02, 0));
    expect(brushAt(s, -0.12, 0)).toBe(0);
  });
  it('stays inside brushExtent', () => {
    for (const s of [stamp(), stamp({ shape: 'streak', length: 0.3, seed: 0.9 })]) {
      const e = brushExtent(s);
      for (let k = 0; k < 64; k++) {
        const a = Math.cos(k) * e * 1.01, b = Math.sin(k) * e * 1.01;
        expect(brushAt(s, a, b)).toBe(0);
      }
    }
  });
});

describe('brush reach', () => {
  it('a splat reaches its far satellites, beyond 2.2 radii', () => {
    let best = 0;
    for (const seed of [0.05, 0.2, 0.37, 0.5, 0.63, 0.8, 0.95]) {
      const s = stamp({ seed });
      for (let k = 0; k < 720; k++) for (let q = 20; q <= 25; q++) {
        const ang = (k / 720) * Math.PI * 2, d = (q / 10) * s.radius;
        best = Math.max(best, brushAt(s, Math.cos(ang) * d, Math.sin(ang) * d));
      }
    }
    expect(best).toBeGreaterThan(0);
  });
  it('prepareBrush\'s box holds everything the brush paints', () => {
    for (const s of [stamp(), stamp({ shape: 'streak', length: 0.4, seed: 0.81 })]) {
      const p = prepareBrush(s), e = brushExtent(s);
      for (let a = -e; a <= e; a += e / 40) for (let b = -e; b <= e; b += e / 40) {
        const v = p.value(a, b);
        if (v > 0) { expect(a).toBeGreaterThanOrEqual(p.box.a0); expect(a).toBeLessThanOrEqual(p.box.a1);
          expect(b).toBeGreaterThanOrEqual(p.box.b0); expect(b).toBeLessThanOrEqual(p.box.b1); }
      }
    }
  });
});

describe('painting', () => {
  it('blends thickness so overlaps read thicker but never flat-saturate a weak mark', () => {
    expect(blendThickness(100, 100)).toBe(125);
    expect(blendThickness(200, 40)).toBe(210);
    expect(blendThickness(250, 250)).toBe(255);
    expect(blendThickness(0, 90)).toBe(90);
  });
  it('a floor splat in the middle of a tile paints one tile, thick at the centre, wet now', () => {
    const s = createPaintStore();
    expect(paintStamp(s, stamp(), 3)).toBe(true);
    expect(s.tiles.size).toBe(1);
    const t = s.tiles.get('f:0:0:0')!, c = (t.layer * s.res * s.res + 64 * s.res + 64) * 2;
    expect(s.texels[c]).toBeGreaterThan(240);
    expect(s.texels[c + 1]).toBe(1);
    expect(s.stamps).toBe(1); expect(s.texelWrites).toBeGreaterThan(100);
    expect(takeChanges(s).dirty).toEqual([0]);
  });
  it('a stamp on a tile corner paints the four tiles around it', () => {
    const s = createPaintStore();
    paintStamp(s, stamp({ pos: [0, 0, 0] }), 0);
    expect([...s.tiles.keys()].sort()).toEqual(['f:-1:-1:0', 'f:-1:0:0', 'f:0:-1:0', 'f:0:0:0']);
  });
  it('wall, other and ceiling stamps are not painted in phase A', () => {
    const s = createPaintStore();
    for (const kind of ['wall', 'other', 'ceiling'] as const) expect(paintStamp(s, stamp({ kind }), 0)).toBe(false);
    expect(s.tiles.size).toBe(0); expect(s.stamps).toBe(0);
  });
  it('a full budget drops the tiles it cannot make and paints the rest', () => {
    const s = createPaintStore({ initialLayers: 1, maxTiles: 1 });
    paintStamp(s, stamp({ pos: [0, 0, 0] }), 0);
    expect(s.tiles.size).toBe(1); expect(s.dropped).toBeGreaterThan(0);
    const only = s.tiles.values().next().value!;
    expect(s.texels.subarray(only.layer * s.res * s.res * 2, (only.layer + 1) * s.res * s.res * 2).some(v => v > 0)).toBe(true);
  });
  it('wet time: fresh paint on clean floor is wet even when faint; a weak add over old paint keeps its wet time', () => {
    const keep = PAINT.wetThreshold; PAINT.wetThreshold = 256;
    try {
      const s = createPaintStore(); paintStamp(s, stamp(), 0);
      const t = s.tiles.get('f:0:0:0')!, c = (t.layer * s.res * s.res + 64 * s.res + 64) * 2;
      expect(s.texels[c]).toBeGreaterThan(240); expect(s.texels[c + 1]).toBe(1);   // old R was 0
      const s2 = createPaintStore(); ensureTile(s2, floorFrame([0.25, 0, 0.25]), 0);
      s2.texels[c] = 100; s2.texels[c + 1] = 0;                                   // already thick, dry
      paintStamp(s2, stamp(), 5);
      expect(s2.texels[c]).toBeGreaterThan(100); expect(s2.texels[c + 1]).toBe(0);
    } finally { PAINT.wetThreshold = keep; }
  });
  it('a stamp at (-0.25, 0, -0.25) is thick at the centre texel of tile f:-1:-1:0', () => {
    const s = createPaintStore(); paintStamp(s, stamp({ pos: [-0.25, 0, -0.25] }), 0);
    const t = s.tiles.get('f:-1:-1:0')!;
    expect(s.texels[(t.layer * s.res * s.res + 64 * s.res + 64) * 2]).toBeGreaterThan(240);
  });
  it('a floor near a height-bucket edge is one tile, not two', () => {
    const s = createPaintStore();
    paintStamp(s, stamp({ pos: [0.25, 0.12499, 0.25] }), 0);
    paintStamp(s, stamp({ pos: [0.25, 0.12501, 0.25] }), 0);
    expect(s.tiles.size).toBe(1);
    paintStamp(s, stamp({ pos: [0.25, 0.4, 0.25] }), 0);   // a genuinely different floor
    expect(s.tiles.size).toBe(2);
  });
  it('a 5 cm step is two floors, not one', () => {
    const s = createPaintStore();
    paintStamp(s, stamp({ pos: [0.25, 0.10, 0.25] }), 0);
    paintStamp(s, stamp({ pos: [0.25, 0.15, 0.25] }), 0);
    expect(s.tiles.size).toBe(2);
  });
  it('returns true only when it wrote a texel, and counts a refused tile once', () => {
    const s = createPaintStore({ initialLayers: 1, maxTiles: 1 });
    expect(paintStamp(s, stamp({ pos: [0, 0, 0] }), 0)).toBe(true);
    expect(s.dropped).toBe(3); expect(s.stamps).toBe(1);
    const s2 = createPaintStore({ initialLayers: 1, maxTiles: 1 });
    ensureTile(s2, floorFrame([9.1, 0, 9.1]), 0);                    // budget used up elsewhere
    expect(paintStamp(s2, stamp(), 0)).toBe(false);
    expect(s2.stamps).toBe(0); expect(s2.texelWrites).toBe(0);
  });
  it('a long burst streak spends its evaluations on texels it paints', () => {
    const s = createPaintStore();
    paintStamp(s, stamp({ shape: 'streak', radius: 0.06, length: 0.48, dir: [0.8, 0, 0.6], seed: 0.61 }), 0);
    expect(s.texelWrites).toBeGreaterThan(1000);
    expect(s.texelWrites / s.brushEvals).toBeGreaterThanOrEqual(0.15); // the full-square scan this replaced measured about 0.03
  });
});

describe('repainting', () => {
  it('rounds wet time down on texels that already have paint (no fade-in blink), up on clean floor', () => {
    const s = createPaintStore();
    paintStamp(s, stamp(), 0.1);                                      // tile base 0.1
    paintStamp(s, stamp(), 10.13);                                    // the same spot, 10 s later
    paintStamp(s, stamp({ pos: [0.1, 0, 0.45] }), 10.13);             // clean floor in the same tile
    const centre = texel(s, 0, 64, 64), fresh = texel(s, 0, 25, 115);
    expect(s.texels[centre]).toBeGreaterThan(0); expect(s.texels[fresh]).toBeGreaterThan(0);
    const repainted = wetAge(s, 0, s.texels[centre + 1]!, 10.13)!;
    expect(repainted).toBeGreaterThanOrEqual(0); expect(repainted).toBeLessThan(PAINT.timeStep);
    const clean = wetAge(s, 0, s.texels[fresh + 1]!, 10.13)!;
    expect(clean).toBeLessThanOrEqual(0); expect(clean).toBeGreaterThan(-PAINT.timeStep);
  });
  it('keeps the fade of paint still fading in when a second stamp lands on it in the same frame', () => {
    const s = createPaintStore();
    paintStamp(s, stamp({ pos: [0.1, 0, 0.45] }), 0.1);               // the tile, base 0.1, painted elsewhere
    paintStamp(s, stamp(), 10.13); paintStamp(s, stamp(), 10.13);     // clean floor, twice in one frame
    const centre = texel(s, 0, 64, 64);
    const age = wetAge(s, 0, s.texels[centre + 1]!, 10.13)!;
    expect(age).toBeLessThanOrEqual(0); expect(age).toBeGreaterThan(-PAINT.timeStep);
  });
});

describe('tile overlay', () => {
  const floor = [-2, 0, -2, -2, 0, 2, 2, 0, 2, -2, 0, -2, 2, 0, 2, 2, 0, -2];
  const ledge = floor.map((x, k) => (k % 3 === 1 ? 0.4 : x));
  const wall = [1, 0, -2, 1, 0, 2, 1, 3, 2, 1, 0, -2, 1, 3, 2, 1, 3, -2];
  it('clips the floor under a tile to that 0.5 m square, uvs 0..1, normal up, tangent +x', () => {
    const out = emptyOverlay();
    tileOverlay(indexTriangles(new Float32Array([...floor, ...wall])), floorFrame([0.1, 0, 0.1]), PAINT.tile, out);
    let area = 0;
    for (let t = 0; t < out.positions.length; t += 9) {
      const p = out.positions;
      const ax = p[t + 3]! - p[t]!, az = p[t + 5]! - p[t + 2]!, bx = p[t + 6]! - p[t]!, bz = p[t + 8]! - p[t + 2]!;
      area += Math.abs(ax * bz - az * bx) / 2;
    }
    expect(area).toBeCloseTo(0.25, 6);
    expect(out.uvs.every(u => u >= -1e-6 && u <= 1 + 1e-6)).toBe(true);
    for (let k = 0; k < out.normals.length; k += 3) {
      expect(Math.abs(out.normals[k]!) + Math.abs(out.normals[k + 2]!)).toBeLessThan(1e-9);
      expect(out.normals[k + 1]).toBeCloseTo(1, 9);
    }
    for (let k = 0; k < out.tangents.length; k += 3) expect(out.tangents.slice(k, k + 3)).toEqual([1, 0, 0]);
    // lifted a hair off the floor
    for (let k = 1; k < out.positions.length; k += 3) expect(out.positions[k]).toBeCloseTo(0.0015, 6);
  });
  it('keeps the front-face winding of the floor', () => {
    const out = emptyOverlay();
    tileOverlay(indexTriangles(new Float32Array(floor)), floorFrame([0.1, 0, 0.1]), PAINT.tile, out);
    const p = out.positions;
    const e1 = [p[3]! - p[0]!, p[5]! - p[2]!], e2 = [p[6]! - p[0]!, p[8]! - p[2]!];
    // floor triangles wind so that (e1 x e2).y > 0, i.e. e1.z * e2.x - e1.x * e2.z > 0
    expect(e1[1]! * e2[0]! - e1[0]! * e2[1]!).toBeGreaterThan(0);
  });
  it('ignores a floor at another height and nothing outside the square', () => {
    const out = emptyOverlay();
    tileOverlay(indexTriangles(new Float32Array(ledge)), floorFrame([0.1, 0, 0.1]), PAINT.tile, out);
    expect(out.positions.length).toBe(0);
  });
});
