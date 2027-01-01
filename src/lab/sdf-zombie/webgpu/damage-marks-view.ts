// src/lab/sdf-zombie/webgpu/damage-marks-view.ts
//
// Draws the damage marks (damage-marks.ts): one mesh, one material and one draw for the whole level. The mesh's colour
// MULTIPLIES what is in the frame, so a mark needs no light list, no room and no copy of the wall's material.
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { attribute, cameraPosition, fwidth, length, positionView, positionWorld, uniform, wgslFn } from 'three/tsl';
import { MARK_STRIDE, createMarkRing, type Mark, type MarkRing } from '../damage-marks';
import { DM_DEPTH_WGSL, DM_FACTOR_WGSL, DM_HASH_WGSL, DM_HOLE_WGSL, DM_NOISE_WGSL, DM_RING_WGSL, DM_SOOT_WGSL } from './damage-marks.wgsl';

/** What is kept, oldest dropped first. Holes and soot have a ring each, so a long burst never wipes the scorches. A
 *  hole on a plain wall is 6 vertices; soot cut round a pillar or a wall is a few hundred. */
export const MARK_CAPS = { holes: 384, holeVertices: 6000, soot: 40, sootVertices: 24000 };

export interface DamageMarksView {
  mesh: THREE.Mesh;
  readonly holes: MarkRing; readonly soot: MarkRing;
  ring(kind: Mark['kind']): MarkRing;
  /** Once a frame: upload what changed and follow the scene's fog. */
  sync(fog: THREE.Fog | null): void;
  vertices(): number;
  dispose(): void;
}

const makeFloat = (x: number) => uniform(x);
type FloatUniform = ReturnType<typeof makeFloat>;

export function damageMarksMaterial(fogRange: { near: FloatUniform; far: FloatUniform }): MeshBasicNodeMaterial {
  const hash = wgslFn(DM_HASH_WGSL), ring = wgslFn(DM_RING_WGSL, [hash] as never), noise = wgslFn(DM_NOISE_WGSL, [hash] as never);
  const depth = wgslFn(DM_DEPTH_WGSL, [ring] as never);
  const hole = wgslFn(DM_HOLE_WGSL, [hash, noise, depth] as never), soot = wgslFn(DM_SOOT_WGSL, [ring, noise] as never);
  const factor = wgslFn(DM_FACTOR_WGSL, [hole, soot] as never);
  const m = new MeshBasicNodeMaterial();
  m.name = 'damage-marks';
  const p = attribute('markUv', 'vec2'), { near, far } = fogRange;
  m.colorNode = factor({ p, px: length(fwidth(p)), data: attribute('markData', 'vec4'), n: attribute('normal', 'vec3'),
    t: attribute('markTangent', 'vec3'), eye: cameraPosition.sub(positionWorld).normalize(),
    fog: positionView.z.negate().sub(near).div(far.sub(near)) } as never) as never;
  // result = mark x frame; the frame's alpha is left alone
  m.transparent = true; m.depthWrite = false; m.fog = false; m.toneMapped = false;
  m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation;
  m.blendSrc = THREE.DstColorFactor; m.blendDst = THREE.ZeroFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -1;
  return m;
}

export function createDamageMarksView(caps = MARK_CAPS): DamageMarksView {
  const total = caps.holeVertices + caps.sootVertices, data = new Float32Array(total * MARK_STRIDE);
  const holes = createMarkRing(caps.holes, caps.holeVertices, data.subarray(0, caps.holeVertices * MARK_STRIDE));
  const soot = createMarkRing(caps.soot, caps.sootVertices, data.subarray(caps.holeVertices * MARK_STRIDE));
  const buffer = new THREE.InterleavedBuffer(data, MARK_STRIDE);
  // NOT DynamicDrawUsage: three uploads a buffer with that hint whole on every frame (1.8 MB, ~2 ms). Without it, only
  // the ranges sync() adds.
  const geometry = new THREE.BufferGeometry();
  const attr = (name: string, size: number, offset: number) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, size, offset));
  attr('position', 3, 0); attr('markUv', 2, 3); attr('markData', 4, 5); attr('normal', 3, 9); attr('markTangent', 3, 12);
  // Never empty: one flat triangle at the start, so the boot's warm-up frame compiles the program.
  geometry.setDrawRange(0, 3);
  const near = makeFloat(1e6), far = makeFloat(1e6 + 1);
  const material = damageMarksMaterial({ near, far });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'damage-marks';
  mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
  mesh.castShadow = mesh.receiveShadow = false; mesh.userData.shadow = false;
  // Over the blood (2), so a hole shot through a stain shows.
  mesh.renderOrder = 3;
  const vertices = () => (soot.high ? caps.holeVertices + soot.high : holes.high);
  return {
    mesh, holes, soot, vertices,
    ring: kind => (kind === 'scorch' ? soot : holes),
    sync(fog) {
      near.value = fog?.near ?? 1e6; far.value = fog?.far ?? 1e6 + 1;
      for (const [ring, base] of [[holes, 0], [soot, caps.holeVertices]] as const) {
        if (!ring.dirty.length) continue;
        for (const [start, count] of ring.dirty) buffer.addUpdateRange((base + start) * MARK_STRIDE, count * MARK_STRIDE);
        ring.dirty.length = 0; buffer.needsUpdate = true;
      }
      geometry.setDrawRange(0, Math.max(3, vertices()));
    },
    dispose() { mesh.removeFromParent(); geometry.dispose(); material.dispose(); },
  };
}
