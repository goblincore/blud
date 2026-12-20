// src/lab/sdf-zombie/webgpu/goo/targets.ts
//
// Allocate half-float targets for additive density, separable blur and optional stream fusion.

import * as THREE from 'three/webgpu';

// Half-float supports additive blending without the optional float32-blendable
// feature. Density sums stay in the tens, so the G/R depth ratio fits comfortably.

export function createGooTargets() {
  // ---------------------------------------------------------------
  // Density target. Half-float for blendability, no depth
  // (nothing in the accumulation ever depth-tests), nearest because every
  // fetch is an integer textureLoad.
  // ---------------------------------------------------------------
  const target = new THREE.RenderTarget(1, 1, {
    depthBuffer: false,
    type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });

  // The blur ping-pong pair: horizontal reads the density target and writes
  // blurA, vertical reads blurA and writes blurB, the surface reads blurB.
  // Never sampled with blending and never read while written, so they take
  // the density target's own options verbatim (half-float, nearest, no
  // depth) and live at its exact size — one blur texel is one density texel.
  const blurOpts = {
    depthBuffer: false,
    type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  } as const;
  const blurA = new THREE.RenderTarget(1, 1, blurOpts);
  const blurB = new THREE.RenderTarget(1, 1, blurOpts);

  // PER-STREAM FUSION targets (blood-per-stream spike). `streamTarget` packs
  // up to three source densities into RGB (see GOO_STREAM_CHANNELS); the pair
  // beneath it is its own separable blur, so each stream is fused with itself
  // BEFORE any cross-stream decision. `perStreamField` is the combine's output
  // in the canonical layout the surface pass already reads, so the shipped
  // surface materials need only a texture swap, no shader fork. All four are
  // allocated eagerly (cheap, half-res) but only cleared/rendered while the
  // experiment is on, so the shipped frame is untouched.
  const streamTarget = new THREE.RenderTarget(1, 1, blurOpts);
  const streamBlurA = new THREE.RenderTarget(1, 1, blurOpts);
  const streamBlurB = new THREE.RenderTarget(1, 1, blurOpts);
  const perStreamField = new THREE.RenderTarget(1, 1, blurOpts);

  return { target, blurA, blurB, streamTarget, streamBlurA, streamBlurB, perStreamField };
}

export type GooTargets = ReturnType<typeof createGooTargets>;
