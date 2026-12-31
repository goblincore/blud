// src/lab/sdf-zombie/webgpu/surface-nets-compute.ts
//
// GPU side of the hull extraction: buffers sized ONCE at the worst case,
// compute nodes built once, a per-frame extract() that moves only uniforms
// (the tile-bin-compute rule: grids come from uniforms, never from resource
// dimensions, so no pipeline churn). Consumers draw the soup through
// `soupAttribute` (a StorageBufferAttribute used as the geometry's position,
// itemSize 4: three pads 3 to 4 at upload, and a pipeline built before that is thrown away) with `indirect` as the draw arguments.
import * as THREE from 'three/webgpu';
import { wgslFn, uniform, storage, instanceIndex, compute, computeKernel, workgroupId, localId, texture, texture3D } from 'three/tsl';
import { HELPERS } from './march.wgsl';
import type { MarchUniforms } from './zombie-gpu';
import type { CrowdRecords } from './crowd-records';
import { fallbackSegmentVolumeTextures } from './zombie-gpu/fallbacks';
import { BLOCK, fitHullGrid, type HullGrid } from './surface-nets-cpu';
import {
  HULL_NETS_CHAIN, HULL_QUADS_CHAIN, K_HULL_ARGS,
  MAX_CELL_VERTS, MAX_SOUP_VERTS, SOUP_STRIDE,
} from './surface-nets.wgsl';

export const MAX_DIM = 160;

export function hullCapacities() {
  return {
    cells: MAX_DIM ** 3,
    blocks: (MAX_DIM / BLOCK) ** 3,
    cellVerts: MAX_CELL_VERTS,
    soupVerts: MAX_SOUP_VERTS,
    soupFloats: MAX_SOUP_VERTS * 4,
  };
}

export function packGridUniforms(grid: HullGrid, band: number, distort: number) {
  const bx = grid.dims[0] / BLOCK, by = grid.dims[1] / BLOCK, bz = grid.dims[2] / BLOCK;
  return {
    gridCfg: [grid.cell, band, distort, bx] as [number, number, number, number],
    gridDims: [grid.dims[0], grid.dims[1], grid.dims[2], by] as [number, number, number, number],
    blockCount: bx * by * bz,
    cellCount: grid.dims[0] * grid.dims[1] * grid.dims[2],
  };
}

/** Kernel chain: the march HELPERS (one edge each — NOT acc.slice(), the
 *  quadratic form was a 57 s boot), then the hull sources on the end. */
function chainOf(sources: readonly string[]) {
  return sources.reduce<ReturnType<typeof wgslFn>[]>(
    (acc, src) => [...acc, wgslFn(src, acc.slice(-1))], [],
  );
}
function buildKernels() {
  // Pass 1 needs the whole march field; pass 2 only its three helpers.
  const nets = chainOf([...HELPERS, ...HULL_NETS_CHAIN]).at(-1)!;
  const quads = chainOf(HULL_QUADS_CHAIN).at(-1)!;
  const args = wgslFn(K_HULL_ARGS);
  return { nets, quads, args };
}

export interface HullExtractStats {
  cellVerts: number; soupVerts: number; overflow: boolean; dropped: number;
  blockCount: number; cellCount: number; grid: HullGrid;
}

/** The body to extract: slot instCfg.z of a crowd's (or a lone view's) records and atlas. */
export interface HullSource {
  data: THREE.Texture;
  volume: THREE.Texture;
  uniforms: MarchUniforms;
  records: CrowdRecords;
  instCfg: ReturnType<typeof uniform>;
}

/** Blocks one dispatch may take. WebGPU allows 65,535 workgroups on an axis. */
const MAX_DISPATCH_BLOCKS = 65535;

