// src/lab/sdf-zombie/webgpu/corpse-mesh-kit.ts
//
// The shaders that turn one enemy type's dead bodies into meshes, built once per type and shared by all its bodies.
//
// Building them is about 50 ms of CPU work and seconds of background compiling on a cold cache, so nothing here is
// made per body: a body brings only its own vertex and index buffers.
import * as THREE from 'three/webgpu';
import { attribute, compute, float, instanceIndex, positionWorld, storage, type texture, uint, uniform, varying, vec2, vec3, wgslFn } from 'three/tsl';
import { BAKE_LAYERS, BAKE_WORDS, CORPSE_INDEX, corpseBakeText, corpseDrawText, UNPACK_BAKE } from './corpse-mesh.wgsl';
import type { CrowdType } from './crowd-type';
import { installPipelineWatch, type WatchableRenderer } from './earlyz/pipeline-watch';
import type { GameContext } from './game-context';
import { SDF_LAYER } from './sdf-layer';
import { createNetsScratch, createSurfaceNetsCompute, hullCapacities } from './surface-nets-compute';
import { fallbackCrowdVolumeTexture } from './zombie-gpu/fallbacks';
import { buildSurfaceEntry, type marchBody } from './zombie-gpu/march-entries';
import { createMarchMaterial } from './zombie-gpu/march-material';

/** A body lying or standing at 14 mm: up to 256 cells on an axis, 4M in all (a sprawled soldier needs 2.7M). */
export const GRID_LIMITS = { maxDim: 256, cells: 4_194_304 };
export const { cellVerts: MAX_VERTS, soupVerts: MAX_CORNERS } = hullCapacities();

type Uniform4 = { value: THREE.Vector4 };

/** What every type shares: the working buffers of the one conversion that runs at a time, and the shader entries. */
export function createCorpseWorkshop() {
  return {
    nets: createNetsScratch(GRID_LIMITS.cells),
    stored: new THREE.StorageBufferAttribute(new Uint32Array(MAX_VERTS * BAKE_WORDS * 4), 4),
    index: new THREE.StorageBufferAttribute(new Uint32Array(MAX_CORNERS), 1),
    bakeEntry: buildSurfaceEntry(corpseBakeText(), 'compute'),
    drawEntry: buildSurfaceEntry(corpseDrawText(), 'fragment'),
    indexEntry: wgslFn(CORPSE_INDEX),
    unpack: wgslFn(UNPACK_BAKE),
  };
}
export type CorpseWorkshop = ReturnType<typeof createCorpseWorkshop>;

