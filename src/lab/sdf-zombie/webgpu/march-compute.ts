// src/lab/sdf-zombie/webgpu/march-compute.ts
//
// THE COMPUTE MARCH (?marchcompute; march/compute-flag.ts; docs/dev-notes/2026-11-10-compute-march-spike/NOTES.md).
//
// A quad-dispatch crowd type draws one screen quad whose fragment marches the pixel's ray. Under the flag the SAME
// march call runs in a compute kernel instead, 8 x 8 invocations a workgroup over the quad's pixel rect, and writes
// what the fragment would have output into a storage texture. The type's quad is then drawn with a material that
// only copies that texture: colour to the march target, and the hit depth to the depth buffer through the depth
// test, so several types and everything else in the pass (per-body views, chunks, the early-z seed) compose exactly
// as before. Nothing downstream of the march target changes.
//
// What the storage texture's alpha carries (the fragment's alpha is the clip depth, 1.0 = "nothing here"):
//   [0, 1)  a hit: its clip depth, which is also its hardware depth
//   2.0     nothing: the fragment would have discarded (an empty tile, a ray that enters no hull, a miss)
//   3.0     a miss that writes (the near-miss edge channel): rgb is its payload, hardware depth just short of far
//
// The kernel covers every pixel the copy pass reads. In two-phase mode both skip the same parity.
import * as THREE from 'three/webgpu';
import { splitsHead } from '../head-split';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Fn, If, Discard, uniform, vec2, vec4, ivec2, float, select, normalize, mul, add, workgroupId, localId,
  textureStore, textureLoad, texture, screenCoordinate, computeKernel, wgslFn,
} from 'three/tsl';
import { ADAPTIVE_CHECKER, CHECKER_REFRESH_WGSL } from './adaptive-checker.wgsl';
import { DETAIL_GATE, DETAIL_PIXEL, detailMap, SELECTIVE } from './selective-march';
import { LIVE_SAMPLING, TWO_PHASE_PIXEL, TWO_PHASE_SKIP } from './two-phase.wgsl';
import { withPassLabel } from './gpu-pass-timing';
import { MARCH_COMPUTE_BLOCK } from './march/compute-flag';
import { SAMPLING_PROBE } from './march/sampling-probe.wgsl';

/** The nodes a compute stage supplies in place of the fragment stage's own, and where the march comes back. */
export interface MarchStage {
  screenUV: unknown;
  camPos: unknown;
  view: unknown;
  proj: unknown;
  near: unknown;
  far: unknown;
  capture(nodes: MarchComputeNodes): void;
}

/** What createMarchMaterial hands back to a compute stage. */
export interface MarchComputeNodes {
  /** The march call: xyz the colour (or the miss payload), w the hit distance (negative = a miss that writes). */
  marched: unknown;
  split?: {
    original?: { marched: unknown; enabled(): boolean };
    mesh?: {
      marched: unknown;
      enabled(): boolean;
      shade?(ray: unknown, info: unknown): unknown;
    };
    info(dep: unknown): unknown;
    shade(ray: unknown, info: unknown): unknown;
  };
  /** True where the fragment's own gate discards before marching (quad dispatch, tile lists on, an empty tile). */
  emptyTile: unknown;
  /** 1.0 after a march that discarded. Takes the march result so the read is ordered after it. */
  discarded(dep: unknown): unknown;
}

export interface CheckerRefresh {
  primary: THREE.Texture;
  dx: number;
  dy: number;
}

/** One crowd type's compute twin. */
export interface CrowdMarchCompute {
  /** The material that copies the compute result. Shares the quad's clip node, so it covers the same pixels. */
  readonly blit: MeshBasicNodeMaterial;
  /** Prepare the general path before a visible head split disqualifies the mesh path. */
  warmGeneral?(renderer: THREE.WebGPURenderer): Promise<void>;
  /** March this frame's rect into the storage texture. False when there is nothing to do (no rect on screen). */
  run(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, width: number, height: number, refresh?: CheckerRefresh, phase?: number): boolean;
  /** The type's name and its raw output texture, for readMarchOutputs. */
  readonly name: string;
  output(): { texture: THREE.Texture; width: number; height: number };
  /** Frames dispatched, and the last one's workgroup counts: for the diagnostics seam. */
  readonly stats: { frames: number; groups: [number, number]; rect: [number, number, number, number] };
  dispose(): void;
}

