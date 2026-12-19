// src/lab/sdf-zombie/webgpu/game-render-warmup.ts
//
// Warm the renderer, release the loader gate and schedule background pipeline compilation.

import * as THREE from 'three/webgpu';
import { SDF_LAYER, PRECOMPILE_COLD_PASS_TIMEOUT_MS } from './sdf-layer';
import type { GameContext } from './game-context';
import { defaultUniforms, blankFaceTexture } from './zombie-gpu';
import type { Vec3 } from '../types';
import { emergenceLevelReady } from './game-emergence';
import { coordinateWarmGate, type WarmOutcome } from './warm-gate';
import { warmGore } from './game-gore-spread';
import { makeChunk } from '../gib-chunks';
import { chunkExtent } from '../extent';
import { createChunkGpuView, type ChunkGpuView } from './zombie-gpu';
import type { Primitive } from '../types';
import { warmDetachedKit } from './game-kit-prewarm';
import { setLoader } from './game-loader-status';
import { degradeFailedEarlyzFronts } from './earlyz/earlyz-boot';
import { warmGeneralMarch } from './march-compute';

// PIPELINE WARM-UP (spike program, 2026-09-10). three's WebGPU backend
// compiles a pipeline the first time a material+geometry pair renders —
// MID-FRAME, which the owner has felt as a freeze on the first shot or
// first gout of a session (cpu:draw spikes to 26-38 ms in the bench).
//
// STARTUP-HITCH ATTRIBUTION (2026-09-14, probe in
// scripts/startup-hitch-probe.mjs): the 2026-09-13 shape — flip hidden
// objects, compileAsync(scene), precompilePasses — left three costs on the
// first LIVE frame, all measured there as one 780-1635 ms frame (the
// owner's 2360 ms [Violation] right after [warm]):
//
// 1. WRONG CONTEXT. compileAsync compiles against the CANVAS, but the live
//    draw renders the main scene into post-aa's HalfFloat sceneTarget
//    (attachment formats are part of three's pipeline cache key) — so every
//    main-pass pipeline re-created at the first presented frame (gun
//    'Steel'/plates, level, shadow pass, VHS chain: ~57-68 creations).
// 2. COMPUTE. The warm never dispatched compute: the first crowd sync
//    created all 24 tile-bin compute pipelines (6 types x 4 kernels)
//    mid-frame.
//
// The warm now pauses the loop (as before), lets the gun finish (its
// materials, the muzzle light and the level-shadow rig enter the scene with
// it), runs one empty-group tile-bin per crowd type, then draws ONE REAL
// FRAME via handle.drawOnce() — the full live draw path (scene into
// sceneTarget, sdf layer, goo, post chain incl. VHS) — so everything
// compiles in the context it will actually run in, behind the loader.
export async function warmPipelines(ctx: GameContext, mark: (name: string) => void): Promise<WarmOutcome> {
  const { scene, camera } = ctx.boot.handle;
  const tInvoke = performance.now();
  const flipped: THREE.Object3D[] = [];
  // The render loop is ALREADY armed here (createLabRenderer starts it; the
  // game drawFn replaced the default at setDrawFn) — suspend before anything
  // compiles so nothing renders warm and nothing compiles mid-frame.
  // SUSPEND, do not change intent: a rig that pauses the loop while this is
  // in flight must win (warm-gate.ts createLoopController).
  ctx.boot.loopControl.suspend();
  mark('warm-invoked');
  // The gun load is awaited earlier in boot, so this has usually resolved
  // already; awaiting it keeps the ordering explicit — the weapon's
  // materials and the lights it registers must be in the scene before the
  // compiles below run.
  //
  // TIMING SPLIT (2026-09-16). Awaiting a settled promise queues a
  // microtask, and main() yields at its next await; measured on the shipped
  // page that interlude is only 9-27 ms, so this continuation starts just
  // after warmPipelines() was invoked. The split is kept because `ms` should
  // be the warm's own work (it now equals the sum of `phases`) and because it
  // stays correct if more synchronous code is ever added between the invoke
  // and this point. `bootBeforeWarmMs` is that interlude, reported, not
  // folded into the warm.
  await ctx.weapon.gunReadyPromise;
  const t0 = performance.now();
  ctx.boot.warmT0 = t0;
  mark('warm-steps-start');
  let passesCompiled = 0;
  let computesWarmed = 0;
  // A warm that throws is a FAILED warm: the loader gate must say so rather
  // than presenting the resolved promise as success (reviewer fix 2026-09-16b).
  let didFail = false;
  const phases: Record<string, number | number[] | Record<string, number>> = {};
  try {
    let tp = performance.now();
    scene.traverse((o) => {
      // Any invisible Object3D, not just meshes: a hidden GROUP (flash
      // group) hides visible children that the compiles would otherwise
      // skip — the first-shot freeze survived for exactly those.
      if (!o.visible) { flipped.push(o); o.visible = true; }
    });
    phases.flip = performance.now() - tp;
    mark('warm-flip-done');
    // CROWD TILE-BIN COMPUTES (attribution 2 above). An empty-group bin
    // dispatches the same four kernels with zero visible slots, so the
    // pipelines are built here instead of in the first crowd sync.
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    tp = performance.now();
    if (ctx.crowd.on) {
      const warmGrid = {
        widthPx: ctx.render.sdfLayer.targetSize.width,
        heightPx: ctx.render.sdfLayer.targetSize.height,
      };
      const perType: number[] = [];
      for (const t of ctx.crowd.types.values()) {
        const t1 = performance.now();
        t.tiles.bin([], camera, 0, warmGrid);
        perType.push(Math.round((performance.now() - t1) * 10) / 10);
        computesWarmed++;
      }
      phases.crowdBinsPerType = perType;
    }
    phases.crowdBins = performance.now() - tp;
    mark('warm-crowd-bins-done');
    // Open heads need the general march from their first frame. Overlap it
    // with the remaining passes, tracking failures even before we join it.
    const generalStart = performance.now();
    const general = ctx.crowd.on && !ctx.boot.deferredMode
      ? Promise.allSettled([warmGeneralMarch(ctx.boot.handle.renderer)]).then(([result]) => {
        phases.generalMarch = performance.now() - generalStart;
        return result;
      }) : undefined;
    tp = performance.now();
    if (ctx.goo.layer) await ctx.goo.layer.precompile(camera);
    phases.goo = performance.now() - tp;
    mark('warm-goo-done');
    tp = performance.now();
    await ctx.vfx.surfaceBlood?.precompile(camera);
    phases.surfaceBlood = performance.now() - tp;
    // ONE REAL FRAME (attribution 1 above). The previous warm-up ended here
    // with a compileAsync(scene, camera) — canvas context — and every
    // main-pass pipeline still had to be built the first time the live draw
    // rendered into post-aa's HalfFloat target. drawFn IS the live draw
    // path; running it once, loop paused and loader up, compiles the level,
    // the weapon, the shadow map, the sprites and the post chain exactly
    // where they will run.
    //
    // ORDERING (measured 2026-09-14): this MUST run before
    // sdfLayer.precompilePasses. The march pass's compileAsync queues the
    // crowd material's pipeline for ASYNC creation; a queued pipeline reads
    // as not-ready, so the later real frame would SKIP the crowd march, and
    // under load the queued creation settled up to 51 s late (the probe's
    // slowest-creation record) — a boot window with no crowd at all. Drawn
    // here FIRST, the crowd pipeline is created synchronously inside the
    // march submit and precompilePasses below becomes a cache-hit
    // confirmation pass.
    //
    // COLD-COMPILE CORRECTION (2026-09-18). That "51 s under load" was not
    // load: it is what the march pipelines cost whenever the OS Metal shader
    // cache has no entry for them, i.e. after ANY edit to the march WGSL.
    // Measured by changing one smin constant on unchanged code: drawOnce
    // 1.8 s cached -> 80-101 s cold, 83 s of it the main thread blocked in
    // createShaderModule behind the GPU process's SYNCHRONOUS pipeline
    // builds. Headed Chrome's GPU watchdog kills the GPU process during that
    // stall ("device lost" on the loader), so the compile never completes,
    // is never cached, and every reload fails the same way until something
    // that survives the stall (a headless probe) fills the cache.
    //
    // So the async compile now runs FIRST and is genuinely AWAITED, with the
    // cold per-pass bound instead of the 8 s one whose give-up is what left
    // the queued pipeline not-ready for the real frame. Cold, the wait is
    // idle main-thread time behind the loader (measured 79 s idle, drawOnce
    // 1.2 s after it); cached, it is a few hundred ms. drawOnce stays: it
    // still compiles the main pass / post chain in their live context.
    // HIDE THE CROWD MESHES BEFORE THE BOOT COMPILE (defer-compile task,
    // 2026-09-19). The boot precompile walks VISIBLE objects, so a visible
    // crowd type mesh would queue the crowd program and put its ~48 s cold
    // compile back behind the loader. The background crowd job flips a mesh
    // visible only across its own compileAsync prologue, then hides it again.
    if (ctx.boot.backgroundMode && ctx.crowd.on) {
      for (const t of ctx.crowd.types.values()) {
        t.mesh.visible = false; t.depthPreMesh.visible = false;
        if (t.frontMesh) t.frontMesh.visible = false;
      }
    }
    // THE GIB / CHUNK MARCH VARIANT (2026-09-18) now compiles in the
    // BACKGROUND set (2026-09-19): detached pieces march through the SHARED
    // chunk material, whose ~364 KB shader no boot object uses. It used to be
    // warmed here behind the loader because the first dismemberment built it
    // SYNCHRONOUSLY mid-game (47.8 s + a second stall, cold). The protection
    // stays; only the WAITING moves — `startBackgroundCompiles` rebuilds this
    // throwaway view right after `ready` and compiles both contexts, and the
    // chunk draw is SKIPPED until the tracker says ready.
    //
    // DEFERRED ROUTE keeps the old behind-the-loader warm: its G-buffer router
    // draws the chunk mesh directly, so the setBodies skip does not cover it.
    let warmChunkView: ChunkGpuView | null = null;
    if (!ctx.boot.backgroundMode) {
      try {
        warmChunkView = createWarmChunkView(
          ctx,
          ctx.boot.deferredMode ? { output: 'surface', shadowReceiver: 'level-only' } : undefined,
        );
        warmChunkView.object.layers.set(SDF_LAYER);
        scene.add(warmChunkView.object);
      } catch (err) {
        console.warn('[warm] gib-variant warm view could not be built — first gib will compile live', err);
      }
    }
    tp = performance.now();
    try {
      await ctx.render.sdfLayer.precompilePasses(scene, camera, { passTimeoutMs: PRECOMPILE_COLD_PASS_TIMEOUT_MS });
      phases.asyncFirst = performance.now() - tp;
      mark('warm-async-first-done');
      tp = performance.now();
      if (!ctx.boot.backgroundMode) {
        if (warmChunkView && ctx.gibs.shutter) {
          await ctx.gibs.shutter.precompileSubject(
            warmChunkView.object, ctx.render.postAa.captureTarget, scene, camera, PRECOMPILE_COLD_PASS_TIMEOUT_MS,
          );
        }
        phases.gibVariant = performance.now() - tp;
        mark('warm-gib-variant-done');
      } else {
        // Moved off the loader path; the real number lands in
        // backgroundDone.gib once startBackgroundCompiles settles it.
        phases.gibVariant = 0;
      }
    } finally {
      if (warmChunkView) {
        scene.remove(warmChunkView.object);
        warmChunkView.dispose();
      }
    }
    tp = performance.now();
    // The fire volume is a post pass that only binds while something burns:
    // switch it on (a dummy capsule, out of view) for this one real frame so
    // its pipelines compile here, not on the first ignite.
    const unwarmFire = ctx.vfx.burning.warmVolume();
    // Every skeleton segment batch of the cast, built and drawn once (degenerate) in this real frame: otherwise
    // the first hit that exposes bone builds ~20 of them in one frame (mesh-renderer.ts PREWARM_PER_UPDATE).
    ctx.render.segMeshRenderer?.prewarmNext(Infinity, true);
    // The first blood's cold start (game-gore-spread.ts warmGore): a scratch blood sim drawn in this frame, its
    // spawn/step/sync code run once, the live sim swapped back after. `?gorespread=0` skips it.
    const tg = performance.now();
    const unwarmGore = warmGore(ctx, camera);
    phases.goreWarm = performance.now() - tg;
    let unwarmKit: (() => void) | undefined;
    let unwarmEyes: (() => void) | undefined;
    try {
      unwarmEyes = ctx.boot.kitEye?.warmStart();
      unwarmKit = warmDetachedKit(ctx);
      ctx.boot.handle.drawOnce();
    } finally {
      unwarmKit?.();
      unwarmEyes?.();
      unwarmFire();
      unwarmGore();
    }
    phases.drawOnce = performance.now() - tp;
    mark('warm-draw-once-done');
    // The SDF layer's own passes: the twins in their real target/MRT context,
    // the fullscreen passes (blit/accum/detail/refine-view/composite) that are
    // in private scenes the traversal above cannot reach, and the upscale
    // stage's per-layer passes. See SdfLayer.precompilePasses.
    tp = performance.now();
    passesCompiled = await ctx.render.sdfLayer.precompilePasses(scene, camera);
    phases.precompile = performance.now() - tp;
    mark('warm-precompile-done');
    if (general) {
      tp = performance.now();
      const result = await general;
      phases.generalMarchWait = performance.now() - tp;
      if (result.status === 'rejected') throw result.reason;
    }
    // BACKGROUND-SET TIMINGS (defer-compile task). These OBJECTS are shared
    // into `__warmDone.phases`, so a driver that grabbed __warmDone at ready
    // still sees each value as the background job settles. The deferred route
    // defers nothing, so settle the tracker ready here and leave them empty.
    phases.backgroundStart = ctx.boot.warmBackgroundTimes.start;
    phases.backgroundDone = ctx.boot.warmBackgroundTimes.done;
    if (!ctx.boot.backgroundMode) {
      ctx.boot.warmBackground.settle('gib', true);
      if (ctx.crowd.on) ctx.boot.warmBackground.settle('crowd', true);
    }
    const done = {
      ms: Math.round(performance.now() - t0),
      bootBeforeWarmMs: Math.round(t0 - tInvoke),
      flipped: flipped.length,
      // WHAT the 61 hidden objects are — the flip exists for the flash
      // group, but the traversal takes everything; the names make an
      // over-broad warm visible instead of guessed.
      flippedNames: flipped.slice(0, 80).map((o) => `${o.type}:${o.name || '?'}`),
      passes: passesCompiled,
      computes: computesWarmed,
      phases,
    };
    (window as unknown as Record<string, unknown>).__warmDone = done;
    console.log(`[warm] ${done.ms} ms of warm steps after ${done.bootBeforeWarmMs} ms of synchronous boot (${done.flipped} hidden objects, ${done.computes} crowd types, ${passesCompiled} stage/layer passes)`);
    console.log(`[warm] phases ${JSON.stringify(phases)}`);
  } catch (err) {
    didFail = true;
    console.error('[warm] pipeline warm-up failed', err);
    // A driver waiting on __warmDone must not wait forever because the
    // warm-up threw: record the failure under the same key.
    (window as unknown as Record<string, unknown>).__warmDone = {
      ms: Math.round(performance.now() - t0),
      bootBeforeWarmMs: Math.round(t0 - tInvoke),
      flipped: flipped.length, error: String(err), phases,
    };
  } finally {
    for (const o of flipped) o.visible = false;
    // Release the suspension; the CURRENT intent wins, so a pause requested
    // while the warm was in flight is respected (warm-gate.ts).
    ctx.boot.loopControl.release();
    mark('warm-finally');
  }
  return didFail ? 'failed' : 'ok';
}

