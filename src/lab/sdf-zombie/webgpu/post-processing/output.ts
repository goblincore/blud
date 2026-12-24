// src/lab/sdf-zombie/webgpu/post-processing/output.ts
//
// Present a completed frame with lens correction, refraction, grading and optional rotation reprojection.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { wgslFn, texture, uv, vec4, uniform } from 'three/tsl';
import type { Fullscreen, Swizzled } from './fullscreen';
import type { PostTargets } from './targets';
import { GAME_GRAPHICS } from '../game-graphics';
import { displayRate, renderComparison } from '../reprojection';
import { LATE_UV_WGSL } from '../reprojection.wgsl';
import { FLASH_GRADE_WGSL } from '../post-flash-grade.wgsl';
import { ADRENALINE_BORDER_WGSL } from '../post-adrenaline-border.wgsl';
import { CONTRAST_DEFAULT, CONTRAST_PIVOT_DEFAULT, CONTRAST_WGSL } from '../post-contrast.wgsl';
import { layerOn } from '../light-layers';
import { computeRenderSize } from '../lab-renderer';
import { makeLens, type Lens } from '../fisheye';
import { POST_AA_BLIT_WGSL } from './blit.wgsl';
import type { createFireVolume } from './fire-volume';
import type { createDistortion } from './distortion';