type N = ReturnType<typeof float>;

/**
 * Build a crowd type's compute twin. `buildCompute` is the type's own createCrowdMaterial handle: it makes the
 * march call on this stage's nodes. `quadRect` is the NDC rect the quad rasterises; `quadClip` its vertex node.
 */
export function createCrowdMarchCompute(
  buildCompute: (stage: MarchStage, ray: { worldPos: unknown; rayDir: unknown }) => void,
  quadRect: { value: THREE.Vector4 },
  quadClip: unknown,
  name: string,
  meshEligible?: () => boolean,
): CrowdMarchCompute {
  const B = MARCH_COMPUTE_BLOCK;
  // The pixel: the block's origin, the workgroup and the invocation. Its centre is the fragment's fragCoord.
  const uSize = uniform(new THREE.Vector2(1, 1));
  const uOrigin = uniform(new THREE.Vector2(0, 0));
  const uRect = uniform(new THREE.Vector4(0, 0, 0, 0)); // pixels: x0, y0, x1, y1 (upper bounds exclusive)
  const uCamPos = uniform(new THREE.Vector3());
  const uView = uniform(new THREE.Matrix4());
  const uProj = uniform(new THREE.Matrix4());
  const uProjInv = uniform(new THREE.Matrix4());
  const uWorld = uniform(new THREE.Matrix4());
  const uNear = uniform(0.1);
  const uFar = uniform(100);

  const halfPhase = LIVE_SAMPLING ? uniform(-1) : null;
  const cell = vec2(workgroupId.xy.mul(B).add(localId.xy) as never);
  const pix = (halfPhase ? wgslFn(SELECTIVE ? DETAIL_PIXEL : TWO_PHASE_PIXEL)({ origin: uOrigin, cell, phase: halfPhase })
    : add(uOrigin, cell)) as unknown as { x: N; y: N; add: (v: unknown) => N; div: (v: unknown) => { x: N; y: N } };
  const stUV = pix.add(vec2(0.5, 0.5)).div(uSize as never) as unknown as { x: N; y: N };
  // The ray, as crowdRayNodes builds it from screenUV (zombie-gpu.ts): the far-plane point of the pixel.
  const ndc = vec4(
    stUV.x.mul(2).sub(1) as never,
    float(1).sub(stUV.y as never).mul(2).sub(1) as never,
    float(1.0), float(1.0),
  );
  const viewFar4 = uProjInv.mul(ndc as never) as unknown as { xyz: N; w: N };
  const viewFar = viewFar4.xyz.div(viewFar4.w as never);
  const farWorld = (uWorld.mul(vec4(viewFar as never, float(1.0)) as never) as unknown as { xyz: { sub: (v: unknown) => unknown } }).xyz;
  const rayDir = normalize(farWorld.sub(uCamPos) as never);

  let nodes: MarchComputeNodes | null = null;
  buildCompute(
    { screenUV: stUV, camPos: uCamPos, view: uView, proj: uProj, near: uNear, far: uFar, capture: (n) => { nodes = n; } },
    { worldPos: farWorld, rayDir },
  );
  if (!nodes) throw new Error('march compute: the material builder did not hand the march back (quad dispatch with tile lists only)');
  const got = nodes as MarchComputeNodes;

  let tex = new THREE.StorageTexture(4, 4);
  let texW = 4, texH = 4;
  const configure = (t: THREE.StorageTexture) => {
    t.type = THREE.FloatType;
    t.format = THREE.RGBAFormat;
    t.minFilter = THREE.NearestFilter;
    t.magFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
  };
  configure(tex);
  let probe = SAMPLING_PROBE ? new THREE.StorageTexture(4, 4) : null;
  if (probe) configure(probe);
  const probeRead = probe && wgslFn('fn readSampling(dep: vec4<f32>) -> vec4<f32> { return gSamplingProbe; }');
  let probeStore: { value: THREE.Texture } | null = null;
  // One node writes it, one reads it; both are rebound when the march target changes size.
  const pixI = ivec2(pix as never);
  const inRect = (pix.x as unknown as { greaterThanEqual: (v: unknown) => { and: (v: unknown) => unknown } })
    .greaterThanEqual(uRect.x)
    .and((pix.y as unknown as { greaterThanEqual: (v: unknown) => unknown }).greaterThanEqual(uRect.y))as unknown as { and: (v: unknown) => { and: (v: unknown) => unknown } };
  const inside = inRect
    .and((pix.x as unknown as { lessThan: (v: unknown) => unknown }).lessThan(uRect.z))
    .and((pix.y as unknown as { lessThan: (v: unknown) => unknown }).lessThan(uRect.w));

  const stores = new Set<{ value: THREE.Texture }>();
  const gate = ADAPTIVE_CHECKER === 2 ? wgslFn(CHECKER_REFRESH_WGSL) : null;
  const offset = gate ? uniform(new THREE.Vector2()) : null;
  const dummy = gate ? new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType) : null;
  if (dummy) dummy.needsUpdate = true;
  const primary = dummy ? texture(dummy) : null;
  const detailGate = detailMap ? wgslFn(DETAIL_GATE)({
    tiles: texture(detailMap), p: pixI, phase: halfPhase,
  } as never) as unknown as N : null;
  // Separate f32 planes keep slot/piece, the exact accepted field and
  // diagnostic counters lossless. Both kernels use the same mapped pixels.
  const plane = () => {
    let image = new THREE.StorageTexture(4, 4);
    configure(image);
    const read = textureLoad(image, pixI as never);
    const writers = new Set<{ value: THREE.Texture }>();
    return {
      read,
      write(value: unknown) {
        const store = textureStore(image, pixI as never, value as never);
        writers.add(store as unknown as { value: THREE.Texture });
        store.toWriteOnly();
      },
      resize(width: number, height: number) {
        const old = image;
        image = new THREE.StorageTexture(width, height);
        configure(image);
        for (const writer of writers) writer.value = image;
        (read as unknown as { value: THREE.Texture }).value = image;
        old.dispose();
      },
      dispose() { image.dispose(); },
    };
  };
  const split = got.split;
  const planes = split ? { ray: plane(), info: plane() } : null;
  const selectedPixel = () => {
    const nonempty = (got.emptyTile as { not: () => { and: (rhs: unknown) => unknown } }).not();
    const active = gate ? nonempty.and((gate({ primary, cell: pixI, offset } as never) as unknown as N).greaterThan(0.5)) : nonempty;
    return detailGate ? nonempty.and(detailGate.greaterThan(0.5)) : active;
  };
  const geometryKernel = (marched: unknown) => planes && split ? computeKernel(Fn(() => {
    If(inside as never, () => {
      const ray = vec4(0).toVar();
      // Clear even skipped checker pixels. A previous hit must never survive.
      const info = vec4(0, 0, 0, -1).toVar();
      If(selectedPixel() as never, () => {
        const m = (marched as { toVar(): unknown }).toVar();
        ray.assign(m as never);
        info.assign(split.info(m) as never);
      });
      planes.ray.write(ray);
      planes.info.write(info);
    });
  })() as never, [B, B, 1]) : null;
  let geometry = geometryKernel(got.marched);
  const meshGeometry = split?.mesh && geometryKernel(split.mesh.marched);
  // The original entry selects its own pixels and never samples a split
  // texture. All variants write the same output and share its resize handling.
  const surfaceKernel = (shade: NonNullable<MarchComputeNodes['split']>['shade'] | undefined, marched = got.marched) => computeKernel(Fn(() => {
    If(inside as never, () => {
      const out = vec4(0, 0, 0, 2).toVar();
      const evidence = probe ? vec4(0).toVar() : null;
      const selected = planes && shade ? planes.info.read.w.greaterThanEqual(0) : selectedPixel();
      If(selected as never, () => {
        const result = planes && shade ? shade(planes.ray.read, planes.info.read) : marched;
        const m = (result as { toVar: () => { xyz: N; w: N } }).toVar();
        if (evidence && probeRead) evidence.assign(probeRead(m as never) as never);
        If((got.discarded(m) as { lessThan: (v: number) => unknown }).lessThan(0.5) as never, () => {
          // The fragment's depth node: the hit's clip z over w.
          const hit = add(uCamPos, mul(rayDir, m.w as never));
          const clip = mul(uProj, mul(uView, vec4(hit as never, 1.0))) as unknown as { z: N; w: N };
          const depth = clip.z.div(clip.w as never);
          out.assign(vec4(m.xyz as never, select(m.w.lessThan(0) as never, float(3.0), depth as never) as never));
        });
      });
      const store = textureStore(tex, pixI as never, out as never);
      stores.add(store as unknown as { value: THREE.Texture });
      store.toWriteOnly();
      if (probe && evidence) {
        const extra = textureStore(probe, pixI as never, evidence);
        probeStore = extra as unknown as { value: THREE.Texture };
        extra.toWriteOnly();
      }
    });
  })() as never, [B, B, 1]);
  let node = surfaceKernel(split?.shade);
  const original = split?.original && surfaceKernel(undefined, split.original.marched);
  const meshSurface = split?.mesh?.shade && surfaceKernel(split.mesh.shade);

  // A first close head split can spend seconds compiling these two kernels. Compile
  // separate wrappers around the same graph. Three caches an asynchronous pipeline
  // before it is usable, so live frames must never dispatch a pending wrapper.
  let usedGeneral = false, disposed = false;
  async function warmGeneral(renderer: THREE.WebGPURenderer): Promise<void> {
    if (!geometry || usedGeneral || disposed) return;
    const geo = computeKernel(geometry.computeNode, geometry.workgroupSize);
    const shade = computeKernel(node.computeNode, node.workgroupSize);
    let installed = false;
    try {
      await renderer.compileComputeAsync([geo, shade]);
      if (usedGeneral || disposed) return;
      // Three can resolve compileComputeAsync after reporting a driver error.
      // Keep the on-demand pair intact and let the loader report a failed warm.
      const gpu = renderer as unknown as {
        _pipelines?: { get(n: unknown): { pipeline?: object } };
        backend: { get(p: object): { error?: boolean } };
      };
      for (const kernel of [geo, shade]) {
        const pipeline = gpu._pipelines?.get(kernel).pipeline;
        if (pipeline && gpu.backend.get(pipeline).error) throw new Error('Failed to warm general march for ' + name);
      }
      geometry.dispose();
      node.dispose();
      geometry = geo;
      node = shade;
      installed = true;
    } finally {
      if (!installed) { geo.dispose(); shade.dispose(); }
    }
  }

  // THE COPY. One texel load a pixel: nothing discards, a hit writes colour and depth, a writing miss its payload.
  const loadNode = textureLoad(tex, ivec2(screenCoordinate.xy as never) as never);
  const texel = Fn(() => {
    // The storage texture retains last frame's unvisited squares. Never copy them.
    if (halfPhase) {
      const skip = wgslFn(TWO_PHASE_SKIP)({ p: screenCoordinate.xy, phase: halfPhase });
      If(skip as never, () => { Discard(); });
    }
    const t = loadNode.toVar();
    If(t.a.greaterThan(1.5).and(t.a.lessThan(2.5)) as never, () => { Discard(); });
    return t;
  })() as unknown as { xyz: N; x: N; a: N };
  const missEdge = texel.a.greaterThan(2.5);
  const blit = new MeshBasicNodeMaterial();
  blit.side = THREE.DoubleSide;
  blit.fog = false;
  blit.vertexNode = quadClip as never;
  blit.colorNode = vec4(texel.xyz as never, 1.0);
  blit.depthNode = select(missEdge as never, float(1 - 1e-5).add(mul(texel.x as never, 5e-7) as never), texel.a as never) as never;
  blit.depthWrite = true;
  blit.outputNode = vec4(texel.xyz as never, select(missEdge as never, float(1), texel.a as never) as never);

  const stats: CrowdMarchCompute['stats'] = { frames: 0, groups: [0, 0], rect: [0, 0, 0, 0] };
  const lo = (v: number) => Math.max(0, Math.ceil(v - 0.5));
  return {
    blit,
    stats,
    name,
    output: () => ({ texture: tex, width: texW, height: texH }),
    warmGeneral: meshGeometry && meshSurface && splitsHead(name.split('@')[0]!) ? warmGeneral : undefined,
    run(renderer, camera, width, height, refresh, phase = -1) {
      if (halfPhase) halfPhase.value = phase;
      if (primary && offset && dummy) {
        primary.value = refresh?.primary ?? dummy;
        offset.value.set(refresh?.dx ?? 0, refresh?.dy ?? 0);
      }
      if (texW !== width || texH !== height) {
        const old = tex;
        tex = new THREE.StorageTexture(width, height);
        texW = width; texH = height;
        configure(tex);
        if (planes) for (const p of Object.values(planes)) p?.resize(width, height);
        if (probe) {
          probe.dispose();
          probe = new THREE.StorageTexture(width, height);
          configure(probe);
          if (probeStore) probeStore.value = probe;
        }
        for (const store of stores) store.value = tex;
        (loadNode as unknown as { value: THREE.Texture }).value = tex;
        old.dispose();
      }
      // The pixels the quad's rasteriser covers: those whose centre lies inside the NDC rect.
      const r = quadRect.value;
      const x0 = lo((r.x * 0.5 + 0.5) * width), x1 = Math.min(width, lo((r.z * 0.5 + 0.5) * width));
      const y0 = lo((1 - (r.w * 0.5 + 0.5)) * height), y1 = Math.min(height, lo((1 - (r.y * 0.5 + 0.5)) * height));
      if (x1 <= x0 || y1 <= y0) return false;
      const ox = Math.floor(x0 / B) * B, oy = Math.floor(y0 / B) * B;
      // Selective maps groups in pairs. Round up each dimension or the final
      // odd/even members of a partial 16x16 tile would read stale storage.
      const step = SELECTIVE && phase <= -2 ? 2 : 1;
      const gx = step * Math.ceil((x1 - ox) / (step * (halfPhase && phase >= 0 ? 2 * B : B)));
      const gy = step * Math.ceil((y1 - oy) / (step * B));
      (uSize.value as THREE.Vector2).set(width, height);
      (uOrigin.value as THREE.Vector2).set(ox, oy);
      (uRect.value as THREE.Vector4).set(x0, y0, x1, y1);
      // The camera as the render that follows will see it (the layer has already set any view offset).
      camera.updateMatrixWorld();
      (uCamPos.value as THREE.Vector3).setFromMatrixPosition(camera.matrixWorld);
      (uView.value as THREE.Matrix4).copy(camera.matrixWorldInverse);
      (uProj.value as THREE.Matrix4).copy(camera.projectionMatrix);
      (uProjInv.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
      (uWorld.value as THREE.Matrix4).copy(camera.matrixWorld);
      uNear.value = camera.near;
      uFar.value = camera.far;
      // Decide once per dispatch so the two kernels agree on slot eligibility.
      const single = original && split?.original?.enabled() ? original : undefined;
      const mesh = !single && meshGeometry && split?.mesh?.enabled() && meshEligible?.();
      if (!single && !mesh) usedGeneral = true;
      if (!single && geometry) {
        withPassLabel(mesh ? 'compute:sdf-mesh-geometry' : 'compute:sdf-geometry',
          () => renderer.compute((mesh ? meshGeometry : geometry) as never, [gx, gy, 1] as never));
      }
      const surface = mesh && meshSurface;
      withPassLabel(surface ? 'compute:sdf-mesh-shade' : !single && geometry ? 'compute:sdf-shade' : 'compute:sdf-march',
        () => renderer.compute((single || surface || node) as never, [gx, gy, 1] as never));
      stats.frames++;
      stats.groups = [gx, gy];
      stats.rect = [x0, y0, x1, y1];
      if (probe) samplingFrames.push({ name, renderer, probe, tex, width, height, rect: stats.rect });
      return true;
    },
    dispose() {
      disposed = true;
      dummy?.dispose();
      probe?.dispose();
      if (planes) for (const p of Object.values(planes)) p?.dispose();
      geometry?.dispose();
      meshGeometry?.dispose();
      meshSurface?.dispose();
      original?.dispose();
      node.dispose();
      tex.dispose();
      blit.dispose();
    },
  };
}

