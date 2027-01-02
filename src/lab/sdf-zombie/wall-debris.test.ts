import { afterEach, describe, expect, it } from 'vitest';
import type { Vec3 } from './types';
import { add, dot, scale, sub } from './vec';
import { wallOf } from './wall-class';
import { applyWallDebrisTuning, CHECKS_A_STEP, chunkAt, CHUNK_STRIDE, createWallDebris, DEBRIS_HITS, DUST_STRIDE, dustAt, PUFFS_A_STEP, SLAB, sparkAt, SPARK_STRIDE, VOLLEY, WALL_BREAKS, WALL_DEBRIS, type DebrisHit, type DebrisKind, type DebrisLevel } from './wall-debris';

const P = DEBRIS_HITS.pellet.chunks;
const FLAT: DebrisLevel = { floorAt: () => 0, blocked: () => false };
/** A wall in the plane z = 0, shot at from +z. */
const wall = (kind: DebrisKind = 'pellet', dir: Vec3 = [0.3, 0, -1], pos: Vec3 = [0, 1.4, 0]): DebrisHit => ({ pos, normal: [0, 0, 1], dir, kind });
const each = (d: ReturnType<typeof createWallDebris>) => Array.from({ length: d.chunkCount() }, (_, i) => i);
const size = (d: ReturnType<typeof createWallDebris>, i: number) => d.chunks[i * CHUNK_STRIDE + 16]!;
afterEach(() => { applyWallDebrisTuning({ reset: true }); });

