// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/draw.ts
//
// Emit the closed instance or the visible split copies for a posed segment, skull plate or eye.

import * as THREE from 'three/webgpu';
import { skullPieces, type SkullSplit } from '../../../head-split';
import { meshSplitJagMax, packSplitInstance } from '../mesh-split';
import type { SegmentMeshRenderer } from './contract';
import type { Batches } from './batches';
import type { HeadPose } from './pose';
import { splitRows } from './instances';

export function createDraws(batches: Batches, pose: HeadPose, stats: SegmentMeshRenderer['stats']) {
  const { push, batchFor, splitGeometryOf, drawn } = batches;
  const { liveJag, pieceTurn } = pose;
  const turnM = new THREE.Matrix4(), pieceM = new THREE.Matrix4();
  const centreV = new THREE.Vector3(), segM = new THREE.Matrix4();
  /** Draw one segment (or eye) whose closed world matrix is `m` and whose bone lies in the sphere `centre`, `radius`
   *  of the closed head. `skull` null, or a sphere the rest owns alone: one instance in the closed batch, as ever.
   *  Else one copy per piece that owns part of the sphere, in the split batch: the rest at `m`, a half turned about
   *  the hinge by its bone angle, each with its split record. Returns the instances drawn. */
  const drawPieces = (
    geometry: THREE.BufferGeometry, eye: boolean, m: THREE.Matrix4, owner: unknown, skull: SkullSplit | null,
    centre: THREE.Vector3, radius: number, organ = false,
  ): number => {
    const mask = skull ? skullPieces(skull, [centre.x, centre.y, centre.z], radius + meshSplitJagMax(liveJag())) : 1;
    if (!skull || mask === 1) {
      push(batchFor(geometry, eye, false, organ), m, owner);
      drawn.push({ owner, eye, organ, matrix: m.clone(), geometry, piece: null });
      return 1;
    }
    let copies = 0;
    const sg = splitGeometryOf(geometry), b = batchFor(sg, eye, true);
    for (const piece of [0, 1, 2] as const) {
      if (!(mask & (1 << piece))) continue;
      // The turn about the hinge line, premultiplied (the instance matrix is the world's).
      const turn = pieceTurn(skull, piece, turnM);
      const copy = turn ? pieceM.multiplyMatrices(turn, m) : m;
      push(b, copy, owner);
      packSplitInstance(splitRows(sg).array as Float32Array, b.count - 1, skull, piece);
      drawn.push({ owner, eye, organ: false, matrix: copy.clone(), geometry: sg, piece });
      copies++;
    }
    return copies;
  };
  /** Draw one bone geometry of the segment at segM, whose bone lies in the box `min`..`max` of the segment's frame:
   *  once per piece of the split `skull` that owns part of that box (drawPieces; null: the closed draw). A split
   *  geometry's vertices and triangles count once per copy. `scale` is segM's largest axis scale. */
  const drawBone = (
    geometry: THREE.BufferGeometry, min: readonly number[], max: readonly number[], verts: number, tris: number,
    owner: unknown, skull: SkullSplit | null, scale: number,
  ) => {
    let radius = 0;
    if (skull) {
      centreV.set((min[0]! + max[0]!) / 2, (min[1]! + max[1]!) / 2, (min[2]! + max[2]!) / 2).applyMatrix4(segM);
      radius = Math.hypot(max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!) / 2 * scale;
    }
    const copies = drawPieces(geometry, false, segM, owner, skull, centreV, radius);
    stats.verts += verts * copies;
    stats.tris += tris * copies;
  };
  return { drawPieces, drawBone, centreV, segM };
}
