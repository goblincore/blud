// src/lab/sdf-zombie/webgpu/impact-mist-view.ts
//
// Draws the impact mist: impact-mist.ts's puff list as lit, soft, camera-facing instanced quads in two meshes (behind and in front of the burst).
//
// The logic is in ../impact-mist.ts (which puffs, where, how big, how opaque) and the look is in
// impact-mist.wgsl.ts (impactMistShade). This file only binds them: per-puff instance attributes, the splash
// layer's light rig (world space), and a soft-particle fade against the scene depth (soft-fade.ts) of its own
// fixed distance, so a puff never ends at the body or the floor in a straight cut.
// Two meshes because the order is part of the look: the back puffs are drawn before the hit's big shapes
// (they frame the burst, they do not veil it) and the front puffs after them.
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { attribute, cameraPosition, linearDepth, positionWorld, uniform, uv, vec3, vec4, wgslFn } from 'three/tsl';
import { buildImpactMist, IMPACT_MIST, IMPACT_MIST_MAX_PUFFS, type ImpactMistEventIn } from '../impact-mist';
import { IMPACT_MIST_SHADE_WGSL } from './impact-mist.wgsl';
import { softParticleFade } from './soft-fade';
import type { ImpactSplashLightRig } from './impact-splash';

/** Draw order among the splash layer's translucent parts: the baked sheets are 2, the droplets' faint mist 3. */
export const IMPACT_MIST_ORDER = { back: 1.5, front: 3.5 };

export interface ImpactMistView {
  /** A Group of the two meshes ('impact-mist-back', 'impact-mist-front'). */
  readonly object: THREE.Object3D;
  /** Puffs drawn by the last sync. */
  readonly puffCount: number;
  sync(events: readonly ImpactMistEventIn[], camera: THREE.Camera): void;
  dispose(): void;
}

export function createImpactMistView(rig: ImpactSplashLightRig): ImpactMistView {
  const N = IMPACT_MIST_MAX_PUFFS;
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const rigNodes = rig as unknown as { lightDir: any; keyColor: any; lightCfg: any };
  const shaded = wgslFn(IMPACT_MIST_SHADE_WGSL)({
    quadUv: uv(), world: positionWorld,
    center: attribute('mistCenter', 'vec4'), look: attribute('mistLook', 'vec2'),
    viewDir: (cameraPosition as any).sub(positionWorld),
    lightDir: vec3(rigNodes.lightDir), keyColor: vec3(rigNodes.keyColor), keyStrength: rigNodes.lightCfg.x,
  }) as any;
  const fade = softParticleFade(linearDepth() as never, uniform(IMPACT_MIST.softFadeM) as never) as any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  const material = new MeshBasicNodeMaterial();
  material.colorNode = vec4(shaded.xyz, shaded.w.mul(fade)) as never;     // alpha in colorNode.w (WebGPU rule)
  material.transparent = true; material.depthWrite = false; material.depthTest = true;
  material.side = THREE.DoubleSide; material.forceSinglePass = true; material.fog = false;

  const make = (name: string, order: number) => {
    const geometry = new THREE.PlaneGeometry(1, 1);
    const center = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4);
    const look = new THREE.InstancedBufferAttribute(new Float32Array(N * 2), 2);
    center.setUsage(THREE.DynamicDrawUsage); look.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('mistCenter', center);
    geometry.setAttribute('mistLook', look);
    const mesh = new THREE.InstancedMesh(geometry, material, N);
    mesh.name = name; mesh.frustumCulled = false; mesh.count = 0; mesh.renderOrder = order;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    return { geometry, center, look, mesh, n: 0 };
  };
  const back = make('impact-mist-back', IMPACT_MIST_ORDER.back);
  const front = make('impact-mist-front', IMPACT_MIST_ORDER.front);
  const group = new THREE.Group();
  group.add(back.mesh); group.add(front.mesh);

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), rollQ = new THREE.Quaternion();
  const pos = new THREE.Vector3(), scl = new THREE.Vector3(), camQ = new THREE.Quaternion();
  const Z = new THREE.Vector3(0, 0, 1);
  let count = 0;

  return {
    object: group,
    get puffCount() { return count; },
    sync(events, camera) {
      back.n = 0; front.n = 0;
      camera.getWorldQuaternion(camQ);
      for (const p of buildImpactMist(events)) {
        const part = p.front ? front : back;
        const i = part.n++;
        q.copy(camQ).multiply(rollQ.setFromAxisAngle(Z, p.roll));
        m.compose(pos.set(p.center[0], p.center[1], p.center[2]), q, scl.set(p.size, p.size, 1));
        part.mesh.setMatrixAt(i, m);
        part.center.setXYZW(i, p.center[0], p.center[1], p.center[2], p.size);
        part.look.setXY(i, p.opacity, p.seed);
      }
      for (const part of [back, front]) {
        part.mesh.count = part.n;
        part.mesh.instanceMatrix.needsUpdate = true;
        part.center.needsUpdate = true; part.look.needsUpdate = true;
      }
      count = back.n + front.n;
    },
    dispose() {
      for (const part of [back, front]) { part.geometry.dispose(); part.mesh.dispose(); }
      material.dispose();
    },
  };
}