/**
 * The throwaway view the chunk program is compiled through. It needs NO ACTOR
 * (first-chunk freeze, 2026-11-02): it used to borrow the first actor's prims
 * and uniforms, so a level that boots with nobody in it (the sector fixture)
 * compiled nothing and settled the gib job `failed`; its first chunk then built
 * this ~364 KB shader synchronously, a 27 s rAF gap on a cold Metal cache. The
 * shared material swaps every value per draw, so a default look and the fallback
 * volume texture key the same pipeline as a real piece.
 */
function createWarmChunkView(ctx: GameContext, options: Parameters<typeof createChunkGpuView>[7]): ChunkGpuView {
  const warmOrigin: Vec3 = [0, 1, 0];
  const warmPrims = [{
    limb: 'torso', cluster: 0, op: 'add', a: [-0.02, 1, 0], b: [0.02, 1, 0], radius: 0.1, scale: [1, 1, 1], blendK: 0.03,
  } as unknown as Primitive];
  // Constant rng: the shared rngStreams must not advance here.
  const warmState = makeChunk('torso', warmOrigin, [0, 0, 0], chunkExtent(warmPrims, warmOrigin), [0, 1, 0], () => 0.5);
  return createChunkGpuView(
    warmState, warmPrims, defaultUniforms(blankFaceTexture()), undefined, undefined, ctx.bake.material, [], options,
  );
}

