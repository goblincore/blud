import { describe, expect, it } from 'vitest';
import { PAINT, createPaintStore, ensureTile, floorFrame, frameKey, encodeWet, wetAge, takeChanges, clearPaint, blendThickness, paintStamp, tileOverlay, emptyOverlay, warmPaint } from './blood-paint';
import { MASK_BANK, maskBankSize, maskSprite, sampleSprite } from './blood-paint-mask';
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
  it('reserves 256 layers (8 MB) and nothing else up front, so a full 1,024 grows at most twice', () => {
    expect(PAINT.initialLayers).toBe(256);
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
  width: 0.0575, height: 0.05, look: 'wet', seed: 0.37, ...over,
});

/** Every painted texel of a store as world (x, z) and R. */
function painted(s: ReturnType<typeof createPaintStore>): { x: number; z: number; r: number }[] {
  const out: { x: number; z: number; r: number }[] = [];
  for (const t of s.byLayer) for (let y = 0; y < s.res; y++) for (let x = 0; x < s.res; x++) {
    const r = s.texels[texel(s, t.layer, x, y)]!;
    if (r) out.push({ x: t.frame.origin[0] + ((x + 0.5) / s.res) * s.tileSize, z: t.frame.origin[2] + ((y + 0.5) / s.res) * s.tileSize, r });
  }
  return out;
}

