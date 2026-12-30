// src/lab/sdf-zombie/webgpu/level-surface-merge.ts
//
// Merge a room level's generated walls, floors, ceilings and boxes into one mesh per room, material and colour.
//
// A room level (the ring) builds ~150 of them, each with its own material copy, and three pays CPU for every object it
// draws, in the main pass and again in each shadow map. Looking across the ring cost 146 draws a frame in the main pass.
// Only identical surfaces of one room merge, so the material, the room's light list and the picture stay as they were.
//
// The original meshes leave the scene but are kept: surface blood sweeps, orders and clips its stains per wall
// (surface-blood-view.ts `pieces`), so they stay its receivers. `?surfacemerge=0` keeps the old mesh per surface.
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BoxSpec, PlaneSpec } from './game-level';

/** How far a panel moves behind the box face it shares: past depth rounding across the ring, too small to see. */
export const UNDER_M = 0.003;

export interface LevelSurfaceMesh {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  /** The material `mesh.material` was cloned from; null for one that must stay its own mesh. */
  base: THREE.Material | null;
  /** The way it looks, if it shares part of its plane with a box face (sharesBoxFace): it moves UNDER_M behind the box. */
  under?: readonly [number, number, number];
}

/** Whether a wall, floor or ceiling panel overlaps a box face in the same plane, looking the same way.
 *
 *  The ring's 12 doorway lintels are built twice, as a panel and as a box face. The box won most pixels because it
 *  sorted after the panel, with patches where depth rounding let the panel through. A merged mesh sorts by its own
 *  centre, which would change the winner, so the panel moves back instead and the box covers it whatever the order. */
export function sharesBoxFace(p: PlaneSpec, boxes: readonly BoxSpec[]): boolean {
  const near = 1e-4;
  return boxes.some(b => Math.abs((p.facing > 0 ? b.max : b.min)[p.axis]! - p.min[p.axis]!) < near
    && [0, 1, 2].every(k => k === p.axis || Math.min(b.max[k]!, p.max[k]!) - Math.max(b.min[k]!, p.min[k]!) > near));
}

/** Same key, same look: the room (its light list), the base material, and the two colours the builder sets. */
function mergeKey(s: LevelSurfaceMesh, room: number): string {
  const m = s.mesh.material;
  return [room, s.base!.uuid, ...m.color.toArray(), ...m.emissive.toArray()].join('|');
}

/** Replace the surfaces in `group` (their parent) by merged meshes. Returns the merged meshes. */
export function mergeLevelSurfaces(group: THREE.Object3D, surfaces: readonly LevelSurfaceMesh[],
  roomAt: (x: number, z: number) => number): THREE.Mesh[] {
  for (const { mesh, under } of surfaces)
    if (under) mesh.position.addScaledVector(new THREE.Vector3(...under), -UNDER_M);
  const sets = new Map<string, { room: number; members: LevelSurfaceMesh['mesh'][] }>();
  for (const s of surfaces) {
    if (!s.base) continue;
    const room = roomAt(s.mesh.position.x, s.mesh.position.z), key = mergeKey(s, room);
    const set = sets.get(key);
    if (set) set.members.push(s.mesh); else sets.set(key, { room, members: [s.mesh] });
  }
  const out: THREE.Mesh[] = [];
  for (const { room, members } of sets.values()) {
    if (members.length < 2) continue;
    const parts = members.map((m) => { m.updateMatrix(); return m.geometry.clone().applyMatrix4(m.matrix); });
    const geometry = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!geometry) { console.warn(`[level] ${members.length} surfaces of room ${room} did not merge`); continue; }
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, members[0]!.material);
    mesh.name = `surfaces:${room}:${out.length}`;
    mesh.userData.room = room;
    mesh.userData.mergedSurfaces = members.length;
    for (const m of members) { m.removeFromParent(); m.updateMatrixWorld(true); }
    group.add(mesh);
    out.push(mesh);
  }
  return out;
}
