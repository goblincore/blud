// src/lab/sdf-zombie/webgpu/sdf-layer/resolve.ts
//
// Resolve temporal history, detail, refinement and optional upscaling after a march.

import type { LayerResources } from './resources';
import type * as THREE from 'three/webgpu';
import { setPassLabel } from '../gpu-pass-timing';
import { accumAlpha } from '../temporal-accum';
import { REFINE_LAYER, SDF_LAYER } from './layers';

export function resolveMarch(layer: LayerResources, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  const { renderer, frame, history, march, screens } = layer;
  const { _curVp, refineOn } = frame;
  const {
    uAccumCurInvVp, uAccumNearFar, uAccumAlpha, CHECKER_ORDER, uCkPhase, ckPrev, ckNext, accumPrev,
    uAccumPrevVp, accumNext, uAccumOn,
  } = history;
  const {
    detailTarget, detailScene, refineTarget, refineMrt, refineUniforms, refineViewSrcNode, target,
    refineViewScene, refineViewTarget,
  } = march;
  const { ckMrt, ckScene, accumScene, quadCam, accumTexNode } = screens;

  // Capture jitter is scoped to the march: nothing after it (accumulation, upscale,
  // composite) may see the offset.
  if (history.marchJitter) camera.clearViewOffset();

  // THE ACCUMULATION RESOLVE (2026-09-10), between the march and the
  // composite: the composite is handed reconstructed flesh and the polygonal
  // pass never sees an accumulated image. Fixed bindings — it reads
  // accumPrev and writes accumNext — with one true-copy after it, the same
  // pattern the field ring uses.
  if (history.accumOn) {
    camera.clearViewOffset();
    setPassLabel('sdf:accum');
    (uAccumCurInvVp.value as THREE.Matrix4).copy(_curVp).invert();
    (uAccumNearFar.value as THREE.Vector2).set(camera.near, camera.far);
    (uAccumAlpha.value as number) = history.accumSeed ? 1 : accumAlpha(history.accumFrames);
    const prevAccumAuto = renderer.autoClear;
    renderer.autoClear = false;
    if (history.checkerOn) {
      const [sx, sy] = CHECKER_ORDER[history.accumFrames % 4]!;
      (uCkPhase.value as THREE.Vector4).set(history.twoPhase ? history.accumFrames % 2 : sx, sy, history.checkerDebug ? 1 : 0, history.accumSeed ? 1 : 0);
      renderer.setRenderTarget(ckNext);
      renderer.setMRT(ckMrt as never);
      try { void renderer.render(ckScene, quadCam); } finally { renderer.setMRT(null); }
      renderer.copyTextureToTexture(ckNext.textures[0]!, ckPrev.textures[0]!);
      renderer.copyTextureToTexture(ckNext.textures[1]!, ckPrev.textures[1]!);
      // Stacked: t16 reads ckNext and the composite reads t16's output (set by setUpscale).
      if (!history.upscale) accumTexNode.value = ckNext.texture;
    } else {
      renderer.setRenderTarget(accumNext);
      void renderer.render(accumScene, quadCam);
      renderer.copyTextureToTexture(accumNext.texture, accumPrev.texture);
      accumTexNode.value = accumNext.texture;
    }
    renderer.autoClear = prevAccumAuto;
    // The NEXT frame reprojects against THIS frame's camera, so the pairing
    // (history, camera) can never drift — the same reasoning the temporal
    // start's invVp copy follows.
    (uAccumPrevVp.value as THREE.Matrix4).copy(_curVp);
    history.accumSeed = false;
    history.accumFrames++;
  }

  // NEURAL UPSCALE STAGE (2026-09-11): between the march and the composite,
  // where the accumulation resolve sits (the two are exclusive until P5). The
  // composite reads upscale.output through accumTexNode.
  if (detailScene) {
    setPassLabel('sdf:detail');
    renderer.setRenderTarget(detailTarget);
    void renderer.render(detailScene, quadCam);
  }
  // RUN 5 REFINE (spec 2026-09-13-…-run5-sdf-refine-design §4). After the jitter clear, so the
  // twins march the same projection the march alpha encodes. setRefine forces field styles off
  // and temporal accumulation off, so there is no field/accum view offset in play either.
  if (refineOn && refineUniforms!.cfg.value.x > 0.5) {
    setPassLabel('sdf:refine');
    refineUniforms!.nearFar.value.set(camera.near, camera.far);
    camera.layers.set(REFINE_LAYER);
    renderer.setRenderTarget(refineTarget);
    renderer.setMRT(refineMrt as never);
    try {
      // Clear with the MRT already set so BOTH attachments are cleared, and with alpha
      // forced to 1: the colour attachment's alpha IS the accepted gate (w < 1), so a
      // cleared-to-0 alpha would read as "every pixel refined at depth 0".
      const prevAlpha = renderer.getClearAlpha();
      renderer.setClearAlpha(1);
      renderer.clear();
      renderer.setClearAlpha(prevAlpha);
      void renderer.render(scene, camera);
    } finally { renderer.setMRT(null); }
    camera.layers.set(SDF_LAYER);
  }
  if (history.upscale) history.upscale.render(renderer, quadCam, camera);
  if (refineOn && march.refineView && refineViewScene && refineUniforms!.cfg.value.x > 0.5) {
    setPassLabel('sdf:refine-view');
    // What the composite would be reading right now: the stage's output, else the
    // accumulation history when accum is on, else the raw march target.
    refineViewSrcNode!.value = history.upscale ? history.upscale.output.texture : history.accumOn ? accumNext.texture : target.texture;
    renderer.setRenderTarget(refineViewTarget);
    void renderer.render(refineViewScene, quadCam);
    accumTexNode.value = refineViewTarget!.texture;
    (uAccumOn.value as number) = 1;
  }
}