describe('chunks', () => {
  it('throws the counts of the round, and the slabs of it', () => {
    for (const kind of ['pellet', 'round', 'slug'] as const) {
      const d = createWallDebris(); d.hit(wall(kind), 1, FLAT);
      expect(d.chunkCount()).toBe(DEBRIS_HITS[kind].chunks);
      expect(each(d).filter(i => size(d, i) >= 0.08)).toHaveLength(DEBRIS_HITS[kind].big);
    }
  });
  it('breaks out slabs and lumps when pellets land together, and none when they come one a step', () => {
    const big = (d: ReturnType<typeof createWallDebris>, [lo, hi]: readonly [number, number]) => each(d).filter(i => size(d, i) >= lo && size(d, i) <= hi).length;
    const one = createWallDebris(), apart = createWallDebris();
    for (let i = 0; i < 20; i++) { one.hit(wall(), 0, FLAT); apart.step(); apart.hit(wall(), i, FLAT); }
    expect(big(one, VOLLEY.slabSize)).toBe(6); expect(big(one, VOLLEY.lumpSize)).toBe(7); expect(one.chunkCount()).toBe(20 * P);
    expect(big(apart, [VOLLEY.lumpSize[0], 9])).toBe(0);
  });
  it('starts a slab lying flat in the wall, old face out, from any surface', () => {
    for (const normal of [[0, 0, 1], [0.6, 0, -0.8], [0, 1, 0], [0, -1, 0]] as Vec3[]) {
      const d = createWallDebris(), dir = scale(normal, -1), o = 0; d.hit({ pos: [0, normal[1] === 1 ? 0 : 2, 0], normal, dir, kind: 'slug' }, 0, FLAT);
      const axis = [...d.chunks.subarray(o + 12, o + 15)] as unknown as Vec3, a = chunkAt(d.chunks, 0, 0).turn, up: Vec3 = [0, 1, 0], c = Math.cos(a), s = Math.sin(a), k = dot(axis, up) * (1 - c);
      // The top of the resting slab (up), turned by what is left of its spin.
      const face = [axis[0] * k - axis[2] * s, up[1] * c + axis[1] * k, axis[2] * k + axis[0] * s] as Vec3;
      expect(dot(face, normal)).toBeCloseTo(1, 3);
      expect(d.chunks[23]! % 1).toBeCloseTo(SLAB); expect(Math.abs(d.chunks[15]!)).toBeLessThan(25);
    }
  });
  it('never goes into the surface it came from, at any angle, wall, floor or ceiling', () => {
    const c: [Vec3, Vec3][] = [[[0, 0, 1], [0, 0, -1]], [[0, 0, 1], [1, 0, -0.05]], [[0, 1, 0], [0.5, -1, 0]], [[0, -1, 0], [0.2, 1, 0]]];
    for (const [normal, dir] of c) for (let n = 0; n < 20; n++) {
      const d = createWallDebris(), pos: Vec3 = normal[1] === 1 ? [0, 0, 0] : [0, 2, 0]; d.hit({ pos, normal, dir, kind: 'slug' }, 0, FLAT);
      for (const i of each(d)) for (let t = 0; t < 3; t += 0.02) expect(dot(sub(chunkAt(d.chunks, i, t).pos, pos), normal)).toBeGreaterThan(-1e-3);
    }
  });
  it('lands, bounces once and lies still and flat on the floor', () => {
    const d = createWallDebris(); d.hit(wall('slug'), 5, FLAT);
    for (const i of each(d)) {
      let y = 9, rises = 0, up = false;
      for (let t = 5; t < 9; t += 0.005) { const p = chunkAt(d.chunks, i, t).pos[1]; if (p > y + 1e-6 && !up && t > 5.4) rises++; up = p > y; y = p; expect(p).toBeGreaterThan(0); }
      expect(rises).toBeLessThanOrEqual(1);
      const rest = chunkAt(d.chunks, i, 20), thick = d.chunks[i * CHUNK_STRIDE + 17]!;
      expect(rest).toEqual(chunkAt(d.chunks, i, 30)); expect(rest.turn).toBeCloseTo(0, 6);
      expect(rest.pos[1]).toBeGreaterThan(0.1 * thick); expect(rest.pos[1]).toBeLessThan(0.7 * thick);
    }
  });
  it('moves without a jump from flight to bounce to rest', () => {
    const d = createWallDebris(); d.hit(wall('slug'), 0, FLAT);
    for (const i of each(d)) for (let t = 0; t < 3; t += 0.001) {
      const a = chunkAt(d.chunks, i, t), b = chunkAt(d.chunks, i, t + 0.001);
      expect(Math.hypot(...sub(a.pos, b.pos))).toBeLessThan(0.02); expect(Math.abs(a.turn - b.turn)).toBeLessThan(0.05);
    }
  });
  it('lands on the floor under it: a pit in front of the wall', () => {
    const d = createWallDebris(); d.hit(wall('slug'), 0, { floorAt: (_x, z) => (z > 0.3 ? -1 : 0), blocked: () => false });
    const heights = each(d).map(i => chunkAt(d.chunks, i, 9).pos);
    expect(heights.some(p => p[1] < -0.9)).toBe(true);
    for (const p of heights) if (p[2] > 0.35) expect(p[1]).toBeLessThan(-0.9); else if (p[2] < 0.25) expect(p[1]).toBeGreaterThan(-0.05);
  });
  it('drops by the wall when a riser, the edge of the map or a surface is in its way', () => {
    const levels: DebrisLevel[] = [{ floorAt: (_x, z) => (z > 0.5 ? 9 : 0), blocked: () => false }, { floorAt: (_x, z) => (z > 0.5 ? NaN : 0), blocked: () => false }];
    for (const level of levels) { const d = createWallDebris(); d.hit(wall('slug'), 0, level); for (const i of each(d)) expect(chunkAt(d.chunks, i, 9).pos[2]).toBeLessThan(0.55); }
    const d = createWallDebris(); d.hit(wall('slug'), 0, { floorAt: () => 0, blocked: (_a, b) => b[2] > 0.5 });
    for (const i of each(d)) if (size(d, i) >= 0.04) expect(chunkAt(d.chunks, i, 9).pos[2]).toBeLessThan(0.5);
  });
  it('tests big pieces against the level within the step budget', () => {
    let n = 0; const d = createWallDebris(), level: DebrisLevel = { floorAt: () => 0, blocked: () => { n++; return false; } };
    d.step(); for (let i = 0; i < 12; i++) d.hit(wall('slug'), 0, level); expect(n).toBe(CHECKS_A_STEP);
    d.step(); d.hit(wall('slug'), 0, level); expect(n).toBeGreaterThan(CHECKS_A_STEP);
  });
  it('replaces the oldest when full, and the same hits give the same pieces', () => {
    const a = createWallDebris({ chunks: 2 * P + 2, dust: 2, sparks: 4 }), b = createWallDebris({ chunks: 2 * P + 2, dust: 2, sparks: 4 });
    for (const d of [a, b]) for (let i = 0; i < 3; i++) { d.step(); d.hit(wall(), i, FLAT); }
    expect(a.chunkCount()).toBe(2 * P + 2); expect(a.stats(2)).toMatchObject({ replaced: P - 2, hits: 3 });
    expect([0, P - 3, P - 2, P].map(i => a.chunks[i * CHUNK_STRIDE + 3])).toEqual([2, 2, 0, 1]);
    expect(a.chunks).toEqual(b.chunks); expect(a.dust).toEqual(b.dust);
  });
});

