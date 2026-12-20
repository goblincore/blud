// src/lab/sdf-zombie/webgpu/goo/passes.ts
//
// Render density before the scene, then composite the surface or accumulate a shutter sample.

import * as THREE from 'three/webgpu';
import { setPassLabel } from '../gpu-pass-timing';
import type { GooLayer, GooReconstruction } from './contract';
import { densityTexelsPerOutputPixel } from './field';
import type { GooResources } from './resources';

export function createGooPasses(renderer: THREE.WebGPURenderer, resources: GooResources) {
  const { quad, quadScene, quadCam } = resources;
  const { target, blurA, blurB, streamTarget, streamBlurA, streamBlurB, perStreamField } = resources.targets;
  const { uCamWorld, uCamCfg, uCoverageTexels, uBlurPx } = resources.uniforms;
  const { quads, gooScene, densMat, densStreamMat } = resources.density;
  const { surfMats, surfMatsStream, smoothSurfMats, smoothSurfMatsStream, streamDebugMat, layerMats } = resources.surface;
  const { surfaceLow, lowMats, upMats, lowQuad, lowScene } = resources.low;
  const { blurH, blurV, streamBlurH, streamBlurV, combineBlur, combineRaw } = resources.filters;
  const options = {
    mode: 'overlay' as GooLayer['mode'],
    reconstruction: 'original' as GooReconstruction,
    perStreamOn: false,
    streamDebugOn: false,
    surfaceAtDensityRes: false,
    outputTarget: null as THREE.RenderTarget | null,
    passGate: { density: true, blur: true, surface: true },
  };
  const { passGate } = options;
  // The actual composite destination (canvas backing size or the output
  // target), tracked for the coverage footprint and the diagnostics.
  let lastOutputW = 0;
  let lastOutputH = 0;
  /** Clear new targets before sampling them to avoid WebGPU lazy initialization during the same submission. */
  let targetsNeedInit = true;
  const emptyScene = new THREE.Scene();
  const clearColorScratch = new THREE.Color();
  let streamTargetsNeedInit = true;

  function resize(w: number, h: number) {
    target.setSize(w, h);
    blurA.setSize(w, h);
    blurB.setSize(w, h);
    // ITEM 1's target lives at the density resolution by definition — it is
    // the surface pass running at density res.
    surfaceLow.setSize(w, h);
    // PER-STREAM targets (blood-per-stream spike): sized with the field so
    // they are ready the moment setPerStream(true) first renders. Their
    // explicit-first-clear is lazy (streamTargetsNeedInit), so the shipped
    // path pays neither the clears nor a changed init loop.
    streamTarget.setSize(w, h);
    streamBlurA.setSize(w, h);
    streamBlurB.setSize(w, h);
    perStreamField.setSize(w, h);
    streamTargetsNeedInit = true;
    // setSize reallocates the backing texture — the lazy-init conflict
    // would return on the next frame without a fresh explicit clear.
    targetsNeedInit = true;
  }

  // Both outputs use the canonical density field. Only the normal scene path
  // applies per-stream fusion and hands control back to the host between passes.
  function renderDensity(camera: THREE.PerspectiveCamera, outputTarget: THREE.RenderTarget | null) {
    // The scene camera's lens and pose, as uniforms — the surface pass
    // rebuilds its pixel rays from these (see GOO_SURFACE_WGSL).
    // updateMatrixWorld first: this runs in the drawFn, after the render
    // callback moved the camera but before any render call has refreshed
    // its matrixWorld — without it the goo would lag a frame behind the
    // flesh on every camera move.
    camera.updateMatrixWorld();
    uCamWorld.value.copy(camera.matrixWorld);
    uCamCfg.value.set(
      Math.tan((camera.fov * Math.PI) / 360),
      camera.aspect,
      camera.near,
      camera.far,
    );
    // The composite's real destination: the caller's target when one is
    // bound (post-aa capture), otherwise the canvas backing store. The
    // smooth coverage ramp is scaled by density-texels-per-output-pixel so
    // its feather is one output pixel wide regardless of densityScale.
    lastOutputW = outputTarget ? outputTarget.width : renderer.domElement.width;
    lastOutputH = outputTarget ? outputTarget.height : renderer.domElement.height;
    uCoverageTexels.value = densityTexelsPerOutputPixel(
      target.width, target.height, lastOutputW, lastOutputH,
    );

    if (targetsNeedInit) {
      targetsNeedInit = false;
      setPassLabel('init');
      // All four targets — the blur pair AND the low-res surface target
      // need the same explicit first clear as the density target itself:
      // setSize reallocates the backing texture, and a lazily-initialised
      // texture inside the same encoder as the pass that samples it gets
      // the whole submit rejected. The clear colour is irrelevant here (see
      // sdf-layer's note); what matters is that each texture exists before
      // anything samples it. surfaceLow's PER-FRAME clear (alpha 0 sentinel)
      // is explicit at its pass below.
      for (const t of [target, blurA, blurB, surfaceLow]) {
        renderer.setRenderTarget(t);
        void renderer.render(emptyScene, camera);
      }
    }

    // Pass A — density. Cleared BLACK: the renderer's clear colour is the
    // scene background (0x1a1116), whose red channel would read as a
    // uniform 0.1 density across the whole screen and threshold into a
    // full-frame goo sheet. (Same trap as the occluder pass's clear.)
    // passGate is DIAGNOSTIC ONLY — a skipped pass renders a wrong frame on
    // purpose so a bench can time the chain apart (Phase 0 attribution).
    const restore = camera.layers.mask;
    const prevClear = renderer.getClearColor(clearColorScratch).getHex();
    renderer.setClearColor(0x000000);
    setPassLabel('goo:density');
    renderer.setRenderTarget(target);
    // The per-stream pass below swaps this mesh's material; restore the
    // canonical one here. A no-op in the shipped path (same material).
    if (quads.material !== densMat) quads.material = densMat;
    if (passGate.density) void renderer.render(gooScene, camera);
    renderer.setClearColor(prevClear);
    camera.layers.mask = restore;

    // Pass A2 — the separable blur, horizontal then vertical, each a
    // fullscreen quad at the density target's own resolution. Bypassed
    // ENTIRELY at blurPx = 0: not even a degenerate copy pass runs, and
    // the surface reads the raw density target below.
    const blurred = uBlurPx.value > 0;
    if (blurred && passGate.blur) {
      setPassLabel('goo:blur');
      renderer.setRenderTarget(blurA);
      void renderer.render(blurH.scene, quadCam);
      renderer.setRenderTarget(blurB);
      void renderer.render(blurV.scene, quadCam);
    }
    return prevClear;
  }

  function renderStreams(camera: THREE.PerspectiveCamera, blurred: boolean, prevClear: number) {
    // Pass A3 — PER-STREAM density + blur + combine (blood-per-stream
    // spike). Runs only while the experiment is on. The canonical pass just
    // above still supplies depth/gut; this pass supplies the per-source
    // density the combine picks its dominant stream from. Bounded and
    // FIXED: one density pass, its blur pair and one fullscreen combine,
    // whatever the wound count — channels are packed (GOO_STREAM_CHANNELS)
    // and overflow shares one.
    if (streamTargetsNeedInit) {
      streamTargetsNeedInit = false;
      setPassLabel('init');
      const prevStreamClear = renderer.getClearColor(clearColorScratch).getHex();
      renderer.setClearColor(0x000000);
      for (const t of [streamTarget, streamBlurA, streamBlurB, perStreamField]) {
        renderer.setRenderTarget(t);
        void renderer.render(emptyScene, camera);
      }
      renderer.setClearColor(prevStreamClear);
    }
    if (quads.material !== densStreamMat) quads.material = densStreamMat;
    renderer.setClearColor(0x000000);
    setPassLabel('goo:stream-density');
    renderer.setRenderTarget(streamTarget);
    if (passGate.density) void renderer.render(gooScene, camera);
    renderer.setClearColor(prevClear);
    if (blurred && passGate.blur) {
      setPassLabel('goo:stream-blur');
      renderer.setRenderTarget(streamBlurA);
      void renderer.render(streamBlurH.scene, quadCam);
      renderer.setRenderTarget(streamBlurB);
      void renderer.render(streamBlurV.scene, quadCam);
    }
    setPassLabel('goo:stream-combine');
    renderer.setRenderTarget(perStreamField);
    void renderer.render((blurred ? combineBlur : combineRaw).scene, quadCam);
  }

  function composite(material: THREE.MeshBasicNodeMaterial, output: THREE.RenderTarget | null) {
    if (quad.material !== material) quad.material = material;
    renderer.setRenderTarget(output);
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      void renderer.render(quadScene, quadCam);
    } finally {
      renderer.autoClear = prevAutoClear;
    }
  }

  const render: GooLayer['render'] = (camera, between) => {
    const prevClear = renderDensity(camera, options.outputTarget);
    const blurred = uBlurPx.value > 0;
    if (options.perStreamOn) renderStreams(camera, blurred, prevClear);

    // The middle of the frame belongs to whoever composed us — the whole
    // polygon/sdf/cone/occluder/composite flow. Density already sits in
    // its target, so the surface pass can run after it for free.
    between();

    if (!passGate.surface) return;
    setPassLabel('goo:surface');
    const { mode, reconstruction, perStreamOn, streamDebugOn, surfaceAtDensityRes, outputTarget } = options;
    if (reconstruction === 'smooth') {
      // Continuous coverage is evaluated at the actual output pixel size.
      const wantSmooth = perStreamOn
        ? (streamDebugOn ? streamDebugMat : smoothSurfMatsStream[mode])
        : smoothSurfMats[mode][blurred ? 'blur' : 'raw'];
      composite(wantSmooth, outputTarget);
      return;
    }
    if (surfaceAtDensityRes && !perStreamOn) {
      // ITEM 1 path. Stage 1: the SAME shading graphs (makeOverlayMat /
      // makeLowDepthMat over the same density texture and uniform nodes)
      // render into surfaceLow at density resolution. The low target must
      // clear to BLACK WITH ALPHA 0 every frame — cleared alpha is the
      // upsample's empty sentinel (and would otherwise be a depth of 1 or a
      // gut-masked, opaque sludge in every unshaded texel), and the restored
      // scene clear is the background colour with alpha 1.
      const wantLow = lowMats[mode][blurred ? 'blur' : 'raw'];
      if (lowQuad.material !== wantLow) lowQuad.material = wantLow;
      const prevClearAlpha = renderer.getClearAlpha();
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(surfaceLow);
      void renderer.render(lowScene, quadCam);
      renderer.setClearColor(prevClear, prevClearAlpha);
      // Stage 2: the upsample onto the output. Hardware depth test/write
      // against the scene's depth happens HERE, per output pixel, from the
      // value the shading pass packed into .a (depth mode) — the
      // interleaving contract is unchanged; only the shading resolution
      // moved.
      composite(upMats[mode], outputTarget);
      return;
    }
    // PER-STREAM reads the combine's output (already fused, canonical
    // layout); otherwise the shipped raw/blurred pick. The `surfaceAtDensityRes`
    // perf seam is deliberately not combined with the experiment (the
    // combine already runs at density resolution; the surface must composite
    // at full res for the material tables to stay one texture swap).
    const wantMat = perStreamOn
      ? (streamDebugOn ? streamDebugMat : surfMatsStream[mode])
      : surfMats[mode][blurred ? 'blur' : 'raw'];
    composite(wantMat, outputTarget);
  };

  const renderLayer: GooLayer['renderLayer'] = (camera, layerTarget) => {
    renderDensity(camera, layerTarget);
    if (!passGate.surface) return false;
    setPassLabel('goo:layer');
    const materials = layerMats[options.reconstruction];
    composite(materials[uBlurPx.value > 0 ? 'blur' : 'raw'], layerTarget);
    return true;
  };

  return {
    options, render, renderLayer, resize,
    get outputWidth() { return lastOutputW; },
    get outputHeight() { return lastOutputH; },
    /** PIPELINE WARM-UP (spike program): the goo materials otherwise compile
     *  on the first gout — mid-firefight. compileAsync on each scene graph
     *  the render path uses; the density pass is gated per frame so its
     *  materials compile here instead. */
    async precompile(camera: THREE.PerspectiveCamera) {
      try {
        await renderer.compileAsync(gooScene, camera);
        await renderer.compileAsync(quadScene, quadCam);
        await renderer.compileAsync(blurH.scene, quadCam);
        await renderer.compileAsync(blurV.scene, quadCam);
      } catch (err) {
        console.error('[goo] precompile failed', err);
      }
    },
    async precompileLayer(target?: THREE.RenderTarget) {
      // Compile the reference layer graphs in the SAME scene/target shape
      // renderLayer draws, so the first shutter frame does not pay a
      // mid-firefight pipeline compile. The material is restored afterwards:
      // this is a warm-up, not a pose.
      try {
        const prev = quad.material;
        for (const m of [layerMats.smooth.raw, layerMats.smooth.blur,
          layerMats.original.raw, layerMats.original.blur]) {
          quad.material = m;
          if (target) {
            const prevTarget = renderer.getRenderTarget();
            const prevAutoClear = renderer.autoClear;
            renderer.setRenderTarget(target);
            renderer.autoClear = false;
            try { void renderer.render(quadScene, quadCam); } finally {
              renderer.autoClear = prevAutoClear;
              renderer.setRenderTarget(prevTarget);
            }
          } else {
            await renderer.compileAsync(quadScene, quadCam);
          }
        }
        quad.material = prev;
      } catch (err) {
        console.error('[goo] precompileLayer failed', err);
      }
    },
  };
}
