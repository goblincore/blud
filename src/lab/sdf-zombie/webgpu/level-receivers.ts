// src/lab/sdf-zombie/webgpu/level-receivers.ts
//
// The level meshes that take marks (surface blood and damage marks): which ones, and their triangles, indexed once and
// shared by both.
import * as THREE from 'three/webgpu';
import { indexTriangles, type TriangleIndex } from '../blood-surface';

export interface LevelReceiver { mesh: THREE.Mesh; /** Mesh-local triangle soup. */ positions: Float32Array; index: TriangleIndex }

/** A level mesh that moves or hides in play: a barrel (its drum, lid or stub), a door, the merged barrel batches, or
 *  anything tagged `userData.dynamic`. */
export function isDynamicReceiver(mesh: THREE.Object3D): boolean {
  const u = mesh.userData;
  return u.barrel !== undefined || u.door !== undefined || !!u.dynamic;
}

function soup(mesh: THREE.Mesh): Float32Array {
  const g = mesh.geometry, p = g.getAttribute('position'), ix = g.index;
  if (!p) return new Float32Array();
  const instanced = mesh as THREE.InstancedMesh;
  const instances = instanced.isInstancedMesh ? instanced.count : 1;
  const count = ix?.count ?? p.count;
  const out = new Float32Array(count * instances * 3), v = new THREE.Vector3(), matrix = new THREE.Matrix4();
  for (let instance = 0; instance < instances; instance++) {
    if (instanced.isInstancedMesh) instanced.getMatrixAt(instance, matrix); else matrix.identity();
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(p, ix ? ix.getX(i) : i).applyMatrix4(matrix);
      v.toArray(out, (instance * count + i) * 3);
    }
  }
  return out;
}

const made = new WeakMap<THREE.Mesh, { geometry: THREE.BufferGeometry; positions: Float32Array; index: TriangleIndex }>();

/** The opaque, visible, standing meshes under `level`. `pieces` come first and in order; the merged meshes that draw
 *  them are skipped. */
export function levelReceivers(level: THREE.Object3D, pieces: readonly THREE.Mesh[] = []): LevelReceiver[] {
  const out: LevelReceiver[] = [], first = new Set<THREE.Object3D>(pieces);
  const add = (o: THREE.Object3D) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.userData.skipLevelLights || mesh.userData.sway || !mesh.visible) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (mats.some(m => m.transparent || m.opacity < 0.99)) return;
    let r = made.get(mesh);
    if (!r || r.geometry !== mesh.geometry) {
      const positions = soup(mesh);
      r = { geometry: mesh.geometry, positions, index: indexTriangles(positions) };
      made.set(mesh, r);
    }
    if (r.positions.length) out.push({ mesh, positions: r.positions, index: r.index });
  };
  first.forEach(add);
  level.traverse((o) => { if (!first.has(o) && !o.userData.mergedSurfaces) add(o); });
  return out;
}
