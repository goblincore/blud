// src/lab/sdf-zombie/webgpu/sdf-layer/screen-passes.ts
//
// Bind the composite, temporal and checker fullscreen materials, camera and late effects scene.

import type { FrameState } from './frame-state';
import type { LayerHistory } from './history';
import type { MarchTargets } from './march-targets';
import type { FieldTargets } from './field-targets';
import { texture, uv, uniform, perspectiveDepthToViewZ, smoothstep, vec4, mix, float, mrt, output } from 'three/tsl';
import { composite, temporalAccum, checkerAccum, checkerMerge, readCkEdge } from './shader-nodes';
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { detailMap } from '../selective-march';

export function createScreenPasses(frame: FrameState, history: LayerHistory, march: MarchTargets, fields: FieldTargets) {
  const {
    uHoldMode, uHeldInv, uCurVp, uCompositeField, uFieldParity, uFieldComb, uOutHeight, uFieldCount,
    uHeldInv1, uHeldInv2, uFlipY,
  } = frame;
  const {
    uHeldReproject, accumNext, uAccumOn, accumPrev, uAccumAlpha, accumMotionFallback, ckMotionFallback,
    ckPrev, uAccumCurInvVp, uAccumPrevVp, uAccumNearFar, uCkPhase, uAccumCfg, uCkEdge, uCkEdgeT,
  } = history;
  const { target, marchMotionTexture, refreshTarget, farTarget, uCkSplit } = march;
  const { fieldPrev, fieldRing0, fieldRing1 } = fields;

  // The composite's output-resolution flesh input. Held as a node so the upscale
  // stage can REBIND its value (stage output) without touching COMPOSITE_WGSL:
  // the default path keeps the same shader and the same accumNext binding.
  const accumTexNode = texture(accumNext.texture);

  const sampled = composite({
    layerTex: texture(target.texture),
    prevFieldTex: texture(fieldPrev.texture),
    prevFieldTex1: texture(fieldRing0.texture),
    prevFieldTex2: texture(fieldRing1.texture),
    texCoord: uv(),
    flipY: uFlipY,
    holdMode: uHoldMode,
    heldInv: uHeldInv,
    curVp: uCurVp,
    // 'sdf' mode only: 'frame' mode leaves this 0 and interleaves later,
    // over the whole assembled picture instead of just the flesh.
    fieldMode: uCompositeField,
    fieldParityF: uFieldParity,
    fieldComb: uFieldComb,
    outHeight: uOutHeight,
    fieldCount: uFieldCount,
    accumTex: accumTexNode,
    accumOn: uAccumOn,
    heldInv1: uHeldInv1,
    heldInv2: uHeldInv2,
    heldReproject: uHeldReproject,
  }) as unknown as { xyz: unknown; w: unknown };

  // THE SCENE'S FOG ON THE FLESH (owner, 2026-09-26: "distant enemies stand out ... like the distance
  // fog doesn't affect them, like they are on a different layer"). The polygonal pass fogs the level;
  // the bodies arrive afterwards through this quad, so they get the same range fog here, from their
  // own depth. uFogCfg: x on, y fog near, z fog far; uCamClip: camera near, far. x = 0 is the old
  // composite exactly.
  const uFogColor = uniform(new THREE.Vector3());
  const uFogCfg = uniform(new THREE.Vector4());
  const uCamClip = uniform(new THREE.Vector2(0.1, 100));
  const viewDist = perspectiveDepthToViewZ(sampled.w as never, uCamClip.x, uCamClip.y).negate();
  const fogK = smoothstep(uFogCfg.y, uFogCfg.z, viewDist).mul(uFogCfg.x);
  const quadMat = new MeshBasicNodeMaterial();
  quadMat.colorNode = vec4(mix(sampled.xyz as never, uFogColor, fogK) as never, float(1.0));
  // Writing the SDF's own depth is what lets the hardware depth test resolve
  // the flesh against the floor and the reference cube.
  quadMat.depthNode = sampled.w as never;
  quadMat.depthWrite = true;
  quadMat.depthTest = true;

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), quadMat);
  quad.frustumCulled = false;
  const quadScene = new THREE.Scene();
  quadScene.add(quad);
  // Pulled back to z = 1 so the plane at z = 0 sits INSIDE the [0, 1] depth
  // range rather than exactly on the near plane, which is degenerate.
  /** Point the composite back at whatever it would read with the refine VIEW off:
   *  the upscale stage's output when the stage is on (setUpscale), else the accumulation
   *  history with the same on-flag setTemporalAccum/setUpscale(null) leave behind. */
  function restoreCompositeSource(): void {
    accumTexNode.value = history.upscale ? history.upscale.output.texture : accumNext.texture;
    (uAccumOn.value as number) = history.upscale !== null || history.accumOn ? 1 : 0;
  }

  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  const lateScene = new THREE.Scene();
  lateScene.name = 'sdf.late-fx';

  quadCam.position.z = 1;

  // The accumulation resolve: one full-screen quad, fixed bindings, writing
  // accumNext (see the ping-pong note above). It runs between the march and the
  // composite so the composite is handed reconstructed flesh, and the polygonal
  // pass never sees an accumulated image.
  const accumMat = new THREE.MeshBasicNodeMaterial();
  const accumOut = temporalAccum({
    curTex: texture(target.texture),
    histTex: texture(accumPrev.texture),
    texCoord: uv(),
    flipY: uFlipY,
    curInvVp: uAccumCurInvVp,
    prevVp: uAccumPrevVp,
    alpha: uAccumAlpha,
    // v2: the motion attachment when the boot allocated it, else a 1x1 stand-in (its OWN texture
    // object — a TextureNode's uniform hash is its value's uuid, so sharing one would alias).
    motionTex: texture(marchMotionTexture ?? accumMotionFallback),
    nearFar: uAccumNearFar,
    cfg: uAccumCfg,
  }) as unknown as { xyz: unknown; w: unknown };
  // BOTH colorNode and outputNode, exactly as the temporal-start blit does: the
  // alpha channel IS the depth the composite depth-tests with, and with
  // transparency off the pipeline forces alpha to 1 unless outputNode carries it.
  // Missing this made every accumulated frame discard as "nothing here" — the
  // flesh vanished and the gate read a 6.5x WORSE image than the raw low-res march
  // it was supposed to improve (2026-09-10).
  accumMat.colorNode = vec4(accumOut.xyz as never, accumOut.w as never);
  accumMat.outputNode = vec4(accumOut.xyz as never, accumOut.w as never);
  accumMat.depthTest = false;
  accumMat.depthWrite = false;
  const accumQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), accumMat);
  accumQuad.frustumCulled = false;
  const accumScene = new THREE.Scene();
  accumScene.add(accumQuad);
  const ckMat = new THREE.MeshBasicNodeMaterial();
  const ckOut = checkerAccum({
    curTex: texture(target.texture),
    motionTex: texture(marchMotionTexture ?? refreshTarget?.texture ?? ckMotionFallback),
    histTex: texture(ckPrev.texture),
    sdHist: texture(ckPrev.textures[1]!),
    texCoord: uv(),
    flipY: uFlipY,
    curInvVp: uAccumCurInvVp,
    prevVp: uAccumPrevVp,
    nearFar: uAccumNearFar,
    phase: uCkPhase,
    cfg: uAccumCfg,
    edge: uCkEdge,
    edgeT: uCkEdgeT,
    ...(detailMap ? { detailTiles: texture(detailMap) } : {}),
  }) as unknown as { xyz: unknown; w: unknown };
  const ckMerged = checkerMerge({
    inner: ckOut as never, farTex: texture(farTarget.texture), texCoord: uv(), flipY: uFlipY, split: uCkSplit,
  }) as unknown as { xyz: unknown; w: unknown };
  // colorNode AND outputNode: alpha is the clip depth the composite (and t16) read, see accumMat.
  ckMat.colorNode = vec4(ckMerged.xyz as never, ckMerged.w as never);
  ckMat.outputNode = vec4(ckMerged.xyz as never, ckMerged.w as never);
  const ckMrt = mrt({ output, ckEdge: readCkEdge({ dep: ckMerged as never }) });
  ckMat.depthTest = false;
  ckMat.depthWrite = false;
  const ckQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), ckMat);
  ckQuad.frustumCulled = false;
  const ckScene = new THREE.Scene();
  ckScene.add(ckQuad);

  return {
    quadMat, quad, restoreCompositeSource, uCamClip, uFogCfg, uFogColor, accumTexNode, quadScene,
    ckMrt, ckScene, accumScene, quadCam, lateScene,
  };
}

type ScreenPasses = ReturnType<typeof createScreenPasses>;
