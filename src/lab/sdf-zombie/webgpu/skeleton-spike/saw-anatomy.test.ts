// src/lab/sdf-zombie/webgpu/skeleton-spike/saw-anatomy.test.ts
//
// Tests clipping through hard edges, cap closure, and the posed zombie's actual skeleton and organ meshes.
// @ts-expect-error — node:fs is available in the Vitest runtime
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { parseBlob } from '../../blob-parse';
import { compileBlob } from '../../blob-compile';
import { buildBody } from '../../build-body';
import zombieSrc from '../../characters/zombie.blob?raw';
import { bindRig } from '../../rig-bind';
import type { Vec3 } from '../../types';
import { add, cross, dot, len, normalize, sub } from '../../vec';
import type { ZombieActor } from '../game-actor';
import type { GameContext } from '../game-context';
import { buildSkeletonSources } from '../game-skeleton-actors';
import { SegmentMeshCache } from './mesh';
import { SkeletonKit, parseSkeletonKit } from './skeleton-kit';
import { buildSawAnatomy } from './saw-anatomy';
import { splitTriangleMesh, type CutSurface, type CutVertex } from './saw-clip';

function cube() {
  const box = new THREE.BoxGeometry(2, 2, 2);
  const vertices: CutVertex[] = [];
  for (let i = 0; i < box.getAttribute('position').count; i++) {
    const p = new THREE.Vector3().fromBufferAttribute(box.getAttribute('position'), i).toArray();
    const n = new THREE.Vector3().fromBufferAttribute(box.getAttribute('normal'), i).toArray();
    vertices.push({ p, n });
  }
  return { vertices, index: box.index!.array };
}

function area({ index, vertices }: CutSurface): number {
  let sum = 0;
  for (let i = 0; i < index.length; i += 3) {
    const a = vertices[index[i]!]!, b = vertices[index[i + 1]!]!, c = vertices[index[i + 2]!]!;
    const normal = cross(sub(b.p, a.p), sub(c.p, a.p));
    expect(dot(normal, a.n)).toBeGreaterThan(0);
    sum += len(normal) / 2;
  }
  return sum;
}

function zombie() {
  const body = buildBody(compileBlob(parseBlob(zombieSrc)));
  const bound = bindRig(body);
  const actor = { body, room: 1, boundRig: () => bound, pose: () => ({ yaw: 0 }) } as unknown as ZombieActor;
  const cache = new SegmentMeshCache();
  cache.bodyKit = new SkeletonKit(parseSkeletonKit(readFileSync('public/assets/lab/skeleton-kit.glb')));
  const ctx = {
    render: { segMeshCache: cache, skeletonSources: new Map() }, weapon: {}, world: { levelLightLists: new Map() },
  } as unknown as GameContext;
  ctx.render.skeletonSources.set(actor, buildSkeletonSources(ctx, actor, 'zombie'));
  return { ctx, actor, bound, cache };
}

describe('cutting the triangles, before capping', () => {
  it('welds hard edges and keeps the original surface area and winding in oblique and edge-aligned cuts', () => {
    const { vertices, index } = cube();
    for (const n of [[1, 0, 0], [1, 1, 0], [1, -1, 0], [0.2, 1, 0.7]] as Vec3[]) {
      const cut = splitTriangleMesh(vertices, index, [0, 0, 0], n);
      expect(cut.loops).toHaveLength(1);
      expect(cut.loops[0]!.every(p => Math.abs(dot(p, n)) < 1e-8)).toBe(true);
      expect(cut.positive.vertices.every(v => dot(v.p, n) >= -1e-8)).toBe(true);
      expect(cut.negative.vertices.every(v => dot(v.p, n) <= 1e-8)).toBe(true);
      expect(area(cut.positive)).toBeCloseTo(12);
      expect(area(cut.negative)).toBeCloseTo(12);
    }
  });

  it('keeps separate cross sections separate, and a grazing cut leaves a segment intact', () => {
    const { vertices, index } = cube();
    const both = vertices.concat(vertices.map(v => ({ p: add(v.p, [4, 0, 0]), n: v.n })));
    const ids = [...index, ...Array.from(index, i => i + vertices.length)];
    expect(splitTriangleMesh(both, ids, [0, 0, 0], [0, 1, 0]).loops).toHaveLength(2);
    const tangent = splitTriangleMesh(vertices, index, [0, 1, 0], [0, 1, 0]);
    expect(tangent.loops).toEqual([]);
    expect(tangent.positive.index).toEqual([]);
    expect(tangent.negative.index).toEqual([...index]);
  });
});

