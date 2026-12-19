// src/lab/sdf-zombie/webgpu/zombie-gpu/body-passes.ts
//
// Build the main, cone, depth and refine passes and keep their proxy bounds and bindings aligned.

import type { BuildResult } from '../../build-body';
import type { GpuViewOpts, ZombieGpuView } from './body-contract';
import { type MarchUniforms, type ViewTileBinding, type RefineTail, refineTailUniforms } from './uniforms';
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import type { CrowdRecords } from '../crowd-records';
import { wireViewTiles } from './tiles';
import { fallbackSegmentVolumeTextures } from './fallbacks';
import {
  texture3D, texture, positionWorld, cameraPosition, float, screenUV, vec4, modelWorldMatrix, positionLocal,
  mul, cameraViewMatrix, normalize, sub,
} from 'three/tsl';
import { createMarchMaterial } from './march-material';
import { marchBody, coneMarch, depthPreMarch, depthPreMarginAt, depthPreDepthNode, refineBody } from './march-entries';
import { coneFetch } from './depth-sources';
import { CONE_DEPTH_RANGE } from './defaults';
import { boundsSplit, SPLIT_BOUND } from '../split-ablate';
import { splitHoldBall } from '../../head-split';
import type { MaterialWithLevelShadowTex, MaterialWithSegmentVolume } from './material-contract';

