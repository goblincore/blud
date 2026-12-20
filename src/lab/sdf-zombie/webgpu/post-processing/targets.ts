// src/lab/sdf-zombie/webgpu/post-processing/targets.ts
//
// Allocate, resize and initialize the scene, effect and history targets at their required resolutions.

import * as THREE from 'three/webgpu';
import type { Fullscreen } from './fullscreen';

export function createPostTargets() {
  // HalfFloatType on every target — measured, not speculative: the capture
  // holds WORKING-space values (no output transform off-canvas), and the
  // lab's dark background (0x1a1116) is ~0.01 in linear, which unorm8
  // resolves to TWO counts — the encode round-trip then shifts every dark
  // pixel by ~8 display levels (background read back as 34,22,22 instead of
  // 26,17,22). Half float keeps the dark end exact, and rgba16float is the
  // one float format WebGPU guarantees blendable (the polygonal pass blends
  // blood billboards into sceneTarget). The single 8-bit quantisation still
  // happens exactly where it did before: at the canvas, post-encode.
  const sceneTarget = new THREE.RenderTarget(1, 1, {
    depthBuffer: true,
    type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  // SAMPLEABLE scene depth for the SSCS stage — a plain depthBuffer is an
  // attachment, not a texture (the fieldFull precedent in sdf-layer.ts, which
  // documents exactly this). Textures.updateRenderTarget resizes a user
  // DepthTexture alongside the target, so refit() needs no extra handling.
  sceneTarget.depthTexture = new THREE.DepthTexture(1, 1);
  const passOpts = {
    depthBuffer: false,
    type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  } as const;
  const fxaaTarget = new THREE.RenderTarget(1, 1, passOpts);
  // The history ping-pong: each frame's blend reads one and writes the
  // other, so no pass ever samples a target written in its own scope.
  const histA = new THREE.RenderTarget(1, 1, passOpts);
  const histB = new THREE.RenderTarget(1, 1, passOpts);

  // --- VHS stage (default OFF) -----------------------------------------
  // The VHS INPUT history is a SECOND ping-pong pair, deliberately NOT
  // histA/histB. The VHS motion gate compares the current frame against the
  // previous INPUT; if prevTex were the pass's own output, the previous
  // frame's chroma split alone would exceed motionThreshold near every edge
  // and latch the gate on. The pair is LinearFilter rather than the smear
  // pair's NearestFilter, for a hard binding reason: three refuses to emit a
  // `<tex>_sampler` for a nearest/nearest target (WGSLNodeBuilder
  // .isUnfilterable), and POST_VHS_WGSL samples with textureSample at
  // sub-texel warp/chroma offsets — exactly the Phaser source's default
  // linear sampler. rgba16float is filterable in WebGPU, so the sampler is
  // valid. `vhsTarget` is the pass's output; the blit reads it with
  // textureLoad, so its nearest filter is irrelevant.
  const vhsPairOpts = {
    depthBuffer: false,
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  } as const;
  const vhsInA = new THREE.RenderTarget(1, 1, vhsPairOpts);
  const vhsInB = new THREE.RenderTarget(1, 1, vhsPairOpts);
  const vhsTarget = new THREE.RenderTarget(1, 1, passOpts);
  // SSCS output. Colour-only like the VHS target: the pass reads scene
  // depth, it does not write any.
  const sscsTarget = new THREE.RenderTarget(1, 1, passOpts);
  // --- GLOW pair (post-glow.ts), default OFF ----------------------------
  // Half-content-size working targets for the two glow draws, LinearFilter
  // ON PURPOSE and for the same hard reason as the VHS input pair above:
  // POST_GLOW_BLUR_WGSL samples with textureSample, and three emits no
  // `<tex>_sampler` for a nearest/nearest target (WGSLNodeBuilder
  // .isUnfilterable) — the blur would not compile against nearest.
  // rgba16float is filterable in WebGPU, so the sampler is valid. glowA is
  // written once (extract+blur-x) and read once (blur-y-and-add), no
  // ping-pong; glowB is its pair half, allocated so a non-additive variant
  // has somewhere to land without a mid-session reallocation.
  const glowA = new THREE.RenderTarget(1, 1, vhsPairOpts);
  const glowB = new THREE.RenderTarget(1, 1, vhsPairOpts);
  const tongueTarget = new THREE.RenderTarget(1, 1, passOpts);
  // fireTarget is the low-res march (Linear so the resolve can upsample it);
  // round 2b runs the history/resolve at the SAME low resolution (the field is
  // low-frequency, so a full-res resolve only bought pixels) and the composite
  // bilinearly upsamples it into the capture once. The history is a ping-pong
  // because each resolve reads the previous frame and writes the next, never
  // the same target. There is NO separate full-res composite target: the
  // composite blends directly into the capture.
  const fireTarget = new THREE.RenderTarget(1, 1, vhsPairOpts);
  const fireHistA = new THREE.RenderTarget(1, 1, vhsPairOpts);
  const fireHistB = new THREE.RenderTarget(1, 1, vhsPairOpts);

  const fullSize = [sceneTarget, fxaaTarget, histA, histB, vhsInA, vhsInB, vhsTarget, sscsTarget];
  // The tongue pass always writes its target before the composite samples it.
  const initialClears = [...fullSize, glowA, glowB, fireTarget, fireHistA, fireHistB];
  const emptyScene = new THREE.Scene();
  let targetsNeedInit = true;

  function resizeFire(content: { width: number; height: number }, fireResolutionScale: number) {
    // Fire volume: the march runs at resolutionScale of the content size (the
    // field is low-frequency, so 0.5 is invisible and a quarter of the pixels).
    // Round 2b runs the resolve + history pair at the SAME low resolution and
    // upsamples once in the blend-into-capture composite, so all three fire
    // draws shrink with the scale.
    fireTarget.setSize(
      Math.max(1, Math.floor(content.width * fireResolutionScale)),
      Math.max(1, Math.floor(content.height * fireResolutionScale)),
    );
    fireHistA.setSize(fireTarget.width, fireTarget.height);
    fireHistB.setSize(fireTarget.width, fireTarget.height);
  }

  function resize(content: { width: number; height: number }, fireResolutionScale: number) {
    for (const target of fullSize) target.setSize(content.width, content.height);
    tongueTarget.setSize(content.width, content.height);
    resizeFire(content, fireResolutionScale);
    // The glow pair runs at HALF content size: a bloom's footprint is wide
    // relative to one pixel, so the blur does not need full resolution, and
    // the two draws cost a quarter of one each.
    glowA.setSize(Math.max(1, Math.floor(content.width / 2)), Math.max(1, Math.floor(content.height / 2)));
    targetsNeedInit = true;
  }

  function initialize(screen: Fullscreen) {
    if (!targetsNeedInit) return;
    targetsNeedInit = false;
    screen.initialize(initialClears, emptyScene);
  }

  function dispose() {
    for (const target of initialClears) target.dispose();
    tongueTarget.dispose();
  }

  return {
    sceneTarget, fxaaTarget, histA, histB, vhsInA, vhsInB, vhsTarget, sscsTarget,
    glowA, glowB, tongueTarget, fireTarget, fireHistA, fireHistB,
    resize, resizeFire, initialize, dispose,
  };
}

export type PostTargets = ReturnType<typeof createPostTargets>;
