import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { ringLevel } from './active-level';
import { mergeLevelSurfaces, sharesBoxFace, UNDER_M, type LevelSurfaceMesh } from './level-surface-merge';

const wall = new THREE.MeshStandardMaterial(), floor = new THREE.MeshStandardMaterial();
function surface(group: THREE.Group, x: number, color: number, base: THREE.Material | null = wall, emissive = 0): LevelSurfaceMesh {
  const material = (base as THREE.MeshStandardMaterial ?? wall).clone();
  material.color.set(color); material.emissive.set(emissive);
  const mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>(new THREE.PlaneGeometry(2, 2), material);
  mesh.position.set(x, 1, 0); mesh.rotation.y = Math.PI / 2; group.add(mesh);
  return { mesh, base };
}
const roomAt = (x: number) => (x < 0 ? 1 : 2);

describe('mergeLevelSurfaces', () => {
  it('merges only surfaces with the same room, base material and colours', () => {
    const g = new THREE.Group();
    const s = [surface(g, 1, 0x111111), surface(g, 2, 0x111111), surface(g, 3, 0x222222), surface(g, 4, 0x111111, floor),
      surface(g, 5, 0x111111, wall, 0x010101), surface(g, -1, 0x111111), surface(g, 6, 0x111111, null)];
    const merged = mergeLevelSurfaces(g, s, roomAt);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.userData).toMatchObject({ room: 2, mergedSurfaces: 2 });
    expect(s.map(x => x.mesh.parent === g)).toEqual([false, false, true, true, true, true, true]);
    expect(g.children).toHaveLength(6);
  });
  it('moves a panel that shares a box face behind it, away from the way it looks', () => {
    const g = new THREE.Group(), s = [surface(g, 1, 1), { ...surface(g, 2, 1), under: [1, 0, 0] as const }];
    const merged = mergeLevelSurfaces(g, s, roomAt)[0]!;
    expect(s[1]!.mesh.position.x).toBeCloseTo(2 - UNDER_M, 6);
    expect(s[0]!.mesh.position.x).toBe(1);
    expect(merged.geometry.boundingBox ?? new THREE.Box3().setFromObject(merged)).toMatchObject({ max: { x: expect.closeTo(2 - UNDER_M, 5) } });
  });
  it('finds the panels that share a box face: the ring builds its 12 doorway lintels twice', () => {
    const box = { min: [0, 0, 0], max: [2, 2, 2], color: [1, 1, 1] } as never;
    const panel = (facing: 1 | -1, x: number, z0: number) => ({ axis: 0, facing, min: [x, 0, z0], max: [x, 2, z0 + 2], color: [1, 1, 1] }) as never;
    expect(sharesBoxFace(panel(1, 2, 0), [box])).toBe(true);
    expect(sharesBoxFace(panel(1, 2, 1), [box])).toBe(true);    // only part of it
    expect(sharesBoxFace(panel(1, 2, 2), [box])).toBe(false);   // only touches the edge
    expect(sharesBoxFace(panel(-1, 2, 0), [box])).toBe(false);  // looks the other way
    expect(sharesBoxFace(panel(1, 2.1, 0), [box])).toBe(false); // stands off it
    const { planes, boxes } = ringLevel().surfaces;
    expect(planes.filter(p => sharesBoxFace(p, boxes))).toHaveLength(12);
  });
  it('keeps every vertex, normal and uv where the separate meshes drew them', () => {
    const g = new THREE.Group(), s = [surface(g, 1, 1), surface(g, 2, 1)];
    const geo = mergeLevelSurfaces(g, s, roomAt)[0]!.geometry;
    const v = new THREE.Vector3(), w = new THREE.Vector3();
    let i = 0;
    for (const { mesh } of s) for (let k = 0; k < 4; k++, i++) {
      v.fromBufferAttribute(mesh.geometry.getAttribute('position') as THREE.BufferAttribute, k).applyMatrix4(mesh.matrixWorld);
      expect(w.fromBufferAttribute(geo.getAttribute('position') as THREE.BufferAttribute, i).distanceTo(v)).toBeLessThan(1e-6);
      v.fromBufferAttribute(mesh.geometry.getAttribute('normal') as THREE.BufferAttribute, k).transformDirection(mesh.matrixWorld);
      expect(w.fromBufferAttribute(geo.getAttribute('normal') as THREE.BufferAttribute, i).distanceTo(v)).toBeLessThan(1e-6);
      expect(geo.getAttribute('uv').getX(i)).toBe(mesh.geometry.getAttribute('uv').getX(k));
    }
    expect(geo.index!.count).toBe(12);
  });
});
