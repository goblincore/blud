// src/lab/sdf-zombie/webgpu/game-fire-sky.ts
//
// The burning sky's dome (fire-sky.wgsl.ts): the outdoor dome's recipe (game-outdoor.ts) without its moon, for a sector
// level whose open sectors look out on fire. The shader centres it on the eye, so nothing steps it; it runs on the glow clock, so a frozen capture freezes it too.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { cameraPosition, normalize, positionLocal, vec3, vec4, wgslFn } from 'three/tsl';
import { FIRE_SKY, FIRE_SKY_HASH, FIRE_SKY_NOISE } from './fire-sky.wgsl';
import type { GameContext } from './game-context';

/** Inside the game camera's 200 m far plane (lab-renderer.ts); a bigger dome is clipped away whole. */
const RADIUS_M = 150;

export function createFireSky(ctx: GameContext): THREE.Mesh {
  const inc = (fn: ReturnType<typeof wgslFn>) => fn as unknown as NonNullable<Parameters<typeof wgslFn>[1]>[number];
  const sky = wgslFn(FIRE_SKY, [inc(wgslFn(FIRE_SKY_NOISE, [inc(wgslFn(FIRE_SKY_HASH))]))]);
  const mat = new MeshBasicNodeMaterial();
  mat.colorNode = vec4(sky({ dir: normalize(positionLocal.sub(cameraPosition)), t: ctx.world.sectorFx!.glowTime }) as unknown as ReturnType<typeof vec3>, 1);
  mat.positionNode = positionLocal.add(cameraPosition);
  mat.side = THREE.BackSide;
  mat.depthWrite = false;
  mat.fog = false;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(RADIUS_M, 32, 16), mat);
  dome.name = 'fire-sky';
  dome.renderOrder = -1000;
  dome.frustumCulled = false;
  return dome;
}