// ---- the layer's hook ---------------------------------------------------------------------------------------------
// A crowd type registers its quad mesh with its twin. The SDF layer brackets the march's render with begin / end:
// begin dispatches every registered type that is drawing its quad and swaps the copy material onto the mesh, end
// puts the march material back, so every other pass that draws the mesh (the refine, the far pass) is unchanged.
interface Entry { mesh: THREE.Mesh; quadMaterial: THREE.Material; compute: CrowdMarchCompute }
const entries = new Set<Entry>();
// Frozen single-type captures only. Both textures come from the very same dispatch, before the blit.
const samplingFrames: {
  name: string; renderer: THREE.WebGPURenderer; probe: THREE.StorageTexture; tex: THREE.StorageTexture;
  width: number; height: number; rect: number[];
}[] = [];

export async function readSamplingProbe(name: string) {
  const frames = samplingFrames.filter(f => f.name === name);
  if (frames.length !== 1) throw new Error(`expected one ${name} probe, got ${samplingFrames.map(f => f.name)}`);
  const { renderer, probe, tex, width, height, rect } = frames[0]!;
  // Same WebGPU readback as readRenderTargetPixelsAsync, for standalone storage textures.
  const backend = renderer.backend as unknown as {
    copyTextureToBuffer(t: THREE.Texture, x: number, y: number, w: number, h: number, layer: number): Promise<Float32Array>;
  };
  const read = (texture: THREE.Texture) => backend.copyTextureToBuffer(texture, 0, 0, width, height, 0);
  return { width, height, rect, evidence: await read(probe), pixels: await read(tex) };
}

