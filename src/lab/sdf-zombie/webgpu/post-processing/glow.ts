// src/lab/sdf-zombie/webgpu/post-processing/glow.ts
//
// Extract and blur bright pixels at half resolution and add the glow in working space.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { wgslFn, texture, uv, vec4, uniform } from 'three/tsl';
import type { Fullscreen, Swizzled } from './fullscreen';
import type { PostTargets } from './targets';
import { POST_GLOW_EXTRACT_WGSL, POST_GLOW_BLUR_WGSL } from '../post-glow';

export function createGlow(screen: Fullscreen, targets: PostTargets) {
  const { quadScene, draw, composite } = screen;
  const { sceneTarget, glowA } = targets;

  // --- GLOW state (post-glow.ts). Inert while `glowOn` is false — the
  // factory default — so the parity path never binds either glow material.
  // The extract reads whatever the chain currently holds (swapped per frame,
  // the blendCurTex pattern); the blur always reads glowA, which never
  // changes, so its texture node is bound once.
  let glowOn = false;
  let glowGain = 0;
  let glowThreshold = 0.75;
  // Per-draw cfg, x = knee threshold, y/z = one GLOW-target texel as UV,
  // w = gain (applied by the blur draw only).
  const uGlowExtractCfg = uniform(new THREE.Vector4(0, 0, 0, 0));
  const uGlowBlurCfg = uniform(new THREE.Vector4(0, 0, 0, 0));
  // The GLOW passes. Extract: bright-pass + blur-x off the current chain
  // source into glowA. Blur: blur-y off glowA, ADDITIVE into the capture —
  // AdditiveBlending is (SrcAlpha, One) non-premultiplied on this backend
  // (explosion-vfx.ts read the factors out of the build), and alpha is 1, so
  // rgb * cfg.w lands over the frame the capture already holds. The additive
  // draw must run with autoClear off (render() does the blit's dance): a
  // clear would wipe the frame from under the glow.
  const glowExtractSrcTex = texture(sceneTarget.texture);
  const glowExtractOut = wgslFn(POST_GLOW_EXTRACT_WGSL)({
    srcTex: glowExtractSrcTex,
    texCoord: uv(),
    cfg: uGlowExtractCfg,
  }) as unknown as Swizzled;
  const glowExtractMat = new MeshBasicNodeMaterial();
  glowExtractMat.name = 'post:glow-extract';
  glowExtractMat.colorNode = vec4(glowExtractOut.xyz as never, 1.0);
  glowExtractMat.depthWrite = false;
  glowExtractMat.depthTest = false;
  glowExtractMat.fog = false;
  const glowExtractScene = quadScene(glowExtractMat);

  const glowBlurTex = texture(glowA.texture);
  const glowBlurOut = wgslFn(POST_GLOW_BLUR_WGSL)({
    glowTex: glowBlurTex,
    glowSamp: glowBlurTex,
    texCoord: uv(),
    cfg: uGlowBlurCfg,
  }) as unknown as Swizzled;
  const glowBlurMat = new MeshBasicNodeMaterial();
  glowBlurMat.name = 'post:glow-blur';
  glowBlurMat.colorNode = vec4(glowBlurOut.xyz as never, 1.0);
  glowBlurMat.depthWrite = false;
  glowBlurMat.depthTest = false;
  glowBlurMat.fog = false;
  glowBlurMat.blending = THREE.AdditiveBlending;
  const glowBlurScene = quadScene(glowBlurMat);

  return {
    get enabled() { return glowOn; },
    render(src: THREE.RenderTarget) {
      if (!glowOn || glowGain <= 0) return;
      const gw = Math.max(1, glowA.width);
      const gh = Math.max(1, glowA.height);
      glowExtractSrcTex.value = src.texture;
      uGlowExtractCfg.value.set(glowThreshold, 1 / gw, 1 / gh, glowGain);
      draw('post:glow-extract', glowExtractScene, glowA);
      uGlowBlurCfg.value.set(glowThreshold, 1 / gw, 1 / gh, glowGain);
      composite('post:glow-blur', glowBlurScene, src);
    },
    // --- GLOW (post-glow.ts), default OFF; the flame lab feeds it from its
    // live burn tuning every frame. Non-finite arguments fall back rather
    // than poisoning the uniforms.
    setGlow(on: boolean, gain = 0, threshold = 0.75) {
      glowOn = on;
      glowGain = Number.isFinite(gain) ? Math.max(0, gain) : 0;
      glowThreshold = Number.isFinite(threshold) ? Math.max(0, threshold) : 0.75;
    },
  };
}