export interface SurfaceNetsCompute {
  /** Geometry position source (itemSize 4, w = the cell vertex's id). */
  soupAttribute: THREE.StorageBufferAttribute;
  /** drawIndirect arguments (vertexCount, 1, 0, 0). */
  indirect: THREE.IndirectStorageBufferAttribute;
  /** Run the three kernels for one body. Call after the body's data texture
   *  has been uploaded for this frame. */
  extract(renderer: THREE.WebGPURenderer, centre: THREE.Vector3, half: THREE.Vector3, origin: THREE.Vector3,
          cell: number, band: number, distort: number): HullExtractStats;
  /** The same work in parts: begin once, blocks over [0, blockCount) in any split, then finish. */
  begin(centre: THREE.Vector3, half: THREE.Vector3, origin: THREE.Vector3, cell: number, band: number, distort: number): HullExtractStats;
  blocks(renderer: THREE.WebGPURenderer, first: number, count: number): void;
  finish(renderer: THREE.WebGPURenderer): void;
  /** Build the three pipelines without blocking a frame. */
  /** The kernels compile() builds, to check that they did. */
  nodes: object[];
  compile(renderer: THREE.WebGPURenderer): Promise<void>;
  /** [overflow, cellVerts, soupVerts, droppedQuads] of the last extraction. */
  readMeta(renderer: THREE.WebGPURenderer): Promise<Uint32Array>;
  /** Cell vertex positions relative to origin (3 floats each), then outward directions from MAX_CELL_VERTS * 3 on, and the counters ([0] = how many), for a later kernel. */
  cellPosAttribute: THREE.StorageBufferAttribute;
  metaAttribute: THREE.StorageBufferAttribute;
  /** Test/parity only: meta + cell positions back to the CPU. */
  readback(renderer: THREE.WebGPURenderer): Promise<{ meta: Uint32Array; cellPos: Float32Array; soup: Float32Array }>;
  dispose(): void;
}

/** The buffers one extraction works in. Extractors that never run at the same time can share a set. */
export type NetsScratch = ReturnType<typeof createNetsScratch>;
export function createNetsScratch(cells: number) {
  const cap = { ...hullCapacities(), cells };
  return {
    cap,
    cellVertAttr: new THREE.StorageBufferAttribute(cap.cells, 1),
    cellEdgeAttr: new THREE.StorageBufferAttribute(cap.cells, 1),
    cellPosAttr: new THREE.StorageBufferAttribute(cap.cellVerts * 6, 1),
    soupAttr: new THREE.StorageBufferAttribute(cap.soupVerts, 4),
    countersAttr: new THREE.StorageBufferAttribute(4, 1),
    metaAttr: new THREE.StorageBufferAttribute(4, 1),
    // Typed array, not a count: the 0.185 .d.ts only declares the TypedArray
    // constructor form for IndirectStorageBufferAttribute (the JS takes both).
    indirect: new THREE.IndirectStorageBufferAttribute(new Uint32Array(4), 1),
  };
}

