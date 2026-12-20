// src/lab/sdf-zombie/webgpu/goo/surface.ts
//
// Bind original, smooth and shutter materials to the raw, blurred and stream-combined density textures.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { mul, texture, uv, vec3, vec4, wgslFn } from 'three/tsl';
import type { GooLightRig } from './contract';
import type { GooTargets } from './targets';
import type { GooUniforms, Swizzled } from './uniforms';
import { GOO_SURFACE_WGSL, GOO_ALPHA_WGSL } from './surface.wgsl';
import { GOO_SURFACE_SMOOTH_WGSL, GOO_COVERAGE_SMOOTH_WGSL } from './smooth.wgsl';

export function createSurfaceMaterials(rig: GooLightRig, targets: GooTargets, uniforms: GooUniforms) {
  const { target, blurB, perStreamField } = targets;
  const {
    uFlipY, uThresh, uLegacy, uEdge, uAbsorb, uSpec, uGloss, uRim, uShadowRed,
    uOrganColor, uNormalMode, uCamWorld, uCamCfg, uCoverageTexels,
  } = uniforms;

  // ---------------------------------------------------------------
  // Surface pass: the same fullscreen-quad composite shape sdf-layer uses.
  // Colour through colorNode (three applies the output sRGB encode), fake
  // depth through depthNode, so the hardware interleaves the goo with the
  // flesh and floor already in the canvas depth buffer.
  //
  // TWO instantiations of the same fn, identical except which texture
  // densTex binds: the blurred buffer when the blur ran, the raw density
  // target when it was bypassed. They share every uniform NODE, so slider
  // state cannot drift between them; render() picks per frame by swapping
  // the quad's material, because a texture binding is baked into the node
  // graph at construction.
  // ---------------------------------------------------------------
  const surface = wgslFn(GOO_SURFACE_WGSL);
  const alphaFn = wgslFn(GOO_ALPHA_WGSL);

  /** The shaded colour, shared by both modes. */
  function shadeOf(densTexture: THREE.Texture): Swizzled {
    return surface({
      densTex: texture(densTexture),
      texCoord: uv(),
      flipY: uFlipY,
      lightDir: rig.lightDir,
      keyColor: rig.keyColor,
      lightCfg: rig.lightCfg,
      camWorld: uCamWorld,
      camCfg: uCamCfg,
      gooCfg: vec3(uThresh, uEdge, uLegacy),
      gooCfg2: vec4(uAbsorb, uSpec, uGloss, uRim),
      organColor: uOrganColor,
      shadowRed: uShadowRed,
      normalMode: uNormalMode,
    }) as unknown as Swizzled;
  }

  /**
   * OVERLAY (default). No depth at all: the goo composites over the finished
   * frame. This DELETES the depth blocker rather than fixing it — the
   * reconstruction from the density field's average view depth rejected
   * near-body blood, so goo appeared only against distant background. The
   * accepted cost is that a burst behind a pillar still paints over it,
   * which for a sub-second event centred on the thing you just shot is close
   * to theoretical.
   */
  function makeOverlayMat(densTexture: THREE.Texture): MeshBasicNodeMaterial {
    const shaded = shadeOf(densTexture);
    const a = alphaFn({
      densTex: texture(densTexture),
      texCoord: uv(),
      flipY: uFlipY,
      gooCfg: vec3(uThresh, uEdge, uLegacy),
    }) as unknown as Swizzled;
    const m = new MeshBasicNodeMaterial();
    m.colorNode = vec4(shaded.xyz as never, a.w as never);
    m.depthWrite = false;
    m.depthTest = false;
    m.transparent = true;
    m.fog = false;
    return m;
  }

  /** DEPTH (the escape hatch). The original behaviour, kept intact. */
  function makeDepthMat(densTexture: THREE.Texture): MeshBasicNodeMaterial {
    const shaded = shadeOf(densTexture);
    const m = new MeshBasicNodeMaterial();
    m.colorNode = vec4(shaded.xyz as never, 1.0);
    m.depthNode = shaded.w as never;
    m.depthWrite = true;
    m.depthTest = true;
    m.fog = false;
    return m;
  }

  const surfMats = {
    overlay: { raw: makeOverlayMat(target.texture), blur: makeOverlayMat(blurB.texture) },
    depth: { raw: makeDepthMat(target.texture), blur: makeDepthMat(blurB.texture) },
  };
  // PER-STREAM surface materials: the same shading graphs bound to the
  // combine's output, which is already fused and in the canonical layout, so
  // there is no shader fork — only a texture. Kept separate so the shipped
  // table literal above is untouched.
  const surfMatsStream = {
    overlay: makeOverlayMat(perStreamField.texture),
    depth: makeDepthMat(perStreamField.texture),
  };
  // LAB DIAGNOSTIC (setStreamDebug): pass the combine's raw output straight to
  // the canvas, unshaded, so a capture can see the packed channels as colour.
  const streamDebugFn = wgslFn(`fn gooStreamDebug(
  streamTex: texture_2d<f32>,
  texCoord: vec2<f32>,
  flipY: f32
) -> vec4<f32> {
  var st = texCoord;
  if (flipY > 0.5) { st.y = 1.0 - st.y; }
  let dims = vec2<f32>(textureDimensions(streamTex, 0));
  let maxP = vec2<i32>(dims) - vec2<i32>(1, 1);
  let px = clamp(vec2<i32>(floor(st * dims)), vec2<i32>(0, 0), maxP);
  return textureLoad(streamTex, px, 0);
}`);
  const streamDebugMat = new MeshBasicNodeMaterial();
  streamDebugMat.colorNode = streamDebugFn({
    streamTex: texture(perStreamField.texture),
    texCoord: uv(),
    flipY: uFlipY,
  }) as never;
  streamDebugMat.depthWrite = false;
  streamDebugMat.depthTest = false;
  streamDebugMat.fog = false;

  // ---------------------------------------------------------------
  // SMOOTH reconstruction materials (candidate). Same modes, same uniform
  // NODES, same shading family as surfMats — only the field reconstruction
  // and the coverage alpha differ. OVERLAY keeps depth test/write off (its
  // whole contract); DEPTH alpha-blends the coverage and keeps depth TEST on
  // but turns depth WRITE off, so a partially covered fringe cannot stamp a
  // depth that rejects the scene behind it. There is deliberately no
  // density-resolution smooth variant: surfaceLow's single alpha slot already
  // carries depth in depth mode, and the candidate reports the full-res
  // composite instead of sharing a channel silently.
  // ---------------------------------------------------------------
  const surfaceSmoothFn = wgslFn(GOO_SURFACE_SMOOTH_WGSL);
  const coverageSmoothFn = wgslFn(GOO_COVERAGE_SMOOTH_WGSL);

  function shadeSmoothOf(densTexture: THREE.Texture): Swizzled {
    return surfaceSmoothFn({
      densTex: texture(densTexture),
      texCoord: uv(),
      flipY: uFlipY,
      lightDir: rig.lightDir,
      keyColor: rig.keyColor,
      lightCfg: rig.lightCfg,
      camWorld: uCamWorld,
      camCfg: uCamCfg,
      gooCfg: vec3(uThresh, uEdge, uLegacy),
      gooCfg2: vec4(uAbsorb, uSpec, uGloss, uRim),
      organColor: uOrganColor,
      shadowRed: uShadowRed,
      normalMode: uNormalMode,
      coverageTexels: uCoverageTexels,
    }) as unknown as Swizzled;
  }

  function coverageSmoothOf(densTexture: THREE.Texture): Swizzled {
    return coverageSmoothFn({
      densTex: texture(densTexture),
      texCoord: uv(),
      flipY: uFlipY,
      gooCfg: vec3(uThresh, uEdge, uLegacy),
      coverageTexels: uCoverageTexels,
    }) as unknown as Swizzled;
  }

  function makeSmoothOverlayMat(densTexture: THREE.Texture): MeshBasicNodeMaterial {
    const shaded = shadeSmoothOf(densTexture);
    const cov = coverageSmoothOf(densTexture);
    const m = new MeshBasicNodeMaterial();
    m.colorNode = vec4(shaded.xyz as never, cov.w as never);
    m.depthWrite = false;
    m.depthTest = false;
    m.transparent = true;
    m.fog = false;
    return m;
  }

  function makeSmoothDepthMat(densTexture: THREE.Texture): MeshBasicNodeMaterial {
    const shaded = shadeSmoothOf(densTexture);
    const cov = coverageSmoothOf(densTexture);
    const m = new MeshBasicNodeMaterial();
    m.colorNode = vec4(shaded.xyz as never, cov.w as never);
    m.depthNode = shaded.w as never;
    // depthWrite OFF on purpose: coverage is partial at the silhouette, and a
    // fringe depth write would occlude the scene behind it. The depth TEST is
    // what preserves occlusion against walls and bodies.
    m.depthWrite = false;
    m.depthTest = true;
    m.transparent = true;
    m.fog = false;
    return m;
  }

  const smoothSurfMats = {
    overlay: { raw: makeSmoothOverlayMat(target.texture), blur: makeSmoothOverlayMat(blurB.texture) },
    depth: { raw: makeSmoothDepthMat(target.texture), blur: makeSmoothDepthMat(blurB.texture) },
  };
  // PER-STREAM smooth variants — see surfMatsStream.
  const smoothSurfMatsStream = {
    overlay: makeSmoothOverlayMat(perStreamField.texture),
    depth: makeSmoothDepthMat(perStreamField.texture),
  };

  // ---------------------------------------------------------------
  // REFERENCE-ONLY LAYER MATERIALS (selective shutter blur, task 1).
  //
  // Same shading graphs as the surface materials, but the fragment writes
  // WORKING-LINEAR PREMULTIPLIED colour + coverage and blends One/One, so a
  // caller can accumulate N exposure samples into a half-float target and
  // divide once. depthNode routes the reconstructed depth into the hardware
  // depth test against the FROZEN scene depth the caller pre-loaded; depth
  // WRITE stays off so a translucent streak never stamps an opaque depth.
  //
  // This is deliberately NOT reachable from the shipped render() path: it is
  // a quality oracle for the lab, not a shipping frame cost.
  // ---------------------------------------------------------------
  function makeLayerMat(densTexture: THREE.Texture, smooth: boolean): MeshBasicNodeMaterial {
    const m = new MeshBasicNodeMaterial();
    if (smooth) {
      const shaded = shadeSmoothOf(densTexture);
      const cov = coverageSmoothOf(densTexture);
      m.colorNode = vec4(mul(shaded.xyz as never, cov.w as never) as never, cov.w as never);
      m.depthNode = shaded.w as never;
    } else {
      const shaded = shadeOf(densTexture);
      const a = alphaFn({
        densTex: texture(densTexture),
        texCoord: uv(),
        flipY: uFlipY,
        gooCfg: vec3(uThresh, uEdge, uLegacy),
      }) as unknown as Swizzled;
      m.colorNode = vec4(mul(shaded.xyz as never, a.w as never) as never, a.w as never);
      m.depthNode = shaded.w as never;
    }
    m.depthWrite = false;
    m.depthTest = true;
    m.transparent = true;
    m.blending = THREE.AdditiveBlending;
    m.premultipliedAlpha = true;
    m.fog = false;
    return m;
  }

  const layerMats = {
    original: { raw: makeLayerMat(target.texture, false), blur: makeLayerMat(blurB.texture, false) },
    smooth: { raw: makeLayerMat(target.texture, true), blur: makeLayerMat(blurB.texture, true) },
  };

  return {
    surfMats, surfMatsStream, smoothSurfMats, smoothSurfMatsStream, streamDebugMat,
    layerMats, shadeOf, makeOverlayMat,
  };
}

export type SurfaceMaterials = ReturnType<typeof createSurfaceMaterials>;