export function startRenderWarmup(ctx: GameContext, mark: (name: string) => void): void {
  const { scene, camera } = ctx.boot.handle;
  /**
   * Compiles the gib/chunk march variant in BOTH contexts it draws in (the
   * march MRT and the gib-shutter half-float layer) after the loader. Uses the
   * same throwaway view the boot warm used; removed and disposed when done.
   * Nothing awaits this.
   */
  const compileGibVariantInBackground = async (): Promise<boolean> => {
    let warmChunkView: ChunkGpuView | null = null;
    try {
      warmChunkView = createWarmChunkView(ctx, undefined);
      warmChunkView.object.layers.set(SDF_LAYER);
      // HIDDEN except across each compile's synchronous prologue, as the crowd
      // compile below does. The warm chunk is real geometry (the first actor's
      // first two prims, i.e. its HEAD) in the live scene on SDF_LAYER: left
      // visible, the live march drew it for the whole compile, which is a
      // blink while the browser's shader cache is warm and many seconds of a
      // dark second head beside the zombie's after ANY march source change
      // makes the compile cold (bisected onto PR #83, which only changed the
      // march text). compileAsync projects the object synchronously before
      // its first await, so visibility after that call does not matter.
      warmChunkView.object.visible = false;
      scene.add(warmChunkView.object);
      const warmObject = warmChunkView.object;
      const prologue = <T>(start: () => Promise<T>): Promise<T> => {
        warmObject.visible = true;
        try { return start(); } finally { warmObject.visible = false; }
      };
      // The march MRT context (rgba32float). Then the gib-shutter context
      // (rgba16float) — the second cold per-SHAPE target; a shape compiles once
      // per (shape x target), so both must be warmed before `gib` is ready.
      const mrtOk = await prologue(() => ctx.render.sdfLayer.precompileInBackground(
        warmObject, scene, camera, { timeoutMs: PRECOMPILE_COLD_PASS_TIMEOUT_MS },
      ));
      let shutterOk = true;
      if (ctx.gibs.shutter) {
        const shutter = ctx.gibs.shutter;
        shutterOk = await prologue(() => shutter.precompileSubjectInBackground(
          warmObject, ctx.render.postAa.captureTarget, scene, camera, PRECOMPILE_COLD_PASS_TIMEOUT_MS,
        ));
      }
      return mrtOk && shutterOk;
    } catch (err) {
      console.warn('[warm] gib-variant background compile failed', err);
      return false;
    } finally {
      if (warmChunkView) {
        scene.remove(warmChunkView.object);
        warmChunkView.dispose();
      }
    }
  };

  /**
   * Compiles the crowd march program (rgba32float, 5-location instanced) after
   * the loader, one type mesh at a time. The meshes are hidden while the job is
   * pending so the live draw never reaches them; each is flipped visible only
   * across its own `compileAsync` synchronous prologue.
   */
  const compileCrowdInBackground = async (): Promise<boolean> => {
    let ok = true;
    for (const t of ctx.crowd.types.values()) {
      // EARLY-Z: the front-face twin is a second program per type; it compiles in the
      // same job, so the crowd stays on the fallback until BOTH have SETTLED. Settled is not
      // built: a pipeline CREATION ERROR neither rejects nor times out compileAsync (three marks
      // the pipeline errored, logs, and resolves; its draw then skips it), so `r` below is true
      // for a front twin that will never draw. degradeFailedEarlyzFronts reads that mark right
      // after each front compile and routes the type's bodies through the shipped back-face batch
      // instead. `r` false (a throw or the bounded wait timing out) is the other failure: the
      // crowd stays on the per-body fallback.
      for (const m of [t.mesh, t.frontMesh]) {
        if (!m) continue;
        // A quad-dispatch type never draws its front mesh (hidden in sync), so compiling it is
        // wasted cold-compile time. A runtime setDispatch('boxes') then compiles it on its first
        // draw, synchronously: acceptable for a debug switch.
        if (m === t.frontMesh && t.dispatch === 'quad') continue;
        m.visible = true;
        const p = ctx.render.sdfLayer.precompileInBackground(
          m, scene, camera, { timeoutMs: PRECOMPILE_COLD_PASS_TIMEOUT_MS },
        );
        // The prologue (which projects the object into the render context) has
        // already run synchronously; visibility no longer matters, and keeping it
        // hidden is what lets the live draw skip the pending pipeline safely.
        m.visible = false;
        const r = await p;
        ok = ok && r;
        if (m === t.frontMesh) {
          if (!r) {
            ctx.crowd.earlyz.reason = `front compile failed for ${t.name}`;
            console.warn(`[earlyz] ${ctx.crowd.earlyz.reason}; the crowd stays on the per-body fallback`);
          } else {
            degradeFailedEarlyzFronts(ctx.crowd.types, ctx.crowd.earlyz);
          }
        }
        if (!ok) break;
      }
      if (!ok) break;
    }
    return ok;
  };

  /**
   * Starts the background set. Called ONLY once the loader gate reaches
   * `ready`; nothing awaits the chain. Sequential: the driver serializes these
   * compiles anyway (async compiles do not overlap) and both jobs share the
   * renderer's transient target state.
   */
  const startBackgroundCompiles = (): void => {
    if (!ctx.boot.backgroundMode || !ctx.boot.warmRequested) return;
    void (async () => {
      try {
        ctx.boot.warmBackgroundTimes.start.gib = Math.round(performance.now() - ctx.boot.warmT0);
        ctx.boot.warmBackground.start('gib');
        const gibOk = await compileGibVariantInBackground();
        ctx.boot.warmBackgroundTimes.done.gib = Math.round(performance.now() - ctx.boot.warmT0);
        ctx.boot.warmBackground.settle('gib', gibOk);

        if (ctx.crowd.on && ctx.crowd.types.size > 0) {
          ctx.boot.warmBackgroundTimes.start.crowd = Math.round(performance.now() - ctx.boot.warmT0);
          ctx.boot.warmBackground.start('crowd');
          const crowdOk = await compileCrowdInBackground();
          ctx.boot.warmBackgroundTimes.done.crowd = Math.round(performance.now() - ctx.boot.warmT0);
          ctx.boot.warmBackground.settle('crowd', crowdOk);
        }
        mark('warm-background-done');
      } catch (err) {
        console.warn('[warm] background compile chain failed', err);
        // Never leave a job `compiling`: a consumer would degrade forever with
        // no recorded reason. `failed` is the honest, still-safe state.
        ctx.boot.warmBackground.settle('gib', false);
        ctx.boot.warmBackground.settle('crowd', false);
      }
    })();
  };

  // ?warm=0 skips the warm-up (A/B: the first-shot freeze it removes).
  // Adversarial review 794a7cfc: a compileAsync that never settles would hold
  // the loader (and the flipped meshes) forever — bound the LOADER, never the
  // work. STARTUP-FREEZE FIX (2026-09-16): the old Promise.race resolved the
  // gate at 15 s and then claimed READY while warmPipelines was still running
  // with the loop paused — the owner's "loaded, then frozen" window.
  // REVIEWER FIX (2026-09-16b): warmPipelines catches its own throw, so its
  // promise RESOLVES on failure; the old gate therefore revealed READY after a
  // recorded warm error. `coordinateWarmGate` (warm-gate.ts) is the real
  // coordinator: it awaits the warm's OUTCOME, reports `warm-failed` /
  // `device-lost` honestly, and on the 15 s bound only changes the wording —
  // it never reveals the game before the work settles.
  ctx.boot.warmRequested = new URLSearchParams(location.search).get('warm') !== '0';
  // `?warm=0` means NO warm-up at all: the degraded policies exist only to
  // protect the AWAITED warm's guarantee, so with no warm the consumers must
  // use their normal paths and accept the first-use compile — exactly the A/B
  // the flag documents. Settling ready is what restores that.
  if (!ctx.boot.warmRequested) {
    ctx.boot.warmBackground.settle('gib', true);
    ctx.boot.warmBackground.settle('crowd', true);
  }
  ctx.boot.warmPromise = ctx.boot.warmRequested ? warmPipelines(ctx, mark) : Promise.resolve<WarmOutcome>('ok');
  void coordinateWarmGate({
    warm: ctx.boot.warmPromise,
    prereq: ctx.weapon.gunReadyPromise,
    timeoutMs: 15000,
    isDeviceLost: () => Boolean(ctx.boot.handle.gpuDiagnostics.lost),
    handlers: {
      setLoader: (text, ready) => setLoader(ctx, text, ready),
      revealReady: () => {
        setLoader(ctx, 'READY — CLICK TO START', true);
        window.setTimeout(() => ctx.boot.loaderEl?.classList.add('loader-hidden'), 1200);
      },
      // A failed / lost warm must not be presented as a successful compile.
      // The game is still playable, so the overlay is dismissed after a beat —
      // with the honest message, and with the failure in the console.
      revealFailure: (text) => {
        setLoader(ctx, text, true);
        window.setTimeout(() => ctx.boot.loaderEl?.classList.add('loader-hidden'), 2500);
      },
    },
  }).then((gate) => {
    (window as unknown as Record<string, unknown>).__warmGate = { phase: gate.phase, timedOut: gate.timedOut };
    // The emergence's autostart clock (?emergence=1) starts now, whatever the outcome: the game is playable either way.
    emergenceLevelReady(ctx);
    if (gate.phase !== 'ready') console.warn(`[warm] loader gate settled ${gate.phase}${gate.timedOut ? ' (after the 15 s bound)' : ''}`);
    // THE BACKGROUND SET (defer-compile task, 2026-09-19). The loader is gone
    // (or failed) and the loop is released, so the crowd and gib/chunk programs
    // compile from here without holding anything up. `failed` is the honest,
    // still-safe state: the shared background times live on __warmDone.phases.
    if (gate.phase === 'ready') startBackgroundCompiles();
  });
}
