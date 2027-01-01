// src/lab/sdf-zombie/webgpu/splash/upload.ts
//
// Upload the live crown and droplet ranges and sort translucent triangles in camera space.

import * as THREE from 'three/webgpu';
import { sheetFallDrop } from '../../blood-sheet-cards';
import { markLive } from '../mark-live';
import type { ImpactSplashSpriteMode } from './contract';
import { sprayFrame } from './droplets';
import type { ImpactSplashEvent } from './event';
import { buildImpactSplashFrame } from './frame';
import type { SplashMeshes } from './meshes';
import { IMPACT_SPLASH_DROPLET_STRIDE, IMPACT_SPLASH_MAX_DROPLETS, IMPACT_SPLASH_TUNING } from './tuning';

export function createSplashUpload(meshes: SplashMeshes) {
  const {
    sheet, membranes, droplets, mist, geometry, membraneGeometry, membraneIndex,
    maxVerts, maxIndices, posAttr, nrmAttr, tanAttr, uvAttr, maskAttr, seedAttr, disAttr, idxAttr,
  } = meshes;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const vel = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);

  return function upload(
    events: readonly ImpactSplashEvent[], camera: THREE.Camera, spriteMode: ImpactSplashSpriteMode,
  ): number {
    const pos = posAttr.array as Float32Array;
    const nrm = nrmAttr.array as Float32Array;
    const tan = tanAttr.array as Float32Array;
    const uv = uvAttr.array as Float32Array;
    const msk = maskAttr.array as Float32Array;
    const sed = seedAttr.array as Float32Array;
    const dis = disAttr.array as Float32Array;
    const idx = idxAttr.array as Uint32Array;
    let vOff = 0;
    let iOff = 0;
    const drawCrown = sheet.visible || membranes.visible;
    let dOff = 0;
    const transparentTriangles: { a: number; b: number; c: number; z: number }[] = [];
    const view = camera.matrixWorldInverse.elements;
    for (const ev of events) {
      const frame = drawCrown ? buildImpactSplashFrame(ev) : sprayFrame(ev);
      if (!frame) continue;
      const vCount = frame.vertexCount;
      if (vOff + vCount > maxVerts) break;
      if ('indices' in frame) {
        const iCount = frame.indices.length;
        if (iOff + iCount > maxIndices) break;
        pos.set(frame.positions, vOff * 3);
        nrm.set(frame.normals, vOff * 3);
        tan.set(frame.tangents, vOff * 3);
        uv.set(frame.uvs, vOff * 2);
        msk.set(frame.masks, vOff);
        sed.set(frame.seeds, vOff);
        // Per-event dissolve rides a vertex attribute, so several live events at
        // different ages each get their OWN dissolve (a single shared uniform
        // would apply the oldest event's dissolve to every burst).
        dis.fill(frame.dissolve, vOff, vOff + vCount);
        for (let k = 0; k < iCount; k += 3) {
          const a = frame.indices[k]! + vOff;
          const b = frame.indices[k + 1]! + vOff;
          const c = frame.indices[k + 2]! + vOff;
          if (sed[a]! < 0) {
            const x = (pos[a*3]! + pos[b*3]! + pos[c*3]!) / 3;
            const y = (pos[a*3+1]! + pos[b*3+1]! + pos[c*3+1]!) / 3;
            const z = (pos[a*3+2]! + pos[b*3+2]! + pos[c*3+2]!) / 3;
            transparentTriangles.push({a,b,c,z: view[2]! * x + view[6]! * y + view[10]! * z + view[14]!});
          } else { idx[iOff++] = a; idx[iOff++] = b; idx[iOff++] = c; }
        }
      }
      vOff += vCount;

      // Droplets into the instance matrices. The loop bound is the BUFFER
      // capacity, never `droplets.count` (the previous frame's draw count,
      // which may be smaller and would silently drop this frame's droplets).
      const dCount = ev.layers?.droplets === false ? 0 : Math.min(frame.dropletCount, (ev.profile?.count ?? 32) * 2, IMPACT_SPLASH_MAX_DROPLETS);
      const sheetFall = spriteMode === 'sheets' ? sheetFallDrop(ev.time) : 0;
      for (let k = 0; k < dCount && dOff < droplets.instanceMatrix.count; k++) {
        const o = k * IMPACT_SPLASH_DROPLET_STRIDE;
        p.set(frame.droplets[o]!, frame.droplets[o + 1]!, frame.droplets[o + 2]!);
        const effectScale = ev.profile?.scale ?? 1;
        p.set(ev.origin[0] + (p.x - ev.origin[0]) * effectScale, ev.origin[1] + (p.y - ev.origin[1]) * effectScale, ev.origin[2] + (p.z - ev.origin[2]) * effectScale);
        // With the baked sheets the whole burst is in free fall, so its small droplets and mist fall with it
        // (they would otherwise hang at the wound after the sheet has landed) and end at the event's floor.
        if (sheetFall > 0) {
          p.y -= sheetFall;
          if (ev.floorY !== undefined && p.y <= ev.floorY) continue;
        }
        const sz = frame.droplets[o + 3]! * Math.sqrt(effectScale);
        vel.set(frame.droplets[o + 4]!, frame.droplets[o + 5]!, frame.droplets[o + 6]!);
        const speed = vel.length();
        if (speed > 1e-6) q.setFromUnitVectors(UP, vel.multiplyScalar(1 / speed));
        else q.identity();
        // Long axis along flight, but NEARLY ROUND: the old 2.4x stretch read
        // as glossy pills. Fine spray reads as slightly elongated beads.
        scl.set(sz * 0.85, sz * IMPACT_SPLASH_TUNING.dropletStretch, sz * 0.85);
        m.compose(p, q, scl);
        droplets.setMatrixAt(dOff, m);
        // Billboards use the camera orientation; all share one colour so
        // their mutual alpha overlap is independent of instance order.
        const cloudSize = sz * (14 + frame.dissolve * 18);
        scl.set(cloudSize, cloudSize, 1);
        m.compose(p, camera.quaternion, scl);
        mist.setMatrixAt(dOff, m);
        dOff++;
      }
    }
    // Both instancers draw exactly the newly written prefix, including on
    // shrink and regrowth. Nothing ever consumes the unused capacity.
    mist.count = droplets.count = dOff;
    if (dOff) {
      markLive(mist.instanceMatrix, dOff);
      markLive(droplets.instanceMatrix, dOff);
    }
    if (!drawCrown) return vOff;
    // Sort all translucent triangles across events back-to-front. Sorting
    // just the mesh would fail for intersecting sheets or camera orbit.
    transparentTriangles.sort((a,b) => a.z - b.z);
    let ti = 0;
    for (const tri of transparentTriangles) {
      membraneIndex.array[ti++] = tri.a;
      membraneIndex.array[ti++] = tri.b;
      membraneIndex.array[ti++] = tri.c;
    }
    membraneIndex.needsUpdate = true;
    membraneGeometry.setDrawRange(0, ti);
    geometry.setDrawRange(0, iOff);
    posAttr.needsUpdate = true; nrmAttr.needsUpdate = true; tanAttr.needsUpdate = true;
    uvAttr.needsUpdate = true; maskAttr.needsUpdate = true; seedAttr.needsUpdate = true;
    disAttr.needsUpdate = true; idxAttr.needsUpdate = true;
    return vOff;
  };
}
