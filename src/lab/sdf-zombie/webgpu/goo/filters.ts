// src/lab/sdf-zombie/webgpu/goo/filters.ts
//
// Bind the horizontal and vertical blur passes and the optional per-stream combine pass.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { texture, uv, vec2, vec4, wgslFn } from 'three/tsl';
import { GOO_BLUR_WGSL, GOO_STREAM_COMBINE_WGSL } from './filters.wgsl';
import type { GooTargets } from './targets';
import type { GooUniforms, Swizzled } from './uniforms';

export function createGooFilters(targets: GooTargets, uniforms: GooUniforms) {
  const { target, blurA, blurB, streamTarget, streamBlurA, streamBlurB } = targets;
  const { uBlurPx, uStreamFlipY, uStreamDebug } = uniforms;
  // ---------------------------------------------------------------
  // Blur passes: one fullscreen quad PER DIRECTION (swapping materials on a
  // shared quad every frame would dirty three's render lists for nothing),
  // horizontal density→blurA then vertical blurA→blurB. Opaque full-viewport
  // writes: no blending, nothing depends on the clear colour. The filtered
  // .w IS written back (organs r3): the gut mask rides the field's .a and
  // must survive the blur, which filters all four channels with the same
  // weights — a constant 1 here would repaint every blurred pixel as full
  // gut. No premultiplied-alpha concern: these materials are opaque, so the
  // fragment output lands in the target unblended.
  // ---------------------------------------------------------------
  const blur = wgslFn(GOO_BLUR_WGSL);
  function makeBlurMat(
    srcTexture: THREE.Texture, dirX: number, dirY: number,
  ): MeshBasicNodeMaterial {
    const blurred = blur({
      srcTex: texture(srcTexture),
      texCoord: uv(),
      dir: vec2(dirX, dirY),
      sigma: uBlurPx,
    }) as unknown as Swizzled;
    const m = new MeshBasicNodeMaterial();
    m.colorNode = vec4(blurred.xyz as never, 1.0);
    m.depthWrite = false;
    m.depthTest = false;
    m.fog = false;
    return m;
  }
  const blurHMat = makeBlurMat(target.texture, 1, 0);
  const blurVMat = makeBlurMat(blurA.texture, 0, 1);

  /** A fullscreen quad scene for a blur direction (or the composite). */
  function fullscreenScene(mat: MeshBasicNodeMaterial): {
    scene: THREE.Scene; quad: THREE.Mesh;
  } {
    const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    q.frustumCulled = false;
    const s = new THREE.Scene();
    s.add(q);
    return { scene: s, quad: q };
  }
  const blurH = fullscreenScene(blurHMat);
  const blurV = fullscreenScene(blurVMat);

  // PER-STREAM blur + combine (blood-per-stream spike). The blur pair mirrors
  // the canonical one but follows the stream target; the combine material
  // reads the two fields that match the current blur setting (blurred or raw)
  // and writes `perStreamField` in the canonical layout. None of these run
  // unless setPerStream(true).
  const streamBlurHMat = makeBlurMat(streamTarget.texture, 1, 0);
  const streamBlurVMat = makeBlurMat(streamBlurA.texture, 0, 1);
  const streamBlurH = fullscreenScene(streamBlurHMat);
  const streamBlurV = fullscreenScene(streamBlurVMat);

  const combineFn = wgslFn(GOO_STREAM_COMBINE_WGSL);
  function makeCombineMat(canonTexture: THREE.Texture, streamTexture: THREE.Texture): MeshBasicNodeMaterial {
    const m = new MeshBasicNodeMaterial();
    m.colorNode = combineFn({
      canonTex: texture(canonTexture),
      streamTex: texture(streamTexture),
      texCoord: uv(),
      flipY: uStreamFlipY,
      debug: uStreamDebug,
    }) as never;
    m.depthWrite = false;
    m.depthTest = false;
    m.fog = false;
    return m;
  }
  const combineBlurMat = makeCombineMat(blurB.texture, streamBlurB.texture);
  const combineRawMat = makeCombineMat(target.texture, streamTarget.texture);
  const combineBlur = fullscreenScene(combineBlurMat);
  const combineRaw = fullscreenScene(combineRawMat);

  function dispose() {
    blurH.quad.geometry.dispose();
    blurV.quad.geometry.dispose();
    blurHMat.dispose();
    blurVMat.dispose();
    streamBlurH.quad.geometry.dispose();
    streamBlurV.quad.geometry.dispose();
    streamBlurHMat.dispose();
    streamBlurVMat.dispose();
    combineBlur.quad.geometry.dispose();
    combineRaw.quad.geometry.dispose();
    combineBlurMat.dispose();
    combineRawMat.dispose();
  }
  return { blurH, blurV, streamBlurH, streamBlurV, combineBlur, combineRaw, dispose };
}
