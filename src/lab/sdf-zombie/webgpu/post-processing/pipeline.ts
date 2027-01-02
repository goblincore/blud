// src/lab/sdf-zombie/webgpu/post-processing/pipeline.ts
//
// Route scene capture, shutter, lighting, temporal effects and presentation in frame order.

import type * as THREE from 'three/webgpu';
import { computeRenderSize } from '../lab-renderer';
import { effectiveSmear as vhsEffectiveSmear } from '../post-vhs';
import { createAntialias } from './antialias';
import { createContactShadows } from './contact-shadows';
import type { PostAa, PostAaCaptureStage, PostAaSink } from './contract';
import { createDistortion } from './distortion';
import { createFireVolume } from './fire-volume';
import { createFocus, withFocusScissor } from './focus';
import { createFullscreen } from './fullscreen';
import { createGlow } from './glow';
import { createOutput } from './output';
import { createPostTargets } from './targets';
import { createTongues } from './tongues';
import { POST_AA_DEFAULTS } from './tuning';
import { createCamera } from './camera';
import { createVhs } from './vhs';
import { fitCanvas } from './viewport';

export function createPostAa(renderer: THREE.WebGPURenderer): PostAa {
  const screen = createFullscreen(renderer);
  const targets = createPostTargets();
  const { sceneTarget } = targets;
  const tongues = createTongues(screen, targets);
  const fire = createFireVolume(screen, targets);
  const aa = createAntialias(screen, targets);
  const camera = createCamera(screen, targets);
  const tape = createVhs(screen, targets);
  const shadows = createContactShadows(screen, targets);
  const glow = createGlow(screen, targets);
  const distortion = createDistortion();
  const output = createOutput(screen, targets, fire, distortion);
  let sharpOn: boolean = POST_AA_DEFAULTS.sharpUpscale;
  const sinks: PostAaSink[] = [];
  let redirected = false;
  let reusable = false;
  let focus: ReturnType<typeof createFocus> | undefined;
  let centered = false;
  let wasCentered = false;
  let wasWarped = false;
  /**
   * PRE-POST CAPTURE STAGE (shutter game integration, 2026-09-17). Runs after
   * the chain has drawn the clean captured frame and BEFORE SSCS/FXAA/VHS, so
   * an exposure resolve composites in working-linear space with the capture's
   * own depth still intact for SSCS. Returns the target the rest of the chain
   * should read (null = no change, keep the capture). See setCaptureStage.
   */
  let captureStage: PostAaCaptureStage | null = null;

  // Run spatial effects while their camera and depth still match. Only
  // the wide capture owns temporal fire history.
  function finishCapture(detail: boolean) {
    if (tongues.enabled) tongues.render();
    if (fire.enabled) {
      if (detail) fire.renderCenter();
      else fire.render();
    }
    const src = captureStage?.(sceneTarget) ?? sceneTarget;
    glow.render(src);
    return shadows.sscs ? shadows.render() : src;
  }

  function refit() {
    reusable = false;
    targets.resize(fitCanvas(renderer, sharpOn), fire.resolutionScale);
    aa.resetHistory();
    camera.resetHistory();
    tape.resetHistory();
    fire.resetHistory();
    output.recomputeLens();
  }
  refit();
  window.addEventListener('resize', refit);

  function redirect() {
    if (redirected) return;
    for (const sink of sinks) sink.setOutputTarget(sceneTarget);
    redirected = true;
  }

  return {
    get captureTarget() { return sceneTarget; },
    presentRotation(map, guard) {
      if (!reusable || !redirected) return false;
      reusable = false;
      return output.presentRotation(map, guard);
    },
    captureLensCenter(detailScale = 1) {
      focus ??= createFocus(screen, targets);
      const { center } = focus;
      focus.resize(detailScale);
      withFocusScissor([center, targets.sscsTarget], detailScale, () => {
        aa.applyFxaa(finishCapture(true), center);
      });
      centered = true;
    },
    render(chain) {
      centered = false;
      reusable = false;
      const smear = aa.smear;
      const vhsOn = tape.vhs !== null;
      const active = aa.fxaa || smear > 0 || sharpOn || output.lens.k > 0 || vhsOn || camera.on
        || shadows.sscs || glow.enabled || tongues.enabled || fire.enabled
        || distortion.active || captureStage !== null;
      if (!active) {
        // The parity path: hand the canvas straight back to the chain.
        if (redirected) {
          for (const s of sinks) s.setOutputTarget(null);
          redirected = false;
        }
        aa.resetHistory();
        chain();
        return;
      }
      redirect();
      targets.initialize(screen);
      chain();
      let src = finishCapture(false);

      // The first of FXAA, VHS, smear or blit converts to display space.
      // The blit decodes once before three applies the canvas transfer.
      // Each intermediate pass flips its sampling Y once to keep orientation.
      // VHS compares successive inputs and replaces smear while enabled.
      let srcIsDisplay = false;
      if (aa.fxaa) {
        src = aa.applyFxaa(src);
        srcIsDisplay = true;
      }
      // Resolve once in display space. VHS and smear now operate on final
      // pixels, and their previous input must use the same projection.
      // The camera applies the lens itself, so the tape then records what the screen shows.
      const warped = centered || camera.on;
      if (centered !== wasCentered || warped !== wasWarped) {
        aa.resetHistory();
        camera.resetHistory();
        tape.resetHistory();
        wasCentered = centered;
        wasWarped = warped;
      }
      if (centered && focus) src = focus.resolve(output.lens);
      // The camera takes the picture, then the tape records it.
      if (camera.on) {
        src = camera.render(src, srcIsDisplay, output.lens, centered);
        srcIsDisplay = true;
      }
      if (vhsOn) {
        src = tape.render(src, srcIsDisplay);
        srcIsDisplay = true;
        aa.resetHistory();
      } else if (smear > 0 && !camera.on) {
        src = aa.blend(src, srcIsDisplay, smear);
        srcIsDisplay = true;
      } else {
        aa.resetHistory();
      }
      output.render(src, srcIsDisplay, sharpOn, warped);
      reusable = true;
    },
    addSink(s) {
      sinks.push(s);
      // A sink registered AFTER the first redirect must be handed the current
      // state immediately. The redirect above only fires on the TRANSITION
      // (`if (!redirected)`), so without this a late sink keeps its output on
      // the canvas while every other pass renders into sceneTarget — and the
      // blit at the end of this frame then paints sceneTarget over the canvas,
      // erasing whatever the late sink drew. Every frame. Silently.
      //
      // This is exactly what hid the goo layer on the game page: game-main
      // awaits the gun GLB between addSink(sdfLayer) and addSink(gooLayer), so
      // frames render (and redirect) during that await and the goo was added
      // afterwards. It also explains why toggling fxaa/smear appeared to
      // "fix" it — a toggle flips `redirected` and re-runs the loop above.
      if (redirected) s.setOutputTarget(sceneTarget);
    },
    setCaptureStage(fn) {
      captureStage = fn;
      // A stage forces the redirected (captured) path. Enabling one after the
      // parity path is running must hand the sinks the capture target NOW, the
      // same late-registration trap addSink documents. Disabling it leaves the
      // redirect in place for this frame; the next render() with every effect
      // off drops back to the canvas parity path.
      if (captureStage !== null) redirect();
    },
    setFxaa(on) {
      aa.setFxaa(on);
      // The previous tape input may be encoded in the other color space.
      tape.resetHistory();
    },
    setSmear: aa.setSmear,
    get fxaa() { return aa.fxaa; },
    get smear() { return aa.smear; },
    get effectiveSmear() { return vhsEffectiveSmear(aa.smear, tape.vhs !== null || camera.on); },
    setTimeFrozen(on, atSeconds) {
      tape.setTimeFrozen(on, atSeconds);
      camera.setTimeFrozen(on, atSeconds);
    },
    setCameraLook: camera.setCameraLook,
    setCameraTerm: camera.setCameraTerm,
    setCameraView: camera.setCameraView,
    setCameraCalm: camera.setCameraCalm,
    get cameraLook() { return camera.cameraLook; },
    get cameraTerms() { return camera.cameraTerms; },
    setVhs: tape.setVhs,
    setVhsTerm: tape.setVhsTerm,
    get vhs() { return tape.vhs; },
    get vhsTerms() { return tape.vhsTerms; },
    setSscs: shadows.setSscs,
    setSscsFleshTex: shadows.setSscsFleshTex,
    setSscsFrame: shadows.setSscsFrame,
    setSscsTerm: shadows.setSscsTerm,
    get sscs() { return shadows.sscs; },
    get sscsTerms() { return shadows.sscsTerms; },
    setTongues: tongues.setTongues,
    setBurnMaskTexture: tongues.setBurnMaskTexture,
    setFireVolume: fire.setFireVolume,
    setFireVolumeData: fire.setFireVolumeData,
    setGlow: glow.setGlow,
    setBlastDistort: distortion.setBlastDistort,
    setBlastDistortStrength: distortion.setBlastDistortStrength,
    setBlastDistortCamera: distortion.setBlastDistortCamera,
    setBlastDepth: distortion.setBlastDepth,
    setBlastDepthView: distortion.setBlastDepthView,
    pushBlastDistort: distortion.pushBlastDistort,
    pushBurnDistort: distortion.pushBurnDistort,
    stepBlastDistort: distortion.stepBlastDistort,
    get blastDepth() { return distortion.blastDepth; },
    get blastDistortCount() { return distortion.blastDistortCount; },
    get blastDistortSlots() { return distortion.blastDistortSlots; },
    get blastDistort() { return distortion.blastDistort; },
    get blastDistortStrength() { return distortion.blastDistortStrength; },
    setContrast: output.setContrast,
    setFlashGrade: output.setFlashGrade,
    setAdrenalineEdge: output.setAdrenalineEdge,
    setAdrenalineBorder: output.setAdrenalineBorder,
    setLens: output.setLens,
    get lens() { return output.lens; },
    setBlitFlipY: output.setBlitFlipY,
    get blitSrcIsDisplay() { return output.blitSrcIsDisplay; },
    setSharpUpscale(on) {
      if (on === sharpOn) return;
      sharpOn = on;
      refit();
    },
    get sharpUpscale() { return sharpOn; },
    get contentSize() {
      return computeRenderSize(window.innerWidth, window.innerHeight);
    },
    dispose() {
      window.removeEventListener('resize', refit);
      focus?.dispose();
      camera.dispose();
      targets.dispose();
      fire.dispose();
      tongues.dispose();
      shadows.dispose();
      screen.dispose();
    },
  };
}
