// src/lab/sdf-zombie/webgpu/post-processing/fire-volume.ts
//
// March fire capsules, resolve temporal fire history and supply the heat texture to the final blit.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { wgslFn, texture, texture3D, storage, uv, uniform } from 'three/tsl';
import type { Fullscreen, Swizzled } from './fullscreen';
import type { PostTargets } from './targets';
import {
  FIRE_VOLUME_MARCH_WGSL, FIRE_VOLUME_RESOLVE_WGSL, FIRE_VOLUME_COMPOSITE_WGSL,
  type FireVolumeFrame,
} from '../fire-volume.wgsl';
import { getCurlTexture } from '../curl-volume-node';
import {
  FIRE_CAPSULE_STRIDE, FIRE_VOLUME_MAX_CAPSULES,
} from '../fire-volume-pack';
import { computeRenderSize } from '../lab-renderer';

export function createFireVolume(screen: Fullscreen, targets: PostTargets) {
  const { quadScene, draw, composite } = screen;
  const { sceneTarget, fireTarget, fireHistA, fireHistB } = targets;

  // --- FIRE VOLUME state (fire-volume.wgsl.ts), default OFF -------------
  // Same discipline as the tongues: inert while `fireOn` is false, so the
  // all-off parity path never binds a material. The capsule storage starts
  // zeroed; the curl volume is repointed to the shared singleton (0.7 s CPU
  // build) only when fire is first enabled, so a page that never burns never
  // pays for it.
  let fireOn = false;
  let fireResolutionScale = 0.5;
  let fireHistValid = false;
  let fireCurlLive = false;
  const fireCapsFloats = new Float32Array(FIRE_VOLUME_MAX_CAPSULES * FIRE_CAPSULE_STRIDE);
  const fireCapsAttr = new THREE.StorageBufferAttribute(fireCapsFloats, 4);
  fireCapsAttr.setUsage(THREE.DynamicDrawUsage);
  const fireCapsNode = storage(
    fireCapsAttr, 'vec4', FIRE_VOLUME_MAX_CAPSULES * 3,
  ).toReadOnly();
  // curlFallback decodes to ~0 flow; Linear/Linear because the atlas lesson:
  // three emits no sampler for a nearest/nearest texture and `textureSampleLevel`
  // would silently fall back to an unfiltered binding (or fail to compile).
  const fireCurlFallback = new THREE.Data3DTexture(
    new Uint8Array([128, 128, 128, 255]), 1, 1, 1,
  );
  fireCurlFallback.format = THREE.RGBAFormat;
  fireCurlFallback.type = THREE.UnsignedByteType;
  fireCurlFallback.minFilter = THREE.LinearFilter;
  fireCurlFallback.magFilter = THREE.LinearFilter;
  fireCurlFallback.needsUpdate = true;
  const fireCurlTex = texture3D(fireCurlFallback);
  // Matrices + the packed per-frame record. Nothing here is per-frame ALLOCATED.
  const uFireInvVp = uniform(new THREE.Matrix4());
  const uFirePrevVp = uniform(new THREE.Matrix4());
  const uFireCfg0 = uniform(new THREE.Vector4(32, 1.1, 2.2, 1.2));
  const uFireCfg1 = uniform(new THREE.Vector4(0.35, 0.3, 0.6, 1.6));
  const uFireCfg2 = uniform(new THREE.Vector4(0.6, 0, 0, 0));
  const uFireCfg3 = uniform(new THREE.Vector4(0.85, 0, 0.05, 60));
  // Round 2b's tongue-erosion + smoke-scatter block: the march reads these
  // (the resolve keeps cfg3).
  const uFireCfg4 = uniform(new THREE.Vector4(2.4, 0.5, 0.55, 0.6));
  const uFireCfg5 = uniform(new THREE.Vector4(2.5, 0.12, 0.5, 0.55));
  const uFireCfg6 = uniform(new THREE.Vector4(1.0, 0.4, 0, 0));
  const uFireBoundsMin = uniform(new THREE.Vector4(0, 0, 0, 0));
  const uFireBoundsMax = uniform(new THREE.Vector4(0, 0, 0, 0));
  const uFireNearFar = uniform(new THREE.Vector4(0.05, 60, 0, 0));
  // x = flame streak half-length in UV (tuning streakPx / output height / 2).
  const uFireStreak = uniform(new THREE.Vector4(0, 0, 0, 0));
  // x = heat shimmer amplitude in UV, y = time (s), z = rise band UV, w = on.
  const uFireHeat = uniform(new THREE.Vector4(0, 0, 0.08, 0));
  let fireHistRead = fireHistA;
  let fireHistWrite = fireHistB;
  const fireHistReadTex = texture(fireHistRead.texture);
  const fireResolvedTex = texture(fireHistWrite.texture);

  const fireMarchOut = wgslFn(FIRE_VOLUME_MARCH_WGSL)({
    depthTex: texture(sceneTarget.depthTexture!),
    curlTex: fireCurlTex,
    curlSamp: fireCurlTex,
    caps: fireCapsNode,
    invViewProj: uFireInvVp,
    texCoord: uv(),
    cfg0: uFireCfg0,
    cfg1: uFireCfg1,
    cfg2: uFireCfg2,
    cfg4: uFireCfg4,
    cfg5: uFireCfg5,
    cfg6: uFireCfg6,
    boundsMin: uFireBoundsMin,
    boundsMax: uFireBoundsMax,
    nearFar: uFireNearFar,
  }) as unknown as Swizzled;
  const fireMarchMat = new MeshBasicNodeMaterial();
  fireMarchMat.name = 'post:fire-march';
  // The march already returns vec4(emission, T); wrapping it in vec4(.., 1.0)
  // passed five components (the console's 'exceeds maximum length' warning).
  fireMarchMat.colorNode = fireMarchOut as never;
  fireMarchMat.depthWrite = false;
  fireMarchMat.depthTest = false;
  fireMarchMat.fog = false;
  fireMarchMat.blending = THREE.NoBlending;
  const fireMarchScene = quadScene(fireMarchMat);

  const fireResolveOut = wgslFn(FIRE_VOLUME_RESOLVE_WGSL)({
    fireTex: texture(fireTarget.texture),
    fireSamp: texture(fireTarget.texture),
    histTex: fireHistReadTex,
    histSamp: fireHistReadTex,
    depthTex: texture(sceneTarget.depthTexture!),
    invViewProj: uFireInvVp,
    prevViewProj: uFirePrevVp,
    texCoord: uv(),
    cfg: uFireCfg3,
  }) as unknown as Swizzled;
  const fireResolveMat = new MeshBasicNodeMaterial();
  fireResolveMat.name = 'post:fire-resolve';
  fireResolveMat.colorNode = fireResolveOut as never;
  fireResolveMat.depthWrite = false;
  fireResolveMat.depthTest = false;
  fireResolveMat.fog = false;
  fireResolveMat.blending = THREE.NoBlending;
  const fireResolveScene = quadScene(fireResolveMat);

  // COMPOSITE = the capture blend. src = emission (rgb), srcAlpha = T; with
  // dstFactor = SrcAlpha the target becomes emission + scene * T in place, so
  // this pass never samples the target it writes and no copy draw is needed.
  // Alpha output = T (One/Zero on the alpha channel), as the plan specifies.
  const fireCompositeOut = wgslFn(FIRE_VOLUME_COMPOSITE_WGSL)({
    fireTex: fireResolvedTex,
    fireSamp: fireResolvedTex,
    texCoord: uv(),
    streak: uFireStreak,
  }) as unknown as Swizzled;
  const fireCompositeMat = new MeshBasicNodeMaterial();
  fireCompositeMat.name = 'post:fire-composite';
  fireCompositeMat.colorNode = fireCompositeOut as never;
  fireCompositeMat.depthWrite = false;
  fireCompositeMat.depthTest = false;
  fireCompositeMat.fog = false;
  fireCompositeMat.blending = THREE.CustomBlending;
  fireCompositeMat.blendSrc = THREE.OneFactor;
  fireCompositeMat.blendDst = THREE.SrcAlphaFactor;
  fireCompositeMat.blendEquation = THREE.AddEquation;
  fireCompositeMat.blendSrcAlpha = THREE.OneFactor;
  fireCompositeMat.blendDstAlpha = THREE.ZeroFactor;
  const fireCompositeScene = quadScene(fireCompositeMat);

  return {
    fireResolvedTex, uFireHeat,
    get enabled() { return fireOn; },
    get resolutionScale() { return fireResolutionScale; },
    resetHistory() { fireHistValid = false; },
    // The detail camera scales clip XY by zoom. Undo that scale on the
    // right of inverse VP, then composite the fresh march without advancing
    // or sampling temporal history belonging to the wide camera.
    renderCenter(zoom: number) {
      const matrix = uFireInvVp.value;
      const wide = matrix.clone();
      const prev = fireResolvedTex.value;
      try {
        matrix.scale(new THREE.Vector3(1 / zoom, 1 / zoom, 1));
        draw('post:fire-march', fireMarchScene, fireTarget);
        fireResolvedTex.value = fireTarget.texture;
        composite('post:fire-composite', fireCompositeScene, sceneTarget);
      } finally {
        matrix.copy(wide);
        fireResolvedTex.value = prev;
      }
    },
    render() {
      draw('post:fire-march', fireMarchScene, fireTarget);
      fireHistReadTex.value = fireHistRead.texture;
      draw('post:fire-resolve', fireResolveScene, fireHistWrite);
      fireResolvedTex.value = fireHistWrite.texture;
      composite('post:fire-composite', fireCompositeScene, sceneTarget);
      const fireSwap = fireHistRead;
      fireHistRead = fireHistWrite;
      fireHistWrite = fireSwap;
      fireHistValid = true;
    },
    // --- FIRE VOLUME (fire-volume.wgsl.ts), default OFF. The per-frame record
    // is copied into uniform nodes (no allocation); non-finite numbers fall
    // back to the previous values rather than poisoning the march.
    setFireVolume(on: boolean, u?: FireVolumeFrame) {
      const wasOn = fireOn;
      fireOn = on && u !== undefined;
      if (!fireOn) uFireHeat.value.w = 0;
      if (!u) return;
      if (fireOn && !fireCurlLive) {
        // First enable: repoint the curl slot at the shared singleton (a 0.7 s
        // CPU build), so a page that never burns never pays for it.
        fireCurlTex.value = getCurlTexture();
        fireCurlLive = true;
      }
      const t = u.tuning;
      if (Number.isFinite(t.steps)) uFireCfg0.value.x = Math.max(0, t.steps);
      if (Number.isFinite(t.rise)) uFireCfg0.value.y = Math.max(0, t.rise);
      if (Number.isFinite(t.curlScale) && t.curlScale > 0) uFireCfg0.value.w = t.curlScale;
      if (Number.isFinite(t.curlStrength)) uFireCfg1.value.x = Math.max(0, t.curlStrength);
      if (Number.isFinite(t.lag)) uFireCfg1.value.y = Math.max(0, t.lag);
      if (Number.isFinite(t.lagMaxM)) uFireCfg1.value.z = Math.max(0, t.lagMaxM);
      if (Number.isFinite(t.tempGain)) uFireCfg1.value.w = Math.max(0, t.tempGain);
      if (Number.isFinite(u.capsuleCount)) uFireCfg2.value.y = Math.max(0, u.capsuleCount);
      if (Number.isFinite(u.time)) uFireCfg2.value.z = u.time;
      if (Number.isFinite(u.frame)) uFireCfg2.value.w = u.frame;
      // Round 2b's tongue-erosion block (its smoke block was removed 2026-09-19).
      if (Number.isFinite(t.noiseScale) && t.noiseScale > 0) uFireCfg4.value.x = t.noiseScale;
      if (Number.isFinite(t.noiseStretch) && t.noiseStretch > 0) uFireCfg4.value.y = t.noiseStretch;
      if (Number.isFinite(t.erode)) uFireCfg4.value.z = Math.max(0, t.erode);
      if (Number.isFinite(t.erodeRise) && t.erodeRise > 0) uFireCfg4.value.w = t.erodeRise;
      if (Number.isFinite(t.edgeSharp) && t.edgeSharp > 0) uFireCfg5.value.x = t.edgeSharp;
      if (Number.isFinite(t.coreR) && t.coreR > 0) uFireCfg5.value.y = t.coreR;
      if (Number.isFinite(t.density)) uFireCfg5.value.z = Math.max(0, t.density);
      if (Number.isFinite(t.skin)) uFireCfg5.value.w = Math.min(1, Math.max(0, t.skin));
      if (Number.isFinite(t.headClear)) uFireCfg6.value.x = Math.min(1, Math.max(0, t.headClear));
      if (Number.isFinite(t.headRise)) uFireCfg6.value.y = Math.max(0, t.headRise);
      // History resets on the first frame after enabling, on a host camera
      // jump, and whenever nothing has been written yet (a stale previous
      // frame would smear across a scene change).
      const reset = u.resetHistory === true || !wasOn || !fireHistValid;
      if (Number.isFinite(t.history)) uFireCfg3.value.x = Math.min(0.97, Math.max(0, t.history));
      uFireCfg3.value.y = reset ? 1 : 0;
      if (Number.isFinite(u.near) && u.near > 0) uFireCfg3.value.z = u.near;
      if (Number.isFinite(u.far) && u.far > 0) uFireCfg3.value.w = u.far;
      uFireBoundsMin.value.set(u.boundsMin[0], u.boundsMin[1], u.boundsMin[2], 0);
      uFireBoundsMax.value.set(u.boundsMax[0], u.boundsMax[1], u.boundsMax[2], 0);
      uFireNearFar.value.set(uFireCfg3.value.z, uFireCfg3.value.w, 0, 0);
      {
        const outH = Math.max(1, fireTarget.height / Math.max(fireResolutionScale, 1e-3));
        const sp = Number.isFinite(t.streakPx) ? Math.max(0, t.streakPx) : 0;
        uFireStreak.value.set(sp / outH / 2, 0, 0, 0);
        const hp = Number.isFinite(t.heatPx) ? Math.max(0, t.heatPx) : 0;
        uFireHeat.value.set(hp / outH, u.time, 0.08, hp > 0 ? 1 : 0);
      }
      uFireInvVp.value.copy(u.invViewProj);
      uFirePrevVp.value.copy(u.prevViewProj);
      // resolutionScale is live; a change resizes the low-res march target AND
      // its history pair (both run at the same scale in round 2b).
      if (Number.isFinite(t.resolutionScale) && t.resolutionScale > 0
        && t.resolutionScale !== fireResolutionScale) {
        fireResolutionScale = t.resolutionScale;
        const c = computeRenderSize(window.innerWidth, window.innerHeight);
        targets.resizeFire(c, fireResolutionScale);
        fireHistValid = false;
      }
    },
    setFireVolumeData(buf: Float32Array) {
      const n = Math.min(buf.length, fireCapsFloats.length);
      fireCapsFloats.set(buf.subarray(0, n));
      fireCapsAttr.needsUpdate = true;
    },
    dispose() { fireCurlFallback.dispose(); },
  };
}
