import { afterEach, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import type { ZombieActor } from './game-actor';
import { markDisc, detailMap, makeTileBudget, detailPhase, markEdges, rasterCapsule } from './selective-march';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('allocates no mask in normal play, including selective without the comparison', async () => {
  expect(detailMap).toBeNull();
  for (const search of ['?selective=1', '?selective=hybrid', '?rendercompare=1&selective=hybrid&marchcompute=0', '?rendercompare=1&selective=1&marchcompute=0']) {
    vi.resetModules();
    vi.stubGlobal('location', { search });
    expect((await import('./selective-march')).detailMap).toBeNull();
  }
});

it('clips an intersecting disc to partial edge tiles and excludes diagonal corners', () => {
  const tiles = new Uint8Array(12);
  markDisc(tiles, 4, 17, 19, 12, 12, 5);
  expect([...tiles]).toEqual([0,255,0,0, 255,255,255,0, 0,255,0,0]);
  markDisc(tiles, 4, 17, 19, -1, -1, 2);
  expect(tiles[0]).toBe(255);
  markDisc(tiles, 4, 17, 19, 64, 4, 2);
  expect(tiles.filter(Boolean)).toHaveLength(6);
});

it('protects current head and wound positions and drops old, behind-camera and distant tiles', async () => {
  vi.resetModules();
  vi.stubGlobal('location', { search: '?rendercompare=1&selective=1' });
  const { prepareDetail, readDetailMap } = await import('./selective-march');
  const camera = new THREE.PerspectiveCamera(90, 1, .1, 100);
  const actor = (z: number) => ({
    posed: () => ({ prims: [
      { limb: 'head', radius: .1, a: [-1,1,z], b: [-1,1,z] },
      { limb: 'torso', radius: .2, a: [1,-1,z], b: [1,0,z] },
    ] }),
    pose: () => ({ yaw: 0 }),
    wounds: () => [{ primIdx: 1, local: [0,0,0], radius: .08 }, { primIdx: 2 }],
  }) as unknown as ZombieActor;
  prepareDetail(camera, 160, 160, [actor(-2)]);
  const mask = readDetailMap(160, 160)!;
  expect(mask[5]![5]).toBe(1);
  expect(mask[15]![15]).toBe(1);
  expect(mask[10]![10]).toBe(0);
  prepareDetail(camera, 160, 160, [actor(2), actor(-12)]);
  expect(readDetailMap(160, 160)!.flat().some(Boolean)).toBe(false);
});

it('limits dense crowds to ten percent, preserves the centre and leaves sparse masks intact', () => {
  const budget = makeTileBudget(80, 80, 12);
  const data = new Uint8Array(120);
  data[0] = 255;
  budget.apply(data);
  expect(data[0]).toBe(255);
  for (let y = 0; y < 10; y++) data.fill(255, y * 12, y * 12 + 10);
  budget.apply(data);
  expect(data.filter(Boolean)).toHaveLength(10);
  expect(data[0]).toBe(0);
  expect(data[5 * 12 + 5]).toBe(255);
});

it('alternates the two hybrid diagonals without changing the four selective phases', () => {
  const offsets = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
  expect(offsets.map(([x,y], i) => detailPhase(true, i, x, y))).toEqual([-6, -7, -6, -7]);
  expect(offsets.map(([x,y], i) => detailPhase(false, i, x, y))).toEqual([-2, -3, -5, -4]);
});

it('starts Hybrid only by request and shares the same capped mask with Selective', async () => {
  for (const mode of ['budget', 'hybrid', 'tiered']) {
    vi.resetModules();
    vi.stubGlobal('location', { search: '?rendercompare=1&selective=' + mode });
    const m = await import('./selective-march');
    expect(m.HYBRID).toBe(true);
    expect(m.START_HYBRID).toBe(mode === 'hybrid');
    expect(m.START_TIERED).toBe(mode === 'tiered');
    expect(m.detailMap).not.toBeNull();
  }
});

it('keeps smooth areas sparse, detects partial silhouettes and depth breaks, and preserves full tiles', () => {
  const mask = new Uint8Array([0, 0, 0, 0, 255, 0]);
  const inf = Infinity;
  const depth = new Float32Array([
    inf,inf,  2,2,   2,inf, 2,3,  2,3,
    inf,inf,  2,2.1, 2,2,   2,2,  2,2,
  ]);
  markEdges(mask, 6, depth, 5, 1);
  expect([...mask]).toEqual([0, 0, 128, 128, 255, 0]);
});

it('clips the coarse capsule, handles point primitives and chooses the frontmost coverage', () => {
  const z = new Float32Array(8).fill(Infinity);
  rasterCapsule(z, 4, 2, -10, 2, 3, 2, 50, 2, 3, 2);
  rasterCapsule(z, 4, 2, 6, 2, 1, 1, 6, 2, 1, 1);
  rasterCapsule(z, 4, 2, 6, 2, 4, 1, 6, 2, 4, 1);
  expect([...z]).toEqual([3,1,3,3, Infinity,Infinity,Infinity,Infinity]);
});
