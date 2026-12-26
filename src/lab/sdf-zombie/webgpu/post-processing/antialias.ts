// src/lab/sdf-zombie/webgpu/post-processing/antialias.ts
//
// Apply FXAA and manage the separate display-space smear history.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { wgslFn, texture, uv, vec4, uniform } from 'three/tsl';
import type { Fullscreen, Swizzled } from './fullscreen';
import type { PostTargets } from './targets';
import { POST_AA_DEFAULTS, POST_AA_SMEAR_MAX } from './tuning';
import { POST_AA_FXAA_WGSL, POST_AA_BLEND_WGSL } from './antialias.wgsl';

export function createAntialias(screen: Fullscreen, targets: PostTargets) {
  const { quadScene, draw } = screen;
  const { sceneTarget, fxaaTarget, histA, histB } = targets;

  let fxaaOn: boolean = POST_AA_DEFAULTS.fxaa;
  const uSmear = uniform(POST_AA_DEFAULTS.smear);
  // x = effective smear, y = current frame arrives display-encoded.
  const uBlendCfg = uniform(new THREE.Vector2(0, 0));
  /** The history buffer the next frame's blend READS (the other is written). */
  let histRead = histA;
  let histWrite = histB;
  /** False while the history holds a stale/garbage frame — seeds at smear 0. */
  let historyValid = false;
  // The blend's cur/hist and the blit's src vary per frame (FXAA crossing,
  // history ping-pong), and a texture binding is baked per material — so
  // these nodes are created once and their .value is swapped before the
  // pass. Same number of materials as a static wiring, no render-list churn.
  const blendCurTex = texture(sceneTarget.texture);
  const blendHistTex = texture(histA.texture);
  // The FXAA input is a NAMED node (not an inline texture()) because the
  // SSCS stage can sit in front of it: when it runs, FXAA must read
  // sscsTarget's output, so render() swaps .value exactly like blendCurTex.
  // Otherwise use the shutter result, falling back to the captured scene.
  const fxaaSrcTex = texture(sceneTarget.texture);
  const fxaaOut = wgslFn(POST_AA_FXAA_WGSL)({
    srcTex: fxaaSrcTex,
    texCoord: uv(),
  }) as unknown as Swizzled;
  const fxaaMat = new MeshBasicNodeMaterial();
  fxaaMat.name = 'post:fxaa';
  fxaaMat.colorNode = vec4(fxaaOut.xyz as never, 1.0);
  fxaaMat.depthWrite = false;
  fxaaMat.depthTest = false;
  fxaaMat.fog = false;
  const fxaaScene = quadScene(fxaaMat);

  const blendOut = wgslFn(POST_AA_BLEND_WGSL)({
    curTex: blendCurTex,
    histTex: blendHistTex,
    texCoord: uv(),
    cfg: uBlendCfg,
  }) as unknown as Swizzled;
  const blendMat = new MeshBasicNodeMaterial();
  blendMat.name = 'post:smear';
  blendMat.colorNode = vec4(blendOut.xyz as never, 1.0);
  blendMat.depthWrite = false;
  blendMat.depthTest = false;
  blendMat.fog = false;
  const blendScene = quadScene(blendMat);

  return {
    get fxaa() { return fxaaOn; },
    get smear() { return uSmear.value; },
    setFxaa(on: boolean) { fxaaOn = on; },
    setSmear(v: number) { uSmear.value = Math.max(0, Math.min(POST_AA_SMEAR_MAX, v)); },
    resetHistory() { historyValid = false; },
    applyFxaa(src: THREE.RenderTarget, dst = fxaaTarget) {
      fxaaSrcTex.value = src.texture;
      draw('post:fxaa', fxaaScene, dst);
      return dst;
    },
    blend(src: THREE.RenderTarget, srcIsDisplay: boolean, smear: number) {
      blendCurTex.value = src.texture;
      blendHistTex.value = histRead.texture;
      uBlendCfg.value.set(historyValid ? smear : 0, srcIsDisplay ? 1 : 0);
      draw('post:smear', blendScene, histWrite);
      const t = histRead;
      histRead = histWrite;
      histWrite = t;
      historyValid = true;
      return histRead;
    },
  };
}
