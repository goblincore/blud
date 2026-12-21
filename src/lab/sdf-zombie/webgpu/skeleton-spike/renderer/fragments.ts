// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/fragments.ts
//
// Cut reusable sculpted skull fragments on demand and launch them from the visible split pose.

import type { RenderResources } from './setup';
import * as THREE from 'three/webgpu';
import type { BoneFieldSource } from '../contract';
import { skullPieceLaunch } from '../../../skull-fracture';
import { fragmentVertexData, partitionSculptMesh } from '../sculpt-fragments';
import type { Vec3 } from '../../../types';
import { skullOwnerAt } from '../skull-split-hit';
import { ensureLights } from './instances';
import { fragmentSupport } from './debris';

export function createFragments(resources: RenderResources) {
  const { cache, layer, materials, batches, pose, prepareGeometry, eyes, spawnSkull } = resources;
  const { boneSplitMaterialOf } = materials;
  const { lightRowOf, undraw } = batches;
  const { headMatrix, skullSplitFor, liveJag, pieceTurn } = pose;
  const turnM = new THREE.Matrix4(), tmpM = new THREE.Matrix4();
  // THE SCULPTED SKULL'S FRAGMENTS (sculpt-fragments.ts): one prototype geometry a fragment, cut from a head mesh at
  // its first pop and kept with it. A thrown fragment is a clone (its own light row, as a plate's debris has).
  interface FragmentProto { id: string; geometry: THREE.BufferGeometry; pivot: Vec3; min: Vec3; max: Vec3 }
  const sculptFragments = new WeakMap<THREE.BufferGeometry, FragmentProto[]>();
  const fragmentCuts = { meshes: 0, lastMs: 0 };
  /** Fragments with fewer triangles than this are not thrown: on a head neither sculpt carves (the cultist's plain
   *  bone) some regions hold a sliver or nothing. Both sculpts' smallest fragment has over 150. */
  const FRAGMENT_MIN_TRIS = 12;
  const fragmentsOf = (base: THREE.BufferGeometry, source: BoneFieldSource): FragmentProto[] => {
    let list = sculptFragments.get(base);
    if (list) return list;
    const t0 = performance.now();
    const attrs: Record<string, { array: ArrayLike<number>; itemSize: number }> = {};
    for (const name of ['position', 'normal', 'meshFeature']) {
      const a = base.getAttribute(name);
      if (a) attrs[name] = { array: a.array, itemSize: a.itemSize };
    }
    list = [];
    for (const f of partitionSculptMesh(base.getAttribute('position').array, base.index!.array, source.bounds)) {
      if (f.indices.length / 3 < FRAGMENT_MIN_TRIS) continue;
      const data = fragmentVertexData(f, attrs);
      const geometry = new THREE.BufferGeometry();
      for (const [name, array] of Object.entries(data.attributes)) geometry.setAttribute(name, new THREE.BufferAttribute(array, attrs[name]!.itemSize));
      geometry.setIndex(new THREE.BufferAttribute(data.index, 1));
      list.push({ id: f.id, geometry, pivot: f.pivot, min: f.min, max: f.max });
    }
    fragmentCuts.meshes++;
    fragmentCuts.lastMs = performance.now() - t0;
    sculptFragments.set(base, list);
    return list;
  };
  /** Owners whose sculpted skull has been thrown: their head segment is not drawn again. */
  let exploded = new WeakSet<object>();
  const explodeSculpt = (owner: object, sources: readonly BoneFieldSource[], direction: Vec3): number => {
    const source = sources.find(s => s.segment === 'head' && s.kind !== 'organ');
    if (!spawnSkull || !source || cache.skullKitOf(source.character)?.supports(source) || exploded.has(owner)) return 0;
    const base = cache.get(source).geometry;
    if (!base.index) return 0;
    prepareGeometry(base, source);
    const fragments = fragmentsOf(base, source);
    exploded.add(owner);
    const closed = headMatrix(owner, source);
    const split = skullSplitFor(owner, source.segment), jag = liveJag();
    const b = source.bounds;
    const centre: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
    // The owner's light row, from whichever batch draws one of its bones: the head's own may not be drawn (its bone
    // unexposed), and a plate's debris looks through them all the same way. Read before the head is taken out.
    const row = lightRowOf(owner), picks = row ? row.picks : null, fill = row ? row.fill : 1;
    undraw(owner, base);
    undraw(owner, eyes.eyeGeometry);
    fragments.forEach((f, index) => {
      const pivotWorld = new THREE.Vector3(...f.pivot).applyMatrix4(closed);
      // A split head: the fragment leaves from the turn of the piece that owns its pivot, as a plate does.
      const turn = split ? pieceTurn(split, skullOwnerAt(split, pivotWorld.toArray() as Vec3, jag), turnM) : null;
      const matrix = turn ? turn.clone().multiply(closed) : closed;
      const geometry = f.geometry.clone();
      geometry.userData.ownedSkullDebris = true;
      // One instance: its light row, and a split record of zeros, which keeps every fragment of the mesh (the piece
      // is the rest and neither half turns: mesh-split.ts MESH_SPLIT_CLIP_WGSL) and leaves the surface where it is.
      ensureLights(geometry, 1, true);
      if (picks) (geometry.getAttribute('iLights') as THREE.InstancedBufferAttribute).setXYZW(0, picks[0], picks[1], picks[2], picks[3]);
      (geometry.getAttribute('iFill') as THREE.InstancedBufferAttribute).setX(0, fill);
      // The split material of the head's own paint: the painted bone outside, the dark inner wall on back faces,
      // two-sided.
      const mesh = new THREE.Mesh(geometry, boneSplitMaterialOf(base));
      mesh.layers.set(layer);
      mesh.matrixAutoUpdate = false;
      // The vertices stay in the head's own frame (the paint reads them there): the pivot is moved to the origin.
      mesh.matrix.copy(matrix).setPosition(0, 0, 0).multiply(tmpM.makeTranslation(-f.pivot[0], -f.pivot[1], -f.pivot[2]));
      const piece = new THREE.Group(); piece.name = `skull-fragment:${f.id}`; piece.add(mesh);
      piece.layers.set(layer);
      const pivot = new THREE.Vector3(...f.pivot).applyMatrix4(matrix);
      const localDirection = new THREE.Vector3(...direction).transformDirection(matrix.clone().invert());
      const launch = skullPieceLaunch(f.pivot, centre, localDirection.toArray() as Vec3, index);
      const velocity = new THREE.Vector3(...launch.velocity).transformDirection(matrix).multiplyScalar(Math.hypot(...launch.velocity));
      const size = new THREE.Vector3(...f.max).sub(new THREE.Vector3(...f.min));
      const scales = new THREE.Vector3().setFromMatrixScale(matrix);
      // The extremal vertices in 26 directions stand for the convex support hull, as a plate's do.
      const support = fragmentSupport(geometry, mesh.matrix);
      spawnSkull(piece, pivot.toArray() as Vec3, velocity.toArray() as Vec3, launch.angular, Math.max(0.012, size.length() * 0.5 * Math.max(scales.x, scales.y, scales.z)), support);
    });
    return fragments.length;
  };

  return {
    explodeSculpt,
    isExploded: (owner: object) => exploded.has(owner),
    fragmentStats: () => ({ ...fragmentCuts }),
    clear() { exploded = new WeakSet(); },
  };
}
