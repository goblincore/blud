// src/lab/sdf-zombie/webgpu/goo/layer.ts
//
// Connect the public goo controls to instance uploads, rendering passes and the lifetime of the layer.

import type * as THREE from 'three/webgpu';
import type { GooDensityDiagnostics, GooLayer, GooLightRig } from './contract';
import { createGooResources } from './resources';
import { createGooPasses } from './passes';
import { GOO_TUNING } from './tuning';
import { createGooUpload } from './upload';

export function createGooLayer(
  renderer: THREE.WebGPURenderer,
  rig: GooLightRig,
): GooLayer {
  const resources = createGooResources(rig);
  const { target, blurB } = resources.targets;
  const {
    uFlipY, uStreamDebug, uThresh, uLegacy, uEdge, uBlurPx, uAbsorb, uSpec,
    uGloss, uRim, uShadowRed, uNormalMode,
  } = resources.uniforms;
  const upload = createGooUpload(resources.density);
  const particles = upload.options;
  const passes = createGooPasses(renderer, resources);
  const frame = passes.options;
  let densityScale: number = GOO_TUNING.densityScale;
  let lastSdfW = 0;
  let lastSdfH = 0;

  return {
    precompile: passes.precompile,
    precompileLayer: passes.precompileLayer,
    render: passes.render,
    renderLayer: passes.renderLayer,
    sync(sim, camera) { upload.sync(sim, camera, target.height, frame.perStreamOn); },
    setSize(sdfWidth, sdfHeight) {
      lastSdfW = sdfWidth;
      lastSdfH = sdfHeight;
      const w = Math.max(1, Math.round(sdfWidth * densityScale));
      const h = Math.max(1, Math.round(sdfHeight * densityScale));
      passes.resize(w, h);
    },
    setOutputTarget(t) { frame.outputTarget = t; },
    setFlipY(on) { uFlipY.value = on ? 1 : 0; },
    // CEILING RAISED TO 4 (2026-08-31). It was 0.95, and the file's own note
    // says "a lone blob peaks near 1.0" — so no threshold in the old range
    // could ever REJECT a single droplet, and the field rendered every
    // isolated bead as its own oval blob no matter how it was tuned. Owner
    // read that as "little oval drops" three rounds running. Above 1 the
    // threshold starts demanding genuine overlap, which is the whole point
    // of a metaball: 2 blobs to cross ~1.5, 3 to cross ~2.5. The lab keeps
    // its 0.4 default, so nothing there moves.
    setThreshold(v) { uThresh.value = Math.max(0.05, Math.min(4, v)); },
    setEdge(v) { uEdge.value = Math.max(1.01, Math.min(4, v)); },
    // Ceiling 5 -> 16: wider blur is how neighbouring peaks merge before the
    // threshold sees them. (5.5 was being silently clamped to 5.)
    setBlurPx(v) { uBlurPx.value = Math.max(0, Math.min(16, v)); },
    setSizeScale(v) { particles.sizeScale = Math.max(0.05, Math.min(1.5, v)); },
    // CLAMP RANGES are checked against what the shader actually produces, not
    // guessed — see the setThreshold note above for what guessing cost.
    // absorb: 0 flattens the body to one colour (not the pre-viscosity look
    // — the base literal changed too, see GOO_TUNING.absorb above). Ceiling
    // kept at 3: it is the CORE that saturates, not the fringe — the fringe
    // band (dens - thresh <= ~0.24 at default threshold/edge) still
    // transmits ~81% red at absorb 3, but past absorb ~2.5 a core of dens
    // ~2 is already down to ~24% red survival (and near-zero green/blue),
    // so a higher ceiling would only push the fringe darker, not recover
    // any usable range in the core.
    setAbsorb(v) { uAbsorb.value = Math.max(0, Math.min(3, v)); },
    setSpec(v) { uSpec.value = Math.max(0, Math.min(4, v)); },
    // gloss FLOOR of 8, not 1: below ~8 the lobe is wider than the blob and
    // the whole surface reads as flat white, which looks like a broken pass.
    setGloss(v) { uGloss.value = Math.max(8, Math.min(400, v)); },
    setRim(v) { uRim.value = Math.max(0, Math.min(1, v)); },
    // CEILING RAISED 4 -> 8 (2026-08-31): the owner's chosen value landed
    // exactly ON the old ceiling, which is the signature of a clamp that is
    // silently capping intent rather than guarding a range. Same reason the
    // gloss ceiling went 220 -> 400. Both were guesses; neither was measured.
    // Ceiling 4, not 0.8: the old hard-coded 0.8 was a floor-to-ceiling range
    // of exactly one value, and the knob is only interesting BELOW it anyway.
    setStretch(v) { particles.stretchMax = Math.max(0, Math.min(8, v)); },
    setShadowRed(v) { uShadowRed.value = Math.max(0, Math.min(0.6, v)); },
    setSurfaceNormals(on) { uNormalMode.value = on ? 1 : 0; },
    setMode(m) { frame.mode = m; },
    setReconstruction(m) { frame.reconstruction = m; },
    setExtraBlobs: upload.setExtraBlobs,
    setSelection(sel) { particles.selection = sel; },
    // PER-STREAM FUSION (blood-per-stream spike): see the interface docs.
    setPerStream(on) { frame.perStreamOn = !!on; },
    get perStream() { return frame.perStreamOn; },
    setStreamRamp(sec) { particles.streamRampSec = Math.max(0, Math.min(4, sec)); },
    get streamRamp() { return particles.streamRampSec; },
    setStreamDebug(on) { frame.streamDebugOn = !!on; uStreamDebug.value = on ? 1 : 0; },
    get streamDebug() { return frame.streamDebugOn; },
    setUploadOptimization(on) { particles.uploadOptimization = !!on; },
    setSurfaceAtDensityRes(on) { frame.surfaceAtDensityRes = on; },
    setMinTexelRadius(v) { particles.minTexelRadius = Math.max(0, Math.min(16, v)); },
    setAreaPriority(on) { particles.areaPriority = on; },
    setSplatFadeTail(v) { particles.splatFadeTail = Math.max(0, Math.min(GOO_TUNING.maxParticles, Math.round(v))); },
    setDensityScale(v) {
      const next = Math.max(0.05, Math.min(1, v));
      if (next === densityScale) return;
      densityScale = next;
      if (lastSdfW > 0 && lastSdfH > 0) this.setSize(lastSdfW, lastSdfH);
    },
    get densityScale() { return densityScale; },
    setParticleCap(n) { particles.particleCap = Math.max(0, Math.min(GOO_TUNING.maxParticles, Math.floor(n))); },
    get particleCap() { return particles.particleCap; },
    setPassGate(g) {
      if (g.density !== undefined) frame.passGate.density = g.density;
      if (g.blur !== undefined) frame.passGate.blur = g.blur;
      if (g.surface !== undefined) frame.passGate.surface = g.surface;
    },
    get mode() { return frame.mode; },
    get debugTargets() { return { density: target, blurred: blurB }; },
    get liveCount() { return upload.liveCount; },
    get syncCalls() { return upload.syncCalls; },
    setLegacyGamma(on) { uLegacy.value = on ? 1 : 0; },
    get threshold() { return uThresh.value; },
    get sizeScale() { return particles.sizeScale; },
    get edge() { return uEdge.value; },
    get blurPx() { return uBlurPx.value; },
    get absorb() { return uAbsorb.value; },
    get spec() { return uSpec.value; },
    get gloss() { return uGloss.value; },
    get rim() { return uRim.value; },
    get stretch() { return particles.stretchMax; },
    get shadowRed() { return uShadowRed.value; },
    get surfaceNormals() { return uNormalMode.value > 0.5; },
    get surfaceAtDensityRes() { return frame.surfaceAtDensityRes; },
    get minTexelRadius() { return particles.minTexelRadius; },
    get areaPriority() { return particles.areaPriority; },
    get splatFadeTail() { return particles.splatFadeTail; },
    get passGate() { return { ...frame.passGate }; },
    get targetSize() { return { width: target.width, height: target.height }; },
    get reconstruction() { return frame.reconstruction; },
    get extraBlobCount() { return upload.extraCount; },
    get densityDiagnostics(): GooDensityDiagnostics {
      const { outputWidth: lastOutputW, outputHeight: lastOutputH } = passes;
      return {
        densityWidth: target.width,
        densityHeight: target.height,
        sourceWidth: lastSdfW,
        sourceHeight: lastSdfH,
        outputWidth: lastOutputW,
        outputHeight: lastOutputH,
        densityScale,
        texelsPerSourcePixelX: lastSdfW > 0 ? target.width / lastSdfW : 0,
        texelsPerSourcePixelY: lastSdfH > 0 ? target.height / lastSdfH : 0,
        texelsPerOutputPixelX: lastOutputW > 0 ? target.width / lastOutputW : 0,
        texelsPerOutputPixelY: lastOutputH > 0 ? target.height / lastOutputH : 0,
        smoothForcesFullResComposite: frame.reconstruction === 'smooth',
      };
    },
    dispose: resources.dispose,
  };
}
