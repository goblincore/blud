// src/lab/sdf-zombie/webgpu/goo/low-resolution.ts
//
// Shade goo at density resolution and upsample it for the optional low-resolution surface path.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { texture, uv, vec4, wgslFn } from 'three/tsl';
import { GOO_UPSAMPLE_WGSL } from './filters.wgsl';
import type { SurfaceMaterials } from './surface';
import type { GooTargets } from './targets';
import type { Swizzled } from './uniforms';

export function createLowResolutionSurface(targets: GooTargets, materials: SurfaceMaterials) {
  const { target, blurB } = targets;
  const { shadeOf, makeOverlayMat } = materials;
  // ---------------------------------------------------------------
  // ITEM 1 (close-up task 4): the density-resolution surface path.
  // surfaceLow carries the SHADED result at density resolution; the
  // composite then only upsamples. NO depth attachment: the shading pass
  // must not depth-test (its own buffer would be empty — the scene depth
  // lives on the output target and the hardware tests against it in the
  // upsample, per full-res pixel, exactly as the shipped composite does).
  // Half-float like the density targets; no blending runs into it.
  //
  // OVERLAY packs the soft edge in .a (the same alpha makeOverlayMat
  // composites with); DEPTH packs the reconstructed depth buffer value in
  // .a (which the shipped material instead routes through depthNode — that
  // attachment does not exist here). Both live in [0,1] so cleared alpha 0
  // is the empty sentinel the upsample discards on.
  //
  // The shading WGSL itself is UNCHANGED — shadeOf()/makeOverlayMat() are
  // resolution-independent fullscreen-quad graphs; only the render target
  // under them differs. Same uniform NODES, so slider state cannot drift
  // between the two paths.
  // ---------------------------------------------------------------
  const surfaceLow = new THREE.RenderTarget(1, 1, {
    depthBuffer: false,
    type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });

  /** DEPTH mode, low-res variant: depth packed into .a instead of depthNode,
   *  and no depth test/write — see the surfaceLow note above. */
  function makeLowDepthMat(densTexture: THREE.Texture): MeshBasicNodeMaterial {
    const shaded = shadeOf(densTexture);
    const m = new MeshBasicNodeMaterial();
    m.colorNode = vec4(shaded.xyz as never, shaded.w as never);
    m.depthWrite = false;
    m.depthTest = false;
    m.fog = false;
    return m;
  }

  const lowMats = {
    // Overlay's node graph is exactly makeOverlayMat's (colour + soft-edge
    // alpha) — only the destination differs. Fresh materials, shared uniform
    // nodes: a separate pipeline for the RGBA16F target, no cross-target
    // reuse for the backend to re-specialise.
    overlay: { raw: makeOverlayMat(target.texture), blur: makeOverlayMat(blurB.texture) },
    depth: { raw: makeLowDepthMat(target.texture), blur: makeLowDepthMat(blurB.texture) },
  };

  const upsampleFn = wgslFn(GOO_UPSAMPLE_WGSL);
  function makeUpsampleMat(depth: boolean): MeshBasicNodeMaterial {
    const c = upsampleFn({
      lowTex: texture(surfaceLow.texture),
      texCoord: uv(),
    }) as unknown as Swizzled;
    const m = new MeshBasicNodeMaterial();
    if (depth) {
      m.colorNode = vec4(c.xyz as never, 1.0);
      m.depthNode = c.w as never;
      m.depthWrite = true;
      m.depthTest = true;
    } else {
      m.colorNode = vec4(c.xyz as never, c.w as never);
      m.depthWrite = false;
      m.depthTest = false;
      m.transparent = true;
    }
    m.fog = false;
    return m;
  }
  const upMats = { overlay: makeUpsampleMat(false), depth: makeUpsampleMat(true) };

  // The low-res shading quad: its own fullscreen scene, same pattern as the
  // blur pair (swapping materials on a shared quad every frame would dirty
  // three's render lists for nothing).
  const lowQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), lowMats.overlay.raw);
  lowQuad.frustumCulled = false;
  const lowScene = new THREE.Scene();
  lowScene.add(lowQuad);

  return { surfaceLow, lowMats, upMats, lowQuad, lowScene };
}