export function createOutput(
  screen: Fullscreen,
  targets: PostTargets,
  fire: ReturnType<typeof createFireVolume>,
  distortion: ReturnType<typeof createDistortion>,
) {
  const { quadScene, renderer, composite } = screen;
  const { sceneTarget } = targets;

  const { fireResolvedTex, uFireHeat } = fire;
  const { uBlastDistort, uBlastDistortCfg, uBlastShellR, uBlastShellW, uBlastShellZ } = distortion;
  // The single canvas-boundary flip. Stays a uniform as a console escape
  // hatch (setBlitFlipY) — the intermediate passes flip their own sampling
  // so this is correct for every toggle combination at 1.
  const uFlipY = uniform(1);
  // The lens, held as the two FOVs it was asked for: `k` depends on the
  // display aspect, so it is re-resolved on every refit rather than cached
  // from whatever the window happened to be at boot. `k = 0` is the real off
  // flag — the FOVs default to 0 (clamped to 1° by makeLens) and are only
  // meaningful once setLens() has actually run, so a HUD reading
  // lens.renderFovDeg before that must check lens.k first.
  let lensRenderFov = 0;
  let lensCenterFov = 0;
  // Placeholder; the first refit() in pipeline.ts overwrites it (via
  // recomputeLens) before the first frame.
  let lens: Lens = makeLens(0, 0, 1);
  // x = flipY, y = src is display-space, z = filter (-1 prewarped, 0 point, 1 sharp), w = blast depth view.
  const uBlitCfg = uniform(new THREE.Vector4(1, 0, 0, 0));
  const uBlitDst = uniform(new THREE.Vector2(1, 1));
  // (k, rmax, aspect) — see fisheye.ts. Owned by recomputeLens() from the
  // construction-time refit() onward; k = 0 is the off switch (an exact
  // identity in the blit) whatever rmax and aspect happen to be.
  const uLens = uniform(new THREE.Vector3(0, 0, 0));
  /** Last blit source encoding — diagnostic only, see the interface. */
  let blitSrcIsDisplay = false;
  const blitSrcTex = texture(sceneTarget.texture);
  // ADRENALINE EDGE (post-adrenaline-edge.wgsl.ts): (amount, time, ripple, 0); amount 0 is inert.
  const uAdrenalineEdge = uniform(new THREE.Vector4(0, 0, 1, 0));
  const search = globalThis.location?.search ?? '';
  const lateMap = GAME_GRAPHICS || displayRate(search) || renderComparison(search)
    ? uniform(new THREE.Matrix4().multiplyScalar(0)) : null;
  const guardDefault = new URLSearchParams(search).get('fpvguard') !== '0';
  const lateGuard = lateMap ? uniform(1) : null;
  const blitDepth = texture(sceneTarget.depthTexture!);
  const blitUV = lateMap ? wgslFn(LATE_UV_WGSL)({
    coord: uv(), clipMap: lateMap, lens: uLens, depth: blitDepth, curve: uBlastShellZ, guard: lateGuard!,
  }) : uv();
  const blitOut = wgslFn(POST_AA_BLIT_WGSL)({
    srcTex: blitSrcTex,
    texCoord: blitUV as never,
    cfg: uBlitCfg,
    dstSize: uBlitDst,
    lens: uLens,
    d0: uBlastDistort[0]!,
    d1: uBlastDistort[1]!,
    d2: uBlastDistort[2]!,
    d3: uBlastDistort[3]!,
    dist: uBlastDistortCfg,
    heatTex: fireResolvedTex,
    heatSamp: fireResolvedTex,
    heat: uFireHeat,
    adr: uAdrenalineEdge,
    depthTex: blitDepth,
    shellR: uBlastShellR,
    shellW: uBlastShellW,
    shellZ: uBlastShellZ,
  }) as unknown as Swizzled;
  // The lightning grade (post-flash-grade.wgsl.ts): (flash, grade, punch, crush); 0,0 is inert.
  const uFlashGrade = uniform(new THREE.Vector4(0, 0, 0, 0));
  // The low-health RED BORDER (post-adrenaline-border.wgsl.ts): (strength, width, aspect, 0), layered over the
  // adrenaline edge distortion; strength 0 is inert.
  const uAdrenalineBorder = uniform(new THREE.Vector4(0, 0, 1, 0));
  const bordered = wgslFn(ADRENALINE_BORDER_WGSL)({ c: blitOut.xyz as never, uv: uv(), b: uAdrenalineBorder }) as unknown as Swizzled;
  const flashGraded = wgslFn(FLASH_GRADE_WGSL)({ c: bordered.xyz as never, g: uFlashGrade }) as unknown as Swizzled;
  // The final S-curve (post-contrast.wgsl.ts), after the lightning grade; 0 is inert.
  const uContrast = uniform(layerOn('sCurve') ? CONTRAST_DEFAULT : 0);   // LIGHT LAYERS 'final S-curve'
  const uContrastPivot = uniform(CONTRAST_PIVOT_DEFAULT);
  const graded = wgslFn(CONTRAST_WGSL)({ c: flashGraded.xyz as never, k: uContrast, pivot: uContrastPivot }) as unknown as Swizzled;
  const blitMat = new MeshBasicNodeMaterial();
  blitMat.name = 'post:blit';
  blitMat.colorNode = vec4(graded.xyz as never, 1.0);
  blitMat.depthWrite = false;
  blitMat.depthTest = false;
  blitMat.fog = false;
  const blitScene = quadScene(blitMat);
  const drawSize = new THREE.Vector2();

  /**
   * The ONLY writer of `lens` and `uLens`. Must run after anything that can
   * move the content size — it is called from setLens() and from the tail of
   * refit(), and there is no other path that keeps them in sync. NOTE: a
   * future runtime setRenderCap() switch fires no resize event, so a caller
   * that adds one must call refit() itself or the lens and contentSize will
   * silently disagree about the aspect.
   */
  function recomputeLens() {
    const c = computeRenderSize(window.innerWidth, window.innerHeight);
    const next = makeLens(lensRenderFov, lensCenterFov, c.width / c.height);
    // makeLens's clamp does not catch NaN (see fisheye.ts), and the JS gate
    // (k > 0) and the WGSL gate (k <= 0.0) disagree about it: JS reads NaN as
    // off, WGSL as on, so the frame would warp on every UV while the API
    // reports the lens as off. Resolve it here, once, at the seam that takes
    // the input, rather than leaving two disagreeing gates downstream.
    lens = Number.isFinite(next.k) ? next : makeLens(0, 0, c.width / c.height);
    uLens.value.set(lens.k, lens.rmax, lens.aspect);
  }

  return {
    recomputeLens,
    get blitSrcIsDisplay() { return blitSrcIsDisplay; },
    render(src: THREE.RenderTarget, srcIsDisplay: boolean, sharpOn: boolean, focused = false) {
      // Blit to the canvas: copy, or the sharp-bilinear upscale when the
      // canvas backing is the window. autoClear off — every pixel is
      // covered, and a clear would only risk wiping what came before.
      blitSrcTex.value = src.texture;
      renderer.getDrawingBufferSize(drawSize);
      uBlitCfg.value.set(uFlipY.value, srcIsDisplay ? 1 : 0, focused ? -1 : sharpOn ? 1 : 0, distortion.depthView);
      blitSrcIsDisplay = srcIsDisplay;
      uBlitDst.value.set(drawSize.x, drawSize.y);
      distortion.update(drawSize);
      composite('post:blit', blitScene, null);
    },
    presentRotation(map: THREE.Matrix4, guard = guardDefault) {
      if (!lateMap) return false;
      lateGuard!.value = guard ? 1 : 0;
      lateMap.value.copy(map);
      try {
        composite('post:reproject', blitScene, null);
      } finally {
        lateMap.value.multiplyScalar(0);
      }
      return true;
    },
    setLens(renderFovDeg: number, centerFovDeg: number) {
      lensRenderFov = renderFovDeg;
      lensCenterFov = centerFovDeg;
      recomputeLens();
    },
    get lens() { return lens; },
    setBlitFlipY(on: boolean) { uFlipY.value = on ? 1 : 0; },
    setContrast(k: number, pivot?: number) {
      uContrast.value = Math.min(1, Math.max(0, k));
      if (pivot !== undefined) uContrastPivot.value = Math.min(0.9, Math.max(0.05, pivot));
      return uContrast.value;
    },
    setFlashGrade(flash: number, grade: number, punch: number, crush: number) {
      uFlashGrade.value.set(flash, grade, punch, crush);
    },
    setAdrenalineEdge(amount: number, timeSec: number, ripple: boolean) {
      uAdrenalineEdge.value.set(Number.isFinite(amount) ? Math.min(1, Math.max(0, amount)) : 0, timeSec % 1000, ripple ? 1 : 0, 0);
    },
    setAdrenalineBorder(strength: number, width: number) {
      const u = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
      const d = uBlitDst.value;
      uAdrenalineBorder.value.set(u(strength), u(width), d.x / Math.max(1, d.y), 0);
    },
  };
}
