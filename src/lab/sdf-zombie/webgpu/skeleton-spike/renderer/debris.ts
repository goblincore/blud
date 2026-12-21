// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/debris.ts
//
// Launch detached plates and melt bones with their own light attributes, geometry and collision support.

import type { RenderResources } from './setup';
import * as THREE from 'three/webgpu';
import type { BoneFieldSource } from '../contract';
import { skullPieceLaunch } from '../../../skull-fracture';
import type { FittedSkull } from '../anatomical-skull';
import type { Vec3 } from '../../../types';
import type { SegmentMeshRenderer } from './contract';
import { ensureLights } from './instances';

/** Extreme vertices along the 26 grid directions bound a fragment for floor and wall contact. */
export function fragmentSupport(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4) {
  const position = geometry.getAttribute('position');
  const points = Array.from({ length: position.count }, (_, i) => new THREE.Vector3(position.getX(i), position.getY(i), position.getZ(i)).applyMatrix4(matrix));
  const support: { c: Vec3; r: number }[] = [];
  const used = new Set<number>();
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    if (!x && !y && !z) continue;
    const axis = new THREE.Vector3(x, y, z); let best = 0, value = -Infinity;
    points.forEach((q, i) => { const d = q.dot(axis); if (d > value) { value = d; best = i; } });
    if (!used.has(best)) { used.add(best); support.push({ c: points[best]!.toArray() as Vec3, r: 0.001 }); }
  }
  return support;
}

export function createDebris(resources: RenderResources) {
  const { cache, layer, materials, batches, pose, prepareGeometry, spawnSkull } = resources;
  const { skullMaterialOf, boneMaterialOf } = materials;
  const { lightRowOf } = batches;
  const { headMatrix } = pose;
  /** Release the plates `indices` as fragments. `turnOf` null (a closed head): each from the closed head's frame.
   *  Else each from that frame turned as `turnOf` answers for it (the plate's index, and its pivot on the closed
   *  head, in the world): the turn of the piece whose copy draws it (pieceTurn; null for a piece that does not turn).
   *  The turn carries the fragment's position, its orientation and its launch. */
  const detach = (
    owner: object, source: BoneFieldSource, skull: FittedSkull, indices: number[], direction: Vec3,
    turnOf: ((index: number, pivot: Vec3) => THREE.Matrix4 | null) | null = null,
  ) => {
    const skullMaterial = skullMaterialOf(skull.mesh.geometry);
    if (!spawnSkull || !skullMaterial) return;
    const closed = headMatrix(owner, source);
    const centre = skull.mesh.geometry.boundingSphere!.center;
    for (const index of indices) {
      const piece = skull.pieces[index]!;
      const turn = turnOf ? turnOf(index, new THREE.Vector3(...piece.pivot).applyMatrix4(closed).toArray() as Vec3) : null;
      const matrix = turn ? turn.clone().multiply(closed) : closed;
      const geometry = piece.debrisGeometry.clone();
      geometry.userData.ownedSkullDebris = true;
      const mesh = new THREE.Mesh(geometry, skullMaterial);
      ensureLights(geometry, 1, false);
      const row = lightRowOf(owner);
      if (row) {
        (geometry.getAttribute('iLights') as THREE.InstancedBufferAttribute).setXYZW(0, row.picks[0], row.picks[1], row.picks[2], row.picks[3]);
        (geometry.getAttribute('iFill') as THREE.InstancedBufferAttribute).setX(0, row.fill);
      }
      mesh.layers.set(layer);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(matrix).setPosition(0,0,0);
      const group = new THREE.Group(); group.name = `skull-fragment:${piece.id}`; group.add(mesh);
      group.layers.set(layer);
      const pivot = new THREE.Vector3(...piece.pivot).applyMatrix4(matrix);
      const localDirection = new THREE.Vector3(...direction).transformDirection(matrix.clone().invert());
      const launch = skullPieceLaunch(piece.pivot, centre.toArray() as Vec3, localDirection.toArray() as Vec3, index);
      const velocity = new THREE.Vector3(...launch.velocity).transformDirection(matrix).multiplyScalar(Math.hypot(...launch.velocity));
      const size = new THREE.Vector3(...piece.max).sub(new THREE.Vector3(...piece.min));
      const scales = new THREE.Vector3().setFromMatrixScale(matrix);
      const stretch = Math.max(scales.x, scales.y, scales.z);
      const support = fragmentSupport(geometry, mesh.matrix);
      spawnSkull(group, pivot.toArray() as Vec3, velocity.toArray() as Vec3, launch.angular, Math.max(0.012, size.length()*.5*stretch), support);
    }
  };

  const dropSegments: SegmentMeshRenderer['dropSegments'] = (owner, sources, vel) => {
    if (!spawnSkull) return 0;
    let n = 0;
    const M = new THREE.Matrix4(), pos = new THREE.Vector3(), quat = new THREE.Quaternion(), unit = new THREE.Vector3(1, 1, 1);
    for (const s of sources) {
      if (s.kind === 'organ' || !s.isLive()) continue;
      const baked = cache.get(s);
      prepareGeometry(baked.geometry, s);
      const material = baked.geometry.userData.anatomicalSkull ? skullMaterialOf(baked.geometry) : boneMaterialOf(baked.geometry);
      if (!material) continue;
      const pose = s.pose();
      M.compose(pos.set(pose.origin[0], pose.origin[1], pose.origin[2]), quat.set(pose.quat[0], pose.quat[1], pose.quat[2], pose.quat[3]), unit);
      const geometry = baked.geometry.clone();
      geometry.userData.ownedSkullDebris = true;   // the gib pool disposes it (game-mesh-gibs remove)
      ensureLights(geometry, 1, false);
      const row = lightRowOf(owner);
      if (row) {
        (geometry.getAttribute('iLights') as THREE.InstancedBufferAttribute).setXYZW(0, row.picks[0], row.picks[1], row.picks[2], row.picks[3]);
        (geometry.getAttribute('iFill') as THREE.InstancedBufferAttribute).setX(0, row.fill);
      }
      const b = s.bounds;
      const pivot = new THREE.Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2).applyMatrix4(M);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.layers.set(layer);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(M).setPosition(pos.setFromMatrixPosition(M).sub(pivot));
      const piece = new THREE.Group(); piece.name = `melt-bone:${s.segment}`; piece.add(mesh);
      piece.layers.set(layer);
      // Floor support: the box's eight corners, so a long bone lies down on its length.
      const support: { c: Vec3; r: number }[] = [];
      for (let k = 0; k < 8; k++) {
        const c = new THREE.Vector3(k & 1 ? b.max[0] : b.min[0], k & 2 ? b.max[1] : b.min[1], k & 4 ? b.max[2] : b.min[2]).applyMatrix4(mesh.matrix);
        support.push({ c: c.toArray() as Vec3, r: 0.004 });
      }
      const radius = Math.max(0.02, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) / 2);
      spawnSkull(piece, pivot.toArray() as Vec3, [vel[0], vel[1], vel[2]], [(n % 3) - 1, 0.6, 1 - (n % 2) * 2], radius, support);
      n++;
    }
    return n;
  };
  return { detach, dropSegments };
}
