// src/lab/sdf-zombie/webgpu/post-processing/contact-shadows.ts
//
// Bind scene color, depth and the flesh mask for screen-space contact shadows before FXAA.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { wgslFn, texture, uv, vec4, uniform } from 'three/tsl';
import type { Fullscreen, Swizzled } from './fullscreen';
import type { PostTargets } from './targets';
import {
  POST_SSCS_WGSL,
  SSCS_DEFAULTS,
  SSCS_TERM_RANGES,
  type SscsTerms,
} from '../post-sscs';

export function createContactShadows(screen: Fullscreen, targets: PostTargets) {
  const { quadScene, draw } = screen;
  const { sceneTarget, sscsTarget } = targets;

  // --- SSCS state (post-sscs.ts). Inert while `sscsOn` is false — the
  // factory default — so this module stays neutral and the game page owns
  // the product decision (?sscs=, legacy path only). -------------------------
  let sscsOn = false;
  const sscsTerms: SscsTerms = { ...SSCS_DEFAULTS };
  // Per-frame matrices + light, fed by setSscsFrame. Zero matrices would
  // collapse every ray to a point; the pass additionally guards on that, but
  // a host that enables the stage without feeding it gets nothing by design.
  const uSscsVp = uniform(new THREE.Matrix4());
  const uSscsInvVp = uniform(new THREE.Matrix4());
  // xyz = flashlight position, w = strength (kept beside it so the per-frame
  // feed is one uniform write).
  const uSscsLight = uniform(new THREE.Vector4(0, 0, 0, 0));
  // x = camera near, y = camera far, z = maxDist, w = bias.
  const uSscsCfg = uniform(new THREE.Vector4(
    0.05, 50, SSCS_DEFAULTS.maxDist, SSCS_DEFAULTS.bias,
  ));
  const _sscsView = new THREE.Matrix4();
  const _sscsVp = new THREE.Matrix4();
  // The SSCS pass. Three DISTINCT textures in three slots — the capture
  // colour, its DepthTexture, and the march target's flesh mask — so the TSL
  // uniform-hash dedup cannot merge any two. The flesh slot starts on an
  // OWNED 1×1 fallback (alpha 1 = "no flesh") rather than a second
  // texture() over sceneTarget.texture: two nodes built over one texture
  // collapse into one binding for the pipeline's life, and a later per-slot
  // .value write cannot split them (the trap that bit the deferred shadow
  // slots). setSscsFleshTex repoints it, exactly once, at host boot.
  const sscsFleshFallback = new THREE.DataTexture(
    new Float32Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.FloatType,
  );
  sscsFleshFallback.needsUpdate = true;
  const sscsFleshTex = texture(sscsFleshFallback);
  // SSCS always reads the RAW capture — its own dedicated, never-swapped
  // node (the FXAA input is swapped to sscsTarget by the FXAA branch, and
  // sharing it here would have SSCS drinking its own output a frame late).
  const sscsColorTex = texture(sceneTarget.texture);
  const sscsOut = wgslFn(POST_SSCS_WGSL)({
    tex: sscsColorTex,
    depthTex: texture(sceneTarget.depthTexture!),
    fleshTex: sscsFleshTex,
    uv: uv(),
    vp: uSscsVp,
    invVp: uSscsInvVp,
    light: uSscsLight,
    cfg: uSscsCfg,
  }) as unknown as Swizzled;
  const sscsMat = new MeshBasicNodeMaterial();
  sscsMat.name = 'post:sscs';
  sscsMat.colorNode = vec4(sscsOut.xyz as never, 1.0);
  sscsMat.depthWrite = false;
  sscsMat.depthTest = false;
  sscsMat.fog = false;
  const sscsScene = quadScene(sscsMat);

  return {
    render() {
      draw('post:sscs', sscsScene, sscsTarget);
      return sscsTarget;
    },
    // --- SSCS (post-sscs.ts), default OFF here; the game opts in via
    // ?sscs=on for the forward renderer. --
    setSscs(on: boolean) { sscsOn = on; },
    /** Points the flesh-mask slot at the legacy march target. Call BEFORE
     *  setSscs(true); until then the owned 1×1 fallback (alpha 1) reads as
     *  "no flesh anywhere" and every level pixel is eligible. */
    setSscsFleshTex(t: THREE.Texture) { sscsFleshTex.value = t; },
    /** Per-frame feed. camera.matrixWorld must be CURRENT (game-main calls
     *  this right after flashlight.update, which re-runs updateMatrixWorld);
     *  matrixWorldInverse itself is last render's, so it is rebuilt here. */
    setSscsFrame(camera: THREE.PerspectiveCamera, lightPos: THREE.Vector3) {
      _sscsView.copy(camera.matrixWorld).invert();
      _sscsVp.multiplyMatrices(camera.projectionMatrix, _sscsView);
      uSscsVp.value.copy(_sscsVp);
      uSscsInvVp.value.copy(_sscsVp).invert();
      uSscsLight.value.set(lightPos.x, lightPos.y, lightPos.z, sscsTerms.strength);
      uSscsCfg.value.set(camera.near, camera.far, sscsTerms.maxDist, sscsTerms.bias);
    },
    /** A live term override, clamped to SSCS_TERM_RANGES. */
    setSscsTerm(name: keyof SscsTerms, value: number) {
      const [lo, hi] = SSCS_TERM_RANGES[name];
      sscsTerms[name] = Math.max(lo, Math.min(hi, value));
    },
    get sscs() { return sscsOn; },
    get sscsTerms(): SscsTerms { return { ...sscsTerms }; },
    dispose() { sscsFleshFallback.dispose(); },
  };
}
