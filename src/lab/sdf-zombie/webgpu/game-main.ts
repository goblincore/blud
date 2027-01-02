// src/lab/sdf-zombie/webgpu/game-main.ts
//
// Boot the SDF game, schedule its simulation and drawing, and assemble the browser API.

import * as THREE from 'three/webgpu';
import {
  createLabRenderer, type RenderCap,
} from './lab-renderer';
import { makeGameContext } from './game-context';
import { startBoneMeshCache } from './skeleton-spike/sculpt-cache';
import { resolveSkeletonMode } from './skeleton-spike/selector';
import { installReprojection } from './game-reprojection';
import { CHARACTERS, characterNames } from '../character-registry';
import { applyClothQuery } from './bench-cloth';
import { createDoorSeams } from './game-seams-doors';
import { levelCeilingM } from './game-level-rooms';
import { createOutdoorSeams } from './game-outdoor';
import { debugControls } from './game-menu-debug';
import { mountGameMenu } from './game-menu-dom';
import { createVoidSeams } from './game-void';
import { createTrainSeams } from './game-train';
import { createDiscoSeams } from './game-disco';
import { createEggSeams } from './game-egg';
import { createEmergenceSeams } from './game-emergence';
import { createDynamicLightSeams } from './game-dynamic-light';
import { createSequenceSeams } from './game-sequence';
import { createLoopSeams, godModeControls } from './game-loop';
import { installPassTiming, beginPassFrame } from './gpu-pass-timing';
import { createDebugProbeSeams } from './game-seams-debug-probe';
import { createBenchSeams } from './game-seams-bench';
import { createRenderDiagSeams } from './game-seams-render-diag';
import { createShellDiagSeams } from './game-seams-shell-diag';
import { createSpawnGooSeams } from './game-seams-spawn-goo';
import { createWorldSeams } from './game-seams-world';
import { createRenderSeams } from './game-seams-render';
import { createBootSeams } from './game-seams-boot';
import { createWeaponPlayerSeams } from './game-seams-weapon-player';
import { createFxSeams } from './game-seams-fx';
import { createHeadSeams } from './game-seams-head';
import { createMiscSeams } from './game-seams-misc';
import { setLoader } from './game-loader-status';
import { demoRecordStop } from './game-demo-save';
import { traceSimState } from './game-sim-state';
import { demoBootMode, demoFileParam } from './demo-boot-mode';
import { autoplayDemoFile } from './game-demo-autoplay';
import { createFireSeams } from './game-seams-fire';
import { createFlailSeams } from './game-seams-flail';
import { createSkeletonSeams } from './game-seams-skeleton';
import { createDynamiteSeams } from './game-seams-dynamite';
import { createDebrisSeams } from './game-seams-debris';
import { createBlastTraceSeams } from './game-seams-blast-trace';
import { createBarrelSeams } from './game-seams-barrels';
import { createMarchDebugSeams } from './game-seams-march-debug';
import { createEarlyzSeams } from './game-seams-earlyz';
import { createBodyDiscSeams } from './game-seams-body-discs';
import { createCaptureViewSeams } from './game-seams-capture-views';
import { createFaceSeams } from './game-seams-face';
import { EARLYZ_FLAG } from './earlyz/flag';
import { bootEarlyz } from './earlyz/earlyz-boot';
import { withCtx } from './game-context';
import { bodiesOnScreen } from './game-hit-trace';
import { demoScenarioOf } from './game-demo-record';
import { awaitBakes } from './game-chunk-bake';
import { playerRoomId } from './game-player-input';
import { updateHud } from './game-hud';
import { demoRecordStart } from './game-demo-record';
import { tickAdaptive } from './game-render-controls';
import { performBenchAction } from './game-weapon-rig';
import { shellAmpOf } from './game-hit-trace';
import { createWeaponAimSeams } from './game-seams-weapon-aim';
import { createRenderQualitySeams } from './game-seams-render-quality';
import { mergeSeams } from './seam-merge';
import { createDemoStepSeams } from './game-seams-demo-step';
import { createLightingProbeSeams } from './game-seams-lighting-probes';
import { createGibsBakeSeams } from './game-seams-gibs-bake';
import { createCorpseMeshSeams } from './game-seams-corpse-mesh';
import { spawnChunkPiece } from './game-chunk-pieces';
import { spawnAll } from './game-spawn';
import { installArena } from './game-arena';
import { tick } from './game-tick';
import { setupLevel } from './game-level-setup';
import { setupLighting } from './game-lighting-setup';
import { setupWeapons } from './game-weapon-setup';
import { startRenderWarmup, warmPipelines } from './game-render-warmup';
import { setupAmmo } from './game-weapon-ammo';
import { applyGibSettings } from './game-gib-settings';
import { setupGibs } from './game-gib-setup';
import { setupDynamite } from './game-dynamite-setup';
import { setupEmbers } from './ember-view';
import { setupGoo } from './game-render-goo';
import { installGameDraw } from './game-render-frame';
import { lightingRoomIdAt } from './game-level-rooms';
import { loadGameLevel } from './game-level-load';
import { setupPostProcessing } from './game-render-post';
import { setupProbeGather } from './game-probe-gather-setup';
import { fovControls, setupCameraAndMarch } from './game-render-camera';
import { setupDeferred } from './game-deferred-setup';
import { setupRenderSizing } from './game-render-sizing';
import { setupCrowd } from './game-crowd-setup';
import { setupHulls, configureDepthPasses } from './game-render-hulls';
import { prepareSkeleton, finishSkeleton } from './game-skeleton-setup';
import { setupTemporalRendering } from './game-render-temporal';
import { setupUpscale } from './game-render-upscale';
import { setupActorDefaults } from './actors/setup';
import { setupRoomProbes } from './game-probe-room-setup';
import { setupChunkLighting } from './game-chunk-lighting-setup';
import { setupPlayer } from './game-player-setup';
import { setupBlood, connectBloodViews } from './game-blood-setup';
import { createDamageMarks } from './game-damage-marks';
import { createSurfaceHits } from './game-surface-hits';
import { createHitLight } from './hit-light';
import { createGameWallDebris } from './game-wall-debris';
import { createGameBulletTrails } from './game-bullet-trails';
import { setupPanels } from './game-panel-setup';
import { setupHud } from './game-hud-setup';
import { setupTelemetry } from './game-telemetry-setup';
import { setupDemoReadback } from './game-demo-readback';
import { createReplaySeams } from './game-seams-replay';
import { createCastSeams } from './game-seams-cast';
import { createExplosionSeams } from './game-seams-explosions';
import { configureBoot } from './game-boot-config';
import { setupFramePacing } from './game-render-pacing';
import { setupActorTiles, setGameTiles } from './game-tile-setup';

