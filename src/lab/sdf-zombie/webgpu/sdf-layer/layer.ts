// src/lab/sdf-zombie/webgpu/sdf-layer/layer.ts
//
// Wire the SDF passes and implement runtime settings, diagnostics and disposal.

import { createRefineUniforms, setMotionOutAll } from '../zombie-gpu';
import type * as THREE from 'three/webgpu';
import type { SdfLayerOptions, SdfLayer } from './contract';
import { createLayerResources } from './resources';
import { createPrecompile } from './precompile';
import { renderLayer } from './render';
import { resizeLayer } from './resize';
import { DEPTH_PREPASS_BLOCK_PX } from './layers';
import { detailMap } from '../selective-march';
import { upscaleInfoOf, createUpscaleStage } from '../upscale/upscale-stage';
import { inputsUseNormals } from '../upscale/upscale-model';
import { TEMPORAL_ACCUM_CONVERGED_FRAMES } from '../temporal-accum';
import { isHoldFrame } from './frame-policy';

/** Run 5: the refine cfg vector's shipped defaults, read ONCE from a throwaway
 *  createRefineUniforms() so the getter's no-layer fallback can never drift from
 *  zombie-gpu's actual initial values (x enabled, y reject, z normalEps, w steps). */
const REFINE_CFG_DEFAULTS = createRefineUniforms().cfg.value.clone();

