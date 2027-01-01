// src/lab/sdf-zombie/webgpu/skull-fire-view.ts
//
// Draws the burning skulls' fire (../skull-fire.ts places it, skull-fire.wgsl.ts shades it): one instanced quad mesh.
//
// Additive, no depth write, depth tested: the skull stands in front of its own fire. Alpha is colorNode.w (WebGPU rule).
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { attribute, linearDepth, uniform, uv, vec4, wgslFn } from 'three/tsl';
import { FIRE_KIND, SKULL_FIRE, type FireQuad } from '../skull-fire';
import { SKULL_FIRE_NOISE_WGSL, SKULL_FIRE_SHADE_WGSL } from './skull-fire.wgsl';
import { softParticleFade } from './soft-fade';

const MAX_QUADS = SKULL_FIRE.maxSkulls * 3 + SKULL_FIRE.maxBursts;
/** A flame meeting a wall fades over this many metres instead of ending in a line. */
const SOFT_FADE_M = 0.12;

export interface SkullFireView { readonly object: THREE.Object3D; sync(quads: readonly FireQuad[], time: number): void; dispose(): void }

export function createSkullFireView(): SkullFireView {
  const time = uniform(0);
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const shaded = wgslFn(SKULL_FIRE_SHADE_WGSL, [wgslFn(SKULL_FIRE_NOISE_WGSL)] as never)({
    quadUv: uv(), look: attribute('fireLook', 'vec4'), time,
  }) as any;
  const fade = softParticleFade(linearDepth() as never, uniform(SOFT_FADE_M) as never) as any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  const material = new MeshBasicNodeMaterial();
  material.name = 'skull-fire';
  material.colorNode = vec4(shaded.xyz, shaded.w.mul(fade)) as never;
  material.transparent = true; material.blending = THREE.AdditiveBlending;
  material.depthWrite = false; material.depthTest = true;
  material.side = THREE.DoubleSide; material.forceSinglePass = true; material.toneMapped = false; material.fog = false;

  const geometry = new THREE.PlaneGeometry(2, 2);
  const look = new THREE.InstancedBufferAttribute(new Float32Array(MAX_QUADS * 4), 4);
  look.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('fireLook', look);
  const mesh = new THREE.InstancedMesh(geometry, material, MAX_QUADS);
  mesh.name = 'SkullFire'; mesh.frustumCulled = false; mesh.count = 0; mesh.visible = false; mesh.renderOrder = 1;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const m = new THREE.Matrix4(), x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3();

  return {
    object: mesh,
    sync(quads, now) {
      const n = Math.min(MAX_QUADS, quads.length);
      mesh.count = n; mesh.visible = n > 0;
      if (!n) return;
      time.value = now;
      for (let i = 0; i < n; i++) {
        const q = quads[i]!;
        x.set(...q.across); y.set(...q.along); z.crossVectors(x, y).normalize();
        m.makeBasis(x, y, z).setPosition(q.at[0], q.at[1], q.at[2]);
        mesh.setMatrixAt(i, m);
        look.setXYZW(i, FIRE_KIND[q.kind], q.glow, q.seed, q.show);
      }
      mesh.instanceMatrix.needsUpdate = true; look.needsUpdate = true;
    },
    dispose() { geometry.dispose(); mesh.dispose(); material.dispose(); },
  };
}
