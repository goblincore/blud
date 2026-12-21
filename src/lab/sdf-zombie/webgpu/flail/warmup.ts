// src/lab/sdf-zombie/webgpu/flail/warmup.ts
//
// Precompile shutter pipelines on clones of the loaded weapon and retry when lighting changes.

import * as THREE from 'three/webgpu';
import type { GameContext } from '../game-context';
import { GIB_BLUR_LAYER } from '../gib-motion-blur';
import type { FlailModel } from './model';

export function createBlurWarmup(ctx: GameContext, model: FlailModel) {
  const { ball, chain, relist } = model;
  // ---- The layer's pipelines, warmed on CLONES (the censer's fix, review I2) ---------------------------
  // A cold first blurred swing builds the ball's and chain's layer-pass render objects mid-swing (the
  // censer measured ~100 + 66 ms: the layer target is rgba16float and sees no scene lights, a different
  // program from the base pass). compileAsync compiles under the DEFAULT pass id, so warming the LIVE
  // meshes would make a default-map render object the base pass flips and disposes. So: CLONES (same
  // geometry + materials), every node on GIB_BLUR_LAYER, never added to the scene and never drawn,
  // compiled in the layer context and KEPT, so the warmed node-builder state and pipelines stay cached for
  // the live meshes' own GIB_SHUTTER_PASS_ID render objects. Started as soon as the GLB (the final meshes
  // and materials) has settled and the gib draw is warm; nothing is offered until it is done. A changed
  // light list re-keys the materials, so refreshLights() re-arms it.
  let warm: 'pending' | 'running' | 'done' = 'pending';
  let warmGen = 0;
  let warmClones: THREE.Object3D[] = [];
  function startWarm(): void {
    if (warm !== 'pending') return;
    const shutter = ctx.gibs.shutter;
    if (ctx.boot.deferredMode || (shutter && !shutter.diagnostics().supported)) { warm = 'done'; return; }
    if (!shutter || !model.glbSettled) return;
    if (ctx.boot.warmBackground.gibDraw() !== 'draw') return;
    const cap = ctx.render.postAa?.captureTarget;
    if (!cap) return;
    warm = 'running';
    const gen = warmGen;
    const scene = ctx.boot.handle.scene;
    const camera = ctx.boot.handle.camera as THREE.PerspectiveCamera;
    const clones = [ball, chain].map((root) => {
      const c = root.clone(true);
      c.traverse((o) => {
        o.layers.set(GIB_BLUR_LAYER);
        // compileAsync frustum-culls like a draw: a parentless clone near the world origin would be
        // outside the camera and silently skipped.
        o.frustumCulled = false;
        const im = o as THREE.InstancedMesh;
        if (im.isInstancedMesh) {
          im.count = Math.max(1, im.count);
          // three keys an INSTANCED mesh's material cache by object.uuid (RenderObject.getMaterialCacheKey),
          // so a clone with its own uuid would warm a program the live chain never looks up. Render objects
          // are looked up by object IDENTITY; the uuid only enters this string key.
          im.uuid = chain.uuid;
          // …but the node-builder state that key finds is SHARED, and its instance node binds the buffer
          // it was built with: warmed on the clone's own copy of the matrices, the live chain's layer draw
          // read the clone's frozen matrices and the chain VANISHED whenever it was lifted (measured:
          // chain-only blur, gain 0.04 and 1 alike). Share the live attribute, so the state binds it.
          im.instanceMatrix = chain.instanceMatrix;
          im.instanceColor = chain.instanceColor;
        }
      });
      c.updateMatrixWorld(true);
      return c;
    });
    void (async () => {
      let ok = true;
      for (const c of clones) ok = (await shutter.precompileSubjectInBackground(c, cap, scene, camera, 20_000)) && ok;
      if (!ok) console.warn('[sdf-game] flail blur warm did not fully compile — the first swing may hitch');
      if (gen !== warmGen) { warm = 'pending'; return; }   // re-armed meanwhile: go again
      warmClones = clones;
      warm = 'done';
    })();
  }
  void warmClones;

  return {
    startWarm,
    get state() { return warm; },
    refreshLights() {
      if (relist() && warm !== 'pending') { warmGen++; if (warm === 'done') warm = 'pending'; }
    },
  };
}