export function createSurfaceNetsCompute(
  src: HullSource, limits: { maxDim: number; cells: number } = { maxDim: MAX_DIM, cells: MAX_DIM ** 3 },
  shared?: NetsScratch,
): SurfaceNetsCompute {
  const u = src.uniforms;
  const seg = fallbackSegmentVolumeTextures();
  const { cap, cellVertAttr, cellEdgeAttr, cellPosAttr, soupAttr, countersAttr, metaAttr, indirect } = shared ?? createNetsScratch(limits.cells);

  const cellVert = storage(cellVertAttr, 'uint');
  const cellEdge = storage(cellEdgeAttr, 'uint');
  const cellPos = storage(cellPosAttr, 'float');
  const soup = storage(soupAttr, 'float');
  const counters = storage(countersAttr, 'uint').toAtomic();
  const meta = storage(metaAttr, 'uint');
  const args = storage(indirect, 'uint');

  const uGridMin = uniform(new THREE.Vector3());
  const uGridCfg = uniform(new THREE.Vector4());
  const uGridDims = uniform(new THREE.Vector4());
  const uOrigin = uniform(new THREE.Vector3());
  const uFirst = uniform(0);

  const k = buildKernels();
  // Bound BY NAME. A missing key binds 0 with only a console error, so keep this list equal to the signature.
  const netsCall = k.nets({
    data: texture(src.data), volumeTex: texture3D(src.volume),
    woundCfg: u.woundCfg, woundCfg2: u.woundCfg2,
    volumeMin: u.volumeMin, volumeInvExtent: u.volumeInvExtent, volumeWarp: u.volumeWarp, volumeClip: u.volumeClip,
    segVolumeAtlas: texture3D(seg.atlas), segVolumeMeta: texture(seg.meta), perfCfg: u.perfCfg,
    inst: src.records.node, instCfg: src.instCfg,
    gridMin: uGridMin, gridCfg: uGridCfg, gridDims: uGridDims, origin: uOrigin, firstBlock: uFirst,
    cellVert, cellEdge, cellPos, counters, wid: workgroupId, lid: localId,
  } as never);
  const quadsCall = k.quads(uGridDims, cellVert, cellEdge, cellPos, soup, counters, instanceIndex);
  const argsCall = k.args(counters, args, meta);

  // Worst-case dispatch counts; kernels early-out past the live grid. The
  // NETS kernel carries workgroupBarrier(), so it must be dispatched by an
  // explicit WORKGROUP dispatchSize [blocks,1,1], NOT an invocation count:
  // a numeric count makes three emit `if (instanceIndex >= count) return;`
  // ahead of the kernel call (ComputeNode.js ~213), and Tint rejects the
  // barrier as non-uniform control flow behind that guard. With an array,
  // count stays null, no guard is emitted, and the barrier is uniform. The
  // other two kernels have no barrier and keep the invocation-count form.
  // (computeKernel: no count, and each dispatch passes its own workgroups. three
  // r187 throws on a dispatch size for a node with a count or dispatch size.)
  const netsNode = computeKernel(netsCall, [BLOCK, BLOCK, BLOCK]);
  const quadsNode = compute(quadsCall, cap.cells, [64]);
  const argsNode = compute(argsCall, 1, [1]);

  const countersZero = countersAttr.array as Uint32Array;
  let last: HullExtractStats | null = null;

  return {
    soupAttribute: soupAttr,
    indirect,
    cellPosAttribute: cellPosAttr,
    metaAttribute: metaAttr,
    begin(centre, half, origin, cell, band, distort) {
      const grid = fitHullGrid(
        [centre.x, centre.y, centre.z], [half.x, half.y, half.z], cell, band, limits.maxDim);
      const g = packGridUniforms(grid, band, distort);
      if (g.cellCount > cap.cells) throw new Error(`hull grid ${grid.dims.join('x')} exceeds ${cap.cells} cells`);
      uGridMin.value.set(grid.min[0], grid.min[1], grid.min[2]);
      uGridCfg.value.set(...g.gridCfg);
      uGridDims.value.set(...g.gridDims);
      uOrigin.value.copy(origin);
      // Counters reset by upload: cheapest correct thing for 16 bytes.
      countersZero.fill(0);
      countersAttr.needsUpdate = true;
      last = { cellVerts: -1, soupVerts: -1, overflow: false, dropped: -1,
               blockCount: g.blockCount, cellCount: g.cellCount, grid };
      return last;
    },
    blocks(renderer, first, count) {
      for (let b = first; b < first + count; b += MAX_DISPATCH_BLOCKS) {
        uFirst.value = b;
        renderer.compute(netsNode, [Math.min(MAX_DISPATCH_BLOCKS, first + count - b), 1, 1] as never);
      }
    },
    finish(renderer) {
      // Dispatch THIS grid, not the capacity: cells/64 for the quads kernel.
      quadsNode.count = Math.min(Math.ceil(last!.cellCount / 64) * 64, cap.cells);
      renderer.compute(quadsNode);
      renderer.compute(argsNode);
    },
    extract(renderer, centre, half, origin, cell, band, distort) {
      const stats = this.begin(centre, half, origin, cell, band, distort);
      this.blocks(renderer, 0, stats.blockCount);
      this.finish(renderer);
      return stats;
    },
    nodes: [netsNode, quadsNode, argsNode],
    async compile(renderer) { await renderer.compileComputeAsync([netsNode, quadsNode, argsNode]); },
    async readMeta(renderer) { return new Uint32Array(await renderer.getArrayBufferAsync(metaAttr)); },
    async readback(renderer) {
      const metaBuf = new Uint32Array(await renderer.getArrayBufferAsync(metaAttr));
      const cellPosBuf = new Float32Array(await renderer.getArrayBufferAsync(cellPosAttr));
      const soupBuf = new Float32Array(await renderer.getArrayBufferAsync(soupAttr));
      return { meta: metaBuf, cellPos: cellPosBuf.subarray(0, metaBuf[1]! * 3), soup: soupBuf.subarray(0, metaBuf[2]! * SOUP_STRIDE) };
    },
    dispose() {
      if (shared) return; // whoever made it frees it
      for (const a of [cellVertAttr, cellEdgeAttr, cellPosAttr, soupAttr, countersAttr, metaAttr, indirect]) {
        (a as unknown as { dispose?: () => void }).dispose?.();
      }
    },
  };
}
