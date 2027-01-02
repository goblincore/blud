// src/lab/sdf-zombie/webgpu/bullet-trails-view.ts
//
// Draws the bullet trails (bullet-trails.ts): one instanced tube whose shape comes from a small table, and whose
// surface shows a copy of the frame, bent. It is drawn when the world is complete (late-world-pass.ts). Nothing is drawn
// or copied while no trail lives.
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { createLateWorldPass, type LateWorldPass } from './late-world-pass';
import { attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, instanceIndex, int, linearDepth, positionView, screenUV, texture,
  uniform, varying, viewportDepthTexture, viewportSharedTexture, wgslFn } from 'three/tsl';
import { BULLET_TRAILS, TRAIL_CAP, TRAIL_TEXELS, type BulletTrails } from '../bullet-trails';
import { BT_BEND_WGSL, BT_HASH_WGSL, BT_HAZE_WGSL, BT_KEEP_WGSL, BT_NOISE_WGSL, BT_SHADE_WGSL, BT_UV_WGSL, BT_VERTEX_WGSL } from './bullet-trails.wgsl';

const SIDES = 16, RINGS = 24;

export interface BulletTrailsView {
  mesh: THREE.Mesh;
  /** Once a step: the trails as they stand at world time `now`. `intensity` 0..1 scales them all. */
  sync(trails: BulletTrails, now: number, intensity: number): void;
  hide(): void;
  readonly pass: LateWorldPass;
  dispose(): void;
}

/** (turn, along) for every vertex; the shader makes the rest. */
function tube(): THREE.InstancedBufferGeometry {
  const at: number[] = [], index: number[] = [];
  for (let r = 0; r <= RINGS; r++) for (let s = 0; s <= SIDES; s++) at.push(s / SIDES, r / RINGS);
  for (let r = 0; r < RINGS; r++) for (let s = 0; s < SIDES; s++) {
    const a = r * (SIDES + 1) + s, b = a + SIDES + 1;
    index.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('trailAt', new THREE.Float32BufferAttribute(at, 2));
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(at.length / 2 * 3), 3));
  g.setIndex(index);
  g.instanceCount = 1;
  return g;
}

export function createBulletTrailsView(): BulletTrailsView {
  const data = new Float32Array(TRAIL_CAP * TRAIL_TEXELS * 4);
  const table = new THREE.DataTexture(data, TRAIL_TEXELS, TRAIL_CAP, THREE.RGBAFormat, THREE.FloatType);
  table.needsUpdate = true;
  const radii = uniform(new THREE.Vector2()), look = uniform(new THREE.Vector4()), sheen = uniform(0), haze = uniform(0);
  const hash = wgslFn(BT_HASH_WGSL), noise = wgslFn(BT_NOISE_WGSL, [hash] as never);
  const vertex = wgslFn(BT_VERTEX_WGSL), bendFn = wgslFn(BT_BEND_WGSL, [noise] as never), uvFn = wgslFn(BT_UV_WGSL), keepFn = wgslFn(BT_KEEP_WGSL), shadeFn = wgslFn(BT_SHADE_WGSL), hazeFn = wgslFn(BT_HAZE_WGSL, [noise] as never);
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const at = attribute('trailAt', 'vec2') as any, row = int(instanceIndex as any);
  const part = (n: number) => vertex({ table: texture(table), row, turn: at.x, along: at.y, cfg: radii, part: int(n) } as never) as any;
  const place = part(0), side = varying(part(1)) as any, flight = varying(part(2)) as any, age = varying(place.w) as any, world = varying(place.xyz) as any;
  const seed = varying((row as any).toFloat().mul(0.61803).fract()) as any;
  const bend = (bendFn({ world, nIn: side.xyz, tIn: flight.xyz, eye: cameraPosition, view: cameraViewMatrix, age, dist: side.w,
    strength: flight.w, seed, cfg: look, sheen } as never) as any).toVar();
  const shifted = (uvFn({ uv: screenUV, bend, viewZ: positionView.z, proj: cameraProjectionMatrix } as never) as any).toVar();
  const there = linearDepth(viewportDepthTexture(shifted) as never);
  const from = keepFn({ uv: screenUV, shifted, there, here: linearDepth() } as never) as any;
  const material = new MeshBasicNodeMaterial();
  material.name = 'bullet-trails';
  material.positionNode = place.xyz;
  const vapour = hazeFn({ world, nIn: side.xyz, tIn: flight.xyz, eye: cameraPosition, age, dist: side.w, strength: flight.w, seed, haze } as never);
  material.colorNode = shadeFn({ behind: (viewportSharedTexture(from) as any).rgb, bend, haze: vapour } as never) as never;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  material.transparent = true; material.depthWrite = false; material.depthTest = true;
  material.fog = false; material.toneMapped = false;
  // The far wall of the tube only: one layer from outside, and still there when the eye looks along the inside.
  material.side = THREE.BackSide;
  const geometry = tube(), mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'bullet-trails'; mesh.visible = false;
  mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.raycast = () => {};
  const pass = createLateWorldPass([mesh], 'bullet-trails');
  return {
    mesh, pass,
    sync(trails, now, intensity) {
      const rows = intensity > 0 ? trails.pack(data, now) : 0;
      mesh.visible = rows > 0;
      if (!rows) return;
      geometry.instanceCount = rows; table.needsUpdate = true;
      radii.value.set(BULLET_TRAILS.headRadiusM, BULLET_TRAILS.tailRadiusM);
      look.value.set(BULLET_TRAILS.bendM, BULLET_TRAILS.rippleM, BULLET_TRAILS.shade, intensity);
      sheen.value = BULLET_TRAILS.sheen; haze.value = BULLET_TRAILS.haze * intensity;
    },
    hide() { mesh.visible = false; },
    dispose() { mesh.removeFromParent(); geometry.dispose(); material.dispose(); table.dispose(); },
  };
}
