// src/lab/sdf-zombie/webgpu/goo/uniforms.ts
//
// Create one set of live camera, lighting and coverage controls shared across material variants.

import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { GOO_TUNING } from './tuning';

/** three 0.185 types wgslFn's result as a plain Node; this keeps the swizzles honest. */
export type Swizzled = { xyz: unknown; w: unknown };

export function createGooUniforms() {
  // Same backend property sdf-layer pinned: render targets come back
  // y-inverted relative to the canvas, flipped on with a uniform so a future
  // three can be corrected from the console rather than the source.
  const uFlipY = uniform(1);
  // Separate orientation uniform for the per-stream COMBINE, whose single
  // target-to-target pass needs a pre-flip the two-pass blur chain does not
  // (see GOO_STREAM_COMBINE_WGSL). Default 1 = flip, the correct orientation.
  const uStreamFlipY = uniform(1);
  // LAB DIAGNOSTIC ONLY (setStreamDebug): makes the combine emit the raw
  // per-stream channels instead of the combined field; the surface pass then
  // draws them straight. Default 0 = the real field.
  const uStreamDebug = uniform(0);
  const uThresh = uniform(GOO_TUNING.threshold);
  // Matches the march's lodCfg.y default (legacy gamma ON) — lab-main's
  // setLegacyGamma drives both together.
  const uLegacy = uniform(1);
  const uEdge = uniform(GOO_TUNING.edge);
  const uBlurPx = uniform(GOO_TUNING.blurPx);
  const uAbsorb = uniform(GOO_TUNING.absorb);
  const uSpec = uniform(GOO_TUNING.spec);
  const uGloss = uniform(GOO_TUNING.gloss);
  const uRim = uniform(GOO_TUNING.rim);
  const uShadowRed = uniform(GOO_TUNING.shadowRed);
  // The organ colour the gut fraction lerps toward (organs r3) — the same
  // pale salmon the flesh presets carry as organColor, so the spilled rope
  // and the cavity viscera read as one material.
  const uOrganColor = uniform(new THREE.Vector3(0.72, 0.32, 0.30));
  const uNormalMode = uniform(GOO_TUNING.surfaceNormals ? 1 : 0);
  const uCamWorld = uniform(new THREE.Matrix4());
  // x tan(halfFovY), y aspect, z near, w far.
  const uCamCfg = uniform(new THREE.Vector4(1, 1, 0.1, 200));
  // Density texels per OUTPUT pixel. The smooth coverage ramp is divided by
  // this so the silhouette feather is one output pixel wide at any
  // density-resolution setting; the original path never reads it.
  const uCoverageTexels = uniform(1);

  return {
    uFlipY, uStreamFlipY, uStreamDebug, uThresh, uLegacy, uEdge, uBlurPx, uAbsorb, uSpec,
    uGloss, uRim, uShadowRed, uOrganColor, uNormalMode, uCamWorld, uCamCfg, uCoverageTexels,
  };
}

export type GooUniforms = ReturnType<typeof createGooUniforms>;