export function createBodyPasses(
  body: BuildResult,
  opts: GpuViewOpts,
  u: MarchUniforms,
  dataTex: THREE.Texture,
  volumeTex: THREE.Texture,
  instCfg: ZombieGpuView['instCfg'],
  getRecords: () => CrowdRecords,
  initialBlendK: number,
) {
  const records = getRecords();
  let viewTiles: ViewTileBinding | undefined;
  let tileNodes: { header: unknown; entries: unknown } | undefined;
  if (opts.tiles) {
    viewTiles = wireViewTiles(opts.tiles, u.tileCfg.value);
    tileNodes = { header: opts.tiles.headerNode, entries: opts.tiles.entryNode };
  }

  const segFallback = fallbackSegmentVolumeTextures();
  const coneSegAtlas = texture3D(segFallback.atlas);
  const coneSegMeta = texture(segFallback.meta);
  const material = createMarchMaterial(
    dataTex, volumeTex, u,
    marchBody,
    opts.cone, opts.occluder, tileNodes, opts.shell, opts.prev, opts.levelShadow,
    undefined, opts.depthPre, opts.output, opts.shadowReceiver,
    opts.probeDyn?.node,
    opts.lastFrame,
    undefined, undefined, undefined, undefined,
    { inst: records.node, instCfg },
    opts.lightList?.node,
  );

  // The coarse twin: same field, same proxy box, no shading, its own mesh on
  // its own layer. Writes the conservative start distance into .x, and the
  // same value normalised as DEPTH — so where proxy boxes overlap the hardware
  // depth test resolves to the NEAREST start, which is the one value that is
  // safe for every body in that tile.
  const coneT = coneMarch({
    worldPos: positionWorld,
    camPos: cameraPosition,
    data: texture(dataTex),
    volumeTex: texture3D(volumeTex),
    volumeMin: u.volumeMin,
    volumeInvExtent: u.volumeInvExtent,
    volumeWarp: u.volumeWarp,
    volumeClip: u.volumeClip,
    segVolumeAtlas: coneSegAtlas,
    segVolumeMeta: coneSegMeta,
    marchCfg: u.marchCfg,
    // NOTE: meltCfg is deliberately NOT bound here. The melt commit (c52b05b)
    // passed u.meltCfg into this literal while CONE_MARCH's WGSL signature
    // never declared the input — three threw "Input 'meltCfg' not found in
    // 'Fn()'" on every lab page boot (pre-existing on main 121ef37; found
    // while rendering hard-surface task 3's acceptance frames). The cone
    // keeps marching the SMOOTH field (its mapBody call passes noiseCfg 0),
    // which is the pre-melt contract exactly; when the melt chain plumbs melt
    // into the cone for real, it must add the WGSL input AND this binding in
    // the same commit.
    woundCfg: u.woundCfg,
    woundCfg2: u.woundCfg2,
    coneK: opts.cone ? opts.cone.uniforms.k : float(0.02),
    startT: opts.cone
      ? coneFetch({
          coneTex: texture(opts.cone.coarseTexture),
          screenUV: screenUV,
          enabled: opts.cone.uniforms.chain,
        })
      : float(0),
    // Bound BY NAME (see the KEYS BIND BY NAME note in createMarchMaterial)
    // — a missing key binds float(0) with only a console error. The cone
    // twin sees the same seams the march does.
    perfCfg: u.perfCfg,
    // Crowd stage a, bound BY NAME in the same commit as the WGSL inputs.
    // The cone marches the record field exactly like the main material.
    inst: records.node as never,
    instCfg,
  }) as unknown as { div: (d: unknown) => unknown };

  const coneMaterial = new MeshBasicNodeMaterial();
  coneMaterial.side = THREE.BackSide;
  coneMaterial.outputNode = vec4(coneT as never, 0, 0, 1);
  coneMaterial.depthNode = coneT.div(CONE_DEPTH_RANGE) as never;
  coneMaterial.depthWrite = true;
  coneMaterial.depthTest = true;

  /**
   * Proxy box covering every live cluster, plus blend margin.
   *
   * A true AABB, not a cube. A standing body is roughly 0.6 x 1.8 x 0.35, so
   * the cube this used to build — 1.8 on every side — covered about three
   * times the screen area of the body itself, and every one of those extra
   * pixels entered the march. Sphere tracing exits them quickly, but "quickly"
   * still means several full mapBody evaluations each.
   */
  function fit(body_: BuildResult, maxBlendK: number) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const c of body_.clusters) {
      if (!c.alive) continue;
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i]!, c.center[i]! - c.radius);
        max[i] = Math.max(max[i]!, c.center[i]! + c.radius);
      }
    }
    // An open head's halves reach anywhere in the split's hold ball (head-split.ts splitHoldBall).
    const boxSplit = boundsSplit(body_.split, SPLIT_BOUND.box);
    if (boxSplit) {
      const b = splitHoldBall(boxSplit);
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i]!, b.centre[i]! - b.radius);
        max[i] = Math.max(max[i]!, b.centre[i]! + b.radius);
      }
    }
    const pad = maxBlendK * 4 + 0.05;
    return {
      centre: new THREE.Vector3(...min.map((v, i) => (v + max[i]!) / 2)),
      size: new THREE.Vector3(...max.map((v, i) => v - min[i]! + pad * 2)),
    };
  }

  const first = fit(body, initialBlendK);
  u.bodyHalf.value.set(first.size.x / 2, first.size.y / 2, first.size.z / 2);
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(first.size.x, first.size.y, first.size.z), material,
  );
  mesh.position.copy(first.centre);
  mesh.frustumCulled = false; // the proxy IS the bound; don't double-cull

  // Shares the geometry — same proxy box, different material — and follows the
  // main mesh's transform so severing keeps the two in step.
  const coneMesh = new THREE.Mesh(mesh.geometry, coneMaterial);
  coneMesh.frustumCulled = false;
  coneMesh.position.copy(mesh.position);

  // The quarter-res depth-prepass twin (close-up task 3): same proxy box,
  // a distance-writing material, its own layer. The coarse march inside it
  // stops at the first touch of a BLOCK-radius cone — a provable lower bound
  // on the first hit of every full-res ray in the block (proof on
  // DEPTH_PREPASS_MARCH). frag_depth is the touch distance normalised exactly
  // like the cone twin's, so where proxy boxes overlap the hardware depth
  // test keeps the NEAREST touch — the one value safe for every body at that
  // pixel. FOG IS OFF, and must stay off: this material renders through the
  // main scene, and the fog fix (8da0bdd) exists because scene fog was
  // smoothstep-mixing exactly such a written distance toward fogColor with
  // range — the decay that killed the occluder pre-pass.
  let depthPreMesh: THREE.Mesh | undefined;
  let depthPreMaterial: MeshBasicNodeMaterial | undefined;
  let depthSegAtlasNode: ReturnType<typeof texture3D> | undefined;
  let depthSegMetaNode: ReturnType<typeof texture> | undefined;
  if (opts.depthPre) {
    depthSegAtlasNode = texture3D(segFallback.atlas);
    depthSegMetaNode = texture(segFallback.meta);
    const depthPreT = depthPreMarch({
      worldPos: positionWorld,
      camPos: cameraPosition,
      data: texture(dataTex),
      volumeTex: texture3D(volumeTex),
      volumeMin: u.volumeMin,
      volumeInvExtent: u.volumeInvExtent,
      volumeWarp: u.volumeWarp,
      volumeClip: u.volumeClip,
      segVolumeAtlas: depthSegAtlasNode,
      segVolumeMeta: depthSegMetaNode,
      marchCfg: u.marchCfg,
      woundCfg: u.woundCfg,
      woundCfg2: u.woundCfg2,
      depthPreCfg: opts.depthPre.uniforms.cfg,
      // Bound BY NAME (see the KEYS BIND BY NAME note in createMarchMaterial)
      // — a missing key binds float(0) with only a console error.
      perfCfg: u.perfCfg,
      inst: records.node as never,
      instCfg,
      aaCfg: u.aaCfg,
    }) as unknown as { div: (d: unknown) => unknown };
    depthPreMaterial = new MeshBasicNodeMaterial();
    depthPreMaterial.side = THREE.BackSide;
    // Dilated for the miss cull (depthPreMarginAt; the proxy mesh is unscaled and
    // unrotated, so a local outward push is a world one). Margin 0 with the cull off.
    {
      const cfgN = opts.depthPre.uniforms.cfg as unknown as { z: unknown };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const worldV = (modelWorldMatrix as any).mul(vec4(positionLocal, 1.0)).xyz;
      const mBody = depthPreMarginAt(cfgN, worldV).mul(cfgN.z);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      depthPreMaterial.positionNode = (positionLocal as any).add((positionLocal as any).sign().mul(mBody));
    }
    depthPreMaterial.fog = false;
    depthPreMaterial.outputNode = vec4(depthPreT as never, 0, 0, 1);
    depthPreMaterial.depthNode = depthPreDepthNode(depthPreT) as never;
    depthPreMaterial.depthWrite = true;
    depthPreMaterial.depthTest = true;
    depthPreMesh = new THREE.Mesh(mesh.geometry, depthPreMaterial);
    depthPreMesh.frustumCulled = false;
    depthPreMesh.position.copy(mesh.position);
  }

  // Run 5: the output-res refine twin — same proxy box, the refineBody entry, its own
  // layer (sdf-layer REFINE_LAYER). No cone/occluder/shell/prev/depthPre sources: the
  // fetch identities keep SETUP's gates open and the refine reads its start from the
  // march texels instead. Chunks get no twin (same reasoning as depthPre). Bound only
  // when the layer was created with refine.
  let refineMesh: THREE.Mesh | undefined;
  let refineTail: RefineTail = 'slim';
  let refineTailSync: () => void = () => {};
  // Run 5b: rebuilt on setRefineTail — the mesh and geometry are kept, only the
  // material (and with it the uniform set the tail binds) is replaced.
  const buildRefineMaterial = (tail: RefineTail) => {
    const refineOpt = opts.refine!;
    const tailU = refineTailUniforms(u, tail);
    refineTailSync = tailU.sync;
    const uu = tailU.uniforms;
    return createMarchMaterial(
      dataTex, volumeTex, uu,
      refineBody,
      undefined, undefined, tileNodes, undefined, undefined, opts.levelShadow,
      undefined, undefined, 'lit', undefined,
      opts.probeDyn?.node,
      undefined,
      {
        marchTex: texture(refineOpt.texture),
        // The SAME ray the material integrates — createMarchMaterial's own rayDir is
        // internal, so recompute it identically here rather than approximating.
        cosRay: mul(cameraViewMatrix,
          vec4(normalize(sub(positionWorld, cameraPosition)), 0.0)).z.negate(),
        nearFar: refineOpt.uniforms.nearFar,
        refineCfg: refineOpt.uniforms.cfg,
        // Run 5b body-ownership early-out: the march's normal attachment, whose alpha is the
        // per-body key. A tap on another body's texel contributes no weight, so `wsum < 0.5`
        // discards this pixel before the first mapBody.
        normalTex: texture(refineOpt.normalTexture),
      },
      // ONE level-shadow node across both materials. The per-frame rebind in the game
      // page assigns to the view's published node only; a twin with its own node would
      // stay on the 1x1 fallback, LEVEL_SHADOW would return 0 for every pixel and the
      // refine would render ambient-only (Gate-1 colour mismatch, 2026-09-13).
      (material as unknown as MaterialWithLevelShadowTex)
        .levelShadowTex as unknown as ReturnType<typeof texture>,
      // ...and the SAME segment-volume pair, so setSkeletonVolume's rebind of the main
      // material's nodes reaches the twin without a third explicit assignment.
      (material as unknown as MaterialWithSegmentVolume)
        .segVolumeAtlas as unknown as ReturnType<typeof texture3D>,
      (material as unknown as MaterialWithSegmentVolume)
        .segVolumeMeta as unknown as ReturnType<typeof texture>,
      // Crowd stage a: the refine twin marches the SAME record band.
      { inst: getRecords().node, instCfg },
      // It shares MARCH_BODY_LIGHT, so it reads the SAME light list as the main material.
      opts.lightList?.node,
    );
  };
  if (opts.refine) {
    refineMesh = new THREE.Mesh(mesh.geometry, buildRefineMaterial(refineTail));
    refineMesh.frustumCulled = false;
    refineMesh.position.copy(mesh.position);
  }

  const mainSegmentVolume = material as unknown as MaterialWithSegmentVolume;
  return {
    mesh, coneMesh, depthPreMesh, refineMesh, viewTiles,
    levelShadowTex: (material as unknown as MaterialWithLevelShadowTex).levelShadowTex,
    setSkeletonVolume(atlas: THREE.Texture, meta: THREE.Texture) {
      mainSegmentVolume.segVolumeAtlas.value = atlas;
      mainSegmentVolume.segVolumeMeta.value = meta;
      (coneSegAtlas as unknown as { value: THREE.Texture }).value = atlas;
      (coneSegMeta as unknown as { value: THREE.Texture }).value = meta;
      if (depthSegAtlasNode) (depthSegAtlasNode as unknown as { value: THREE.Texture }).value = atlas;
      if (depthSegMetaNode) (depthSegMetaNode as unknown as { value: THREE.Texture }).value = meta;
    },
    updateBounds(next: BuildResult, maxBlendK: number) {
      const f = fit(next, maxBlendK);
      mesh.position.copy(f.centre);
      // Per-axis, since the box is an AABB: severing a leg shortens it without
      // narrowing it, and a uniform scale would either clip or over-cover.
      mesh.scale.set(
        f.size.x / first.size.x, f.size.y / first.size.y, f.size.z / first.size.z);
      u.bodyHalf.value.set(f.size.x / 2, f.size.y / 2, f.size.z / 2);
      coneMesh.position.copy(mesh.position);
      coneMesh.scale.copy(mesh.scale);
      if (depthPreMesh) {
        depthPreMesh.position.copy(mesh.position);
        depthPreMesh.scale.copy(mesh.scale);
      }
      if (refineMesh) {
        refineMesh.position.copy(mesh.position);
        refineMesh.scale.copy(mesh.scale);
      }
    },
    syncRefineTail() { refineTailSync(); },
    get refineTail() { return refineTail; },
    setRefineTail(tail: RefineTail) {
      if (tail === refineTail) return;
      refineTail = tail;
      if (!refineMesh) return;
      const old = refineMesh.material as THREE.Material;
      refineMesh.material = buildRefineMaterial(tail) as unknown as THREE.Material;
      old.dispose();
      refineTailSync();
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
      coneMaterial.dispose();
      if (depthPreMaterial) depthPreMaterial.dispose();
      if (refineMesh) (refineMesh.material as THREE.Material).dispose();
    },
  };
}