/** Each drawing type's own output before the depth composite, so an occluded type's rays still count. Dev probes only. */
export async function readMarchOutputs(renderer: THREE.WebGPURenderer) {
  const backend = renderer.backend as unknown as {
    copyTextureToBuffer(t: THREE.Texture, x: number, y: number, w: number, h: number, layer: number): Promise<Float32Array>;
  };
  const out = [];
  for (const { mesh, compute } of entries) {
    const image = compute.output();
    if (!mesh.visible || !compute.stats.frames || image.width < 8) continue;
    out.push({ ...image, texture: undefined, name: compute.name, rect: compute.stats.rect,
      pixels: await backend.copyTextureToBuffer(image.texture, 0, 0, image.width, image.height, 0) });
  }
  return out;
}
let enabled = true;

export function registerMarchCompute(mesh: THREE.Mesh, quadMaterial: THREE.Material, compute: CrowdMarchCompute): () => void {
  const e: Entry = { mesh, quadMaterial, compute };
  entries.add(e);
  return () => { entries.delete(e); compute.dispose(); };
}

/** Runtime A/B (__sdfGame.setMarchCompute): off, a flagged page draws the fragment march again. */
export function setMarchComputeEnabled(on: boolean): void { enabled = on; }

export function marchComputeInfo() {
  return { enabled, types: [...entries].map((e) => ({ ...e.compute.stats, drawing: e.mesh.visible && e.mesh.material === e.quadMaterial })) };
}

/** Dispatch the compute march for every type drawing its quad. Returns the function that restores the meshes. */
export function marchComputeBegin(
  renderer: THREE.WebGPURenderer, camera: THREE.Camera, width: number, height: number, refresh?: CheckerRefresh, phase = -1,
): () => void {
  if (SAMPLING_PROBE) samplingFrames.length = 0;
  if (!enabled || entries.size === 0) return () => {};
  const swapped: Entry[] = [];
  for (const e of entries) {
    if (!e.mesh.visible || e.mesh.material !== e.quadMaterial) continue;
    if (!e.compute.run(renderer, camera as THREE.PerspectiveCamera, width, height, refresh, phase)) continue;
    e.mesh.material = e.compute.blit;
    swapped.push(e);
  }
  return () => { for (const e of swapped) e.mesh.material = e.quadMaterial; };
}

/** Warm one room's pair at a time. Compiling every room at once can queue the same cold program repeatedly. */
export async function warmGeneralMarch(renderer: THREE.WebGPURenderer): Promise<void> {
  if (!enabled) return;
  for (const { compute } of entries) {
    if (!compute.warmGeneral) continue;
    await compute.warmGeneral(renderer);
  }
}