describe('dust', () => {
  it('drifts out of the wall, swells, slows and fades to nothing', () => {
    const d = createWallDebris(); d.hit(wall(), 2, FLAT);
    const at = [0.04, 0.33, 0.67, 0.96].map(u => u * WALL_DEBRIS.dustLifeSec).map(t => dustAt(d.dust, 0, 2 + t));
    for (let k = 1; k < at.length; k++) {
      expect(at[k]!.pos[2]).toBeGreaterThan(at[k - 1]!.pos[2]); expect(at[k]!.radius).toBeGreaterThan(at[k - 1]!.radius);
      expect(at[k]!.opacity).toBeLessThan(at[k - 1]!.opacity);
    }
    expect(at[3]!.opacity).toBeLessThan(0.03); expect(dustAt(d.dust, 0, 1.99).radius).toBe(0);
    expect(d.dustCount(1.9 + WALL_DEBRIS.dustLifeSec)).toBe(1); expect(d.dustCount(2.1 + WALL_DEBRIS.dustLifeSec)).toBe(0);
  });
  it('billows out of a volley: later puffs are wider and come further out, a lone pellet stays small', () => {
    const d = createWallDebris(); for (let i = 0; i < PUFFS_A_STEP; i++) d.hit(wall(), 0, FLAT);
    const mean = (k: number, from: number) => [0, 1, 2, 3].reduce((s, i) => s + d.dust[(from + i) * DUST_STRIDE + k]!, 0) / 4;
    expect(mean(7, 4)).toBeGreaterThan(mean(7, 0) * 1.1); expect(mean(6, 4)).toBeGreaterThan(mean(6, 0) + 0.3);
    d.step(); d.hit(wall(), 0, FLAT); expect(d.dust[PUFFS_A_STEP * DUST_STRIDE + 7]).toBeLessThan(0.45);
  });
  it('merges a volley: a step starts a few puffs, and the rest of its hits swell them up to double', () => {
    const d = createWallDebris(); d.step();
    for (let i = 0; i < PUFFS_A_STEP; i++) d.hit(wall('pellet', undefined, [i, 1, 0]), 0, FLAT);
    const before = d.dust[7]!; expect(d.stats(0).dust).toBe(PUFFS_A_STEP);
    for (let i = 0; i < 40; i++) d.hit(wall('pellet', undefined, [0, 1, 0]), 0, FLAT);
    expect(d.stats(0).dust).toBe(PUFFS_A_STEP); expect(d.dust[7]! / before).toBeCloseTo(2, 4);
    expect(d.dust[DUST_STRIDE + 7]).toBeLessThan(1); d.step(); d.hit(wall(), 0, FLAT); expect(d.stats(0).dust).toBe(PUFFS_A_STEP + 1);
  });
});