/** Low but clearly visible — the owner's slide runs 0..1 from here. Measured
 *  on the room1 A/B (shadow-side px, mean channel shift vs probeWeight 0):
 *  0.5 -> (+12,+5,+2) on 743 px; 0.75 -> (+14,+7,+2) on 1735 px; 1.0 ->
 *  (+18,+10,+5) on 1848 px. Free at any weight: ambientAt is ANALYTIC — zero
 *  mapBody calls, pinned by the ambient tests — so the brief's probe-cost
 *  warning does not apply to the shipped P1 implementation. */
const DEFAULT_PROBE_WEIGHT = 0.75;

/**
 * RESOLUTION RUNGS — the owner picks with ?res= (960, 800, 640, 320). All 4:3 except the legacy
 * '960' (the old fit-aspect 960x540 cap, kept so before/after numbers are
 * comparable). Default 800x600 per the owner's "capped at 800x600".
 *
 * SDF_SCALE is the SDF pass's fraction OF THE CAPPED BUFFER. Default 1.0:
 * one clean pixel grid — the march renders 1:1 with what gets presented and
 * upscaled once, instead of today's double resample (SDF at 0.7 of a
 * different-sized buffer). Cost table lives in the dispatch report.
 */
const RES_RUNGS = {
  '960': { mode: 'fit', maxW: 960, maxH: 540 },
  '800': { mode: 'fixed', width: 800, height: 600 },
  '640': { mode: 'fixed', width: 640, height: 480 },
  // 320x240 (owner 2026-10-16: a very low rung to look at scenes on a busy machine): the SDF march renders 1:1 with it.
  '320': { mode: 'fixed', width: 320, height: 240 },
} as const satisfies Record<string, RenderCap>;
type ResRung = keyof typeof RES_RUNGS;
const DEFAULT_RES: ResRung = '800';
function resRungFromUrl(fallback: ResRung = DEFAULT_RES): ResRung {
  const v = new URLSearchParams(location.search).get('res');
  return v && v in RES_RUNGS ? (v as ResRung) : fallback;
}