describe('the old stain brush', () => {
  it('writes the mask sprite in the old decal frame: x along dir over width, y across (cross(up, dir)) over height', () => {
    const st = stamp({ pos: [0.2, 0, 0.3], dir: [0.6, 0, 0.8], width: 0.3, height: 0.12, seed: 0.81 });
    const s = createPaintStore(); paintStamp(s, st, 0);
    const sprite = maskSprite(st.seed, 'wet'), [ux, , uz] = st.dir;
    let checked = 0;
    for (const p of painted(s)) {
      const wx = p.x - 0.2, wz = p.z - 0.3;
      // within 1: stamping steps the sprite coordinates along the row, so a value on a .5 can round the other way
      expect(Math.abs(p.r - Math.round(255 * sampleSprite(sprite, (wx * ux + wz * uz) / st.width, (wx * uz - wz * ux) / st.height)))).toBeLessThanOrEqual(1);
      checked++;
    }
    expect(checked).toBeGreaterThan(1000);
  });
  it('stays inside the stamp\'s rotated width x height rectangle', () => {
    const st = stamp({ dir: [0.8, 0, -0.6], width: 0.4, height: 0.17, look: 'smear', seed: 0.2 });
    const s = createPaintStore(); paintStamp(s, st, 0);
    const slack = s.tileSize / s.res;
    for (const p of painted(s)) {
      const wx = p.x - 0.25, wz = p.z - 0.25;
      expect(Math.abs(wx * 0.8 - wz * 0.6)).toBeLessThanOrEqual(0.4 + slack);
      expect(Math.abs(-wx * 0.6 - wz * 0.8)).toBeLessThanOrEqual(0.17 + slack);
    }
  });
  it('a smear stamp reaches ~2.1x as far along its slide as a wet one of the same radius, and is longer than wide', () => {
    const r = 0.2, reach = (look: 'wet' | 'smear') => {
      const s = createPaintStore();
      paintStamp(s, stamp({ look, width: r * (look === 'smear' ? 2.4 : 1.15), height: r, seed: 0.55 }), 0);
      let along = 0, across = 0;
      for (const p of painted(s)) if (p.r > 30) { along = Math.max(along, Math.abs(p.x - 0.25)); across = Math.max(across, Math.abs(p.z - 0.25)); }
      return { along, across };
    };
    const wet = reach('wet'), smear = reach('smear');
    expect(smear.along / wet.along).toBeGreaterThan(1.9); expect(smear.along / wet.along).toBeLessThan(2.3);
    expect(smear.along / smear.across).toBeGreaterThan(2);
  });
  it('is opaque inside the rim and thickest at the centre', () => {
    const s = createPaintStore(); paintStamp(s, stamp({ width: 0.23, height: 0.2 }), 0);
    const at = (x: number, z: number) => s.texels[texel(s, 0, Math.floor((x / 0.5) * 128), Math.floor((z / 0.5) * 128))]!;
    expect(at(0.25, 0.25)).toBeGreaterThan(250);
    const mid = at(0.25 + 0.3 * 0.23, 0.25);           // p = (0.3, 0): thickness 0.49
    expect(mid).toBeGreaterThan(180); expect(mid).toBeLessThan(at(0.25, 0.25));
  });
  it('spends its evaluations on texels it may paint (the reach ellipse, no square scan)', () => {
    const s = createPaintStore();
    paintStamp(s, stamp({ width: 0.39, height: 0.34, dir: [0.8, 0, 0.6], seed: 0.61 }), 0);
    expect(s.texelWrites).toBeGreaterThan(5000);
    expect(s.brushEvals).toBeLessThanOrEqual(Math.ceil((2 * 0.39 * 128 / 0.5 + 2) * (2 * 0.34 * 128 / 0.5 + 2)));
    expect(s.texelWrites / s.brushEvals).toBeGreaterThanOrEqual(0.33); // the bounding rectangle measured 0.24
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
  it('keeps writing into the grown buffer when a new tile grows the store', () => {
    const s = createPaintStore({ initialLayers: 1 });
    paintStamp(s, stamp({ pos: [0, 0, 0] }), 0);                    // four tiles from one layer: grows twice
    expect(s.capacity).toBe(4);
    for (const t of s.byLayer) expect(s.texels.subarray(t.layer * s.res * s.res * 2, (t.layer + 1) * s.res * s.res * 2).some(v => v > 0)).toBe(true);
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
  it('skips a 10 degree ramp (paint is only for near-flat floor, PAINT_MIN_NY)', () => {
    const t = Math.tan((10 * Math.PI) / 180);
    const ramp = floor.map((x, k) => (k % 3 === 1 ? floor[k - 1]! * t : x));
    const out = emptyOverlay();
    tileOverlay(indexTriangles(new Float32Array(ramp)), floorFrame([0.01, 0, 0.1]), PAINT.tile, out);
    expect(out.positions.length).toBe(0);
  });
  it('ignores a floor at another height and nothing outside the square', () => {
    const out = emptyOverlay();
    tileOverlay(indexTriangles(new Float32Array(ledge)), floorFrame([0.1, 0, 0.1]), PAINT.tile, out);
    expect(out.positions.length).toBe(0);
  });
});

describe('the frame-sliced warm-up', () => {
  it('a zero budget still progresses (a sprite row or one stamp a step) and finishes', async () => {
    const { createPaintWarmup } = await import('./blood-paint');
    const w = createPaintWarmup({ budgetMs: 0 });
    let steps = 0;
    while (!w.step() && steps < 5000) steps++;
    expect(w.done()).toBe(true);
    // at most 32 sprites x 128 rows, then 48 stamps (fewer when the bank is already built)
    expect(steps).toBeLessThanOrEqual(MASK_BANK.buckets * 2 * MASK_BANK.size + 48);
  });
  it('a step stops once its budget is spent', async () => {
    const { createPaintWarmup } = await import('./blood-paint');
    let t = 0;
    const w = createPaintWarmup({ budgetMs: 1.5, now: () => (t += 0.25) });
    const before = t; w.step();
    expect(t - before).toBeLessThan(4);
  });
});

describe('warmPaint', () => {
  it('builds the whole sprite bank and touches no store but its own', () => {
    warmPaint();
    expect(maskBankSize()).toBe(MASK_BANK.buckets * 2);
    expect(createPaintStore().tiles.size).toBe(0);
  });
});