export function createSdfLayer(renderer: THREE.WebGPURenderer, options: SdfLayerOptions = {}): SdfLayer {
  const layer = createLayerResources(renderer, options);
  const { frame, history, march, fields, depth, screens, seedPass } = layer;
  const {
    marchMotionOn, marchNormals, marchBurnOn, uFieldMode, uCompositeField, uHoldMode, uFieldComb,
    uFieldCount, uFlipY,
  } = frame;
  const {
    uHeldReproject, uAccumCfg, uCkEdge, uCkEdgeT, accumNext, uAccumOn, uAccumAlpha, uCkPhase, ckNext,
  } = history;
  const {
    marchAttachments, detailScene, detailTarget, uDetailJumpMax, refineUniforms, refreshTarget, target,
    refineTarget, refineViewTarget,
  } = march;
  const {
    fieldFull, fieldPrev, fieldMesh, fieldMeshPrev, fieldQuad, fieldQuadMat, meshQuad, meshQuadMat,
  } = fields;
  const {
    occluderUniforms, depthPreUniforms, shellUniforms, lastTex, lastUniforms, prevUniforms,
    coneUniforms, prev, coneCoarse, coneFine, depthPre, occluder, shellEntry, shellExit, blitQuad,
    blitMat,
  } = depth;
  const { accumTexNode, restoreCompositeSource, quad, quadMat } = screens;

  return {
    lateScene: screens.lateScene,
    ...createPrecompile(layer),
    render(scene, camera) { renderLayer(layer, scene, camera); },
    withCheckerOutput(draw) {
      // A narrow detail draw can use the reconstructed checker surface before
      // the neural passes. Never expose a raw, sparse march to the composite.
      if (!history.upscale || !history.upscaleStacked || !history.accumOn || !history.checkerOn) return draw();
      const stage = history.upscale;
      history.upscale = null;
      try { draw(); }
      finally {
        history.upscale = stage;
        restoreCompositeSource();
      }
    },
    setOutputTarget(t) { frame.outputTarget = t; },
    setEarlyzSeed: seedPass.setScene,
    earlyzSeedInfo: seedPass.info,
    get outputTarget() { return frame.outputTarget; },
    setSize(width, height) {
      frame.fullW = width;
      frame.fullH = height;
      resizeLayer(layer);
    },
    setScale(next) {
      frame.scale = Math.max(0.1, Math.min(1, next));
      resizeLayer(layer);
    },
    setFlipY(on) { uFlipY.value = on ? 1 : 0; },
    // The full march reads the finest level that was actually rendered. With
    // the second level off, that is the coarse one — hence the swap here
    // rather than a branch in the shader.
    cone: {
      get texture() { return depth.coneFineTile > 0 ? coneFine.texture : coneCoarse.texture; },
      coarseTexture: coneCoarse.texture,
      uniforms: coneUniforms,
    },
    setConeGeometry(fovDeg, targetHeight) {
      depth.coneFov = fovDeg;
      depth.coneHeight = targetHeight;
      // The depth prepass's block footprint tracks the same lens and the
      // same SDF pass height the AA epsilon does. Called from sizeSdfLayer on
      // every resize AND every adaptive-rung move, so k can never go stale
      // while the coarse grid (resize above) moves under it.
      // coneKFor(px) is the radius of px/2 pixels (px * tan(fov/2) / H, and one pixel
      // spans 2 * tan(fov/2) / H) — so the block cone needs coneKFor(2 * BLOCK_PX) to
      // reach the block corners the proof names. It was coneKFor(BLOCK_PX), a cone half
      // as wide: harmless for the start bound (its backoff hid it), fatal for the miss
      // cull (edge-column hits lost, 2026-09-22 melee parity).
      depthPreUniforms.cfg.value.y = depth.coneKFor(2 * DEPTH_PREPASS_BLOCK_PX);
    },
    setConeFineTile(px) { depth.coneFineTile = Math.max(0, Math.round(px)); resizeLayer(layer); },
    get coneFineTile() { return depth.coneFineTile; },
    setConeEnabled(on) { coneUniforms.enabled.value = on ? 1 : 0; },
    occluder: { texture: occluder.texture, uniforms: occluderUniforms },
    depthPre: { texture: depthPre.texture, uniforms: depthPreUniforms },
    setDepthPreEnabled(on) { depthPreUniforms.cfg.value.x = on ? 1 : 0; },
    setDepthPreMissCull(on) { depthPreUniforms.cfg.value.z = on ? 1 : 0; },
    get depthPreMissCull() { return depthPreUniforms.cfg.value.z > 0.5; },
    get depthPreEnabled() { return depthPreUniforms.cfg.value.x > 0.5; },
    shellEntry: { texture: shellEntry.texture, uniforms: shellUniforms },
    shellExit: { texture: shellExit.texture, uniforms: shellUniforms },
    setShellEnabled(on) { shellUniforms.enabled.value = on ? 1 : 0; },
    get shellEnabled() { return shellUniforms.enabled.value > 0.5; },
    prev: { texture: prev.texture, uniforms: prevUniforms },
    lastFrame: { texture: lastTex.texture, uniforms: lastUniforms },
    setTemporalStart(on, margin, slope) {
      const v = lastUniforms.cfg.value as THREE.Vector4;
      v.x = on ? 1 : 0;
      // An explicit margin pins cfg.y and disables the per-frame adaptation;
      // omit it and the margin tracks measured body motion every fresh frame.
      if (margin !== undefined) { v.y = Math.max(0, margin); depth.temporalAdaptiveMargin = false; }
      if (slope !== undefined) v.z = Math.max(0, slope);
    },
    get temporalStart() {
      const v = lastUniforms.cfg.value as THREE.Vector4;
      return { on: v.x > 0.5, margin: v.y, slope: v.z, maxStart: v.w, adaptiveMargin: depth.temporalAdaptiveMargin };
    },
    setHeldReproject(on) {
      history.heldReproject = on;
      (uHeldReproject.value as number) = on ? 1 : 0;
      return history.heldReproject;
    },
    get heldReproject() { return history.heldReproject; },
    setTemporalAccum(on, alpha) {
      if (on && history.upscale && !history.upscaleStacked) {
        console.warn('[sdf-layer] temporal accumulation refused while the upscale stage is on (only a stage built on the checker history stacks)');
        return history.accumOn;
      }
      if (on) history.marchJitter = null;
      history.accumOn = on;
      // v2: bodies write object motion only while accumulation runs and the attachment exists.
      setMotionOutAll(on && marchMotionOn);
      history.syncEdgeOut();
      // The composite's output-resolution branch also carries the upscale stage.
      (uAccumOn.value as number) = on || history.upscale !== null ? 1 : 0;
      if (alpha !== undefined) (uAccumAlpha.value as number) = Math.min(1, Math.max(0.01, alpha));
      // MUTUALLY EXCLUSIVE WITH THE FIELD WEAVE, and accumulation wins: the
      // composite's field branch returns before the accumulated source is ever
      // consulted, and the field's row jitter would fight the sub-pixel one. This
      // is a replacement, not an addition — 'bodies' fields the flesh so it can
      // hold rows; accumulation reconstructs the flesh instead, at full output
      // resolution, so there are no held rows to disagree about.
      if (on && frame.fieldStyle !== 'off') this.setFieldStyle('off');
      // Whatever is in the history buffer is from another configuration.
      history.resetAccum();
      return history.accumOn;
    },
    resetTemporalAccum() { history.resetAccum(); },
    get checkerAccum() { return history.checkerOn; },
    get fullGridChecker() { return history.twoPhase || !!history.prepareSelective; },
    setCharacterSampling(mode, prepare) {
      const selective = mode === 'selective' || mode === 'hybrid' || mode === 'tiered';
      if (selective && (!detailMap || !prepare)) throw new Error('Selective sampling requires the detail mask');
      history.prepareSelective = selective ? prepare : undefined;
      const on = mode !== 'original';
      history.twoPhase = mode === 'two' || mode === 'hybrid';
      if (!history.upscale || history.upscale.config.inputs !== 'rgb') throw new Error('Checker sampling requires RGB upscaling');
      // T16 consumes the same half-resolution grid in both modes. Rebind every pass
      // before changing scale, including the tile mask and depth reconstruction.
      history.upscale.setMarchTexture(on ? ckNext.texture : target.texture);
      history.upscaleStacked = on;
      // Resolve masked pixels directly before choosing a fallback for the others.
      uCkEdgeT.value.z = { original: 0, adaptive: 1, two: 3, selective: 4, hybrid: 5, tiered: 6 }[mode];
      this.setTemporalAccumCfg({ checker: on, splitM: 0, edge: on && !history.twoPhase, motion: false });
      this.setTemporalAccum(on);
    },
    setTemporalAccumCfg(cfg) {
      const v = uAccumCfg.value as THREE.Vector4;
      if (cfg.motion !== undefined) v.x = cfg.motion && marchMotionOn ? 1 : 0;
      if (cfg.depthTolM !== undefined) v.y = Math.max(0, cfg.depthTolM);
      if (cfg.clamp !== undefined) v.z = cfg.clamp ? 1 : 0;
      if (cfg.checker !== undefined) history.checkerOn = cfg.checker;
      if (cfg.checkerDebug !== undefined) history.checkerDebug = cfg.checkerDebug;
      if (cfg.freshBlend !== undefined) v.w = Math.min(1, Math.max(0.01, cfg.freshBlend));
      if (cfg.splitM !== undefined) march.splitM = Math.max(0, cfg.splitM);
      if (cfg.edge !== undefined) history.edgeOn = cfg.edge;
      if (cfg.edgeLines !== undefined) history.edgeLines = cfg.edgeLines;
      if (cfg.edgeTemporal !== undefined) (uCkEdgeT.value as THREE.Vector4).x = Math.min(1, Math.max(0.05, cfg.edgeTemporal));
      if (cfg.edgeClampPx !== undefined) (uCkEdgeT.value as THREE.Vector4).y = Math.max(0, cfg.edgeClampPx);
      if (cfg.edgeStillPx !== undefined) (uCkEdge.value as THREE.Vector4).w = Math.max(0, cfg.edgeStillPx);
      history.syncEdgeOut();
      history.resetAccum();
      return { motion: v.x > 0.5, depthTolM: v.y, clamp: v.z > 0.5, motionAvailable: marchMotionOn, checker: history.checkerOn, checkerDebug: history.checkerDebug, freshBlend: v.w, splitM: march.splitM, edge: history.edgeOn, edgeLines: history.edgeLines, edgeStillPx: (uCkEdge.value as THREE.Vector4).w, edgeTemporal: (uCkEdgeT.value as THREE.Vector4).x, edgeClampPx: (uCkEdgeT.value as THREE.Vector4).y };
    },
    setUpscale(config, model, options) {
      if (config === null) {
        history.upscale?.dispose();
        history.upscale = null;
        history.upscaleStacked = false;
        accumTexNode.value = history.accumOn && history.checkerOn ? ckNext.texture : accumNext.texture;
        (uAccumOn.value as number) = history.accumOn ? 1 : 0;
        return upscaleInfoOf(null);
      }
      // STACK (ACCUM-UPSCALE-STACK-PLAN.md step 2): checker reconstruction rebuilds the 2x-march grid the
      // stage consumes, so the stage reads that history instead of the march. Any other accumulation
      // still does not stack.
      const stacked = history.accumOn && history.checkerOn;
      if (history.accumOn && !stacked) {
        console.warn('[sdf-layer] upscale: turning temporal accumulation OFF (only the checker path stacks)');
        this.setTemporalAccum(false);
      }
      if (frame.fieldStyle !== 'off') this.setFieldStyle('off');
      // Build first: a model/config mismatch throws here and leaves the old stage intact.
      if (inputsUseNormals(config.inputs) && !marchNormals) {
        throw new Error(`upscale: input set ${config.inputs} needs march normals — boot with ?upscale=... so the layer allocates the attachment`);
      }
      const next = createUpscaleStage(config, stacked ? ckNext.texture : target.texture, uFlipY, model, marchNormals && !stacked ? target.textures[1] : undefined,
        detailScene ? detailTarget.texture : undefined,
        refineTarget ? { n: refineTarget.textures[1]!, c: refineTarget.textures[0]! } : undefined,
        { ...options, checkerPhase: stacked && !history.twoPhase && !history.prepareSelective ? uCkPhase : undefined });
      history.upscale?.dispose();
      history.upscale = next;
      history.upscaleStacked = stacked;
      history.upscale.setSize(stacked ? ckNext.width : target.width, stacked ? ckNext.height : target.height, frame.fullW, frame.fullH);
      accumTexNode.value = history.upscale.output.texture;
      (uAccumOn.value as number) = 1;
      return upscaleInfoOf(history.upscale);
    },
    get marchNormalTexture() { return marchNormals ? target.textures[1]! : null; },
    get marchAnchorTexture() { return marchNormals ? target.textures[2]! : null; },
    // Last attachment: slot 3 beside the normals pair, slot 1 when alone —
    // the same slot rule the naming above follows.
    get marchBurnTexture() { return marchBurnOn ? target.textures[marchAttachments.indexOf('marchBurn')]! : null; },
    get detailTarget() { return detailScene ? detailTarget : null; },
    setDetailJumpMax(m) { (uDetailJumpMax.value as number) = Math.max(0.001, m); },
    get upscaleInfo() { return upscaleInfoOf(history.upscale); },
    get upscaleStage() { return history.upscale; },
    get compositeSource() { return march.refineView ? 'refine-view' : history.upscale ? 'upscale' : history.accumOn ? 'accum' : 'march'; },
    get refineSource() { return refineUniforms ? { texture: target.texture, normalTexture: target.textures[1]!, uniforms: refineUniforms } : null; },
    get refineTarget() { return refineTarget; },
    setRefine(on) {
      if (on && !refineUniforms) throw new Error('refine: boot with ?refine=1 so the layer allocates the refine targets');
      if (on) {
        // Same exclusions setUpscale enforces: the refine twins march the projection the march
        // alpha encodes, and both accumulation and any field style drive their own view offset.
        if (history.accumOn) {
          console.warn('[sdf-layer] refine: turning temporal accumulation OFF (the refine reads the march depth of THIS frame)');
          this.setTemporalAccum(false);
        }
        if (frame.fieldStyle !== 'off') this.setFieldStyle('off');
      }
      if (refineUniforms) (refineUniforms.cfg.value as THREE.Vector4).x = on ? 1 : 0;
    },
    get refine() { return refineUniforms !== null && (refineUniforms.cfg.value as THREE.Vector4).x > 0.5; },
    setRefineCfg(cfg) {
      if (!refineUniforms) return;
      const v = refineUniforms.cfg.value as THREE.Vector4;
      if (cfg.reject !== undefined) v.y = Math.max(0, cfg.reject);
      if (cfg.normalEps !== undefined) v.z = Math.max(0, cfg.normalEps);
      if (cfg.steps !== undefined) v.w = Math.min(8, Math.max(0, Math.round(cfg.steps)));
    },
    get refineCfg() {
      if (!refineUniforms) return { reject: REFINE_CFG_DEFAULTS.y, normalEps: REFINE_CFG_DEFAULTS.z, steps: REFINE_CFG_DEFAULTS.w };
      const v = refineUniforms.cfg.value as THREE.Vector4;
      return { reject: v.y, normalEps: v.z, steps: v.w };
    },
    setRefineView(on) {
      if (on && !(refineUniforms && refineUniforms.cfg.value.x > 0.5)) {
        console.warn('[sdf-layer] refine view refused while the refine pass is off — setRefine(true) first');
        return;
      }
      march.refineView = on;
      if (!on) restoreCompositeSource();
    },
    get refineView() { return march.refineView; },
    setMarchJitter(offset) {
      if (offset === null) { history.marchJitter = null; return true; }
      if (history.accumOn || frame.fieldStyle !== 'off') {
        console.warn('[sdf-layer] march jitter refused while temporal accumulation or a field style is on');
        return false;
      }
      history.marchJitter = [offset[0], offset[1]];
      return true;
    },
    get marchJitter() { return history.marchJitter; },
    get temporalAccum() {
      return {
        on: history.accumOn,
        alpha: uAccumAlpha.value as number,
        epoch: history.accumEpoch,
        frames: history.accumFrames,
        convergedFrames: TEMPORAL_ACCUM_CONVERGED_FRAMES,
      };
    },
    setBodies(list, chunkList) { depth.bodies = list; depth.chunks = chunkList; },
    setDepthGate(on) { prevUniforms.enabled.value = on ? 1 : 0; },
    setChunkPass(mode) { depth.chunkPass = mode; },
    get chunkPass() { return depth.chunkPass; },
    get depthGate() { return prevUniforms.enabled.value > 0.5; },
    setHalfRate(on) {
      if (on === frame.halfRate) return;
      // Same exclusion from the other side.
      if (on && frame.fieldMode) { frame.fieldStyle = 'off'; frame.fieldMode = false; uFieldMode.value = 0; uCompositeField.value = 0; resizeLayer(layer); }
      frame.halfRate = on;
      // Seed immediately: the first frame after enabling is a fresh march,
      // never a hold of whatever the target happened to be holding.
      frame.forceFreshFrame = true;
    },
    setFieldStyle(style) {
      if (style === frame.fieldStyle) return;
      if (history.upscale && style !== 'off') {
        console.warn(`[sdf-layer] field style '${style}' refused while the upscale stage is on (stacking is P5)`);
        return;
      }
      if (style !== 'off') history.marchJitter = null;
      frame.fieldStyle = style;
      frame.fieldMode = style !== 'off';
      uFieldMode.value = style === 'frame' ? 1 : 0;
      uCompositeField.value = (style === 'sdf' || style === 'bodies') ? 1 : 0;
      // Mutually exclusive with half-rate: both on would hold a held field.
      if (frame.fieldMode && frame.halfRate) { frame.halfRate = false; uHoldMode.value = 0; }
      frame.forceFreshFrame = true;
      resizeLayer(layer);          // which target is halved changes with the style
    },
    get fieldStyle() { return frame.fieldStyle; },
    /** Back-compat boolean: true selects the whole-frame style. */
    setFieldMode(on) { this.setFieldStyle(on ? 'frame' : 'off'); },
    get fieldMode() { return frame.fieldMode; },
    setFieldComb(v) { uFieldComb.value = Math.max(0, Math.min(1, v)); },
    get fieldComb() { return uFieldComb.value; },
    setFieldCount(n) {
      // 'frame' weaves the whole assembled picture and still hardcodes two
      // fields. Refusing is the honest option: silently leaving it at 2 would
      // make `setFieldCount(4)` a no-op that reports success.
      const wanted = Math.max(2, Math.min(8, Math.floor(n)));
      if (frame.fieldStyle === 'frame') return frame.fieldCount;
      if (wanted === frame.fieldCount) return frame.fieldCount;
      frame.fieldCount = wanted;
      uFieldCount.value = frame.fieldCount;
      // The TARGET HEIGHT and the seam move with the divisor. Both the march
      // target and (for 'bodies') fieldMesh must move together, or the flesh and
      // the bone weave on different grids — the defect 'bodies' was fixed for.
      resizeLayer(layer);
      return frame.fieldCount;
    },
    get fieldCount() { return frame.fieldCount; },
    resetFieldPhase() { frame.frameIndex = 0; frame.forceFreshFrame = true; },
    get willHold() { return isHoldFrame(frame.frameIndex, frame.halfRate, frame.forceFreshFrame); },
    get halfRate() { return frame.halfRate; },
    setHalfRateMode(n) { frame.halfRateMode = n === 0 ? 0 : 1; },
    get halfRateMode() { return frame.halfRateMode; },
    setOccluderEnabled(on) { depth.hullOccluderOn = on; depth.syncOccluderUniform(); },
    get occluderEnabled() { return depth.hullOccluderOn; },
    setKitOccluderEnabled(on) { depth.kitOccluderOn = on; depth.syncOccluderUniform(); },
    get kitOccluderEnabled() { return depth.kitOccluderOn; },
    get coneEnabled() { return coneUniforms.enabled.value > 0.5; },
    get scale() { return frame.scale; },
    get flipY() { return uFlipY.value > 0.5; },
    get marchTarget() { return target; },
    get checkerPhase() {
      const { x, y } = uCkPhase.value as THREE.Vector4;
      return [x, y] as const;
    },
    get checkerTarget() { return history.accumOn && history.checkerOn ? ckNext : null; },
    /** The occluder pre-pass target, for diagnostics that need occT per pixel
     *  (same access the shell targets already have). */
    get occluderTarget() { return occluder; },
    /** The quarter-res depth-prepass target, for MEASUREMENT readback only
     *  (the occupancy probe pattern — never render through it). */
    get depthPreTarget() { return depthPre; },
    get shellEntryTarget() { return shellEntry; },
    get shellExitTarget() { return shellExit; },
    get targetSize() { return { width: target.width, height: target.height }; },
    get maxWidth() { return frame.fullW; },
    get maxHeight() { return frame.fullH; },
    /** One-pixel footprint radius per unit distance, for the march's AA
     *  epsilon. Derived from the SDF pass height, so it follows the adaptive
     *  resolution ladder automatically. */
    // Checker reconstruction rebuilds a grid of HALF-size pixels (2x the march), so the one-pixel hit
    // tolerance is that pixel, not the march texel — else edges fatten by the march pixel (the 0.25 halo).
    get pixelConeK() { return depth.coneKFor(1) * (history.accumOn && history.checkerOn && !history.twoPhase && !history.prepareSelective ? 0.5 : 1); },
    dispose() {
      history.upscale?.dispose();
      seedPass.dispose();
      refreshTarget?.dispose();
      target.dispose();
      prev.dispose();
      coneCoarse.dispose();
      coneFine.dispose();
      depthPre.dispose();
      occluder.dispose();
      shellEntry.dispose();
      shellExit.dispose();
      // The field buffers and their weave quads (RenderTarget.dispose also
      // releases the attached DepthTexture through the backend's listener).
      fieldFull.dispose();
      fieldPrev.dispose();
      fieldMesh.dispose();
      fieldMeshPrev.dispose();
      fieldQuad.geometry.dispose();
      fieldQuadMat.dispose();
      meshQuad.geometry.dispose();
      meshQuadMat.dispose();
      quad.geometry.dispose();
      quadMat.dispose();
      blitQuad.geometry.dispose();
      blitMat.dispose();
      refineTarget?.dispose();
      refineViewTarget?.dispose();
    },
  };
}