/** `?accum=1` at boot (temporal accumulation; MOTION-VECTORS-PLAN.md). A function, not a main()-level
 *  binding: main() keeps ctx as its only state binding (game-main-deps.test). */
function isAccumBoot(): boolean {
  const a = new URLSearchParams(location.search).get('accum');
  return a !== null && a !== '0';
}

async function main() {
  const ctx = makeGameContext();
  ctx.boot.marks = [];
  const mark = (n: string) => { ctx.boot.marks.push({ n, t: Math.round(performance.now()) }); };
  mark('main-start');
  // The bone-mesh cache, and with it the anatomical skull's asset, starts loading now and is taken where the
  // skeleton is built (sculpt-cache.ts startBoneMeshCache), unless the query already rules the mesh skeleton out.
  ctx.render.boneCache = startBoneMeshCache(location.search, resolveSkeletonMode(location.search, { dev: import.meta.env.DEV, deferred: false }) === 'mesh');
  (window as unknown as Record<string, unknown>).__bootMarks = ctx.boot.marks;
  ctx.vfx.boundedWoundPreview = import.meta.env.DEV && new URLSearchParams(location.search).has('bounded-wounds');
  ctx.boot.mount = document.getElementById('app');
  if (!ctx.boot.mount) throw new Error('#app not found');
  ctx.boot.resKey = resRungFromUrl(ctx.vfx.boundedWoundPreview ? '640' : DEFAULT_RES);
  ctx.boot.handle = await createLabRenderer(ctx.boot.mount, RES_RUNGS[ctx.boot.resKey]);
  // EARLY-Z (spec 2026-10-01): patch + detect BEFORE any crowd material is built.
  // Flag off: nothing runs; the boot is byte-for-byte the shipped boot.
  if (EARLYZ_FLAG) await bootEarlyz(ctx);
  // Per-pass GPU timestamps (gpu-pass-timing.ts). Wraps the backend's uid
  // builder once; costs a string concat per pass. Read through
  // __sdfGame.bench({ mode: 'passes' }) or __sdfGame.passTimings().
  ctx.boot.passTiming = installPassTiming(ctx.boot.handle.renderer);
  const { scene, camera } = ctx.boot.handle;
  mark('renderer-ready');

  configureBoot(ctx);
  // EARLY-Z stage 1 is out of scope for the deferred route and for temporal-accumulation boots
  // (`?accum=1`, whose far pass is not covered). Off here, after bootEarlyz and before the seed
  // and any crowdTypeFor, so no front mesh is ever built.
  if (ctx.crowd.earlyz.on && (ctx.boot.deferredMode || isAccumBoot())) {
    ctx.crowd.earlyz.on = false;
    ctx.crowd.earlyz.reason = ctx.boot.deferredMode
      ? 'stage 1 is legacy-route only (deferred renderer)'
      : 'stage 1 excludes temporal accumulation boots (far pass)';
    console.warn(`[earlyz] off for this boot: ${ctx.crowd.earlyz.reason}`);
  }
  setupFramePacing(ctx);

  mark('world-start');
  await loadGameLevel(ctx);
  setupLevel(ctx);
  setupLighting(ctx, mark);

  mark('drawchain-start');
  setupPostProcessing(ctx);
  setupProbeGather(ctx);
  setupCameraAndMarch(ctx, isAccumBoot());
  mark('deferred-start');
  setupDeferred(ctx);
  setupRenderSizing(ctx, mark);
  setupCrowd(ctx);

  // Keep the draw callback safe until the tile and chunk resources are ready.
  let chunkObjects: () => THREE.Object3D[] = () => [];
  let refreshActorTiles = () => {};
  installGameDraw(ctx, mark, () => chunkObjects(), () => refreshActorTiles());

  setupHulls(ctx);
  prepareSkeleton(ctx);
  // The cache was started as main() began (ctx.render.boneCache): the plates' asset has been loading beside the boot.
  ctx.render.segMeshCache = await ctx.render.boneCache.take(ctx.render.skeletonMode === 'mesh');
  finishSkeleton(ctx);
  configureDepthPasses(ctx);
  setupTemporalRendering(ctx);
  await setupUpscale(ctx, isAccumBoot());
  // Headless A/B seams (2026-08-27 hull-holes diagnosis): ship defaults stay
  // ON/ON; the driver flips these between captures. Mirrors the lab's
  // __sdfLab.setOccluder.
  ctx.render.hullExclusionsEnabled = true;
  ctx.render.occluderDesired = true;

  mark('zombies-start');
  setupActorDefaults(ctx, DEFAULT_PROBE_WEIGHT);
  refreshActorTiles = setupActorTiles(ctx);
  setupRoomProbes(ctx, mark);
  // ?cloth=<variant>: the SDF-cloth cost spike's garments on the zombie (bench-cloth.ts). Dev only.
  applyClothQuery(location.search, CHARACTERS.zombie as { src: string });
  ctx.boot.spawnOverride = ((): string | null => {
    const v = new URLSearchParams(location.search).get('spawn');
    return v && characterNames().includes(v) ? v : null;
  })();

  // ?nospawn (dev/gates): boot the level with no enemies, e.g. to walk its layout.
  if (!new URLSearchParams(location.search).has('nospawn')) spawnAll(ctx, ctx.boot.errors);
  installArena(ctx);   // the test arena's label (game-arena.ts); nothing on other levels
  setLoader(ctx, 'level + actors');
  if (ctx.boot.errors.length > 0) {
    console.error('[sdf-game] body errors:', ctx.boot.errors.join(' | '));
  }
  setupChunkLighting(ctx);
  /** Set when the weapon fires; consumed by the next tick to turn heads in
   *  the player's room. Sticky rather than instantaneous because a shot lands
   *  in an event handler, not in the frame callback. */
  ctx.weapon.shotAlert = false;

  mark('player-start');
  setupPlayer(ctx, DEFAULT_PROBE_WEIGHT);
  await setupWeapons(ctx, mark, withCtx(ctx, lightingRoomIdAt));
  startRenderWarmup(ctx, mark);
  setupAmmo(ctx);

  const DYN_PARAMS = new URLSearchParams(location.search);
  applyGibSettings(ctx, DYN_PARAMS);
  setupGibs(ctx);
  // Now that the array exists, the frame draw can read it directly.
  chunkObjects = () => (ctx.bake.reference ? [...ctx.bake.liveChunks, ...ctx.bake.chunks] : ctx.bake.liveChunks).map(c => c.view.object)
    .concat(ctx.bake.attachedViews.map(v => v.object));

  mark('dynamite-start');
  setupDynamite(ctx, DYN_PARAMS, mark);
  setupEmbers(ctx);

  mark('bleed-start');
  setupBlood(ctx);
  ctx.vfx.surfaceHits = createSurfaceHits(ctx);
  ctx.vfx.hitLight = createHitLight();
  ctx.vfx.damageMarks = createDamageMarks(ctx, ctx.vfx.surfaceHits, ctx.vfx.hitLight);
  mark('goo-start');
  setupGoo(ctx);
  setupPanels(ctx, mark);
  connectBloodViews(ctx);
  ctx.vfx.bulletTrails = createGameBulletTrails(ctx);
  ctx.vfx.wallDebris = createGameWallDebris(ctx, ctx.vfx.surfaceHits, ctx.vfx.hitLight);

  mark('hud-start');
  setupHud(ctx);
  mark('boot-time');
  ctx.boot.time = performance.now();

  // -----------------------------------------------------------------------
  mark('frameloop-start');
  // Frame loop.
  // -----------------------------------------------------------------------
  // ?frozen=1 — boot with the wanderers frozen from frame 0. The boot loop
  // starts stepping the moment the page loads, so a driver that freezes via
  // the seam has already inherited a non-deterministic amount of wander;
  // captures that must be reproducible across boots (pixel parity, staged
  // benches) need the freeze to predate the first frame. Default unchanged.
  ctx.demo.wanderFrozen = new URLSearchParams(location.search).has('frozen');
  /** The distance-crowd bench pins the player's POSE for the whole leg
   *  (`bench({ holdPlayer: true })`). The firefight's frame-0 teleport would
   *  overwrite the caller's placePlayer() framing, and the walk input (keys /
   *  autopilot) would drift the camera; with this on, tick() forces the input
   *  to zero. Ordinary play never sets it. */
  ctx.player.holdPlayerPose = false;
  /** TASK-6 DIAGNOSTIC RENDER LOCK. When true, tick(dt) returns BEFORE any
   *  simulation mutation (player step, bob, recoil, weapon smoothing, flash
   *  envelopes, smoke, chunks) — __sdfGame.step(n) becomes n pure re-renders
   *  of a bit-frozen state, and readback seams (hashSurface/readSurfaceAt)
   *  see a deterministic frame. freeze() alone never did this: it only pins
   *  the WANDERERS, while stepPlayer/bob/weapon smoothing kept mutating the
   *  camera and view-model every tick — two "identical" renders drifted as
   *  the teleported player's head-bob decayed. Default OFF; only the gate
   *  sets it, so legacy gameplay is untouched. `?simidle=1` boots straight into
   *  the lock (the bench's boot): the page's own rAF loop must not wander the
   *  cast during the settle, or the scenario it drives afterwards starts from a
   *  wall-clock-dependent state. `bench()` clears it before running. */
  ctx.demo.simLocked = new URLSearchParams(location.search).has('simidle');
  /** Whether the hulls have been built for the CURRENT frozen stretch — see
   *  the frozen-from-boot hull build in tick. */
  ctx.render.frozenHullBuilt = false;
  ctx.demo.frameCount = 0;
  /** The __sdfGame.placeMarker debug sphere. */
  ctx.player.marker = null;
  /** Headless driver autopilot: walk toward (x, z) until within 0.25 m. */
  ctx.player.autopilot = null;
  /** Stuck recovery: a wanderer frozen/standing on the path blocks the line
   *  head-on (the capsule push exactly opposes the intent, no slide). If we
   *  stop making progress, strafe around the obstacle for a beat. */
  ctx.player.stuckT = 0;
  ctx.player.strafeT = 0;
  ctx.player.strafeDir = 1;
  ctx.player.lastWalkPos = null;

  ctx.boot.handle.setRenderCallback((dt) => {
    // Wall-clock frame delta (seconds -> ms), EMA'd — what the owner feels.
    // During __sdfGame.step() the dt is the supplied fixed step, not a
    // measurement; the readout only means something with the loop running.
    if (dt < 0.25) {
      const ms = dt * 1000;
      ctx.boot.frameEma = ctx.boot.frameEma === 0 ? ms : ctx.boot.frameEma * 0.95 + ms * 0.05;
      if (ctx.render.adaptiveEnabled) {
        ctx.render.adaptiveFrames.push(ms);
        tickAdaptive(ctx, performance.now());
      }
    }
    // GPU FRAME ID (telemetry v4). The pass-frame counter only ever advanced
    // in the bench; while recording it advances every live frame, BEFORE the
    // tick (whose compute passes belong to this frame), so each timestamp pair
    // carries the frame it was recorded in.
    if (ctx.telemetry.telemetry.active) ctx.telemetry.gpuFrame = beginPassFrame();
    tick(ctx, Math.min(dt, 1 / 20));
    // Recording or replaying: log this tick's sim state, the replay's measure.
    if (ctx.demo.stateTrace) traceSimState(ctx, ctx.demo.stateTrace);
    if (ctx.demo.frameCount++ % 10 === 0) updateHud(ctx);
  });
  // ?demo=record / ?demo=replay (demo-boot-mode.ts). Armed HERE, the moment the
  // tick is installed and before the loop can run it: a recording's frame 0 is
  // then the page's first tick, and a replay page never ticks on its own.
  ctx.demo.bootMode = demoBootMode(location.search);
  if (ctx.demo.bootMode === 'record') demoRecordStart(ctx, { fromBoot: true });
  else if (ctx.demo.bootMode === 'replay') {
    ctx.boot.handle.setLoopRunning(false);
    // ?demofile=<name>|latest: play that saved recording by itself.
    const demofile = demoFileParam(location.search);
    if (demofile) void autoplayDemoFile(ctx, demofile);
  }
  updateHud(ctx);

  // -----------------------------------------------------------------------
  mark('api-start');

  await setupTelemetry(ctx);
  // CONTROLLED FORWARD DEPTH PROBES (evidence seam backing __sdfGame
  // spawnDepthProbes/clearDepthProbes below). Deliberately UNREGISTERED:
  // the router hides unregistered renderables from the mesh/sdf G-buffer
  // passes and leaves them alone in the forward route, so these sprites
  // only ever composite depth-tested over the presented frame.
  ctx.render.depthProbes = [];
  const clearDepthProbes = () => {
    for (const s of ctx.render.depthProbes) {
      scene.remove(s);
      s.material.dispose();
    }
    ctx.render.depthProbes.length = 0;
  };
  import.meta.hot?.dispose(clearDepthProbes);

  /** debugRegisteredTree helpers: depth of `o` below `root`, world-position
   *  rounding, and a bounded descendant count for the truncation flag. */
  const nodeDepth = (root: THREE.Object3D, o: THREE.Object3D): number => {
    let d = 0;
    let p: THREE.Object3D | null = o;
    while (p && p !== root) { d++; p = p.parent; }
    return d;
  };
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const countDescendants = (root: THREE.Object3D): number => {
    let n = 0;
    root.traverse(() => { n++; });
    return n - 1;
  };

  setupDemoReadback(ctx);

  // -------------------------------------------------------------------------
  mark('demo-start');

  // The F7 HUD line (ctx.demo.hudEl) is created lazily and starts null in
  // makeDemoState. It is NOT reset here: ?demo=record arms the recorder (and
  // creates the line) earlier in boot, and a reset orphaned that element — a
  // second, frozen "REC frames: 0" line stayed on screen.

  // F7 toggles the input recorder. F8/F9 are telemetry (game-telemetry-controls).
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'F7' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (ctx.demo.recorder) void demoRecordStop(ctx, true);
    else demoRecordStart(ctx);
  });

  // -------------------------------------------------------------------------
  mark('draw-ready');
  // Everything the draw callback reads now exists — let frames draw. See the
  // boot-frame gate's note at setDrawFn.
  ctx.boot.drawReady = true;
  mountGameMenu(ctx.boot.canvas, ctx.world.level.id, installReprojection(ctx), fovControls(ctx), godModeControls(ctx), debugControls(ctx));
  (window as unknown as { __sdfGame: unknown }).__sdfGame = mergeSeams(
    // mergeSeams, NOT an object spread of the factories: a spread reads every getter
    // once and copies the value, which froze 95 seam getters at their boot
    // values after the decomposition. See seam-merge.ts. Factories first,
    // then the inline members — later parts win, as later spreads did.
    createGibsBakeSeams(ctx),
    createCorpseMeshSeams(ctx),
    createLightingProbeSeams(ctx),
    createDemoStepSeams(ctx),
    createRenderQualitySeams(ctx),
    createWeaponAimSeams(ctx),
    createFireSeams(ctx),
    createFlailSeams(ctx),
    createHeadSeams(ctx),
    createSkeletonSeams(ctx),
    createDynamiteSeams(ctx),
    createDebrisSeams(ctx),
    createBlastTraceSeams(ctx),
    createBarrelSeams(ctx),
    createDoorSeams(ctx),
    createMarchDebugSeams(ctx),
    createEarlyzSeams(ctx),
    createBodyDiscSeams(ctx),
    createFaceSeams(ctx),
    createCaptureViewSeams(ctx),
    createMiscSeams(ctx),
    createFxSeams(ctx),
    createWeaponPlayerSeams(ctx),
    createBootSeams(ctx),
    createRenderSeams(ctx),
    createWorldSeams(ctx),
    createOutdoorSeams(ctx),
    createVoidSeams(ctx),
    createTrainSeams(ctx),
    createLoopSeams(ctx),
    createSequenceSeams(ctx),
    createDynamicLightSeams(ctx),
    createDiscoSeams(ctx),
    createEggSeams(ctx),
    createEmergenceSeams(ctx),
    createDebugProbeSeams(ctx, { clearDepthProbes, countDescendants, nodeDepth, round2 }),
    createBenchSeams(ctx, { awaitBakes: withCtx(ctx, awaitBakes), bodiesOnScreen: withCtx(ctx, bodiesOnScreen), demoScenarioOf: withCtx(ctx, demoScenarioOf), performBenchAction: withCtx(ctx, performBenchAction) }),
    createRenderDiagSeams(ctx, { bodiesOnScreen: withCtx(ctx, bodiesOnScreen), camera }),
    createShellDiagSeams(ctx, { bodiesOnScreen: withCtx(ctx, bodiesOnScreen), shellAmpOf: withCtx(ctx, shellAmpOf), camera }),
    createSpawnGooSeams(ctx, { BUNDLE_CEIL_M: levelCeilingM(ctx), playerRoomId: withCtx(ctx, playerRoomId), spawnChunkPiece: withCtx(ctx, spawnChunkPiece) }),
    createReplaySeams(ctx),
    createCastSeams(ctx),
    createExplosionSeams(ctx),
    {
      setTiles: withCtx(ctx, setGameTiles),
      clearDepthProbes: () => clearDepthProbes(),
      /** The active render cap + how it was chosen (?res=). */
      get resolution() {
        const cap = RES_RUNGS[ctx.boot.resKey];
        const content = ctx.render.postAa.contentSize;
        return {
          rung: ctx.boot.resKey,
          cap: { ...cap },
          content: { ...content },
          letterboxed: cap.mode === 'fixed',
        };
      },
      /** Re-run the warm-up on demand. The startup probe uses this to prove the
       *  loop-restore contract: pause the loop, call rewarm(), assert it is still
       *  paused. Warm steps are cache hits after boot, so this is cheap. */
      rewarm: () => warmPipelines(ctx, mark),
    },
  );
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('normal-playtest')) {
    const { installNormalPlaytest } = await import('./normal-gradient-playtest');
    const api = (window as unknown as { __sdfGame: Parameters<typeof installNormalPlaytest>[0] }).__sdfGame;
    const disposePlaytest = installNormalPlaytest(api);
    import.meta.hot?.dispose(disposePlaytest);
  }
  mark('main-end');
}

main().catch((err) => {
  const el = document.getElementById('errors');
  const msg = `FAILED: ${err instanceof Error ? err.message : String(err)}`;
  if (el) el.textContent = msg;
  const loaderStatus = document.getElementById('loader-status');
  if (loaderStatus) loaderStatus.textContent = 'FAILED — see console';
  console.error('[sdf-game] bootstrap failed', err);
});