describe('sealed saw anatomy fragments', () => {
  it('gives both fragments a closed, consistently wound end at the actual cut', () => {
    const geometry = new THREE.BoxGeometry(2, 2, 2);
    const source = { isLive: () => true, pose: () => ({ origin: [0, 0, 0], quat: [0, 0, 0, 1] }), kind: 'organ' };
    const actor = { body: {} } as ZombieActor;
    const ctx = {
      render: { segMeshCache: { get: () => ({ geometry }) }, skeletonSources: new Map([[actor, { body: actor.body, sources: [source] }]]) },
      world: { levelLightLists: new Map() },
    } as unknown as GameContext;
    const cut = buildSawAnatomy(ctx, actor, [0, 0, 0], [0.2, 1, 0.7])!;
    expect(cut.stats.organCaps).toBe(1);
    for (const group of [cut.positive, cut.negative]) {
      const g = (group.children[0] as THREE.Mesh).geometry;
      const edges = new Set<string>();
      const key = (i: number) => new THREE.Vector3().fromBufferAttribute(g.getAttribute('position'), i).toArray().join(',');
      for (let i = 0; i < g.index!.count; i += 3) {
        for (let j = 0; j < 3; j++) {
          const a = key(g.index!.getX(i + j)), b = key(g.index!.getX(i + (j + 1) % 3));
          if (!edges.delete(b + '/' + a)) edges.add(a + '/' + b);
        }
      }
      expect(edges.size).toBe(0);
    }
  });

  it('uses the live posed zombie, keeps both kinds of section proud of the flesh and owns both draws separately', () => {
    const { ctx, actor, bound, cache } = zombie();
    const shift: Vec3 = [4, 2, -3], point = add(shift, [0, 1, 0.03]), normal = normalize([0, 1, -1]);
    for (const p of bound.rig.points) p.pos = add(p.pos, shift);
    const cut = buildSawAnatomy(ctx, actor, point, normal)!;
    expect(cut.stats.boneCaps).toBeGreaterThan(0);
    expect(cut.stats.organCaps).toBeGreaterThan(0);
    const pos = cut.positive.children[0] as THREE.Mesh;
    const neg = cut.negative.children[0] as THREE.Mesh;
    expect(pos.geometry).not.toBe(neg.geometry);
    expect(pos.material).not.toBe(neg.material);
    expect(pos.geometry.index!.count + neg.geometry.index!.count).toBe((cut.stats.boneTriangles + cut.stats.organTriangles) * 3);
    for (const [g, sign] of [[pos.geometry, 1], [neg.geometry, -1]] as const) {
      const positions = g.getAttribute('position');
      expect(g.index!.array.every(i => i < positions.count)).toBe(true);
      expect(g.getAttribute('normal').array.every(Number.isFinite)).toBe(true);
      let min = Infinity;
      for (let i = 0; i < positions.count; i++) {
        const p = new THREE.Vector3().fromBufferAttribute(positions, i).toArray();
        min = Math.min(min, sign * dot(normal, sub(p, point)));
      }
      expect(min).toBeLessThan(-0.0039);
      expect(min).toBeGreaterThan(-0.006);
    }
    cache.dispose();
  });

  it('routes the cut ends and intact hands or feet to their own pieces in request order without duplicating geometry', () => {
    const { ctx, actor, cache } = zombie();
    const count = (g: THREE.Group) => g.children.reduce((n, mesh) => n + (mesh as THREE.Mesh).geometry.index!.count, 0);
    for (const [height, side, right, left] of [[1, -1, 'armR', 'armL'], [0.4, 1, 'legR', 'legL']] as const) {
      const point: Vec3 = [0, height, 0], normal: Vec3 = [0, -side, 0];
      const joined = buildSawAnatomy(ctx, actor, point, normal)!;
      const cut = buildSawAnatomy(ctx, actor, point, normal, [{ limb: right, side }, { limb: left, side }])!;
      expect(cut.stats).toEqual(joined.stats);
      expect(cut.separate).toHaveLength(2);
      const lower = side > 0 ? 'positive' : 'negative', upper = side > 0 ? 'negative' : 'positive';
      expect(count(cut[upper])).toBe(count(joined[upper]));
      expect(count(cut[lower]) + count(cut.separate[0]!) + count(cut.separate[1]!)).toBe(count(joined[lower]));
      cut.separate.forEach((group, i) => {
        const box = new THREE.Box3().setFromObject(group);
        expect(i === 0 ? -box.max.x : box.min.x).toBeGreaterThan(0);
        expect(box.min.y).toBeLessThan(height - 0.2); // hand or foot, wholly past the cut
        expect(box.max.y - height).toBeGreaterThan(0.0039); // raised cap
        expect(box.max.y - height).toBeLessThan(0.006);
      });
    }
    cache.dispose();
  });
});
