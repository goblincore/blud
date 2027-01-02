// src/lab/sdf-zombie/webgpu/wall-debris-view.ts
//
// Draws the wall debris (wall-debris.ts): three instanced meshes. The chunks are ordinary solid things in the main scene.
// Dust and sparks are drawn when the world is complete (late-world-pass.ts), so they show over a skinned enemy. All read their
// launch records and the world clock; only records a hit has just written are uploaded.
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { attribute, cameraPosition, cameraViewMatrix, float, int, linearDepth, mix, positionGeometry, positionView, uniform, varying, vec2, vec3, vec4, wgslFn } from 'three/tsl';
import { CHUNK_STRIDE, DUST_STRIDE, SPARK_STRIDE, WALL_DEBRIS, type WallDebris } from '../wall-debris';
import { DEBRIS_LIGHTS } from './debris-lights';
import type { HitLight } from './hit-light';
import { createLateWorldPass, type LateWorldPass } from './late-world-pass';
import { softParticleFade } from './soft-fade';
import { WD_CHUNK_WGSL, WD_DUST_WGSL, WD_GLOW_WGSL, WD_HASH_WGSL, WD_LIGHT_WGSL, WD_NOISE_WGSL, WD_PUFF_WGSL, WD_SHAPE_WGSL, WD_SPARK_WGSL, WD_STONE_WGSL } from './wall-debris.wgsl';

/** Light (scene units) at which debris takes half of what falls on it. */
const KNEE = 30;
/** The same for dust, which shows white much sooner: many puffs lie over one another. */
const DUST_KNEE = 16;
/** Dust melts into what is this close (m) behind it. */
const SOFT_M = 0.14;

export interface WallDebrisView {
  readonly chunks: THREE.Mesh; readonly dust: THREE.Mesh; readonly sparks: THREE.Mesh;
  /** Dust, then sparks. */
  readonly latePass: LateWorldPass;
  /** Once a frame. */
  sync(debris: WallDebris, now: number, fog: THREE.Fog | null): void;
  dispose(): void;
}

/** A broken stone one unit across: an icosahedron with its corners knocked about, flat faces. `face` numbers them. `plate` is the slab. */
function stone(): THREE.InstancedBufferGeometry {
  const round = new THREE.IcosahedronGeometry(0.5, 0), p = round.getAttribute('position');
  const moved = new Map<string, number>(), at: number[] = [], face: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map(v => v.toFixed(3)).join();
    if (!moved.has(key)) moved.set(key, 0.7 + 0.42 * ((moved.size * 0.61803 + 0.21) % 1));
    const k = moved.get(key)!; at.push(p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); face.push(Math.floor(i / 3));
  }
  round.dispose();
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); g.setAttribute('face', new THREE.Float32BufferAttribute(face, 1));
  g.computeVertexNormals();
  // The same twenty triangles as a broken plate, half a unit each way: an uneven six-sided slab, faces 0-3 its top, the underside drawn in.
  const rim = Array.from({ length: 6 }, (_, i) => { const a = (i + 0.35 * Math.sin(i * 2.7)) / 6 * Math.PI * 2, r = 0.5 * (0.72 + 0.28 * ((i * 0.61803 + 0.4) % 1)); return [Math.cos(a) * r, Math.sin(a) * r] as const; });
  const top = (i: number) => [rim[i % 6]![0], 0.5, rim[i % 6]![1]], low = (i: number) => { const k = 0.78 + 0.2 * ((i % 6 * 0.381 + 0.1) % 1); return [rim[i % 6]![0] * k, -0.5, rim[i % 6]![1] * k]; };
  const plate: number[] = [];
  for (let i = 1; i < 5; i++) plate.push(...top(0), ...top(i + 1), ...top(i));
  for (let i = 1; i < 5; i++) plate.push(...low(0), ...low(i), ...low(i + 1));
  for (let i = 0; i < 6; i++) plate.push(...top(i), ...top(i + 1), ...low(i), ...low(i), ...top(i + 1), ...low(i + 1));
  const slab = new THREE.BufferGeometry(); slab.setAttribute('position', new THREE.Float32BufferAttribute(plate, 3)); slab.computeVertexNormals();
  g.setAttribute('plate', slab.getAttribute('position')); g.setAttribute('plateN', slab.getAttribute('normal'));
  return g;
}

