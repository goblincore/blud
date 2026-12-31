// src/lab/sdf-zombie/webgpu/sdf-layer/precompile.ts
//
// Warm object and fullscreen pipelines in their actual targets and restore renderer and camera state.

import type { LayerResources } from './resources';
import type { SdfLayer } from './contract';
import {
  SDF_LAYER, PRECOMPILE_COLD_PASS_TIMEOUT_MS, PRECOMPILE_PASS_TIMEOUT_MS, CONE_LAYER, SHELL_LAYER,
  SHELL_EXIT_LAYER, DEPTH_PREPASS_LAYER, REFINE_LAYER,
} from './layers';
import * as THREE from 'three/webgpu';

export function createPrecompile(layer: LayerResources): Pick<SdfLayer, 'precompile' | 'precompileInBackground' | 'precompilePasses'> {
  const { renderer, frame, history, march, fields, depth, screens, seedPass } = layer;
  const { accumNext, ckNext } = history;
  const {
    target, marchMrt, refineTarget, refineMrt, detailScene, detailTarget, refineViewScene,
    refineViewTarget,
  } = march;
  const { fieldFull } = fields;
  const {
    coneUniforms, coneCoarse, occluderUniforms, occluder, shellUniforms, shellEntry, shellExit,
    depthPreUniforms, depthPre, blitScene, prev,
  } = depth;
  const { accumScene, ckScene, ckMrt, quadScene, lateScene, quadCam } = screens;

  return {
    async precompile(object, scene, camera) {
      const previousTarget = renderer.getRenderTarget();
      const previousMask = camera.layers.mask;
      try {
        camera.layers.set(SDF_LAYER);
        renderer.setRenderTarget(target);
        if (marchMrt) renderer.setMRT(marchMrt as never);
        try { await renderer.compileAsync(object, camera, scene); } finally { if (marchMrt) renderer.setMRT(null); }
      } finally {
        renderer.setRenderTarget(previousTarget);
        camera.layers.mask = previousMask;
      }
    },
    async precompileInBackground(object, scene, camera, opts) {
      const timeoutMs = opts?.timeoutMs ?? PRECOMPILE_COLD_PASS_TIMEOUT_MS;
      const previousTarget = renderer.getRenderTarget();
      // A CLONE, deliberately: the live loop is drawing between awaits, and the
      // real camera's layer mask must not be SDF_LAYER for the whole compile. Not recursive: the viewmodel hangs under
      // the camera, and a clone of it per compile (6 MB, kept by three's render lists) was 200 MB on MAP28's 30 crowd types.
      const bgCamera = new THREE.PerspectiveCamera().copy(camera, false);
      bgCamera.layers.set(SDF_LAYER);
      bgCamera.updateMatrixWorld();
      bgCamera.matrixWorldInverse.copy(bgCamera.matrixWorld).invert();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        renderer.setRenderTarget(target);
        if (marchMrt) renderer.setMRT(marchMrt as never);
        // Restore the renderer's globals IMMEDIATELY after the synchronous
        // prologue: compileAsync has already snapshot the render context
        // (target + MRT) that the pipeline descriptor is built against.
        const compile = renderer.compileAsync(object, bgCamera, scene);
        if (marchMrt) renderer.setMRT(null);
        renderer.setRenderTarget(previousTarget);
        const timeout = new Promise<'timeout'>((r) => { timer = setTimeout(() => r('timeout'), timeoutMs); });
        const outcome = await Promise.race([compile.then(() => 'ok' as const), timeout]);
        if (timer !== undefined) clearTimeout(timer);
        if (outcome === 'timeout') {
          console.warn(`[sdf-layer] background precompile did not settle in ${timeoutMs} ms — degrading`);
          return false;
        }
        return true;
      } catch (err) {
        console.warn('[sdf-layer] background precompile failed', err);
        return false;
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (marchMrt) renderer.setMRT(null);
        renderer.setRenderTarget(previousTarget);
      }
    },
    async precompilePasses(scene, camera, opts) {
      const passTimeoutMs = opts?.passTimeoutMs ?? PRECOMPILE_PASS_TIMEOUT_MS;
      const previousTarget = renderer.getRenderTarget();
      const previousMask = camera.layers.mask;
      let n = 0;
      // One failure must not cost the rest: a warm-up is best-effort, and a
      // pass whose pipeline cannot be built here will simply be built the way
      // it always was.
      const compile = async (
        what: string,
        s: THREE.Scene,
        cam: THREE.Camera,
        t: THREE.RenderTarget | null,
        mrtNode: unknown = null,
      ) => {
        const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
        try {
          renderer.setRenderTarget(t);
          if (mrtNode) renderer.setMRT(mrtNode as never);
          try {
            // BOUNDED. A compileAsync whose pipeline creation fails inside the
            // backend can leave its promise unsettled — which would hold the
            // warm-up (and the loader behind it) forever. A pass that does not
            // settle here is simply left to compile the way it always did.
            let timer: ReturnType<typeof setTimeout> | undefined;
            const timeout = new Promise<'timeout'>((r) => { timer = setTimeout(() => r('timeout'), passTimeoutMs); });
            const outcome = await Promise.race([renderer.compileAsync(s, cam).then(() => 'ok' as const), timeout]);
            if (timer !== undefined) clearTimeout(timer);
            if (outcome === 'timeout') { console.warn(`[sdf-layer] precompile ${what} did not settle in ${passTimeoutMs} ms — skipped`); return; }
          } finally { if (mrtNode) renderer.setMRT(null); }
          n++;
        } catch (err) {
          console.warn(`[sdf-layer] precompile ${what} failed after ${Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - t0)} ms`, err);
        }
      };
      try {
        // --- the marched twins, one layer at a time -------------------------
        camera.layers.set(SDF_LAYER);
        const seed = seedPass.prepare();
        // Only a boot where the seed could ever draw (a single-attachment march) compiles it.
        if (seed && !marchMrt) seed.mesh.visible = true;
        await compile('march', scene, camera, target, marchMrt);
        if (seed) seed.mesh.visible = false;
        // GATED BY THE SAME FLAG THE RENDER PATH READS. Warming a pass that is
        // off is not free and not harmless: an off-by-default twin can carry a
        // stale mapBody argument list that only fails at pipeline creation, and
        // compiling it here would spend the warm-up's budget producing an error
        // for a pass that never runs.
        if (coneUniforms.enabled.value > 0.5) {
          camera.layers.set(CONE_LAYER);
          await compile('cone', scene, camera, coneCoarse);
        }
        if (occluderUniforms.enabled.value > 0.5) {
          depth.setOccluderLayers(camera.layers);
          await compile('occluder', scene, camera, occluder);
        }
        if (shellUniforms.enabled.value > 0.5) {
          camera.layers.set(SHELL_LAYER);
          await compile('shell-entry', scene, camera, shellEntry);
          camera.layers.set(SHELL_EXIT_LAYER);
          await compile('shell-exit', scene, camera, shellExit);
        }
        if (depthPreUniforms.cfg.value.x > 0.5) {
          camera.layers.set(DEPTH_PREPASS_LAYER);
          await compile('depth-pre', scene, camera, depthPre);
        }
        if (refineTarget && refineMrt) {
          camera.layers.set(REFINE_LAYER);
          await compile('refine', scene, camera, refineTarget, refineMrt);
        }
        camera.layers.mask = previousMask;
        // --- the layer's own fullscreen passes -------------------------------
        await compile('prev-blit', blitScene, quadCam, prev);
        if (history.accumOn) await compile('accum', accumScene, quadCam, accumNext);
        if (history.accumOn && history.checkerOn) await compile('checker', ckScene, quadCam, ckNext, ckMrt);
        if (detailScene) await compile('detail', detailScene, quadCam, detailTarget);
        if (refineViewScene && refineViewTarget) await compile('refine-view', refineViewScene, quadCam, refineViewTarget);
        await compile('composite', quadScene, quadCam, frame.outputTarget);
        // --- the late effects (SdfLayer.lateScene): drawn over the composite into the same target as render() draws them. They are
        // hidden until their moment (the egg, the screen emergence pass), so flip them visible across the compile: a hidden mesh is
        // skipped, and its pipeline was then built in the middle of the first frame it showed (a half-second freeze at the start of
        // the emergence on a cold shader cache).
        if (lateScene.children.length > 0) {
          const flipped: THREE.Object3D[] = [];
          lateScene.traverse((o) => { if (!o.visible) { flipped.push(o); o.visible = true; } });
          lateScene.fog = scene.fog;
          try { await compile('late-fx', lateScene, camera, frame.fieldStyle === 'frame' ? fieldFull : frame.outputTarget); }
          finally { for (const o of flipped) o.visible = false; }
        }
        // --- the upscale stage's passes --------------------------------------
        if (history.upscale) n += await history.upscale.precompile(renderer, quadCam);
      } finally {
        renderer.setRenderTarget(previousTarget);
        camera.layers.mask = previousMask;
      }
      return n;
    },
  };
}