export function createCorpseKit(ctx: GameContext, t: CrowdType, shop: CorpseWorkshop) {
  const { scene, camera, renderer } = ctx.boot.handle;
  const volume = fallbackCrowdVolumeTexture();
  // Our own slot configs: the type zeroes its own once it has nothing left to march. The extractor takes the body in
  // z; the bake lists its groups with the slot in them, as a crowd's tiles do, over a z of 0.
  const slotCfg = uniform(new THREE.Vector4(1, 0, 0, 0));
  const crowdCfg = uniform(new THREE.Vector4(1, 0, 0, 0));
  const nets = createSurfaceNetsCompute(
    { data: t.atlas.texture, volume, uniforms: t.uniforms, records: t.records, instCfg: slotCfg }, GRID_LIMITS, shop.nets);

  /** The march's own argument list, over `entry`; hands back the material and the bare call. */
  function marchCall(entry: CorpseWorkshop['bakeEntry'], instCfg: unknown, worldPos: unknown, extra: Record<string, unknown>, stage?: object) {
    let call: unknown;
    const capture = ((args: never) => (call = (entry as unknown as (a: never) => unknown)(args))) as unknown as typeof marchBody;
    const material = createMarchMaterial(
      t.atlas.texture, volume, t.uniforms, capture,
      undefined, undefined, undefined, undefined, undefined, undefined,
      // A stage brings its own nodes for everything a kernel has not got. No rayDir on a drawn mesh: an explicit one
      // switches the builder to the full-screen quad's tile gate.
      { worldPos, startT: float(0), marchCfg: t.uniforms.marchCfg, side: THREE.FrontSide,
        ...(stage ? { stage, rayDir: vec3(0, 0, 1) } : {}) } as never,
      undefined, 'lit', undefined,
      ctx.probes.gather?.probeDynNode, undefined,
      extra,
      t.levelShadowTex as ReturnType<typeof texture>, undefined, undefined,
      { inst: t.records.node, instCfg: instCfg as ReturnType<typeof uniform> },
      ctx.world.light?.list?.node,
    );
    return { material, call };
  }

  // ---- bake: one invocation a vertex
  const bakeCfg = uniform(new THREE.Vector4()), origin = uniform(new THREE.Vector3()), first = uniform(0, 'uint');
  const id = uint(instanceIndex).add(first);
  const verts = storage(shop.nets.cellPosAttr, 'float');
  const at = (base: number) => vec3(verts.element(id.mul(3).add(base)), verts.element(id.mul(3).add(base + 1)), verts.element(id.mul(3).add(base + 2)));
  const still = new THREE.Matrix4();
  const baked = marchCall(shop.bakeEntry, crowdCfg, at(0).add(origin),
    { bakeCfg, id, outward: at(MAX_VERTS * 3), stored: storage(shop.stored, 'uvec4'), verts },
    { screenUV: vec2(0.5, 0.5), camPos: uniform(new THREE.Vector3()), view: uniform(still), proj: uniform(still), near: float(0.1), far: float(100), capture() {} });
  // The call itself is the kernel: wrapped in a Fn, an unused result is dropped from the shader.
  const bakeNode = compute(baked.call as never, MAX_VERTS, [64]);
  const corners = uniform(0);
  const indexNode = compute(shop.indexEntry({
    soup: storage(shop.nets.soupAttr, 'vec4'), index: storage(shop.index, 'uint'), corners, i: instanceIndex,
  } as never), MAX_CORNERS, [64]);

  // ---- draw: one material, each body's slot read off its mesh
  const drawCfg = uniform(new THREE.Vector4(1, 0, 0, 0))
    .onObjectUpdate((({ object }: { object: THREE.Object3D }, self: Uniform4) => { self.value.z = object.userData.slot as number; }) as never);
  const words = Array.from({ length: BAKE_WORDS }, (_, i) => attribute<'uvec4'>(`bake${i}`, 'uvec4'));
  const values = Object.fromEntries(words.flatMap((w, i) => [
    [`bake${i * 2}`, varying(shop.unpack({ a: w.x, b: w.y } as never) as never)],
    [`bake${i * 2 + 1}`, varying(shop.unpack({ a: w.z, b: w.w } as never) as never)],
  ]).slice(0, BAKE_LAYERS));
  const { material } = marchCall(shop.drawEntry, drawCfg, positionWorld, values);
  // The rasterised depth is the depth, so hidden triangles are rejected before they are lit.
  material.depthNode = null;
  material.fog = false;
  (material as unknown as { watchPipeline: boolean }).watchPipeline = true;
  const watch = installPipelineWatch(renderer as unknown as WatchableRenderer);

  // Drawn first under the flesh networks (corpse-mesh.ts shows it), so only the nearest triangle of a pixel runs one.
  const depthOnly = new THREE.MeshBasicNodeMaterial({ colorWrite: false, fog: false });
  const meshOf = (geometry: THREE.BufferGeometry, slot: number) => {
    const mesh = new THREE.Mesh(geometry, material), depth = new THREE.Mesh(geometry, depthOnly);
    mesh.userData.slot = slot;
    depth.renderOrder = -1;
    mesh.add(depth);
    for (const m of [mesh, depth]) m.layers.set(SDF_LAYER);
    return mesh;
  };
  // Never drawn: it holds the compiled pipeline while the type has no mesh of its own.
  const sample = meshOf(emptyBody(3, 3).geometry, 0);

  const broken = (node: object) => {
    const r = renderer as unknown as { _pipelines: { get(o: object): { pipeline?: object } }; backend: { get(o: object): { error?: boolean } } };
    const { pipeline } = r._pipelines.get(node);
    return !pipeline || r.backend.get(pipeline).error === true;
  };

  return {
    nets, bakeCfg, slotCfg, crowdCfg, origin, meshOf, marchCall, broken,
    /** Compile without blocking a frame, a step at a time. */
    async build(breathe: () => Promise<void>) {
      await nets.compile(renderer);
      await breathe();
      await renderer.compileComputeAsync([bakeNode, indexNode]);
      await breathe();
      if (!await ctx.render.sdfLayer.precompileInBackground(sample, scene, camera)) return false;
      // three resolves a compile whose pipeline the browser rejected and then skips its work, which would lose the body.
      return ![...nets.nodes, bakeNode, indexNode].some(broken) && !watch?.failure(material);
    },
    bake(from: number, count: number) {
      first.value = from;
      (bakeNode as unknown as { count: number }).count = count;
      renderer.compute(bakeNode);
    },
    index(count: number) {
      corners.value = count;
      (indexNode as unknown as { count: number }).count = count;
      renderer.compute(indexNode);
    },
    dispose() { material.dispose(); depthOnly.dispose(); baked.material.dispose(); sample.geometry.dispose(); },
  };
}
export type CorpseKit = ReturnType<typeof createCorpseKit>;

/** Buffers of exactly one body's size, to be filled on the GPU. */
export function emptyBody(verts: number, corners: number) {
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(verts * 3), 3);
  const words = new THREE.InterleavedBuffer(new Uint32Array(verts * BAKE_WORDS * 4), BAKE_WORDS * 4);
  const index = new THREE.BufferAttribute(new Uint32Array(corners), 1);
  geometry.setAttribute('position', position);
  for (let i = 0; i < BAKE_WORDS; i++) geometry.setAttribute(`bake${i}`, new THREE.InterleavedBufferAttribute(words, 4, i * 4));
  geometry.setIndex(index);
  return { geometry, position, words, index };
}

/** Copy the finished conversion out of the shared buffers into a body's own. */
export function fillBody(renderer: THREE.WebGPURenderer, shop: CorpseWorkshop, body: ReturnType<typeof emptyBody>) {
  const backend = renderer.backend as unknown as {
    device: GPUDevice; get(o: object): { buffer?: GPUBuffer };
    createAttribute(a: object): void; createIndexAttribute(a: object): void;
  };
  backend.createAttribute(body.position);
  backend.createAttribute(body.geometry.getAttribute('bake0'));
  backend.createIndexAttribute(body.index);
  const encoder = backend.device.createCommandEncoder({ label: 'corpse-mesh copy' });
  for (const [name, from, to, bytes] of [
    ['position', shop.nets.cellPosAttr, body.position, body.position.array.byteLength],
    ['shading', shop.stored, body.words, body.words.array.byteLength],
    ['index', shop.index, body.index, body.index.array.byteLength],
  ] as const) {
    const source = backend.get(from).buffer, target = backend.get(to).buffer;
    if (!source || !target) throw new Error(`the ${name} buffer is not on the GPU (${!source ? 'source' : 'target'})`);
    encoder.copyBufferToBuffer(source, 0, target, 0, bytes);
  }
  backend.device.queue.submit([encoder.finish()]);
}
