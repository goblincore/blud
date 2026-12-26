// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/eyes.ts
//
// Resolve sockets for each head, track lost eyes by owner and animate ejected eyes.

import { meshBoneSource } from '../mesh-skull';
import * as THREE from 'three/webgpu';
import { NO_OWNER_PICKS } from '../../bone-instancer';
import type { BoneFieldSource } from '../contract';
import type { SegmentMeshCache } from '../mesh';
import { meshEyePlacements, meshEyeImpactIndices, type MeshEyePlacement } from '../mesh-eyes';
import { PLAIN_SKULL_CHARACTERS } from '../sculpt-variant';
import type { Vec3 } from '../../../types';
import { eyeGlowRows } from './instances';
import { ensureSegmentMatrices } from '../segment-instance';

export function createEyes(cache: SegmentMeshCache, group: THREE.Group, layer: number, eyeMaterial: THREE.Material) {
  const eyeGeometry = new THREE.SphereGeometry(1, 24, 16);
  // Ejected eyes are plain meshes on the eye material, so they need an iLights of their own (one
  // instance, no owner: the old key). Their own geometry, so the eye batch can grow its attribute.
  const debrisEyeGeometry = eyeGeometry.clone();
  debrisEyeGeometry.setAttribute('iLights', new THREE.InstancedBufferAttribute(new Float32Array(4).fill(NO_OWNER_PICKS), 4));
  debrisEyeGeometry.setAttribute('iFill', new THREE.InstancedBufferAttribute(new Float32Array(1).fill(1), 1));
  ensureSegmentMatrices(debrisEyeGeometry, 1);
  eyeGlowRows(debrisEyeGeometry, 1);
  let absent = new WeakMap<object, Set<number>>();
  const debris: { mesh: THREE.Mesh; velocity: THREE.Vector3; age: number; owner: object }[] = [];
  /** A head's eye seats, head-local: the sculpted skull's sockets (mesh-eyes.ts: none on a head whose bone has no
   *  face to seat an eye in, the bonewalker's two beads), or, on an anatomical skull fitted to the head's flesh, the
   *  fitted skull's own orbits (FittedSkull.eyes). The orbits only move eyes a head already had: a head with no
   *  sculpted seat has no mesh eye under any skull. The one answer for the seated eyes, their copies in a split head
   *  and the ejected ones; found once for a source object and kept. */
  const seatsOf = new WeakMap<BoneFieldSource, readonly MeshEyePlacement[]>();
  const eyeSeats = (source: BoneFieldSource): readonly MeshEyePlacement[] => {
    let seats = seatsOf.get(source);
    if (!seats) {
      // A plain skull (PLAIN_SKULL_CHARACTERS) is its own shape, with no human sockets for an eye to sit in: its eyes
      // are its own asset's, in that skull's orbits (none with the asset off).
      if (PLAIN_SKULL_CHARACTERS.has(source.character)) seats = cache.skullKitOf(source.character)?.head(source)?.eyes ?? [];
      else {
        const sculpted = meshEyePlacements(meshBoneSource(source, cache.sculpt.shape));
        seats = sculpted.length > 0 ? cache.skullKitOf(source.character)?.head(source)?.eyes ?? sculpted : sculpted;
      }
      seatsOf.set(source, seats);
    }
    return seats;
  };

  const eject = (owner: object, sources: readonly BoneFieldSource[], point: Vec3, direction: Vec3, kind: 'pellet' | 'slug') => {
    const head = sources.find(s => s.segment === 'head' && s.isLive() && (s.character === 'zombie' || cache.skullKitOf(s.character)?.supports(s)));
    if (!head) return 0;
    const eyes = eyeSeats(head);
    const lost = absent.get(owner) ?? new Set<number>();
    absent.set(owner, lost);
    let count = 0;
    for (const i of meshEyeImpactIndices(eyes, head.toLocal(point), kind)) {
      if (lost.has(i)) continue;
      lost.add(i); count++;
      const eye = eyes[i]!;
      const mesh = new THREE.Mesh(debrisEyeGeometry, eyeMaterial);
      mesh.layers.set(layer);
      mesh.name = 'skeleton-ejected-eye';
      mesh.position.set(...head.toWorld(eye.center));
      mesh.scale.setScalar(eye.radius);
      mesh.quaternion.set(...head.pose().quat);
      const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion);
      const velocity = forward.multiplyScalar(1.8).addScaledVector(new THREE.Vector3(...direction), 0.6);
      velocity.y += 1.15;
      debris.push({ mesh, velocity, age: 0, owner }); group.add(mesh);
    }
    return count;
  };
  return {
    eyeGeometry, eyeSeats, eject,
    missing: (owner: object) => absent.get(owner),
    prune(owners?: readonly object[]) {
      if (!owners) return;
      const live = new Set(owners);
      for (let i = debris.length - 1; i >= 0; i--) {
        if (live.has(debris[i]!.owner)) continue;
        group.remove(debris[i]!.mesh);
        debris.splice(i, 1);
      }
    },
    clear() {
      absent = new WeakMap();
      for (const d of debris) group.remove(d.mesh);
      debris.length = 0;
    },
    dispose() {
      eyeGeometry.dispose();
      debrisEyeGeometry.dispose();
    },
    eyeState(owner: object) { return { missing: [...(absent.get(owner) ?? [])], debris: debris.filter(d => d.owner === owner).length }; },
    stepDebris(dt: number) {
      const step = Math.min(Math.max(dt, 0), 0.05);
      for (let i = debris.length - 1; i >= 0; i--) {
        const d = debris[i]!; d.age += step;
        d.velocity.y -= 9.8 * step;
        d.mesh.position.addScaledVector(d.velocity, step);
        d.mesh.rotateX(step * 7); d.mesh.rotateY(step * 4);
        if (d.mesh.position.y < 0.025) { d.mesh.position.y = 0.025; d.velocity.multiplyScalar(0.35); d.velocity.y = Math.abs(d.velocity.y); }
        if (d.age > 2.5) { group.remove(d.mesh); debris.splice(i, 1); }
      }
    },
  };
}
export type Eyes = ReturnType<typeof createEyes>;
