// src/lab/sdf-zombie/webgpu/post-processing/tongues.ts
//
// Build the flame tongue mask from depth and blend it back into the captured scene.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { wgslFn, texture, uv, vec4, uniform } from 'three/tsl';
import type { Fullscreen, Swizzled } from './fullscreen';
import type { PostTargets } from './targets';
import { POST_TONGUES_WGSL, type TongueFrame } from '../post-tongues';
import { POST_AA_COPY_WGSL } from './antialias.wgsl';

export function createTongues(screen: Fullscreen, targets: PostTargets) {
  const { quadScene, draw, composite } = screen;
  const { sceneTarget, tongueTarget } = targets;

  // --- TONGUES state (post-tongues.ts). Inert while `tonguesOn` is false —
  // the factory default — so the parity path never binds the material. The
  // burn-mask slot starts on an OWNED 1x1 fallback (rgb 0 = no burn) and is
  // repointed ONCE at host boot by setBurnMaskTexture.
  let tonguesOn = false;
  const tongueBurnFallback = new THREE.DataTexture(
    new Float32Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.FloatType,
  );
  tongueBurnFallback.needsUpdate = true;
  const tongueBurnTex = texture(tongueBurnFallback);
  const uTongueUp = uniform(new THREE.Vector2(0, -1));
  // cfg0 = (stepPx, near, far, fovTan); cfg1 = (ragged, rise, gain, lean);
  // cfg2 = (refDepthM, lengthM, time, spare) — the packing POST_TONGUES_WGSL reads.
  const uTongueCfg0 = uniform(new THREE.Vector4(0, 0.05, 60, 1));
  const uTongueCfg1 = uniform(new THREE.Vector4(0, 0, 0, 0));
  const uTongueCfg2 = uniform(new THREE.Vector4(3, 0.45, 0, 0));
  // The pass READS sceneTarget.depthTexture, so it can NOT write into
  // sceneTarget: WebGPU forbids one subresource being both a render
  // attachment and a binding in the same pass, and sceneTarget's depth is
  // always an attachment (its depthTexture). Every other pass in this chain
  // obeys the same "never sample what you write" rule by writing its own
  // target; the tongues do too, and a second additive draw lands the result in
  // the capture. Writing straight into sceneTarget made the whole pass a
  // validation no-op — its taps read zero and nothing appeared.
  const tongueOut = wgslFn(POST_TONGUES_WGSL)({
    burnTex: tongueBurnTex,
    depthTex: texture(sceneTarget.depthTexture!),
    texCoord: uv(),
    upPx: uTongueUp,
    cfg0: uTongueCfg0,
    cfg1: uTongueCfg1,
    cfg2: uTongueCfg2,
  }) as unknown as Swizzled;
  const tongueMat = new MeshBasicNodeMaterial();
  tongueMat.name = 'post:tongues';
  tongueMat.colorNode = vec4(tongueOut.xyz as never, 1.0);
  tongueMat.depthWrite = false;
  tongueMat.depthTest = false;
  tongueMat.fog = false;
  // The shaping pass WRITES its value (the quad covers every pixel); only the
  // composite below is additive. Additive here would fold the target's clear
  // colour — the lab background — into every frame the technique is on.
  tongueMat.blending = THREE.NoBlending;
  const tongueScene = quadScene(tongueMat);

  // The additive composite of tongueTarget into the capture. POST_AA_COPY_WGSL
  // is the module's textureLoad copy (no sampler needed), and its entry flip
  // cancels the pass's own read flip, so the flame lands exactly where it was
  // shaped. Drawn into sceneTarget with autoClear off.
  const tongueCompositeOut = wgslFn(POST_AA_COPY_WGSL)({
    srcTex: texture(tongueTarget.texture),
    texCoord: uv(),
  }) as unknown as Swizzled;
  const tongueCompositeMat = new MeshBasicNodeMaterial();
  tongueCompositeMat.name = 'post:tongues-composite';
  tongueCompositeMat.colorNode = vec4(tongueCompositeOut.xyz as never, 1.0);
  tongueCompositeMat.depthWrite = false;
  tongueCompositeMat.depthTest = false;
  tongueCompositeMat.fog = false;
  tongueCompositeMat.blending = THREE.AdditiveBlending;
  const tongueCompositeScene = quadScene(tongueCompositeMat);

  return {
    get enabled() { return tonguesOn; },
    render() {
      draw('post:tongues', tongueScene, tongueTarget);
      composite('post:tongues-composite', tongueCompositeScene, sceneTarget);
    },
    // --- TONGUES (post-tongues.ts), default OFF. The per-frame feed is the
    // whole state (see the interface); non-finite fields fall back to the
    // last good values rather than poisoning the uniforms.
    setTongues(on: boolean, u?: TongueFrame) {
      tonguesOn = on && u !== undefined;
      if (!u) return;
      if (Number.isFinite(u.upX) && Number.isFinite(u.upY) && (u.upX !== 0 || u.upY !== 0)) {
        const l = Math.hypot(u.upX, u.upY);
        uTongueUp.value.set(u.upX / l, u.upY / l);
      }
      if (Number.isFinite(u.stepPx) && u.stepPx > 0) uTongueCfg0.value.x = u.stepPx;
      if (Number.isFinite(u.near) && u.near > 0) uTongueCfg0.value.y = u.near;
      if (Number.isFinite(u.far) && u.far > (uTongueCfg0.value.y)) uTongueCfg0.value.z = u.far;
      if (Number.isFinite(u.fovTan) && u.fovTan > 0) uTongueCfg0.value.w = u.fovTan;
      if (Number.isFinite(u.refDepthM) && u.refDepthM > 0) uTongueCfg2.value.x = u.refDepthM;
      if (Number.isFinite(u.length) && u.length > 0) uTongueCfg2.value.y = u.length;
      if (Number.isFinite(u.time)) uTongueCfg2.value.z = u.time;
      if (Number.isFinite(u.ragged)) uTongueCfg1.value.x = Math.min(1, Math.max(0, u.ragged));
      if (Number.isFinite(u.rise)) uTongueCfg1.value.y = Math.min(8, Math.max(0, u.rise));
      if (Number.isFinite(u.gain)) uTongueCfg1.value.z = Math.min(4, Math.max(0, u.gain));
      if (Number.isFinite(u.lean)) uTongueCfg1.value.w = Math.min(1, Math.max(0, u.lean));
    },
    /** Repoint the burn-mask slot at the march's fourth attachment — ONCE at
     *  host boot (the sscsFleshTex trap: one owned node, one rebind). */
    setBurnMaskTexture(t: THREE.Texture | null) { tongueBurnTex.value = t ?? tongueBurnFallback; },
    dispose() { tongueBurnFallback.dispose(); },
  };
}