it('marks what changed for upload, and clears to nothing', () => {
  const d = createWallDebris(); d.hit(wall(), 0, FLAT);
  expect(d.dirtyChunks).toEqual(Array.from({ length: P }, (_, i) => [i, 1])); expect(d.dirtyDust).toEqual([[0, 1]]);
  d.clear(); expect(d.chunkCount()).toBe(0); expect(d.dustCount(0)).toBe(0); expect(d.dirtyChunks).toHaveLength(1);
  expect(d.chunks.every(v => v === 0)).toBe(true);
});
it('tunes live, and refuses what is out of range', () => {
  expect(applyWallDebrisTuning({ count: 2, size: 99, nope: 1 }).rejected).toEqual(['size: 99 outside [0.2, 4]', 'nope: unknown']);
  const d = createWallDebris(); d.hit(wall(), 0, FLAT); expect(d.chunkCount()).toBe(2 * P); expect(WALL_DEBRIS.size).toBe(1);
});
it('keeps its start on the near side of the hit', () => {
  const d = createWallDebris(), h = wall('slug'); d.hit(h, 0, FLAT);
  for (const i of each(d)) expect(dot(sub(chunkAt(d.chunks, i, 0).pos, add(h.pos, scale(h.normal, 0.004))), h.normal)).toBeGreaterThan(0);
});

describe('what the wall is made of', () => {
  const of = (material: string, kind: DebrisKind = 'slug') => { const d = createWallDebris(); d.hit({ ...wall(kind), wall: wallOf(undefined, material) }, 0, FLAT); return d; };
  const shape = (d: ReturnType<typeof createWallDebris>, i: number) => [...d.chunks.subarray(i * CHUNK_STRIDE + 16, i * CHUNK_STRIDE + 19)] as [number, number, number];
  it('breaks each class its own way', () => {
    const stone = of(''), metal = of('train.steel'), wood = of('train.wood-worn'), soft = of('train.wool');
    expect([stone, metal, wood, soft].map(d => d.stats(0).sparks)).toEqual([8, 26, 0, 0]);
    expect(metal.chunkCount()).toBeLessThan(stone.chunkCount() / 2); expect(soft.chunkCount()).toBe(stone.chunkCount() / 2);
    for (const i of each(metal)) { const [l, t] = shape(metal, i); expect(t / l).toBeLessThan(0.14); }
    for (const i of each(wood)) { const [l, t, w] = shape(wood, i); expect(Math.max(t, w) / l).toBeLessThan(0.23); }
    for (const d of [metal, wood, soft]) expect(d.dust[9]).toBeLessThan(0.55);
    expect([...wood.chunks.subarray(20, 23)]).toEqual(wallOf(undefined, 'train.wood-worn').chunk.map(Math.fround)); expect(wood.chunks[23]).toBe(WALL_BREAKS.wood.style + SLAB);
  });
  it('sends sparks off the metal, never into it, and fast', () => {
    for (const dir of [[0, 0, -1], [1, 0, -0.05]] as Vec3[]) {
      const d = createWallDebris(), h = { ...wall('slug', dir), wall: wallOf(undefined, 'train.steel') }; d.hit(h, 1, FLAT);
      let fastest = 0;
      for (let i = 0; i < 26; i++) {
        for (let t = 1; t < 1.4; t += 0.02) expect(sparkAt(d.sparks, i, t)[2]).toBeGreaterThan(0);
        fastest = Math.max(fastest, Math.hypot(...sub(sparkAt(d.sparks, i, 1.01), sparkAt(d.sparks, i, 1))) / 0.01);
      }
      expect(fastest).toBeGreaterThan(8);
    }
  });
  it('draws no sparks once the last is out, and replaces the oldest when full', () => {
    const d = of('train.steel'); expect(d.sparkCount(0.01)).toBe(26); expect(d.sparkCount(0.5)).toBe(0);
    const s = createWallDebris({ chunks: 9, dust: 2, sparks: 10 }); for (let i = 0; i < 2; i++) s.hit({ ...wall('pellet'), wall: wallOf(undefined, 'train.steel') }, i, FLAT);
    expect(s.sparkCount(1)).toBe(10); expect([0, 5, 7, 9].map(i => s.sparks[i * SPARK_STRIDE + 3])).toEqual([1, 1, 0, 1]);
  });
});