export function createWallDebrisView(debris: WallDebris, light: HitLight): WallDebrisView {
  const now = uniform(0), life = uniform(1), opacity = uniform(0), range = uniform(new THREE.Vector2(1e6, 1e6 + 1)), haze = uniform(new THREE.Color(0, 0, 0));
  const { sky, ground } = light;
  const hash = wgslFn(WD_HASH_WGSL), noise = wgslFn(WD_NOISE_WGSL, [hash] as never), lightFn = wgslFn(WD_LIGHT_WGSL);
  const chunkFn = wgslFn(WD_CHUNK_WGSL), stoneFn = wgslFn(WD_STONE_WGSL, [hash, noise] as never), puffFn = wgslFn(WD_PUFF_WGSL), dustFn = wgslFn(WD_DUST_WGSL, [noise] as never);
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const lit = (p: any, n: any, wrap: number, knee = KNEE) => {
    let sum: any = mix(vec3(ground), vec3(sky), n.y.mul(0.5).add(0.5));
    for (let i = 0; i < DEBRIS_LIGHTS; i++) sum = sum.add(lightFn({ p, n, wrap: float(wrap), a: light.lane(i, 0), b: light.lane(i, 1), c: light.lane(i, 2) } as never));
    // Eased off where it is very strong: a stone by the eye is a hand's width from the torch, and would burn out flat white.
    return sum.div(sum.x.max(sum.y).max(sum.z).div(knee).add(1));
  };
  const fog = vec4(haze as any, positionView.z.negate().sub((range as any).x).div((range as any).y.sub((range as any).x))) as any;

  const buffers: { buffer: THREE.InstancedInterleavedBuffer; stride: number; dirty: [number, number][] }[] = [];
  const records = (g: THREE.InstancedBufferGeometry, data: Float32Array, stride: number, dirty: [number, number][], name: string): any[] => {
    // NOT DynamicDrawUsage: three would upload all of it every frame.
    const buffer = new THREE.InstancedInterleavedBuffer(data, stride, 1);
    buffers.push({ buffer, stride, dirty });
    return Array.from({ length: stride / 4 }, (_, i) => { g.setAttribute(`${name}${i}`, new THREE.InterleavedBufferAttribute(buffer, 4, i * 4)); return attribute(`${name}${i}`, 'vec4'); });
  };
  const bare = (mesh: THREE.Mesh, name: string) => {
    mesh.name = name; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.raycast = () => {};
    mesh.castShadow = mesh.receiveShadow = false; mesh.userData.shadow = false;
    return mesh;
  };

  const chunkGeometry = stone(), c = records(chunkGeometry, debris.chunks, CHUNK_STRIDE, debris.dirtyChunks, 'chunk');
  const shapeFn = wgslFn(WD_SHAPE_WGSL), shape = (part: number) => shapeFn({ stone: positionGeometry, stoneN: attribute('normal', 'vec3'), plate: attribute('plate', 'vec3'), plateN: attribute('plateN', 'vec3'),
    seed: c[4].w, style: c[5].w, part: int(part) } as never) as any;
  const chunkPart = (part: number) => chunkFn({ p: shape(0), n: shape(1), a: c[0], b: c[1], c: c[2], d: c[3], e: c[4], now, part: int(part) } as never) as any;
  const chunkPos = chunkPart(0), chunkNormal = chunkPart(1).toVar();
  const chunkMaterial = new MeshBasicNodeMaterial();
  chunkMaterial.name = 'wall-debris-chunks'; chunkMaterial.fog = false; chunkMaterial.toneMapped = false;
  chunkMaterial.positionNode = chunkPos;
  chunkMaterial.colorNode = stoneFn({ local: varying(shape(0)), face: varying(attribute('face', 'float')), seed: varying(c[4].w),
    light: varying(lit(chunkPos, chunkNormal, 0)), tint: varying(c[5]), fog } as never) as never;
  const chunks = bare(new THREE.Mesh(chunkGeometry, chunkMaterial), 'wall-debris-chunks');

  const dustGeometry = new THREE.InstancedBufferGeometry();
  dustGeometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  dustGeometry.setIndex([0, 1, 2, 0, 2, 3]);
  const d = records(dustGeometry, debris.dust, DUST_STRIDE, debris.dirtyDust, 'dust');
  const puff = (puffFn({ a: d[0], b: d[1], now, life } as never) as any).toVar(), view = cameraViewMatrix as any;
  const axis = (k: number) => vec3(view.element(0).element(k), view.element(1).element(k), view.element(2).element(k)) as any;
  const corner = positionGeometry as any, across = axis(0).mul(corner.x).add(axis(1).mul(corner.y)).toVar();
  const dustPos = puff.xyz.add(across.mul(puff.w));
  const toEye = (cameraPosition as any).sub(puff.xyz);
  const dustLight = lit(puff.xyz, across.mul(0.8).add(toEye.normalize().mul(0.6)).normalize(), 1, DUST_KNEE);
  const shaded = (dustFn({ at: varying(vec2(corner.x, corner.y)), seed: varying(d[2].x), share: varying(d[2].y), u: varying((now as any).sub(d[0].w).div(life)),
    light: varying(dustLight), dust: varying(d[3].xyz), opacity, eyeM: varying(toEye.length()), fog } as never) as any).toVar();
  const dustMaterial = new MeshBasicNodeMaterial();
  dustMaterial.name = 'wall-debris-dust'; dustMaterial.fog = false; dustMaterial.toneMapped = false;
  dustMaterial.transparent = true; dustMaterial.depthWrite = false; dustMaterial.side = THREE.DoubleSide; dustMaterial.forceSinglePass = true;
  dustMaterial.positionNode = dustPos;
  dustMaterial.colorNode = vec4(shaded.xyz, shaded.w.mul(softParticleFade(linearDepth() as never, float(SOFT_M) as never) as any)) as never;

  const sparkGeometry = new THREE.InstancedBufferGeometry();
  sparkGeometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  sparkGeometry.setIndex([0, 1, 2, 0, 2, 3]);
  const s = records(sparkGeometry, debris.sparks, SPARK_STRIDE, debris.dirtySparks, 'spark'), sparkFn = wgslFn(WD_SPARK_WGSL);
  const sparkPart = (part: number) => sparkFn({ corner: corner.xy, a: s[0], b: s[1], now, eye: cameraPosition, part: int(part) } as never) as any;
  const heat = varying(sparkPart(1)) as any, sparkMaterial = new MeshBasicNodeMaterial();
  sparkMaterial.name = 'wall-debris-sparks'; sparkMaterial.fog = false; sparkMaterial.toneMapped = false;
  sparkMaterial.transparent = true; sparkMaterial.depthWrite = false; sparkMaterial.side = THREE.DoubleSide; sparkMaterial.forceSinglePass = true;
  // Light is added; the frame's alpha is left alone.
  sparkMaterial.blending = THREE.CustomBlending; sparkMaterial.blendSrc = THREE.OneFactor; sparkMaterial.blendDst = THREE.OneFactor;
  sparkMaterial.blendSrcAlpha = THREE.ZeroFactor; sparkMaterial.blendDstAlpha = THREE.OneFactor;
  sparkMaterial.positionNode = sparkPart(0).xyz;
  sparkMaterial.colorNode = vec4(wgslFn(WD_GLOW_WGSL)({ corner: varying(corner.xy), heat: heat.x, away: heat.y } as never) as any, 1) as never;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  const dust = bare(new THREE.Mesh(dustGeometry, dustMaterial), 'wall-debris-dust');
  const sparks = bare(new THREE.Mesh(sparkGeometry, sparkMaterial), 'wall-debris-sparks');
  sparks.visible = false; sparks.renderOrder = 1; sparkGeometry.instanceCount = 1;
  dust.visible = false; dustGeometry.instanceCount = 1; chunkGeometry.instanceCount = 1;
  const latePass = createLateWorldPass([dust, sparks], 'wall-debris-late');

  return {
    chunks, dust, sparks, latePass,
    sync(debris_, time, sceneFog) {
      for (const { buffer, stride, dirty } of buffers) {
        if (!dirty.length) continue;
        for (const [first, count] of dirty) buffer.addUpdateRange(first * stride, count * stride);
        dirty.length = 0; buffer.needsUpdate = true;
      }
      // Never none: an empty record draws nothing, and the boot's warm-up frame compiles the program.
      chunks.visible = true; chunkGeometry.instanceCount = Math.max(1, debris_.chunkCount());
      const puffs = debris_.dustCount(time);
      dust.visible = puffs > 0; dustGeometry.instanceCount = Math.max(1, puffs);
      const flying = debris_.sparkCount(time);
      sparks.visible = flying > 0; sparkGeometry.instanceCount = Math.max(1, flying);
      now.value = time; life.value = WALL_DEBRIS.dustLifeSec; opacity.value = WALL_DEBRIS.dustOpacity;
      if (sceneFog) { range.value.set(sceneFog.near, sceneFog.far); haze.value.copy(sceneFog.color); } else range.value.set(1e6, 1e6 + 1);
    },
    dispose() { for (const m of [chunks, dust, sparks]) { m.removeFromParent(); m.geometry.dispose(); } chunkMaterial.dispose(); dustMaterial.dispose(); sparkMaterial.dispose(); },
  };
}
