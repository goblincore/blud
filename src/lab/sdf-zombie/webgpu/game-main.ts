// src/lab/sdf-zombie/webgpu/game-main.ts
//
// Boot the SDF game, assemble GameContext, wire input and rendering, and expose window.__sdfGame.

import * as THREE from 'three/webgpu';
import {
  createLabRenderer, type RenderCap,
} from './lab-renderer';
import { initialAdaptiveState } from '../adaptive-scale';
import { createSdfLayer, OCCLUDER_LAYER, SHADOW_HULL_LAYER, SHELL_LAYER, SHELL_EXIT_LAYER, FIELD_MESH_LAYER } from './sdf-layer';
import { DUNGEON_RIG, GALLERY_RIG } from './dungeon-lighting';
import { ProbeLightingNode, createProbeLevelSlots, levelLightsNode } from './probe-lighting-node';
import { LevelListLightingNode } from './level-list-node';
import { createOuterHull } from './shell-hull-outer';
import { makeGameContext } from './game-context';
import { createBoneInstancer } from './bone-instancer';
import { type BoneFieldSource } from './skeleton-spike/contract';
import { startBoneMeshCache } from './skeleton-spike/sculpt-cache';
import { createSegmentMeshRenderer } from './skeleton-spike/mesh-renderer';
import { resolveOrganMode, resolveSkeletonMode } from './skeleton-spike/selector';
import { SegmentVolumeCache, buildSegmentAtlas } from './skeleton-spike/volume';
import { SegmentVolumeBinding, createSegmentAtlasTexture } from './skeleton-spike/volume-gpu';
import { installReprojection } from './game-reprojection';
import { createPostAa } from './post-aa';
import { type ZombieGpuView } from './zombie-gpu';
import { type CrowdType } from './crowd-type';
import { createOccluderHull } from './occluder-hull';
import { type BuildResult } from '../build-body';
import { parseBlob } from '../blob-parse';
import { createCharacterEffects } from './character-effects';
import { CHARACTERS, characterEntry, characterNames } from '../character-registry';
import { applyClothQuery } from './bench-cloth';
import { compileFace, compilePalette } from '../blob-compile';
import { FLESH_PRESETS, LIGHT_PRESETS } from '../material';
import { fleshLookFromQuery, fleshLookNamed } from './flesh-look';
import type { Vec3 } from '../types';
import zombieBlobSrc from '../characters/zombie.blob?raw';
import { ENGINE_CAPABILITIES, authoredLevel, missingCapabilities, ringLevel, sectorActiveLevel } from './active-level';
import { parseLevel } from './sector-json';
import { createDoorSeams } from './game-seams-doors';
import { EMIT_PUSH } from './game-sector-light';
import { standingFloor } from './level-ground';
import { levelCeilingM, roomSpawnPoints } from './game-level-rooms';
import { createOutdoorSeams } from './game-outdoor';
import { mountGameMenu } from './game-menu-dom';
import { createVoidSeams } from './game-void';
import { loadLevelArt } from './game-level-art';
import { adoptLateFx, createTrainSeams } from './game-train';
import { adoptDiscoFx, createDiscoSeams } from './game-disco';
import { adoptEggFx, createEggSeams } from './game-egg';
import { adoptEmergenceFx, createEmergenceSeams } from './game-emergence';
import { setLightListOn } from './game-light-list';
import { adoptLightFx, createDynamicLightSeams } from './game-dynamic-light';
import { createSequenceSeams } from './game-sequence';
import { createLoopSeams } from './game-loop';
import type { LevelRoom } from './level-def';
import { SKY_PRESETS } from './outdoor-presets';
import { createRoomProbes, type ProbeWorkerLike } from './room-probes';
import { createProbeGatherBinding } from './probe-gather-compute';
import { boolParam, parseFloatParam, parseIntParam } from './boot-params';
import { parseUpscaleConfig, UPSCALE_SCALE } from './upscale/upscale-model';
import { TEMPORAL_ACCUM_DEFAULT_SCALE } from './temporal-accum';
import { boneInstanceArrays, INSTANCE_FLOATS } from './bone-instancer';
import { PROBE_MAX_BONE_INSTANCES, PROBE_MAX_CAPSULES } from '../probe-dynamic';
import { type ZombieActor } from './game-actor';
import { minPairDistance } from '../crowd';
import { type DemoFile } from './demo-recorder';
import { installPassTiming, beginPassFrame, setPassLabelObserver } from './gpu-pass-timing';
import { createGpuFrameAttributor } from './gpu-frame-summary';
import { GameTelemetry, type FrameTiming } from './game-telemetry';
import { setPipelineLogEnabled } from './pipeline-log';
import { createLoopController } from './warm-gate';
import { createWarmBackgroundTracker } from './warm-background';
import { createTelemetryControls } from './game-telemetry-controls';
import { createGameTilePlaytest } from './game-tile-playtest';
import { createComputeTileBinding } from './tile-bin-compute';
import { FISHEYE_DEFAULTS } from './fisheye';
import { createDynamitePanel, type DynamiteTuningValues } from './dynamite-panel';
import { type Wound } from '../damage';
import type { Droplet } from '../blood-sim';
import { createBloodSim } from '../blood-sim';
import { BleedRegistry } from '../bleed-registry';
import { GUT_TUNING, type GutChain } from '../entrails';
import { GUT_DROPLET_SIZE, SPILL_CHANCE } from '../entrails-spawn';
import { createBloodView } from './blood-view-gpu';
import { createSurfaceBloodView } from './surface-blood-view';
import { createBulletTimePanel } from './bullet-time-panel';
import { applyBulletTimeTuning, bulletTimeFromParams } from '../bullet-time';
import { adrenalineFromParams, applyAdrenalineTuning } from '../adrenaline';
import { createVhsPanel } from './vhs-panel';
import { createLightLayersPanel } from './light-layers-panel';
import { layerOn, onLayerChange } from './light-layers';
import { CONTRAST_DEFAULT } from './post-contrast.wgsl';
import { skinDetailFor } from './march/body/blocks/light/skin-detail-proto';
import { createWoundPanel, defaultsFrom, WOUND_KEYS, type WoundTuningValues } from './wound-panel';
import { setRngSeed } from './rng';
import { makeChunk } from '../gib-chunks';
import { clearSpritePieces } from './gib-sprite-pieces';
import { resetGibAssetCache } from './gib-asset-loader';
import { type BakedChunkMaterial } from './baked-chunks';
import { chunkExtent } from '../extent';
import { type ChunkGpuView } from './zombie-gpu';
import { createGameDeferredRenderer, deferredEnvironmentFromRig, resolveGameBootMode } from './game-deferred-renderer';
import { legacyFlashKnee, type GameLightCandidate } from './game-deferred-lights';
import { applyDynamiteTuning, dynamiteTuningValues } from './game-dynamite-tuning';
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
import { createGameBurning } from './game-burning';
import { createMeatGib } from './game-meat-gib';
import { createKitEye } from './game-kit-eye';
import { createKitPrewarm } from './game-kit-prewarm';
import { createLevelPrewarm } from './game-level-prewarm';
import { spawnMeshGib } from './game-mesh-gibs';
import { createHeadSeams } from './game-seams-head';
import { createMiscSeams } from './game-seams-misc';
import { VIEWMODEL_REFERENCE_FOV_DEG, fisheyeReport, updateUpscaleAbLabel } from './game-render-controls';
import { woundTuningNow } from './game-wound-vfx';
import { ensureGibAssets, gibAssetArmed, primsLongAxis } from './game-gib-spawn';
import { stampLevelProbeRoom } from './game-hit-trace';
import { setLoader } from './game-loader-status';
import { registerBleed } from './game-bleed';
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
import { laySpriteBench, sizeSdfLayer } from './game-render-controls';
import { withCtx } from './game-context';
import { bodiesOnScreen } from './game-hit-trace';
import { captureTelemetryScene } from './game-telemetry-scene';
import { demoScenarioOf } from './game-demo-record';
import { awaitBakes } from './game-chunk-bake';
import { playerRoomId } from './game-player-input';
import { actorSpawnCentre } from './game-hit-trace';
import { applySdfScale } from './game-render-controls';
import { spawnGoreShowcase } from './game-chunk-bake';
import { ensureCarvedLibrary } from './game-gib-spawn';
import { updateHud } from './game-hud';
import { demoRecordStart } from './game-demo-record';
import { tickAdaptive } from './game-render-controls';
import { enableTrainedUpscale } from './game-render-controls';
import { ensureGibAtlas } from './game-gib-spawn';
import { performBenchAction } from './game-weapon-rig';
import { shellAmpOf } from './game-hit-trace';
import { levelSceneLights } from './game-level-lights';
import { createWeaponAimSeams } from './game-seams-weapon-aim';
import { createRenderQualitySeams } from './game-seams-render-quality';
import { mergeSeams } from './seam-merge';
import { createDemoStepSeams } from './game-seams-demo-step';
import { createLightingProbeSeams } from './game-seams-lighting-probes';
import { createGibsBakeSeams } from './game-seams-gibs-bake';
import { createPieceView, dressPieceView, spawnChunkPiece } from './game-chunk-pieces';
import { detonateAt, overcookInHand } from './game-dynamite-step';
import { GAME_LEVEL_SHADOW, rebuildCast, setFleshLook, spawnAll, spawnEnemy } from './game-spawn';
import { arenaRespawn, installArena } from './game-arena';
import { applyWoundTuning } from './game-wound-tuning';
import { DemoReplayOpts, demoSynthesize, openDemoReplay, runDemoReplay } from './game-demo-replay';
import { tick } from './game-tick';
import { setupLevel } from './game-level-setup';
import { setupLighting } from './game-lighting-setup';
import { setupWeapons } from './game-weapon-setup';
import { startRenderWarmup, warmPipelines } from './game-render-warmup';
import { setupAmmo } from './game-weapon-ammo';
import { applyGibSettings } from './game-gib-settings';
import { setupGibs, createGibAssetRuntime } from './game-gib-setup';
import { setupDynamite } from './game-dynamite-setup';
import { setupGoo, applyInitialGooVisibility } from './game-render-goo';
import { installGameDraw } from './game-render-frame';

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
/** `?graphics=high` (owner 2026-09-13): which SHIPPED_UPSCALE entry the boot loads. A BOOT
 *  decision — 'high' also allocates the march normal attachments and the refine twins/targets. */
type GraphicsLevel = 'default' | 'high';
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
  // Every main()-scope binding below lives on this container (see
  // game-context.ts). Declarations were rewritten IN PLACE by
  // scripts/game-context-codemod.ts — no line moved, so initialization
  // order is exactly what it was.
  const ctx = makeGameContext();
  // BOOT PHASE MARKS (startup attribution, 2026-09-16). main() is one long
  // synchronous block after its first awaits — rAF cannot run, timers cannot
  // fire, and every console line lands at the same wall clock — so phase
  // boundaries cannot be inferred from the log. Two array pushes per phase;
  // read via __sdfGame.bootMarks() or window.__bootMarks. `t` is
  // performance.now(), comparable to performance.timeOrigin-relative CDP
  // timestamps and to the pipeline log's frame windows.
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

  // LOOP INTENT vs WARM SUSPENSION (warm-gate.ts, corrected 2026-09-16). The
  // old warm snapshotted loopRunning at its START and reapplied that in the
  // finally, so a rig/bench that paused (or resumed) the loop WHILE the warm
  // was in flight had its intent overwritten. Every external request now goes
  // through the controller's intent; the warm only suspends and releases.
  ctx.boot.rawSetLoopRunning = ctx.boot.handle.setLoopRunning.bind(ctx.boot.handle);
  ctx.boot.loopControl = createLoopController((on) => ctx.boot.rawSetLoopRunning(on), ctx.boot.handle.loopRunning);
  ctx.boot.handle.setLoopRunning = (on: boolean) => ctx.boot.loopControl.set(on);

  // PIPELINE LOG (pipeline-log.ts). The wraps are already installed (the lab
  // renderer does it right after init); ?pipelinelog=1 turns on per-creation
  // recording from the very first frame, so the boot warm-up's creations are
  // in the log too. Mid-session: __sdfGame.setPipelineLog(true).
  if (new URLSearchParams(location.search).get('pipelinelog') === '1') setPipelineLogEnabled(true);

  // DEMO SEED (determinism stage 1, 2026-09-14). ONE seed drives every named
  // stream in rng.ts. `?seed=` is what makes a bench leg or a recording
  // reproducible: with it, every repeat of a leg draws the same streams and
  // can produce an identical census. Absent, a random seed keeps normal play
  // as varied as the Math.random() this replaces. Logged, so a run whose
  // numbers surprise can be reproduced from the console line.
  ctx.boot.seedSearch = new URLSearchParams(location.search);
  ctx.demo.seed = parseIntParam(ctx.boot.seedSearch.get('seed'), { min: 0, max: 0x7fffffff })
    ?? (Date.now() & 0x7fffffff);
  setRngSeed(ctx.demo.seed);
  console.info(`[sdf-game] demo seed ${ctx.demo.seed}${ctx.boot.seedSearch.has('seed') ? ' (?seed=)' : ' (random)'}`);
  // BULLET TIME knobs from the URL (?bt_move=0.66 &c., bullet-time.ts BULLET_TIME_PARAMS), validated like the
  // __sdfGame.bulletTime({...}) seam; a refused one is logged rather than silently dropped.
  {
    const bt = applyBulletTimeTuning(bulletTimeFromParams(ctx.boot.seedSearch));
    if (bt.rejected.length) console.warn(`[sdf-game] bullet time params refused: ${bt.rejected.join('; ')}`);
    // ADRENALINE (adrenaline.ts ADRENALINE_PARAMS: ?adrenaline=0, ?adr_world= &c.), the same way.
    const adr = applyAdrenalineTuning(adrenalineFromParams(ctx.boot.seedSearch));
    if (adr.rejected.length) console.warn(`[sdf-game] adrenaline params refused: ${adr.rejected.join('; ')}`);
  }

  // LOADING SCREEN (spike program). The boot compiles for seconds before the
  // game is playable — WebGPU init, the TSL graph, the weapon GLB, and since
  // the warm-up ~1.7 s of pipeline compilation — and the page used to drop
  // the player into whatever half-built frame existed at that moment. The
  // overlay is page-level HTML visible from FIRST PAINT (before any JS);
  // milestones below update it, and the game reveals itself only when the
  // weapon is loaded AND the pipeline warm-up finished. It auto-hides 1.2 s
  // after ready so headless drivers that never click are not blocked; a
  // click on it requests pointer lock (the gesture the canvas needs anyway);
  // ?loader=0 removes it (bench/screenshot determinism).
  ctx.boot.loaderEl = document.getElementById('loader');
  ctx.boot.loaderDisabled = new URLSearchParams(location.search).get('loader') === '0';
  if (ctx.boot.loaderDisabled && ctx.boot.loaderEl) ctx.boot.loaderEl.style.display = 'none';
  setLoader(ctx, 'webgpu ready');
  ctx.boot.loaderEl?.addEventListener('click', () => {
    const canvas = document.querySelector('#app canvas');
    if (canvas) canvas.requestPointerLock();
    ctx.boot.loaderEl?.classList.add('loader-hidden');
  });
  ctx.telemetry.telemetry = new GameTelemetry();

  // RENDER MODE — parsed ONCE at boot (hybrid deferred M2 task 5). Absent or
  // 'legacy' boots the legacy path unchanged; 'deferred' opts into the
  // deferred coordinator below. An explicit deferred request on a backend
  // that is not really WebGPU (WebGPURenderer silently falls back to WebGL;
  // handle.backend is the honest signal) is FATAL and visible on the page —
  // silently benchmarking legacy while claiming deferred is the one failure
  // this seam must never produce.
  ctx.boot.mode = resolveGameBootMode(new URLSearchParams(location.search).get('renderer'), ctx.boot.handle.backend);
  if (ctx.boot.mode.warning) console.warn(`[sdf-game] ${ctx.boot.mode.warning}`);
  if (ctx.boot.mode.fatal) throw new Error(ctx.boot.mode.fatal);
  ctx.boot.deferredMode = ctx.boot.mode.mode === 'deferred';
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

  // BACKGROUND-COMPILE POLICY (defer-compile task, 2026-09-19). A cold boot was
  // four ~48 s serialized march compiles behind the loader (body, crowd,
  // chunk-MRT, chunk-shutter). Only body + level + gun + post + fire are needed
  // for frame 1, so in the LEGACY route the crowd and gib/chunk programs are
  // compiled AFTER `ready`, and until each is READY its consumer degrades —
  // `gibDraw()` skips the pieces (they still simulate), `crowdPath()` keeps the
  // crowd VISIBLE through the already-compiled per-body path. The DEFERRED
  // route keeps the old behind-the-loader warm: its G-buffer router draws the
  // crowd/chunk meshes directly, so the setBodies fallback does not exist there.
  ctx.boot.backgroundMode = !ctx.boot.deferredMode;
  ctx.boot.warmBackground = createWarmBackgroundTracker();

  // FRAME PACING. Present on a 30 fps cadence instead of taking whatever slot
  // rAF hands us. Unpaced, a ~33 ms frame on a 60 Hz display alternates between
  // vsync slots -- 33, 50, 33, 50 -- whose MEAN reads a healthy 38 ms while the
  // hand feels a stagger, which is exactly the "wonky but the readings look
  // fine" the owner reported (2026-09-03).
  //
  // 30 is not arbitrary: `adaptiveBudgetMs` below is already 1000/30, so the
  // resolution ladder has been aiming at a 33.3 ms budget all along. This makes
  // the PRESENTATION agree with the budget the rest of the page is tuned for,
  // and gives the ladder a deadline it owns rather than one it has to infer
  // from a display refresh nobody measured.
  //
  // A seam, not a constant -- __sdfGame.setFrameCap(60) or (0) to compare by
  // eye. Off everywhere else: the bench times its own render callback and a cap
  // would flatten every reading to the cadence.
  ctx.boot.handle.setFrameCap(30);

  // -----------------------------------------------------------------------
  mark('world-start');
  // The world: grey-box meshes from the same layout that feeds collision.
  // -----------------------------------------------------------------------
  // --- ACTIVE LEVEL (Level Format v1 — spec 2026-09-23). ?level=<id> loads
  // public/assets/levels/<id>.level.json (&state=<name> picks a state); no
  // param is the ring testbed, bit-identical to before.
  {
    const q = new URLSearchParams(location.search);
    const levelParam = q.get('level');
    if (levelParam) {
      const res = await fetch(`/assets/levels/${levelParam}.level.json`);
      if (!res.ok) throw new Error(`level ${levelParam}: HTTP ${res.status}`);
      const def = parseLevel(await res.json(), { state: q.get('state') ?? undefined, emitPush: EMIT_PUSH });
      const missing = missingCapabilities(def, ENGINE_CAPABILITIES);
      if (missing.length > 0) throw new Error(`level ${def.id} needs engine support for: ${missing.join(', ')}`);
      ctx.world.level = def.sectors ? sectorActiveLevel(def) : authoredLevel(def);
      ctx.world.artScene = await loadLevelArt(levelParam, def.art);
    } else {
      ctx.world.level = ringLevel();
    }
  }
  // The same array object for the session (movers hold the reference);
  // refreshGateColliders (game-level-rooms) rewrites it in place.
  ctx.world.colliders = [...ctx.world.level.staticColliders, ...ctx.world.level.gateColliders(ctx.world.openGates)];
  // ---- ACTOR VISIBILITY CULL STATE ---------------------------------------
  //
  // EVERY binding updateVisibleActors closes over lives here, above the draw
  // callback that calls it. The function itself is a hoisted declaration;
  // const/let are not. Getting this partly right is worse than not at all: a
  // first pass moved the state but left CULL_DWELL_MS behind, and boot
  // happened to reach `actors` but not the constant before the first frame,
  // so the cull threw on every frame while the picture still looked fine.
  // If you add a binding this function reads, add it HERE.
  ctx.world.actors = [];
  // Declared HERE, above the draw callback that closes over it, not beside
  // updateVisibleActors further down. `function updateVisibleActors` is a
  // hoisted declaration, but const/let are not: with the state declared later,
  // a frame rendering during boot threw "Cannot access 'cullCounts' before
  // initialization" and the cull silently never ran (HUD stuck at bodies
  // 0/15). It was a RACE — more boot work tipped it — which is exactly the
  // kind of bug that hides until something unrelated changes.
  ctx.world.frustum = new THREE.Frustum();
  ctx.world.projScreen = new THREE.Matrix4();
  ctx.world.bodySphere = new THREE.Sphere(new THREE.Vector3(), 1.1);
  ctx.world.lastSeenMs = new Map<number, number>();
  /** SIM FRAME INDEX (determinism stage 1, 2026-09-14). Incremented once at the
   *  top of every `tick(dt)`; the bake swap is pinned to a frame relative to
   *  submit so its landing frame does not depend on WORKER SPEED (see
   *  finishChunkBake). Reads only — the single writer is `tick`. */
  ctx.demo.simFrame = 0;
  /** THE SIM CLOCK now lives in `sim-clock.ts` (module state, so the demo
   *  player can reset it). The cull dwell below reads `simTimeMs()` —
   *  millisecond SIM time advanced only by `tick(dt)`, never wall time; see the
   *  module header for why the dwell is on it. Deliberately NOT a local `let`
   *  here: the hoisting trap documented above (a `let` read by a hoisted
   *  function from a later declaration threw "Cannot access ... before
   *  initialization" during boot and silently disabled the whole cull) cannot
   *  happen to a module import, whose binding is initialised before this body
   *  runs. */
  /** DEMO HOLD (2026-09-10, deterministic demo recordings stage 2). While ON,
   *  the render-side subsampling that is intentionally wall-clock or
   *  frame-counter driven is pinned to a value derived from the DEMO CLOCK, so
   *  two runs of one recording hash identically:
   *
   *    - the actor visual animation phase (`view.setTime`) comes off
   *      `simClockMs` instead of `performance.now() / 1000`;
   *    - the gather's `frameSeed` is measured from the frame the demo started,
   *      not from the absolute dispatch counter.
   *
   *  Both are PIXEL-ONLY: neither feeds sim state, so holding them cannot
   *  change what the simulation does — which is exactly why they are a
   *  recording seam and not a gameplay flag. OFF by default and OFF in
   *  normal play, so the shipped defaults are untouched; it is inert unless a
   *  demo is being recorded or replayed (see the frame hash:
   *  webgpu/demo-hash.ts). */
  ctx.demo.hold = false;
  /** The gather dispatch counter at demo entry, so the seed is a function of
   *  frames-since-entry rather than of how long the page happened to boot. */
  ctx.demo.seedBase = 0;
  ctx.render.actorCullEnabled = true;
  /** Run 5b: the distance band the refine twins are drawn in — from
   *  `scripts/lib/upscale-framing.mjs` DISTANCE_M.medium = [1.5, 3.5].
   *  Owner: close bodies are most of the pixels and the least visible gain
   *  (the march already resolves them), far bodies are cheap either way, so
   *  the twin only earns its cost in the middle. Hysteresis keeps a body
   *  walking along the edge from flickering. */
  ctx.render.refineBand = { near: 1.5, far: 3.5, hysteresis: 0.25 };
  /** Run 5b: the twin lighting tail every view should be on — so a LATE SPAWN
   *  does not fall back to the default while the rest of the room is on the
   *  other tail (same idiom as boneCullMode). */
  ctx.render.refineTailWanted = 'slim';
  /** Bodies whose refine twin was drawn this frame (reset each cull pass). */
  ctx.render.refinedBodies = 0;
  ctx.render.visibleActors = [];
  // The visual-actor set starts EMPTY and the cull ships ON; both are
  // (re)computed or re-parsed below/next tick. Reset here for the same
  // reason visibleActors is — a demo replay must not inherit the previous
  // run's sets.
  ctx.render.visualActors = new Set();
  ctx.render.drawnActors = ctx.render.visibleActors;
  ctx.render.drawnVisual = ctx.render.visualActors;
  ctx.render.visualCullEnabled = true;
  ctx.world.cullCounts = { visible: 0, total: 0 };
  ctx.world.coverage = { screenFrac: 0, nearestM: 0, biggestFrac: 0 };
  ctx.world.sightA = [0, 0, 0];

  setupLevel(ctx);
  setupLighting(ctx, mark);

  // -----------------------------------------------------------------------
  mark('drawchain-start');
  // The draw chain, exactly as the bench stands it up.
  // -----------------------------------------------------------------------
  ctx.render.postAa = createPostAa(ctx.boot.handle.renderer);
  // The blast refraction reprojects its live bands from WORLD positions every
  // frame, so it needs the camera's current view-projection. Handing it the
  // persistent camera once is enough — the matrices update in place.
  ctx.render.postAa.setBlastDistortCamera(camera);
  // VHS ships ON at 'blud' (owner, 2026-09-09) — the preset the owner swept in
  // vhs-panel.ts, replacing the club-mutant 'soft' this shipped at first.
  // ?vhs=blud|soft|balanced|chaotic picks another; ?vhs=off disables it, which is
  // also what the parity/bench drivers should pass — the all-off path is
  // untouched only when VHS is null.
  ctx.boot.vhsParam = new URLSearchParams(location.search).get('vhs');
  if (ctx.boot.vhsParam === 'blud' || ctx.boot.vhsParam === 'soft' || ctx.boot.vhsParam === 'balanced'
    || ctx.boot.vhsParam === 'chaotic') {
    ctx.render.postAa.setVhs(ctx.boot.vhsParam);
  } else if (ctx.boot.vhsParam !== 'off' && ctx.boot.vhsParam !== 'null') {
    ctx.render.postAa.setVhs('blud');
  }
  ctx.vfx.characterEffects = createCharacterEffects(ctx.boot.handle.renderer);
  // Lazy: allocates nothing until the first ignite (game-burning.ts).
  ctx.vfx.burning = createGameBurning(ctx);
  // THE MESH-SIDE FIRE LIGHTS. Built ONCE here, before the warm-up's drawOnce,
  // so the lit materials compile with the pool present (3 explosion + 4 fire
  // point lights) and the FIRST IGNITE does not re-key the LightsNode — the
  // 180–230 ms recompile stall the explosion pool's comment measured. The lights
  // are permanently visible; updateFireLightPool drives intensity (0 when idle).
  ctx.vfx.burning.createFireLightPool(ctx.world.accentGroup);
  // GPU PROBE GATHER (P3/P4 dynamic layer). Declared here, ahead of the draw
  // callback, so the frame can test it without a temporal dead zone; created
  // next to the room probes once the level exists. ?probedyn=0 zeroes both
  // gains — the storage read is skipped and the march is bit-identical.
  ctx.probes.gather = null;
  // TRACERS as gathered lights: the pellet lists are declared AFTER this draw
  // callback and after an await (the gun GLTF load), so a frame CAN render in
  // between — the same boot race the `cullCounts` comment describes. The
  // gather reads this provider, never the consts directly; it is assigned
  // right after `soldierPellets` exists.
  ctx.lighting.liveTracers = null;
  ctx.probes.dynParam = new URLSearchParams(location.search).get('probedyn');
  ctx.probes.dynGain = ctx.probes.dynParam === '0' || ctx.probes.dynParam === 'off' ? 0 : 0.15;
  ctx.probes.visStrength = ctx.probes.dynParam === '0' || ctx.probes.dynParam === 'off' ? 0 : 1;
  // ?proberate=1 restores every-frame gathers (see probeGatherRate above).
  // ALL THREE of these go through parseIntParam now: it reads the RAW string, so
  // an absent parameter yields null (the shipped default) rather than 0. Doing
  // it by hand is what shipped the zeroed-dynamic-layer regression — see
  // boot-params.ts for the whole story and boot-params.test.ts for the gate.
  ctx.boot.search = new URLSearchParams(location.search);
  ctx.probes.gatherRateBoot = parseIntParam(ctx.boot.search.get('proberate'), { min: 1, max: 4 });
  // PROBE-GATHER COST SPLIT (2026-09-10). Two diagnostic seams that divide the
  // gather's cost into its primary-ray part and its per-light shadow part,
  // which is the split that decides whether widening the dispatch or replacing
  // the per-light sweep pays more. Both are WRONG FRAMES ON PURPOSE:
  //
  //   ?dynrays=0  -> nRays 0, so no ray work at all. What is left is the
  //                  dispatch, the per-probe setup and the blend.
  //   ?dynlights=0 -> the light list is empty, so the per-light loop never
  //                  runs and kdShadowed is never called. Primary rays only.
  //
  //   primary = lights0 - rays0        shadow = shipped - lights0
  //
  // Before these, the "shadow is ~50-70% of the work" figure was an op-count
  // MODEL, not a measurement (see the probe-gather-cost note).
  // min 0 is correct here and is exactly what made the old hand-rolled guard
  // unsafe: 0 is a real mode, so ABSENT must be detected before coercion.
  ctx.probes.raysBoot = parseIntParam(ctx.boot.search.get('dynrays'), { min: 0, max: 64 });
  ctx.probes.lightsBoot = parseIntParam(ctx.boot.search.get('dynlights'), { min: 0, max: 1024 });
  // VISUAL-ACTOR CULL boot switch (?visualcull, visual-actor-cull plan task
  // 2). ABSENT means the shipped ON; `?visualcull=0` is the off switch that
  // restores the pre-cull behaviour exactly. boolParam, because absence is
  // not 0 — the Number(null)===0 trap again.
  ctx.render.visualCullEnabled = boolParam(ctx.boot.search.get('visualcull'), true);
  // THE AFTERGLOW RATES, as verification seams (R1, 2026-09-10). `blend` is the
  // weight of the NEW estimate against last frame's record and `fall` the rate at
  // which a record decays when the estimate drops, so the shipped pair (0.6 rise,
  // 0.12 fall) makes the layer a function of its own HISTORY as well as of this
  // frame: two runs that dispatched a different number of frames before the read
  // differ for a reason that has nothing to do with the gather's maths, which is
  // exactly what made every cross-boot A/B of the gather unreadable (measured
  // 2026-09-10: two boots of ONE build disagreed at every ray count).
  //
  //   ?dynblend=1&dynfall=1 -> the record IS this frame's estimate, exactly
  //                   (mix(prev, new, 1) is new), with no decay behind it, so the
  //                   dynamic layer becomes a PURE FUNCTION of the frame's inputs
  //                   and two runs at the same state must agree byte for byte —
  //                   the only configuration in which a reduction race or a
  //                   mis-reduced probe is measurable at all. BOTH are needed:
  //                   blend 1 alone still carries history, because the rate is
  //                   `lumNew > lumPrev ? blend : fall`.
  //
  // They are WRONG FRAMES ON PURPOSE (no afterglow) and default to the shipped
  // 0.6 / 0.12, so an unparameterised page is bit-identical to before.
  ctx.probes.blendBoot = parseFloatParam(ctx.boot.search.get('dynblend'), { min: 0, max: 1 });
  ctx.probes.fallBoot = parseFloatParam(ctx.boot.search.get('dynfall'), { min: 0, max: 1 });
  // FLASH BOOST. The muzzle light's envelope has already fallen to ~a third
  // of peak by the frame the gather packs it (one frame of lag), and it
  // lives 0.14 s; at 1x the bounce was a quarter of the key on a body next
  // to the muzzle. Flash sources only — the beam stays physical.
  ctx.probes.flashBoost = 4;
  // TRACER LIGHTS. Raw intensity per pellet in the gathered light list, the
  // same units as the flash entries. ?tracerlight=0 (or off) zeroes it: the
  // pure rule returns [] and the frame packs no tracer light (bit-identical).
  //
  // MEASURED, RAISED TO 6, AND TURNED BACK DOWN TO 2 — all on 2026-09-10, and
  // the history is the useful part. The effect had never been priced against the
  // 8-bit canvas; a volley frozen mid-flight down room 1's lane showed that at
  // gain 2 it lifts the whole frame by about one 8-bit level (1,796 pixels past
  // a 2-level threshold, max delta 29) and at 6 it changes 369,088 pixels
  // (76.9%, max 68) — so 6 was shipped on that measurement. The owner then
  // reported seeing no difference in play, and the reasons are both recorded in
  // docs/dev-notes/2026-09-10-tracer-light-visibility/:
  //   1. the rig freezes the volley, which is the STEADY STATE — in play the
  //      light moves and the afterglow ramps over ~4 frames, so the in-play
  //      effect is smaller than the 76.9% figure;
  //   2. IN THE ROOM YOU ARE SHOOTING FROM IT BARELY MATTERS ANYWAY, because the
  //      muzzle flash is already lighting that room at that instant. The tracer
  //      light is a small second light in a room that just got a big one.
  // It is back at 2 for those two reasons, NOT because the plumbing is wrong:
  // the light reaches the probes and the layer's response is exactly linear in
  // the gain (0.5338 per gain unit per 2 tracers). WHERE IT WOULD EARN ITS KEEP
  // is a room you are NOT in — see the multi-room sketch — because there is no
  // competing muzzle flash there.
  ctx.lighting.tracerLightParam = new URLSearchParams(location.search).get('tracerlight');
  ctx.lighting.tracerLightGain = ctx.lighting.tracerLightParam === '0' || ctx.lighting.tracerLightParam === 'off' ? 0 : 2.0;
  // TRACER SLOT CAP: how many tracers can be gathered at once. 2, where it
  // started — it was raised to 4 alongside the gain on 2026-09-10 and reverted
  // with it, for the same two reasons (see the gain above). It IS the bigger of
  // the two levers on the numbers: at gain 2, 2 slots -> 8 took visibly-changed
  // pixels from 1,796 to 207,929 — so if tracer lights are ever wanted for their
  // own sake (i.e. once they can land in a room with no muzzle flash in it),
  // turn THIS one first.
  //
  // The old rationale here was cost — "8 tracers quadrupled it during
  // firefights (p95 6 -> 27 ms)". THAT IS OBSOLETE: it priced the pre-R1 gather
  // (4.00 ms). After R1 (0.18 ms) a packed-light-count sweep across 1/2/4 lights
  // and 16/32/64 rays put every configuration between 0.14 and 0.39 ms, i.e.
  // inside the instrument's own resolution, so the cap is no longer a cost knob.
  //
  // ?tracerlightslots=N (0 = off) and __sdfGame.setTracerLightSlots(n) override.
  //
  // (This default was once silently 0 rather than 2 — the `Number(null) === 0`
  // class that blacked out the dynamic layer. `parseIntParam` reads the RAW
  // string, and boot-params.ts + boot-params.test.ts carry the whole story.)
  ctx.lighting.tracerLightSlots = parseIntParam(
    new URLSearchParams(location.search).get('tracerlightslots'), { min: 0, max: 8 },
  ) ?? 2;
  // DIRECT flash on bodies (march slot bodyFlash): intensity multiplier on
  // the flash lights before the shader's I*cos/d^2. 0 = off, bit-identical.
  ctx.lighting.bodyFlashGain = 0.06;
  /** Seconds since the last shot; >= FLASH.windowSec means no flash.
   *
   *  DECLARED HERE, not beside the weapon state it belongs to (it used to sit
   *  ~2400 lines below, next to `gunReady`): the render callback set by
   *  `handle.setDrawFn` reads it — `flashEnvelope(flashAge)` in the legacy
   *  lighting branch, and `playerFlashLightIntensity()` in game-render-forward-lights — and the
   *  loop is already armed while boot is still awaiting the upscale model, so
   *  the later declaration threw `Cannot access 'flashAge' before
   *  initialization` on every frame until boot passed it. */
  ctx.weapon.flashAge = Infinity;
  ctx.probes.frame = 0;
  ctx.probes.gatherErrors = 0;
  // GATHER AMORTIZATION (spike hunt, 2026-09-10): the dynamic gather is a
  // FIXED ~5.7 ms compute every frame — the largest standing per-frame GPU
  // cost the lighting batch added — and during fire bursts its measured
  // time balloons to ~27 ms under submission congestion. The kernel already
  // blends across dispatches (blend 0.6 rise, 0.12 fall), so dispatching
  // every OTHER frame halves that cost for a one-frame lag on indirect
  // radiance the layer smooths anyway. 1 = every frame (the old behaviour;
  // setProbeGatherRate / ?proberate flip it live).
  ctx.probes.optimized = ctx.boot.search.get('probeopt') !== '0';
  ctx.probes.gatherRate = 2;
  if (ctx.probes.gatherRateBoot !== null) ctx.probes.gatherRate = ctx.probes.gatherRateBoot;
  ctx.probes.gatherTick = 0;
  ctx.probes.pendingGather = null;
  // The gather's capsule source: this room's actors' posed bones, packed
  // with the bone instancer's OWN packer into a private array. Not the
  // instancer's array — that is only filled in bone-mesh mode, and in the
  // shipped mode (bones marched in the field) its count is zero.
  ctx.probes.capsuleArrays = boneInstanceArrays(PROBE_MAX_BONE_INSTANCES);
  ctx.probes.gateLogs = 0;
  ctx.probes.lastGates = null;
  ctx.probes.lastCapsules = 0;
  ctx.probes.lastLights = 0;
  // THE FISHEYE. The camera renders WIDER than the player sees and the blit
  // squeezes it back, which is what buys the bulge without losing the frame
  // to a warp that reaches off the buffer. `centerFovDeg` is the look knob;
  // camera.fov is what pays for it. Both live on __sdfGame.
  // CO-INVARIANT: camera.fov and postAa's lens must never disagree about the
  // render FOV. Right now the only writers are the two seams below, which
  // keep that promise by construction. If anything else ever moves
  // camera.fov directly (aimFrustum's own comment already anticipates a
  // future ADS/recoil tween), it must re-call
  // `postAa.setLens(camera.fov, centerFovDeg)` in the same breath, or the
  // blit's squeeze silently stops matching the frustum that drew the frame
  // — see post-aa.ts's own setRenderCap note for the same class of hazard.
  ctx.player.centerFovDeg = FISHEYE_DEFAULTS.centerFovDeg;
  camera.fov = FISHEYE_DEFAULTS.renderFovDeg;
  camera.updateProjectionMatrix();
  ctx.render.postAa.setLens(camera.fov, ctx.player.centerFovDeg);
  // THE VIEW MODEL'S OWN FOV. Narrowing the world FOV to 46 magnifies
  // everything drawn through it, the first-person weapons included, and at
  // 46 the shorty is mostly off the bottom of the frame. Rather than retune
  // every weapon's offsets against a number the owner is still tuning by
  // eye, the weapons keep the FOV they were framed at and the rig pays the
  // difference — see viewmodelFovScale(). The rig itself is created with the
  // view model, below; this only records the FOV. Set equal to
  // `centerFovDeg` to put the weapons back under the world FOV.
  ctx.player.viewmodelFovDeg = VIEWMODEL_REFERENCE_FOV_DEG;
  // Runtime march normals (a second march attachment + renderer MRT) are allocated ONLY when the
  // boot asks for a model that reads them: `?upscaleinputs=rgbn|rgbdn`, a trained model whose name
  // contains 'rgbn'/'rgbdn', or an explicit `?upscalenormals=1`. Every other boot — including
  // `?upscale=trained&upscalemodel=s32-rgbd-best` — keeps the single-attachment march exactly as
  // shipped (owner 2026-09-12: "performance worse post this change" was the unconditional MRT).
  // Run 5: the refine twins + output-res refine targets (sdf-layer REFINE_LAYER) exist only when the
  // boot asks: `?refine=1`, or a trained model whose name contains 'headr' (run-5 exports). `?refine=0`
  // forces off. Refine implies the normal attachments.
  //
  // GRAPHICS LEVEL (owner 2026-09-13). `?graphics=high` swaps the shipped default upscaler for the
  // run-5b refine head, which READS the normal attachments and REQUIRES the refine pass — both are
  // boot allocations, which is why this is a URL parameter and not a live toggle. `?upscale=0` (the
  // native march) still allocates nothing extra even at 'high': there is no stage to feed.
  ctx.boot.graphics =
    new URLSearchParams(location.search).get('graphics') === 'high' ? 'high' : 'default';
  ctx.boot.graphicsHighUpscale = ctx.boot.graphics === 'high'
    && new URLSearchParams(location.search).get('upscale') !== '0';
  ctx.render.refineWanted = (() => {
    const q = new URLSearchParams(location.search);
    if (q.get('refine') === '1') return true;
    if (q.get('refine') === '0') return false;
    if (ctx.boot.graphicsHighUpscale) return true;
    return /headr(-|$)/.test(q.get('upscalemodel') ?? '');
  })();
  ctx.boot.marchNormalsWanted = ctx.render.refineWanted || (() => {
    const q = new URLSearchParams(location.search);
    if (q.get('upscalenormals') === '1') return true;
    if (q.get('upscalenormals') === '0') return false;
    const inputs = q.get('upscaleinputs') ?? '';
    const name = q.get('upscalemodel') ?? '';
    return /rgbd?n\b/.test(inputs) || /rgbd?n(-|$)/.test(name) || q.get('upscalehead') === '1';
  })();
  // `?refineband=near,far` — the bench and the smoke widen or narrow the band.
  {
    const raw = new URLSearchParams(location.search).get('refineband');
    if (raw) {
      const parts = raw.split(',').map(Number);
      const n = parts[0] ?? NaN, f = parts[1] ?? NaN;
      if (Number.isFinite(n) && Number.isFinite(f) && f > n && n >= 0) { ctx.render.refineBand.near = n; ctx.render.refineBand.far = f; }
    }
  }
  // Motion vectors step 2: `?accum=1` also allocates the object-motion attachment accumulation v2
  // reprojects with (boot-time: the attachment count is fixed with the march target).
  ctx.render.sdfLayer = createSdfLayer(ctx.boot.handle.renderer, { marchNormals: ctx.boot.marchNormalsWanted, refine: ctx.render.refineWanted, marchMotion: isAccumBoot() && new URLSearchParams(location.search).get('accummotion') !== '0' });
  adoptLateFx(ctx);
  adoptLightFx(ctx);
  adoptDiscoFx(ctx);
  adoptEggFx(ctx);
  adoptEmergenceFx(ctx);
  if (ctx.render.refineWanted) ctx.render.sdfLayer.setRefine(true);
  ctx.render.postAa.addSink(ctx.render.sdfLayer);

  // SSCS — screen-space contact shadows (post-sscs.ts, 2026-09-09 shadow
  // continuity). Default ON here (the post-aa factory stays neutral);
  // ?sscs=off is the escape hatch, and the parity/bench drivers should pass
  // it — with the stage on, the all-off parity path is not what runs.
  // LEGACY PATH ONLY: the flesh mask is the march target's depth-in-alpha,
  // which field modes repurpose at half height and deferred mode replaces
  // with its own G-buffer (?skeleton=volume players: add &sscs=off).
  // SHIPS OFF (owner decision, 2026-09-10): the FPV weapon is always inside
  // SSCS's 0.8 m march volume (the flashlight is mounted at the weapon), so
  // melee-range receivers painted a weapon-silhouette contact-shadow smear —
  // the gray rectangle that moves with the gun. Excluding the viewmodel from
  // the occluder depth is the proper fix; until then ?sscs=on opts in.
  ctx.boot.sscsParam = new URLSearchParams(location.search).get('sscs');
  ctx.boot.sscsEnabled = ctx.boot.sscsParam === 'on' && !ctx.boot.deferredMode;
  if (ctx.boot.sscsEnabled) {
    ctx.render.postAa.setSscsFleshTex(ctx.render.sdfLayer.marchTarget.texture);
    ctx.render.postAa.setSscs(true);
  }

  // -----------------------------------------------------------------------
  mark('deferred-start');
  // THE DEFERRED COORDINATOR (?renderer=deferred only — M2 task 5). Owns the
  // deferred frame composition: shadow maps -> shared light list ->
  // environment -> G-buffer (mesh + SDF producer passes through the task-3
  // router) -> lit present -> forward content. It does NOT own simulation:
  // the light candidates and the environment are LIVE callbacks re-read
  // every frame, so boot never reads a not-yet-initialised game variable
  // (the muzzle light in particular is created inside the async gun load —
  // the closure reads `muzzleLight`, assigned when it resolves).
  //
  // Both the sdf layer and this coordinator are post-aa SINKS: whichever one
  // the frame actually draws presents into postAa's capture target (or the
  // canvas when every post effect is off). The legacy sdfLayer is still
  // created and sized in deferred mode — it is the sizing oracle the goo and
  // the resolution ladder already agree on — but its render is never called,
  // so its targets stay uninitialised and cost nothing.
  // -----------------------------------------------------------------------
  /** The muzzle PointLight, assigned when the gun GLB resolves (it is
   *  allocated once at intensity 0 and modulated per shot). Read live by the
   *  coordinator's lights() callback. */
  ctx.weapon.muzzleLight = null;
  ctx.boot.spotShadowParam = new URLSearchParams(location.search).get('spotshadow');
  ctx.boot.deferredApi = ctx.boot.deferredMode
    ? createGameDeferredRenderer({
      renderer: ctx.boot.handle.renderer,
      scene,
      lights: () => {
        const candidates: GameLightCandidate[] = [
          { id: 'flashlight', role: 'flashlight', light: ctx.lighting.flashlight.spot },
        ];
        if (ctx.weapon.muzzleLight) candidates.push({ id: 'muzzle', role: 'muzzle', light: ctx.weapon.muzzleLight });
        ctx.lighting.flickerLights.forEach((f, i) => {
          if (!f.light.userData.listOnly) candidates.push({ id: `fire-${String(i).padStart(2, '0')}`, role: 'practical', light: f.light });
        });
        return candidates;
      },
      environment: () => deferredEnvironmentFromRig(ctx.lighting.dungeonOn ? DUNGEON_RIG : GALLERY_RIG),
      // M2 task 5: the flashlight slot's march-key response for deferred
      // flesh, read LIVE from beamTuning — the same gain/shoulder the legacy
      // march replays per frame, so setBeamTuning moves BOTH paths together
      // and the constants cannot drift apart. knee = legacyFlashKnee(
      // shoulder): the march shader's own two-step conversion — shoulder 0
      // is compression OFF (knee 0), otherwise clamp(1 - shoulder, .05, .99)
      // — so every legal panel position packs (the raw `1 - shoulder` map
      // threw on shoulder 0 and .05 every frame). gain 0 is a PRESENT zero
      // (the beam leaves flesh) once packed, never an absent override.
      flashKey: () => ({ gain: ctx.vfx.beamTuning.gain, knee: legacyFlashKnee(ctx.vfx.beamTuning.shoulder) }),
      // M2 task 7 material-parity repair: the game's march materials keep
      // lodCfg.y at its 1 default (the legacy display decode is part of the
      // authored look — only lab-main ever flips it), so the deferred flesh
      // response gates ON here. With it the light pass shades packed flesh
      // with the authored spec/Fresnel/wet/AO response and applies the same
      // display decode; without it, deferred flesh keeps the flat M1
      // bounded approximation the owner rejected.
      fleshDisplay: () => true,
      renderEffects: (camera) => ctx.vfx.characterEffects.render(camera),
      flashlight: ctx.lighting.flashlight.spot,
      width: ctx.render.postAa.contentSize.width,
      height: ctx.render.postAa.contentSize.height,
    })
    : null;
  if (ctx.boot.deferredApi) {
    // Boot ablation (?spotshadow=0): the shadow maps never render. The
    // sampling-only diagnostic toggle lives on __sdfGame below.
    ctx.boot.deferredApi.setShadowGeneration(ctx.boot.spotShadowParam !== '0');
    ctx.render.postAa.addSink(ctx.boot.deferredApi);
    // Static scene routes. Everything ASYNC (kit/prop groups, chunks, baked
    // meshes, bone tubes) registers at its own creation site below.
    ctx.boot.deferredApi.router.register(ctx.world.levelGroup, 'mesh', 'full');
    ctx.boot.deferredApi.router.register(ctx.world.accentGroup, 'mesh', 'full');
    // Both are unlit MeshBasicNodeMaterial under levelGroup (created before
    // deferredApi exists, so they cannot self-register at their own creation
    // site): the level-wide 'mesh' registration above claims them first, and
    // materialEligibility rejects an unlit material for the opaque MRT pass,
    // hiding them in both the mesh and forward passes. Route them forward
    // explicitly — the nearest (most specific) registration wins. The disco
    // star mesh is added straight to the scene, outside levelGroup, so it
    // stays unregistered and the router already leaves unregistered
    // renderables alone in the forward pass.
    if (ctx.world.disco) ctx.boot.deferredApi.router.register(ctx.world.disco.ball, 'forward');
    if (ctx.world.train) for (const w of ctx.world.train.windows) ctx.boot.deferredApi.router.register(w, 'forward');
  }
  /** SDF pass scale relative to the capped buffer. 1.0 = 1:1 (default).
   *  Runtime-adjustable for the cost table + adaptive ladder. */
  ctx.render.sdfScale = 1.0;
  // Texture round-trip probe rig (texRoundTrip below) — built lazily on the
  // first call, page-lifetime, never rendered by the frame loop. A diagnostic
  // of the 2026-09-04 close-up task; nothing outside texRoundTrip touches it.
  ctx.render.texProbe = null;
  // Declared AHEAD of sizeSdfLayer because that function reads it and runs
  // during init — a `let` further down is a temporal dead zone and the page
  // dies before __sdfGame exists (caught immediately: headless boot found no
  // __sdfGame at all). Assigned once the actors give it a light rig.
  ctx.goo.layer = null;
  ctx.panels.gooPanel = null;
  /** The wound panel (wound-panel.ts). Ships VISIBLE, like the goo panel, but
   *  COLLAPSED (panel-chrome.ts) — only its title bar shows, so it stays
   *  findable without covering the frame the way both panels did fully
   *  expanded (see c6bffc7). Every existing look-capture script
   *  (gallery-look, shadow-ab, the canary) keeps framing the room undisturbed
   *  as a result. __sdfGame.woundPanelCollapsed(false) expands it; that seam
   *  is guarded typeof-style in capture scripts like gooPanel. Not persisted
   *  across reloads — a remembered state would make a capture reproduce
   *  differently machine to machine. */
  ctx.panels.woundPanel = null;
  /** The DYNAMITE / GIB panel (dynamite-panel.ts). Fourth slot (right:782px),
   *  ships VISIBLE but COLLAPSED like the other three. */
  ctx.panels.dynamitePanel = null;
  /** The VHS panel (vhs-panel.ts). Same contract as the other two: ships
   *  VISIBLE but COLLAPSED, at the third slot (right:524px) so all three
   *  title bars sit side by side. The shipped 'blud' preset IS a sweep made
   *  in this panel — the club-mutant three are the far ends of the term space
   *  and none of them was the look; keeping the panel is how the next one
   *  gets found.
   *  __sdfGame.vhsPanel(false) / vhsPanelCollapsed(false) are the seams. */
  ctx.panels.vhsPanel = null;
  ctx.panels.hidden = false;
  // SHIPS ON (owner call, 2026-08-31: "set goo mode to default always to true
  // so i dont have to toggle it on each time"). setGoo(false) stays the kill
  // switch; mode 'depth' vs 'overlay' stays a separate toggle.
  ctx.goo.enabled = true;
  // Smooth reconstruction at the full SDF grid is the game default.
  // Boot flags are read where the goo defaults are applied:
  //   ?goorecon=original  comparison fallback to the old reconstruction
  //   ?gooconnections=1   tapered strands (sheets are a separate opt-in)
  //   ?goosheets=1        experimental stream-grid sheets
  //   ?impactsplash=1     SUPPLEMENTARY procedural impact crown on top of the
  //                       existing slug gout (does not replace it)
  //   ?bloodmix=0         turns OFF the blood mix (on by default: baked burst + mist +
  //                       droplets per hit, game-blood-mix.ts); ?bloodmix=<recipe> for one recipe
  //   ?surfaceblood=0     turns OFF the blood decals (on by default)
  //   ?bloodpaint=0       floor blood as the old geometry stains instead of baked paint (A/B; paint on by default)
  //   ?bloodpaintlayers=N blood paint's texture starts at N layers (test the growth path with 2)
  //   ?sheetslide=<m>     with ?bloodmix: the burst card's camera slide (0 = off,
  //                       default 0.25; __sdfGame.setSheetSlide)
  //   ?sheetres=256       the full-resolution burst atlases (default 128, multi-angle)
  // Live equivalents: __sdfGame.setGooCandidate, __sdfGame.setImpactSplash,
  // __sdfGame.setBloodMix.
  ctx.goo.reconstruction = 'smooth';
  ctx.goo.connectionsEnabled = false;
  ctx.goo.strandsEnabled = true;
  // SHEETS OFF BY DEFAULT: the stream-local grid removed the world-position
  // hole swimming, but whether a density patch reads as a sheet is still an
  // open visual question. Opt in with ?goosheets=1 / setGooCandidate.
  ctx.goo.sheetsEnabled = false;
  // SUPPLEMENTARY IMPACT SPLASH (reference-directed slug splash, 2026-09-13).
  // A separate procedural crown effect fired ON TOP of the existing slug gout;
  // it mutates no shared table and does not replace the Current slug. OFF by
  // default: opt in with ?impactsplash=1 or __sdfGame.setImpactSplash.
  ctx.panels.impactSplashEnabled = false;
  ctx.panels.impactSplashLayer = null;

  // SELECTIVE SHUTTER BLUR (2026-09-17). Owner accepted the lab look and asked
  // for it in the game at the equivalent of the screenshot's 320° @ 20 fps =
  // 44.44 ms fixed exposure. Created with the goo layer (it partitions it) and
  // registered as post-aa's pre-post capture stage. ON by default; ?bloodblur=0
  // or __sdfGame.setBloodBlur(false) restores the fused sharp goo exactly.
  ctx.panels.shutterGame = null;
  ctx.panels.shutterPanel = null;
  // FLYING-GIB SHUTTER BLUR (2026-09-17, shutter task 3). The gib twin of the
  // blood layer: selected moving gibs are lifted onto a dedicated layer, drawn
  // alone and exposure-resolved over the clean scene. Separate on/off switch,
  // shared exposure/max-trail controls. ON by default on this feature branch.
  ctx.gibs.shutter = null;
  /** MUTUAL OCCLUSION (task 4). When true (default) the blood resolve also
   *  tests against the blurred-gib layer's depth, so blood behind a blurred gib
   *  is dropped. `?giboccluder=0` / `setGibOccluder(false)` is the A/B seam
   *  that shows the ordered-vs-resolved difference on one frozen frame. */
  ctx.gibs.occluderEnabled = true;
  /** Presentation identity across frames, so a freshly spawned/reused piece
   *  gets no pre-birth streak on its first drawn frame. Keyed by the owning
   *  list AND id (the sprite and chunk id sequences are independent). */
  ctx.gibs.blurPrevKeys = new Set<string>();
  ctx.render.sdfLayer.setScale(ctx.render.sdfScale);
  sizeSdfLayer(ctx);
  window.addEventListener('resize', withCtx(ctx, sizeSdfLayer));

  // -----------------------------------------------------------------------
  mark('adaptive-start');
  // ADAPTIVE RESOLUTION — same pure controller the lab uses (X1.13), wired
  // into the render callback. DEFAULT OFF: the chosen rung is what ships;
  // this is the frame-rate safety net the owner can switch on.
  // -----------------------------------------------------------------------
  // ADAPTIVE ON by default (2026-08-31), and the baseline is why.
  //
  // It lands AFTER the baseline on purpose: adaptive moves the pixel count
  // under load, so measuring with it on would have measured the safety net
  // instead of the cost. __sdfGame.bench suspends it for the same reason.
  //
  // The baseline then made the case for it stronger than expected. Resolution
  // scale is the ONLY lever that moved the frame — 0.7 is -39%/-25% and 0.5 is
  // -58%/-54%, while the occluder, the cone and FXAA all measured inside
  // repeat spread. Adaptive works by walking exactly that ladder, so it is the
  // one safety net with a measured mechanism behind it.
  // (docs/dev-notes/2026-08-31-game-perf-baseline/notes.md)
  //
  // It is still a FLOOR, not an answer: it buys frames by making the flesh
  // coarser during exactly the moments that matter most.
  // OFF by default (owner, 2026-09-04/05): the resolution drop is visible and
  // unwelcome up close, and a renderer A/B under a moving rung compares two
  // resolutions, not two renderers. __sdfGame.setAdaptive(true) re-arms it.
  ctx.render.adaptiveEnabled = false;
  ctx.render.adaptiveBudgetMs = 1000 / 30;
  ctx.render.adaptiveState = initialAdaptiveState(performance.now());
  ctx.render.adaptiveFrames = [];
  // The frame's draw. With the goo layer on, the chain nests exactly as
  // lab-main's does: goo DENSITY (+ blur) first, the whole sdf/cone/occluder/
  // composite flow in the middle, then the goo SURFACE composited on top with
  // its reconstructed depth so the metaball blood interleaves with flesh and
  // floor. gooLayer is assigned further down (it needs a body view's light
  // uniforms, which only exist once the actors are built) — safe in this
  // closure because everything up to the end of main() is synchronous, so no
  // frame can fire against the hole.
  //
  // Goo OFF takes the original single-call path, so the toggle is exact.
  // The render loop arms on the renderer BEFORE main() finishes, so this
  // callback can fire while consts declared further down are still in their
  // temporal dead zone — the chunk list therefore goes through this
  // indirection, assigned once liveChunks exists. Empty until then.
  let chunkObjects: () => THREE.Object3D[] = () => [];
  let refreshActorTiles = () => {};

  // ---- CROWD STAGE A (?crowd=1) -------------------------------------------
  // Declared ABOVE the draw callback for the same hoisting reason the cull
  // state is (see the cullCounts comment): the callback closes over these, and
  // a frame that renders before the boot reaches a later declaration throws
  // "Cannot access before initialization" and silently skips the crowd path.
  // DEFAULT FLIP (task 8, 2026-09-14): the merged crowd march is the shipped
  // path. `?crowd=0` (or `__sdfGame.setCrowd(false)`) opts out to the per-body
  // path; `?crowd=1` is still accepted as a no-op. The distance-crowd bench
  // (docs/dev-notes/2026-09-13-merged-crowd-march-stage-a.md, `## Distance
  // crowd`) is the evidence: crowd-quad beats per-body at every n = 8..24 at
  // both SDF scales, and 24 completes at ship scale under the frame guard.
  ctx.crowd.param = new URLSearchParams(location.search).get('crowd');
  // Stage a-2 dispatch: one screen quad per type (`quad`) or one instanced
  // proxy box per body (`boxes`).
  // DEFAULT DISPATCH = QUAD (owner's call, 2026-10-08). Under boxes every
  // body's box runs the merged march over its pixels' whole tile list, so
  // overlapping boxes march the same pixel once each and frag_depth blocks
  // early-Z: about 10 ms a body in view, linear. Live timeDraws on the bench's
  // distance scene (docs/dev-notes/2026-10-08-native-wgpu-spike/NOTES.md):
  // 4 bodies 31 vs 17 ms, 12 bodies 109 vs 24, 24 bodies 237 vs 38. The quad
  // pays about 3 ms at 2 bodies (16 vs 19) and ties with none — the few-body
  // recording that made boxes the default on 2026-09-15
  // (docs/dev-notes/2026-09-14-crowd-firefight-cost.md, Task 5) measured that
  // end of the range. `?crowddispatch=boxes` keeps the boxes reachable.
  ctx.crowd.dispatch = new URLSearchParams(location.search).get('crowddispatch') === 'boxes'
    ? 'boxes' : 'quad';
  // DEFAULT = CROWD (2026-09-15). The 2026-09-14 revert to per-body rested on
  // a bench whose legs fought different fights (the `setCrowd` respawn
  // confound, fixed in sdf-game-bench.mjs). On matched fights the crowd march
  // beats per-body on the owner's real room-1 run and keeps its 8..24-body
  // wins. `?crowd=0` opts out.
  ctx.crowd.on = ctx.crowd.param !== '0';
  // STAGE-3 COMPATIBILITY: the refine twins and the cone pass are unsupported
  // under the crowd march (they read per-body state the instance record does
  // not carry; stage 3 turns refine into a fullscreen record-reading pass). A
  // boot that asks for either falls back to per-body for its whole life,
  // warns once, and records why in crowdInfo().fallbackReason.
  // `sdfLayer.coneEnabled` is the cone pass's own gate — it ships off and has
  // no boot flag yet, so in practice only `?refine=1` triggers this today.
  ctx.crowd.fallbackReason = null;
  if (ctx.crowd.on && (ctx.render.refineWanted || ctx.render.sdfLayer.coneEnabled)) {
    ctx.crowd.fallbackReason = ctx.render.refineWanted ? 'refine twin requested (?refine=1)' : 'cone pass requested';
    ctx.crowd.on = false;
    console.warn('[crowd] refine/cone twins are not supported under the crowd march (stage 3); falling back to per-body for this boot');
  }
  // EARLY-Z is crowd-only: with the crowd path off for good (`?crowd=0`, or the refine/cone
  // fallback above) there is nothing to draw as a front batch, so report it OFF here (earlyzInfo,
  // the bench's state guard) instead of "on" with no effect. Types created later by a runtime
  // setCrowd(true) are then built without front meshes, consistently.
  if (ctx.crowd.earlyz.on && !ctx.crowd.on) {
    ctx.crowd.earlyz.on = false;
    ctx.crowd.earlyz.reason = 'crowd path off (stage 1 is crowd-only)';
    console.warn(`[earlyz] off for this boot: ${ctx.crowd.earlyz.reason}`);
  }
  // EARLY-Z level-depth seed: waits for the final crowd decision above and for the deferred and
  // accumulation guards (a per-body boot gets no seed quad).
  if (ctx.crowd.earlyz.on && ctx.crowd.on) ctx.render.sdfLayer.setEarlyzSeed(ctx.boot.handle.scene);
  /** One CrowdType per character registry name; lazily created on first spawn. */
  ctx.crowd.types = new Map<string, CrowdType>();
  /** The first attached view per type — the source of the per-frame per-TYPE
   *  uniform values (lighting rig, spot, level shadow, probes). A same-name
   *  view, so its per-type statics match; the FIRST attaches in room order and
   *  pins the type's room uniforms for stage a (cross-room crowds are a known
   *  gap — see the crowd dev note). */
  ctx.crowd.sourceView = new Map<CrowdType, ZombieGpuView>();
  /** Types whose shared segVolume atlas/meta were bound from the first actor. */
  ctx.crowd.volumeBound = new Set<CrowdType>();
  ctx.crowd.segMetaWarned = false;
  ctx.crowd.refineWarned = false;
  /** TASK-6 DIAGNOSTIC LIGHT CLOCK state — see setLightClockFrozen in the
   *  __sdfGame seam. Freezes the practical flicker phase at the freeze
   *  instant; default OFF, gate-only. DECLARED HERE (before setDrawFn)
   *  because the flicker block reads it and the render loop arms before
   *  main() finishes — the same TDZ rule chunkObjects obeys. */
  ctx.lighting.clockFrozen = false;
  ctx.lighting.flickerClockFrozenAt = 0;
  /** Flashlight bounce spot gain (P4 step 1): 1 = the physically-derived disc
   *  irradiance; ?bouncespot=0 pins the bit-identical path. Default 0 since the
   *  GPU gather lights the level with the beam itself (P4 step 2);
   *  ?bouncespot=1 or setBounceSpot brings the analytic disc back.
   *
   *  DECLARED HERE for the same TDZ rule as lightClockFrozen above: the legacy
   *  lighting branch of the draw callback reads it, and the loop draws while
   *  boot is still awaiting the upscale model. Measured, not guessed — with
   *  `flashAge` hoisted this was the very next `Cannot access ... before
   *  initialization` the page threw. */
  ctx.lighting.bounceSpotParam = new URLSearchParams(location.search).get('bouncespot');
  ctx.lighting.bounceSpotGain = ctx.lighting.bounceSpotParam === null ? 0 : Math.max(0, Number(ctx.lighting.bounceSpotParam) || 0);
  /** THE BOOT-FRAME GATE. `handle.setDrawFn` arms this callback here, ~4700
   *  lines before main() finishes, and boot then AWAITS (the upscale model
   *  fetch, the weapon GLB, the arms GLB) — so the loop draws frames while
   *  most of the state below this point is still in its temporal dead zone.
   *  Every such frame threw `Cannot access '<x>' before initialization` and
   *  drew nothing; the owner saw one at boot (`flashAge`), and behind it stood
   *  `bounceSpotGain`, `player`, `roomProbes`, `bakedChunkMat`, `flashLight` —
   *  measured one at a time, each surfacing only once the one before it was
   *  fixed. Hoisting works for a `let`; `player` and `roomProbes` are `const`s
   *  with real initializers and cannot move. So the gate: no frame draws until
   *  main() has built everything the callback reads (set right before the
   *  `window.__sdfGame` seam). Nothing is lost — those frames drew nothing
   *  anyway — and the loader covers the canvas for all of it. */
  ctx.boot.drawReady = false;
  /** One-shot boot marks around the FIRST skeleton-mesh sync, so a startup
   *  probe can attribute the cold-blocking extraction without a per-frame
   *  allocation. Set once; never cleared (a rebuild's re-extraction is
   *  reported by SegmentMeshCache.stats() instead). */
  ctx.render.meshSyncMarked = false;
  // These hooks change as the level finishes loading. Read their current values on every draw.
  installGameDraw(ctx, mark, () => chunkObjects(), () => refreshActorTiles());

  ctx.render.occluderHull = createOccluderHull();
  ctx.render.occluderHull.object.layers.set(OCCLUDER_LAYER);
  scene.add(ctx.render.occluderHull.object);
  // The inflated shadow-casting twin (see occluder-hull.ts). castShadow and
  // the layer are already set in the factory; spelled out here to sit beside
  // the occlusion hull's wiring, where the next reader will look first.
  //
  // NOTE it rides SHADOW_HULL_LAYER, NOT the occluder layer — which is why
  // the pre-pass being switched off below does not cost us character
  // shadows. The two hulls are twins in shape only; they have opposite
  // biases (shrunk to stay inside the body vs inflated to close the gaps
  // between spheres) and now opposite fates.
  ctx.render.occluderHull.shadowObject.layers.set(SHADOW_HULL_LAYER);
  ctx.render.occluderHull.shadowObject.castShadow = true;
  scene.add(ctx.render.occluderHull.shadowObject);
  // DEFERRED MODE: the occlusion hull and its inflated shadow twin are
  // march/composite helpers, never G-buffer or forward content — the shadow
  // module finds the twin through its SHADOW_HULL_LAYER membership instead.
  ctx.boot.deferredApi?.router.register(ctx.render.occluderHull.object, 'exclude');
  ctx.boot.deferredApi?.router.register(ctx.render.occluderHull.shadowObject, 'exclude');

  // INNER-HULL OCCLUDER OFF (2026-09-01): it measured as worth nothing, and its
  // CPU rebuild is not free. (Its distance decay, the original reason, was fog,
  // fixed 2026-09-04.) __sdfGame.setOccluder still turns it on for A/B.
  ctx.render.sdfLayer.setOccluderEnabled(false);
  // KIT OCCLUSION ON (2026-10-26): opaque kit cloth bounds the march's tMax, so
  // flesh under trousers and boots is neither marched to the skin nor shaded
  // (kit-occluder.ts; KIT_OCCLUDER_LAYER). ?kitocc=0 / __sdfGame.setKitOccluder.
  ctx.render.sdfLayer.setKitOccluderEnabled(new URLSearchParams(location.search).get('kitocc') !== '0');

  /** Close-up task 3: the quarter-resolution depth prepass — a coarse march
   *  of the same field at one texel per 4x4 SDF-pixel block (~1/16 of the
   *  marching work), whose first cone-touch distance the full-res ray starts
   *  from. The start is a PROVABLE lower bound on every block ray's own
   *  first surface (DEPTH_PREPASS_MARCH carries the proof), so too-aggressive
   *  a start is not a tuning risk — but it is the failure mode that DELETES
   *  geometry, silently and range-dependently, exactly like the exit bound's
   *  historical body deletion. So this ships OFF until the task-3 census
   *  (zero missing bodies at 0.5/3/9 m, zero missing thin geometry) and the
   *  interleaved bench EARN the flip — a timing table alone is not evidence:
   *  the exit bound once "won" 0.28 ms by deleting 4 of 9 bodies.
   *  `__sdfGame.setDepthPrepass()` flips it live for A/B; OFF is bit-identical
   *  to the pre-task-3 march (the fetch hands back 0 and the max() folds). */
  // BACK TO 0 (2026-09-09). Flipped to 1 for one owner look pass and REVERTED
  // the same day: the geometry deletion this comment warned about was "very
  // noticeable" in play, exactly the failure the task-3 census exists to catch.
  // That is now an owner-observed result, not a hypothesis — do not flip it
  // again without first passing the census (zero missing bodies at 0.5/3/9 m,
  // zero missing thin geometry). `__sdfGame.setDepthPrepass()` still flips it
  // live for anyone who wants to reproduce the artifact.
  const GAME_DEPTH_PREPASS = 0;
  /** Live seam state for the setter/getter; read by the per-frame pose
   *  block. Frames cannot fire mid-main (sync boot), so the let below is
   *  initialised before any draw — the same reasoning the blob comment
   *  above relies on. */
  ctx.lighting.levelShadowEnabled = GAME_LEVEL_SHADOW > 0.5;

  // The conservative OUTER hull (shell-hull-outer.ts). Default OFF: it is a
  // measurement instrument until the march consumes it, and rasterising it
  // for nothing is pure cost.
  ctx.world.outerHull = createOuterHull();
  ctx.world.outerHull.entryObject.layers.set(SHELL_LAYER);
  ctx.world.outerHull.exitObject.layers.set(SHELL_EXIT_LAYER);
  scene.add(ctx.world.outerHull.entryObject);
  scene.add(ctx.world.outerHull.exitObject);
  ctx.boot.deferredApi?.router.register(ctx.world.outerHull.entryObject, 'exclude');
  ctx.boot.deferredApi?.router.register(ctx.world.outerHull.exitObject, 'exclude');
  // SHELL ON BY DEFAULT (owner visual pass, 2026-08-31). Worth -40%/-54%
  // frame time (room 4/3) at real-render parity below the same-state noise
  // floor. The hull is populated by the frame loop before the first draw
  // (tick runs ahead of drawFn), so no first-frame dropout. __sdfGame
  // .setShell(false) is the kill switch.
  ctx.render.sdfLayer.setShellEnabled(true);

  // BONE TUBES (2026-09-02-bone-tubes plan, task 5): every posed bone prim
  // drawn as one instanced analytic tube in the POLYGONAL pass (layer 0),
  // hidden under flesh and revealed in cavities by the composite depth test.
  // Ships OFF until the owner's gate — applyBoneMesh also flips every view's
  // packBones layout so the field stops carrying the bones it no longer draws.
  // Cap 512, not the plan's 256: measured on the live page (task 5 boot) the
  // cast packs 380 live bones — 46 bonePrims per zombie (23 authored × mirror
  // expansion), 38 in live clusters × 10 zombies — plus up to 12 flying
  // chunks. 256 overflowed on the first frame.
  // 2026-09-03 skeleton re-author: 67 drawn bones per zombie (12 rib pairs as
  // hoops, clavicles, a 15-piece pelvis), x10 bodies = 670 > 512.
  ctx.render.boneInstancer = createBoneInstancer(1024,
    // DEFERRED MODE: the tubes are a level-only G-buffer producer (tissue —
    // a body's own hull must not swallow their light).
    ctx.boot.deferredMode ? { output: 'surface', shadowReceiver: 'level-only' } : undefined,
    ctx.world.light?.list?.node);
  ctx.gibs.boneMesh = new URLSearchParams(location.search).get('gibbonemesh') !== '0';
  ctx.render.boneInstancer.object.layers.set(0);
  // Visible when EITHER path draws through it — gib bones alone are enough.
  ctx.render.boneInstancer.object.visible = ctx.gibs.boneMesh;
  scene.add(ctx.render.boneInstancer.object);
  ctx.boot.deferredApi?.router.register(ctx.render.boneInstancer.object, 'mesh', 'level-only');
  ctx.render.boneMesh = false;
  /**
   * GIB BONES ARE MESH TUBES, not marched field rows (2026-09-15, owner's call:
   * "we need to change it so the bone gibs are mesh").
   *
   * Its own flag rather than `boneMesh`, because `boneMesh` switches BODIES too
   * and a living actor already wears a different skeleton entirely — extracted
   * segment meshes, `resolveSkeletonMode` defaulting to 'mesh'. Only DETACHED
   * pieces were still marched, and only because of this in `spawnChunkPiece`:
   *
   *     setPackBones(boneOnly ? true : !boneMesh)
   *
   * A bone-only chunk was forced to pack its bone rows whatever the tube mode
   * was, because with packing off its flesh list is empty, it marches an empty
   * field, and the skeleton is invisible. That guard is right when nothing else
   * draws the piece — but the instancer has been fed `liveChunks.map(c =>
   * c.view.posedBones())` all along, so with tubes on there IS something else
   * drawing it, and the guard is what kept the bones marched.
   *
   * This also relieves the cost the `gibbones=core` default was aimed at: a bone
   * piece never bakes, so as a marched chunk it holds a view slot for its whole
   * life. As a tube it holds none.
   */
  // Accepted actor skeleton default: extracted meshes in forward mode.
  // ?skeleton=procedural restores the reference; volume remains dev-only.
  // Deferred and detached chunks retain procedural bones.
  ctx.render.skeletonMode = resolveSkeletonMode(location.search, {
    dev: import.meta.env.DEV, deferred: ctx.boot.deferredMode,
  });
  if (import.meta.env.DEV && new URLSearchParams(location.search).get('skeleton') === 'mesh' && ctx.render.skeletonMode !== 'mesh') {
    console.warn('[sdf-game] skeleton=mesh refused (deferred mode) — procedural bones');
  }
  // The cache was started as main() began (ctx.render.boneCache): the plates' asset has been loading beside the boot.
  ctx.render.segMeshCache = await ctx.render.boneCache.take(ctx.render.skeletonMode === 'mesh');
  ctx.render.boneCache = null;
  // Organs as mesh (2026-10-06): on the mesh skeleton the organs are segment meshes too, and the body packs no
  // inside-flesh row. ?organs=sdf keeps them as field rows (the A/B reference); __sdfGame.setOrgans flips it live.
  ctx.render.organMode = resolveOrganMode(location.search, ctx.render.skeletonMode);
  // FIELD_MESH_LAYER, not 0: the 'bodies' field style needs to pull the
  // skeleton out of the full-resolution polygonal pass and draw it into the
  // half-height field instead. Every other style just enables that layer in
  // pass 1, so this is a no-op for them.
  ctx.render.segMeshRenderer = ctx.render.segMeshCache ? createSegmentMeshRenderer(ctx.render.segMeshCache, FIELD_MESH_LAYER, ctx.world.light?.list?.node,
    (object,pos,vel,angular,radius,support)=>ctx.boot.spawnMeshGib?.(object,pos,vel,angular,radius,{tag:'skull',restitution:0.25,support})) : null;
  if (ctx.render.segMeshRenderer) scene.add(ctx.render.segMeshRenderer.object);
  ctx.render.skeletonSources = new Map<ZombieActor, { body: BuildResult; name: string; sources: BoneFieldSource[] }>();
  ctx.render.segVolumeCache = ctx.render.skeletonMode === 'volume' ? new SegmentVolumeCache() : null;
  type SharedVolumeAtlas = ReturnType<typeof buildSegmentAtlas> & {
    texture: ReturnType<typeof createSegmentAtlasTexture>;
    refs: number;
  };
  ctx.render.sharedVolumeAtlases = new Map<string, SharedVolumeAtlas>();
  ctx.telemetry.volumeAtlasBuilds = 0;
  ctx.render.skeletonVolumes = new Map<ZombieActor, {
    body: BuildResult; name: string; sources: BoneFieldSource[];
    key: string; binding: SegmentVolumeBinding;
  }>();
  import.meta.hot?.dispose(() => {
    ctx.render.segMeshRenderer?.dispose();
    ctx.render.segMeshCache?.dispose();
    for (const state of ctx.render.skeletonVolumes.values()) state.binding.dispose();
    ctx.render.skeletonVolumes.clear();
    for (const atlas of ctx.render.sharedVolumeAtlases.values()) atlas.texture.dispose();
    ctx.render.sharedVolumeAtlases.clear();
    ctx.render.segVolumeCache?.dispose();
  });
  // Bone-cluster sphere cull (packBoneClusters). OFF ships — the old flat
  // bone loop; the bench's bone-cull-on leg flips it. Takes effect on the
  // next upload; promotion to ON is the owner's call after the numbers.
  // BONE CULL SHIPS 'segment' (owner call, 2026-09-07). Per-rigid-segment
  // bone spheres: exact (identical hit counts across off/cluster/segment,
  // pixel gate at the noise floor), bone evaluations -48% on a wounded
  // frozen scene. Measured wounded-march win is small (~5-7% in room 3,
  // unresolved in room 4) — culling has reached the point where what is
  // left near a torso wound is genuinely near; the remaining bone cost goes
  // away only by taking bones out of the field (baked bone-segment meshes,
  // after deferred). Applied to every actor at spawn (spawnEnemy) and to
  // late toggles via setBoneCullMode. Chunks stay on the flat fold.
  // Evidence: docs/dev-notes/2026-09-07-bone-segment-spheres/notes.md.
  const GAME_BONE_CULL_MODE = 'segment' as 'off' | 'cluster' | 'segment';
  ctx.render.boneCull = GAME_BONE_CULL_MODE !== 'off';
  // Three-way cull state (bone-segment spheres): boneCull stays the boolean
  // view (off vs any cull) the old seam reports.
  ctx.render.boneCullMode = GAME_BONE_CULL_MODE;

  /** Perf round 2, task 5: front-to-back per-body passes, gated and bounded
   *  by the depth nearer passes already recorded at each pixel.
   *  Parity-proven by 5b (rooms 3/4 + staged overlap: a-vs-b at/below the
   *  capture noise floor; residual = sub-pixel fringe on occluded
   *  silhouettes) — the gate is CORRECT.
   *
   *  DEFAULT 0, not 1 (task 5b): the bench A/B measured the pass structure
   *  itself as a net LOSS at 3-4 bodies — per-body sub-passes each pay a
   *  full-target blit plus a renderer.render() scene walk (sdf-layer's pass-2
   *  loop), ~6-7 ms/frame more than the single-pass march in the run's two
   *  clean paired reps (r3 walk 9.09/8.59 off vs 15.80/15.84 on; r4 rep0
   *  agrees), dwarfing the baseline legs' own 5% spread. The skipped
   *  hidden-fragment marches are smaller than that overhead at these body
   *  counts. Task 9 re-takes on a quiet machine; if it resolves positive at
   *  higher body counts, flip back here. `__sdfGame.setDepthGate()` flips it
   *  live for A/B. */
  const GAME_DEPTH_GATE = 0;
  ctx.render.sdfLayer.setDepthGate(GAME_DEPTH_GATE > 0.5);
  ctx.render.sdfLayer.setDepthPreEnabled(GAME_DEPTH_PREPASS > 0.5);
  // TEMPORAL REPROJECTION START (plan 2026-09-10). SHIPS ON (owner,
  // 2026-09-10, after the own-body gate): march pass p50 14.9 -> 11.3 ms
  // on the room-4 bench (walk 11.0 -> 7.0, gib 18.0 -> 13.8), no visible
  // artefacts. ?tstart=0 pins the bit-identical march;
  // __sdfGame.setTemporalStart(on, margin, slope) flips it live.
  ctx.render.sdfLayer.setTemporalStart(new URLSearchParams(location.search).get('tstart') !== '0');
  // INTERLACED FIELDS ON (2026-09-09), replacing half-rate. Half-rate held
  // and reprojected the whole marched frame, which desynced from the
  // full-rate skeleton meshes whenever the player moved — reprojected flesh
  // against exactly-rendered polygons. Fields march half the SCANLINES at the
  // CURRENT camera every frame, so that error class does not exist, and the
  // comb IS the intended look.
  //
  // 'bodies' (owner, 2026-09-09): flesh and skeleton field TOGETHER — so the
  // characters carry the interlace and no flesh/bone row disagreement is
  // possible — while the level and the viewmodel stay crisp. 'frame' also
  // removes the disagreement but combs the gun and hands with everything
  // else; 'sdf' is cheapest but is the style that HAS the disagreement.
  //
  // Comb 0.6, not 1: full hold was judged too strong in play. 1 holds the
  // stale field verbatim, 0 interpolates it away entirely.
  // __sdfGame.setFieldStyle('off'|'sdf'|'bodies'|'frame') and setFieldComb(x).
  // DEFAULT IS 'bodies' (owner, 2026-09-09). It was reverted to 'frame' for
  // a day while its see-through rendering was diagnosed: two mechanical
  // defects in the mesh pass (autoClear undoing the coverage clear, and a
  // 1x1 depth allocation on the retained mesh field), both fixed in 9f205aaa
  // and pinned by tests. Resolution and history:
  // docs/dev-notes/2026-09-09-perf-spikes/bodies-style-handoff.md
  ctx.render.sdfLayer.setFieldStyle('bodies');
  ctx.render.sdfLayer.setFieldComb(0.6);
  // DEEPER INTERLACE FIELDS (plan 2026-09-10, steps 1-2). `?fields=N` selects the
  // divisor: 2 is the shipped half-height field, 3 and 4 march a third or a
  // quarter of the rows. The owner gate on h/3 and h/4 is an ON-SCREEN look call —
  // the comb changes period from 2 rows to 3-4 — and the arithmetic here is not
  // that decision.
  //
  // Absent is NOT zero — the boot-param rule: this reads the RAW string, so a
  // missing parameter leaves the shipped 2 alone rather than pinning a divisor
  // nobody asked for. A bad value degrades to 2, and the shader clamps again.
  //
  // There was briefly a `?fieldsdemo=1` gate here, active while a phantom WGSL
  // input (fixed in 43779459) made the flesh vanish at every divisor INCLUDING the
  // default. The gate is GONE: keeping it would ship a parameter that silently
  // does nothing, which is a trap for the next reader. `?fields=N` now does
  // exactly what it says.
  ctx.boot.fieldsBoot = parseIntParam(new URLSearchParams(location.search).get('fields'), { min: 2, max: 8 });
  if (ctx.boot.fieldsBoot !== null) ctx.render.sdfLayer.setFieldCount(ctx.boot.fieldsBoot);

  // ORDER MATTERS AND THIS IS THE LAST WORD ON THE WEAVE. The block above sets
  // fieldStyle 'bodies' (and `?fields`), so an accumulation switch applied BEFORE
  // it would be silently overwritten and the owner would still see the interlace
  // with `?accum=1` — which is exactly what happened on the first look (2026-09-10).
  // Accumulation REPLACES the weave, so it has to speak after it.
  // TEMPORAL ACCUMULATION (2026-09-10, plan docs/superpowers/plans/2026-09-10-temporal-accumulation.md).
  // A half-scale march is worth ~8 ms of a 16.6 ms frame but is "too pixelated and
  // aliased" on its own; this reconstructs it from a jittered, camera-reprojected
  // history. `?accum=1` turns it on AND drops the march to the default scale,
  // because accumulating at full scale is pointless; `?accumscale=` and
  // `?accumalpha=` override. Turning it on turns the field weave OFF (mutually
  // exclusive — accumulation replaces the weave, it does not join it).
  {
    const accumRaw = new URLSearchParams(location.search).get('accum');
    if (accumRaw !== null && accumRaw !== '0') {
      const accumSearch = new URLSearchParams(location.search);
      // DEFAULT THE SCALE, don't just allow it: accumulating at full scale is a
      // temporal AA with none of the perf win, so `?accum=1` on its own would be a
      // switch that looks like it does nothing. `?accumscale=` overrides.
      const scale = parseFloatParam(accumSearch.get('accumscale'), { min: 0.2, max: 1 })
        ?? TEMPORAL_ACCUM_DEFAULT_SCALE;
      // THE GAME'S OWN STATE IS THE SOURCE OF TRUTH, not the layer's. Writing
      // sdfLayer.setScale() directly leaves the game's `sdfScale` at 1.0, and
      // anything that re-applies it (a resize, the adaptive path, a later seam)
      // silently undoes this — which is exactly what a state read showed:
      // ?accumscale=0.35 booted with the layer at 1.0 (2026-09-10). Same two
      // lines the setSdfScale seam uses.
      ctx.render.sdfScale = Math.min(1, Math.max(0.2, scale));
      ctx.render.sdfLayer.setScale(ctx.render.sdfScale);
      ctx.boot.deferredApi?.setScale(ctx.render.sdfScale);
      const alpha = parseFloatParam(accumSearch.get('accumalpha'), { min: 0.01, max: 1 });
      ctx.render.sdfLayer.setTemporalAccum(true, alpha ?? undefined);
      // `?accumchecker=1` (ACCUM-UPSCALE-STACK-PLAN.md step 1): checker reconstruction onto the 2x-march grid.
      if (accumSearch.get('accumchecker') === '1') {
        // `?accumsplit=<m>` (owner idea 2026-09-23): bodies nearer than m through the quarter-scale
        // checker, farther ones marched at half scale for real. Default 3 m.
        const split = parseFloatParam(accumSearch.get('accumsplit'), { min: 0, max: 100 }) ?? 3;
        // `?accumedge=1` (checker edge experiment 2026-09-23): silhouettes from the near-miss distances.
        ctx.render.sdfLayer.setTemporalAccumCfg({ checker: true, splitM: split, edge: accumSearch.get('accumedge') === '1' });
        // Bodies built later read the halved pixelConeK at creation; refresh any that already exist.
        if (ctx.world.actors) applySdfScale(ctx, ctx.render.sdfScale);
      }
    }
  }

  // NEURAL UPSCALE STAGE (spec docs/superpowers/specs/2026-09-11-neural-upscale-espcn-design.md).
  // `?upscale=<s8|s16|s32|zero>` enables it with RANDOM weights (a cost/parity
  // probe, not a look) and drops the march to 0.5 — the stage upscales exactly 2x.
  // `?upscalelayout=<sp|dc>`, `?upscaleinputs=<rgb|rgbd>`, `?upscaleseed=<int>`.
  // `?upscale=trained&upscalemodel=<name>` loads a TRAINED export from the dev model
  // store instead (P3, docs/superpowers/plans/2026-09-11-neural-upscale-p3-contracts.md §4);
  // a missing or invalid model leaves the stage off with a console error.
  // Dev-only; absent = the shipped path. The scale goes through the game's own
  // sdfScale state, exactly like the ?accum block above (b9fad129).
  //
  // A/B KEY (P3 spec §5): while an upscale config is active, U cycles
  // native (march 1.0, the field style from before the stage) -> nearest (zero model) -> model.
  // A label bottom-left names the mode. Switching reallocates targets; a hitch is expected.
  ctx.render.upscaleAb = { mode: 'model', config: null, model: null, modelName: null, fieldStyle: ctx.render.sdfLayer.fieldStyle };
  ctx.render.upscaleAbLabel = null;
  // SHIPPED UPSCALERS (owner 2026-09-13, after run 5b — see next-steps note §15):
  //   default: t16-rgb (v3.2) — no normals, no head, the cheapest frame (19 ms vs 19.5–20.4 for s32-rgbd).
  //   high:    the run-5b refine head — medium-band per-body refinement; needs the normal attachments + the
  //            refine pass, so it is a BOOT decision (`?graphics=high`), not a live toggle.
  // (The previous default, s32-rgbd-best.json, stays tracked for history / A-B.)
  const SHIPPED_UPSCALE = {
    default: { url: '/assets/lab/upscale/t16-rgb-v32.json', name: 'ship:t16-rgb-v32', refine: false },
    high:    { url: '/assets/lab/upscale/r5b-s32-rgbn-headr-drop-int2.json', name: 'ship:r5b-s32-rgbn-headr-drop-int2', refine: true },
  } as const;
  /** CAS-style post-sharpen strength shipped with them (UPSCALE_SHARPEN_WGSL, 'cas' mode). */
  const SHIPPED_UPSCALE_SHARPEN = 0.5;
  {
    const upSearch = new URLSearchParams(location.search);
    const upRaw = upSearch.get('upscale');
    if (upRaw === 'trained') {
      const name = upSearch.get('upscalemodel');
      if (!name) {
        console.error('[upscale] ?upscale=trained needs &upscalemodel=<name> — the stage stays off');
      } else {
        try {
          await enableTrainedUpscale(ctx, name, upSearch.get('upscalelayout') ?? undefined, false);
        } catch (err) {
          console.error(`[upscale] trained model ${name} not loaded — the stage stays off: ${String(err)}`);
        }
      }
    } else if (upRaw === null && isAccumBoot() && new URLSearchParams(location.search).get('accumchecker') !== '1') {
      // `?accum=1` skips the shipped stage: the two do not stack, and loading it would switch the
      // accumulation straight back off. (Its own branch: falling through would parse model `null`.)
    } else if (upRaw === null) {
      // DEFAULT (owner 2026-09-13): the shipped stage for this graphics level, with CAS sharpen.
      // `?upscale=0` is the native march (the pre-stage picture); the U key still cycles
      // native / nearest / model. NOTE this displaces the 'bodies' field style default: the stage
      // forces fields off (the fields+stage stack was tried and reverted 2026-09-12).
      const ship = SHIPPED_UPSCALE[ctx.boot.graphics];
      try {
        await enableTrainedUpscale(ctx, ship.name, undefined, false, ship.url);
        ctx.render.sdfLayer.upscaleStage?.setSharpen(SHIPPED_UPSCALE_SHARPEN);
      } catch (err) {
        console.error(`[upscale] shipped model not loaded — native march: ${String(err)}`);
      }
    } else if (upRaw !== '0') {
      const cfg = parseUpscaleConfig({
        model: upRaw,
        layout: upSearch.get('upscalelayout') ?? undefined,
        inputs: upSearch.get('upscaleinputs') ?? undefined,
        seed: parseIntParam(upSearch.get('upscaleseed'), { min: 0, max: 2 ** 31 - 1 }) ?? undefined,
        head: upSearch.get('upscalehead') ?? undefined,   // run-4 full-res head on a random config
        headInputs: upSearch.get('upscaleheadinputs') ?? undefined,   // run-5 'detail' | 'detail+refine'
      });
      ctx.render.sdfScale = UPSCALE_SCALE;
      ctx.render.sdfLayer.setScale(ctx.render.sdfScale);
      ctx.boot.deferredApi?.setScale(ctx.render.sdfScale);
      ctx.render.sdfLayer.setUpscale(cfg);
      ctx.render.upscaleAb.config = cfg;
      updateUpscaleAbLabel(ctx);
    }
    // `?upscalesharpen=0..1`: contrast-adaptive sharpen over the stage output (UPSCALE_SHARPEN_WGSL).
    // Live: __sdfGame.setUpscaleSharpen(x).
    const sharpenRaw = upSearch.get('upscalesharpen');
    if (sharpenRaw !== null && ctx.render.sdfLayer.upscaleStage) ctx.render.sdfLayer.upscaleStage.setSharpen(Number(sharpenRaw));
    else if (upRaw === 'trained' && ctx.render.sdfLayer.upscaleStage) ctx.render.sdfLayer.upscaleStage.setSharpen(SHIPPED_UPSCALE_SHARPEN);
    const sharpenMode = upSearch.get('upscalesharpenmode');
    if (sharpenMode === 'unsharp' && ctx.render.sdfLayer.upscaleStage) ctx.render.sdfLayer.upscaleStage.setSharpenMode('unsharp');
  }
  // Headless A/B seams (2026-08-27 hull-holes diagnosis): ship defaults stay
  // ON/ON; the driver flips these between captures. Mirrors the lab's
  // __sdfLab.setOccluder.
  ctx.render.hullExclusionsEnabled = true;
  ctx.render.occluderDesired = true;

  // -----------------------------------------------------------------------
  mark('zombies-start');
  // Zombies. One compiled .blob, ten bodies; seeds/headings vary, the
  // character does not (12 prims each — the cheap one, on purpose).
  // -----------------------------------------------------------------------
  ctx.boot.doc = parseBlob(zombieBlobSrc);
  ctx.vfx.face = compileFace(ctx.boot.doc);
  ctx.vfx.flesh = compilePalette(ctx.boot.doc) ?? { ...FLESH_PRESETS['henenlotter-latex'] };
  ctx.vfx.fleshLook = fleshLookFromQuery(location.search);
  // The zombie's own face, from its registry entry (its generated skull face since 2026-12-01; game-zombie-face.ts's
  // ZOMBIE_FLAT is the old shared sheet every no-sheet character still wears through the registry).
  ctx.vfx.faceTex = new THREE.TextureLoader().load(characterEntry('zombie').face.url);
  ctx.vfx.faceTex.magFilter = THREE.NearestFilter;
  ctx.vfx.faceTex.minFilter = THREE.NearestFilter;
  ctx.vfx.faceTex.generateMipmaps = false;
  ctx.vfx.faceTex.flipY = true;
  const [fx, fy, fw, fh, fsw, fsh] = characterEntry('zombie').face.rect;
  ctx.vfx.faceAtlas = new THREE.Vector4(fw / fsw, fh / fsh, fx / fsw, fy / fsh);

  /** Face textures BY CHARACTER, loaded once and shared by every body of that
   *  kind. The zombie's stays the module-level pair above (every zombie wears
   *  one sheet); anything else gets its own from the registry.
   *
   *  THIS IS THE TRAP THE SPEC NAMED. game-main hardcoded ZOMBIE_FLAT for
   *  every body, so spawning the soldier through that path would have dressed
   *  him in the zombie's face — and one bad key in his sheet block already
   *  cost an hour on 2026-09-04 producing exactly that symptom. */
  ctx.vfx.faceCache = new Map<string, { tex: THREE.Texture; atlas: THREE.Vector4; mean: number }>();

  ctx.probes.weight = DEFAULT_PROBE_WEIGHT;

  /** Sever dispatch indirection — actors are built before the weapon block;
   *  the grapeshot wiring below assigns this once the chunk spawner exists. */
  ctx.boot.onSeverDispatch = null;

  ctx.boot.tilesPlaytest = import.meta.env.DEV && new URLSearchParams(location.search).has('tiles-playtest');
  ctx.boot.gameTiles = createGameTilePlaytest({
    allowed: ctx.boot.tilesPlaytest,
    capacity: () => ({ widthPx: Math.max(960, ctx.render.postAa.contentSize.width), heightPx: Math.max(600, ctx.render.postAa.contentSize.height) }),
    createBinding: (w, h) => createComputeTileBinding(ctx.boot.handle.renderer, w, h),
  });
  ctx.boot.tilesButton = ctx.boot.tilesPlaytest ? document.createElement('button') : null;
  const updateTilesButton = () => {
    if (!ctx.boot.tilesButton) return;
    const d = ctx.boot.gameTiles.diagnostics();
    const fallback = Object.values(d.fallbacks).reduce((n, v) => n + v, 0);
    const label = `Tile culling: ${d.enabled ? 'ON' : 'OFF'} [F6]${fallback ? ` · ${fallback} fallback` : ''}`;
    if (ctx.boot.tilesButton.textContent !== label) ctx.boot.tilesButton.textContent = label;
  };
  const setGameTiles = (on: boolean) => {
    ctx.boot.gameTiles.setEnabled(on);
    ctx.telemetry.telemetry.event('tile-culling', ctx.boot.gameTiles.diagnostics() as unknown as Record<string, unknown>);
    updateTilesButton();
  };
  if (ctx.boot.tilesButton) {
    ctx.boot.tilesButton.style.cssText = 'position:fixed;right:12px;top:52px;z-index:10001;padding:8px;background:#171b20;color:#eee;border:1px solid #687079';
    ctx.boot.tilesButton.onclick = () => setGameTiles(!ctx.boot.gameTiles.diagnostics().enabled);
    document.body.appendChild(ctx.boot.tilesButton);
    updateTilesButton();
  }
  const tilesKey = (e: KeyboardEvent) => {
    if (ctx.boot.tilesPlaytest && e.code === 'F6' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault(); setGameTiles(!ctx.boot.gameTiles.diagnostics().enabled);
    }
  };
  window.addEventListener('keydown', tilesKey);
  refreshActorTiles = () => {
    if (!ctx.boot.tilesPlaytest) return;
    const timing = ctx.telemetry.telemetry.begin();
    camera.updateMatrixWorld(); camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    const size = ctx.render.sdfLayer.targetSize;
    ctx.boot.gameTiles.refresh(camera, { widthPx: size.width, heightPx: size.height }, ctx.world.actors.map(a => a.view));
    ctx.telemetry.telemetry.end('tile-binning-submit', timing);
    updateTilesButton();
  };
  import.meta.hot?.dispose(() => {
    refreshActorTiles = () => {}; ctx.boot.gameTiles.dispose(); ctx.boot.tilesButton?.remove();
    window.removeEventListener('keydown', tilesKey);
  });
  // Owner-approved hybrid normals; unsupported surfaces retain calcNormal.
  ctx.telemetry.normalGradientMode = 1;
  ctx.telemetry.normalGradientDebug = 0;
  ctx.boot.errors = [];
  ctx.boot.nextId = 1;
  /** Requested state of the wound union-reach cull (ships ON) — tracked
   *  because the uniform alone cannot say it (see the woundCull getter). */
  ctx.vfx.woundCullRequested = true;

  // The wound panel's tuning state (wound-panel.ts). Lives HERE — before the
  // boot loop — because one of its eight keys, boneRatio, shapes buildBody's
  // bone derivation, so applying it is a REBUILD through the same spawn path
  // as boot. defaultsFrom equals the FleshMaterial defaults and surfCfg3's
  // uniform defaults, so an untouched panel is exactly the pre-panel page —
  // EXCEPT the two entrails knobs whose live defaults live in
  // entrails-spawn (task 5 tuned GUT_DROPLET_SIZE to 0.3 after the panel
  // table froze 0.12), so they are re-seeded from the constants just below.
  ctx.vfx.woundTuning = defaultsFrom(WOUND_KEYS) as WoundTuningValues;
  // Boot parity: the panel's record must state what the page ACTUALLY does
  // before anyone drags a slider — gut ropes spawn at GUT_DROPLET_SIZE and
  // slug spill rolls at SPILL_CHANCE.slug. Seeding (rather than reading the
  // constants at the use sites) keeps one writer: dragging the slider later
  // overrides the seeded value and every later spawn honours it.
  ctx.vfx.woundTuning.gutSize = GUT_DROPLET_SIZE;
  ctx.vfx.woundTuning.spillChance = SPILL_CHANCE.slug;
  // Same boot parity for the spring knobs (organs r3): the table's defaults
  // say what the panel SHOWS; these say what the page DOES until a slider
  // moves. One writer: the slider override below.
  ctx.vfx.woundTuning.coilTightness = GUT_TUNING.coilTightness;
  ctx.vfx.woundTuning.springiness = GUT_TUNING.springiness;
  /** The owner's explicit bone ratio; null = defer to the doc (absent →
   *  DEFAULT_BONE_RATIO inside buildBody, and a later authored `bones ratio`
   *  would win untouched). Once the owner MOVES the slider their value wins
   *  every later build — an explicit setting clobbering an authored ratio is
   *  the requested semantics, so there is no extra flag machinery. */
  ctx.render.boneRatioOverride = null;

  /** ONE spawn — the boot-loop body, kept as THE actor path so the wound
   *  panel's bone-ratio rebuild cannot drift from boot. Pushes build errors
   *  into errs; the caller decides how to surface them. */
  // PER-ROOM PROBE GRIDS (lighting P3 step 2). Baked in a worker at boot from
  // each room's paint, accents and furniture; stamped onto a body at spawn
  // below. ?probes=0 keeps every body on the P1 path (probeCfg.x = 0, which
  // is bit-identical) for the parity and bench drivers. The gain defaults to
  // each room's matched level — the level of today's P1 at ambientGain 4 —
  // so only the direction and hue of the ambient change, not its brightness.
  ctx.probes.probesParam = new URLSearchParams(location.search).get('probes');
  ctx.probes.probesOff = ctx.probes.probesParam === '0' || ctx.probes.probesParam === 'off';
  ctx.world.roomProbes = createRoomProbes({
    rooms: ctx.world.level.rooms, furniture: ctx.world.level.furniture,
    // Outdoor v1 §7: an open room bakes against its sky (through the top and
    // above its edge) with the moon as its key. Closed rooms are unchanged.
    skyFor: r => {
      const lr = r as Partial<LevelRoom>;
      return lr.sky ? { radiance: SKY_PRESETS[lr.sky].ambient, above: (lr.floor ?? 0) + (lr.edge?.height ?? r.height) } : null;
    },
    lightFor: r => {
      const lr = r as Partial<LevelRoom>;
      const P = LIGHT_PRESETS['practical-hard-key'];
      if (!lr.sky) return { dir: P.keyDir, keyColor: P.keyColor, keyIntensity: P.keyIntensity, fillIntensity: P.fillIntensity };
      const m = SKY_PRESETS[lr.sky].moon;
      return { dir: m.dir, keyColor: m.color, keyIntensity: m.intensity, fillIntensity: P.fillIntensity };
    },
    light: {
      dir: LIGHT_PRESETS['practical-hard-key'].keyDir,
      keyColor: LIGHT_PRESETS['practical-hard-key'].keyColor,
      keyIntensity: LIGHT_PRESETS['practical-hard-key'].keyIntensity,
      fillIntensity: LIGHT_PRESETS['practical-hard-key'].fillIntensity,
    },
    workerFactory: () => new Worker(new URL('../probe-grid.worker.ts', import.meta.url), { type: 'module' }) as unknown as ProbeWorkerLike,
    onReady: (roomId) => {
      if (import.meta.env.DEV) console.info(`[room-probes] room ${roomId} baked`);
      stampLevelProbeRoom(ctx, roomId);
    },
  });
  if (ctx.probes.probesOff) ctx.world.roomProbes.setProbes(0, -1);
  ctx.probes.gather = createProbeGatherBinding(ctx.boot.handle.renderer, {
    maxProbes: 10 * 4 * 10, maxBoxes: 16, maxCapsules: PROBE_MAX_CAPSULES, maxLights: 8,
  });

  // -----------------------------------------------------------------------
  mark('room-probes-start');
  // LEVEL SURFACES READING THE PROBES (lighting P3/P4 step 3; plan
  // docs/superpowers/plans/2026-09-10-level-probe-lighting.md). ONE
  // ProbeLightingNode per room, shared by every level surface of that room,
  // bound to the room's static grid (through roomProbes, like a body) and
  // to the gather's dynamic storage node (the same node the bodies bind, so
  // walls and flesh read one buffer). `material.lightsNode` REPLACES the
  // scene's light list, so each room's list re-lists every scene light —
  // the hemisphere, the ambient, the accents, the flashlight and its shadow
  // twin — and refreshLevelLights re-lists again when the muzzle-flash
  // PointLight arrives with the gun. Forward path only: in deferred mode
  // the level is a G-buffer producer and its lighting is the deferred
  // stage's. Materials are converted to node materials up front with
  // three's own fromMaterial so lightsNode is a first-class property and
  // rides the pipeline cache key.
  // -----------------------------------------------------------------------
  const roomIdAt = (x: number, z: number): number => {
    const key = ctx.world.level.keyAt(x, z);
    const inRoom = ctx.world.level.rooms.find(r => r.name === key);
    if (inRoom) return inRoom.id;
    // Tunnel and doorway surfaces: the nearest room by centre (dynRoom's rule).
    let best = ctx.world.level.rooms[0]!, bestD = Infinity;
    for (const r of ctx.world.level.rooms) {
      const cx = (r.minX + r.maxX) / 2, cz = (r.minZ + r.maxZ) / 2;
      const d = (cx - x) ** 2 + (cz - z) ** 2;
      if (d < bestD) { bestD = d; best = r; }
    }
    return best.id;
  };
  if (!ctx.boot.deferredMode) {
    const gatherNode = ctx.probes.gather.probeDynNode;
    for (const r of ctx.world.level.rooms) {
      const slots = createProbeLevelSlots(gatherNode);
      const node = new ProbeLightingNode(slots);
      ctx.lighting.levelProbeNodes.set(r.id, node);
      // The cheap level tier: one node per room, fed by writeLightList. The list exists already (createDynamicLight ran).
      if (ctx.lighting.levelListOn && ctx.world.light?.list) ctx.lighting.levelListNodes.set(r.id, new LevelListLightingNode(ctx.world.light.list.node));
      // The room's grid lands on these four slots when its bake arrives;
      // the cfg is the LEVEL's (stampLevelProbeRoom), not the bodies' —
      // bind() would write the body weight and the 4x-fill gain there.
      ctx.world.roomProbes.bind({
        probeTex: slots.probeTex, probeMin: slots.probeMin, probeInvExtent: slots.probeInvExtent,
        probeDims: slots.probeDims, probeCfg: { value: new THREE.Vector4() },
      }, r.id);
      stampLevelProbeRoom(ctx, r.id);
    }
    for (const [roomId, node] of ctx.lighting.levelProbeNodes) {
      const cheap = ctx.lighting.levelListNodes.get(roomId);
      ctx.world.levelLightLists.set(roomId, levelLightsNode(levelSceneLights(ctx, roomId), node, cheap ? [cheap] : []));
    }
    // fromMaterial is three's own classic-to-node conversion (NodeLibrary.js);
    // it is what the builder calls per pipeline, just not in the typings.
    const library = ctx.boot.handle.renderer.library as unknown as { fromMaterial(m: THREE.Material): THREE.NodeMaterial | null };
    const listed = new Set<THREE.NodeMaterial>(ctx.world.levelNodeMaterials);
    for (const mesh of ctx.world.levelGroup.children) {
      if (!(mesh instanceof THREE.Mesh)) continue;
      if (mesh.userData.skipLevelLights) continue; // unlit art (the train's window scenery)
      // Art carries its room (mesh key §5); generated surfaces go by position.
      const room = typeof mesh.userData.room === 'number' ? mesh.userData.room as number : roomIdAt(mesh.position.x, mesh.position.z);
      const list = ctx.world.levelLightLists.get(room);
      if (!list) continue;
      const nm = library.fromMaterial(mesh.material as THREE.Material);
      if (!nm) continue;
      nm.lightsNode = list;
      mesh.material = nm;
      // A material shared by several meshes of one room (the barrels' per-zone set) is listed once.
      if (!listed.has(nm)) { listed.add(nm); ctx.world.levelNodeMaterials.push(nm); }
    }
  }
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
  // --- SETTLED-CHUNK BAKE (close-up task 5). A chunk that has come to rest
  // is a rigid static field that will never change again; when the seam is
  // on, it is extracted ONCE into a static mesh and RETIRED from the march:
  // its proxy box stops being drawn and stepped, and the mesh draws in the
  // main scene (a real early-Z occluder) instead. ON by default since the
  // owner's look verdict (2026-09-05: "looks great, nothing off from non
  // baked"); GAME_CHUNK_BAKE=0 must be pixel-identical to main, and it is —
  // every line below the seam is behind `chunkBakeEnabled` and the lists
  // stay empty.
  // STATE ONLY here — this must run BEFORE the bone-instancer light-seed
  // block below reads bakedChunkMat (declaration order is execution order
  // in this boot). The bake/gib/free functions live in the chunk section.
  //
  // OFF BY DEFAULT SINCE 2026-09-15, and the reason is worth stating because the
  // verdict above was honest when it was made. "Nothing off from non baked" was
  // 2026-09-05. What changed afterwards is that `litChunkMaterials` landed — the
  // per-frame push of the flashlight and the room's light — and the settled-chunk
  // material was never registered with it, so from that day a baked piece shaded
  // on a STATIC phantom key with the beam off. The bake did not get worse; it
  // stopped being lit. That is fixed now, but it is not the whole gap.
  //
  // Keep the optimization on. Source display/specular response and cut
  // primitives travel with the bake; retained views provide a same-pose
  // diagnostic reference via setBakedChunkReference, never the shipping draw.
  const GAME_CHUNK_BAKE: 0 | 1 = 1;
  ctx.bake.enabled = new URLSearchParams(location.search).get('chunkbake') !== '0'
    && (GAME_CHUNK_BAKE as 0 | 1) === 1;
  ctx.bake.chunks = [];
  ctx.bake.reference = false;
  ctx.world.soldierCorpses = null;
  // One material for every baked chunk — one pipeline, N meshes. Lighting
  // uniforms are LIVE (refreshed per frame beside the bone instancer's);
  // albedo is per-vertex so sharing costs nothing.
  ctx.bake.mat = null;
  /**
   * EVERY material instance that must ride the flashlight beam.
   *
   * Found from the owner's report that the carved pieces (and the gore-parts
   * bench before them) look "pale, like gray offwhite … nothing even abit
   * fleshy". The per-frame beam update touched ONLY `bakedChunkMat`, so any
   * other instance made by `createBakedChunkMaterial` kept the STATIC defaults:
   * a fixed directional key of `lightCfg.x = 2.4` with `spotCfg.x = 0`, i.e. the
   * flashlight switched OFF. In a dark room that is a body lit by a lamp that is
   * not there, at ~2.5x — and `albedo * 2.46` on flesh colours clips every
   * channel to white, which is exactly "concrete meets marble".
   *
   * MEASURED after the fix, on the bench: mean part pixel **(66, 49, 44)**,
   * saturation **36.6%**, **0.1%** of part pixels clipped to white. The BEFORE
   * state is a code reading, not a capture — the block below touched only
   * `bakedChunkMat`, and an unregistered instance keeps `spotCfg.x = 0` (beam
   * off) with `lightCfg.x = 2.4` — so the only number claimed here is the AFTER
   * one. (An earlier revision of this comment quoted a before/after pair that
   * was never measured; it has been removed.)
   *
   * So instances register here and the frame update walks the list, rather than
   * each new material silently depending on someone remembering to add a second
   * copy of the same block.
   */
  ctx.world.litChunkMaterials = [];
  ctx.bake.seed = null;
  ctx.bake.totalBakes = 0;
  ctx.bake.lastBakeMs = 0;
  ctx.bake.lastBakeInfo = null;
  // Bone tubes (task 5): the instancer owns its own light set — seed it once
  // from body 1's view, which just took the LIGHT_PRESETS apply above, so
  // the tube pass cannot drift from the march's key. A level with no bodies
  // (the Void) has nothing to seed from and nothing to draw bones for.
  if (ctx.world.actors[0]) {
    const v = ctx.world.actors[0].view.uniforms;
    ctx.render.boneInstancer.uniforms.lightDir.value.copy(v.lightDir.value);
    ctx.render.boneInstancer.uniforms.keyColor.value.copy(v.keyColor.value);
    ctx.render.boneInstancer.uniforms.lightCfg.value.copy(v.lightCfg.value);
    ctx.render.boneInstancer.uniforms.boneColor.value.copy(v.boneColor.value);
    ctx.render.boneInstancer.uniforms.deepColor.value.copy(v.deepColor.value);
    // Ambient fill: the enclosure's mean wall albedo weighted by the bounce
    // probe weight, on top of the preset's fill — a cheap stand-in for the
    // march's ambientAt probe so cavity bone sits in the same light as flesh.
    {
      const walls = [v.wallNegX, v.wallPosX, v.wallNegY, v.wallPosY, v.wallNegZ, v.wallPosZ].map(w => w.value);
      let mr = 0, mg = 0, mb = 0;
      for (const c of walls) { mr += c.r / 6; mg += c.g / 6; mb += c.b / 6; }
      const fill = v.lightCfg.value.y, key = v.keyColor.value, pw = v.bounceCfg.value.x;
      ctx.render.boneInstancer.uniforms.ambient.value.setRGB(
        fill * key.r + pw * mr * 0.5, fill * key.g + pw * mg * 0.5, fill * key.b + pw * mb * 0.5);
    }
    // skeleton=mesh: the segment renderer owns the SAME uniform value types
    // (boneInstancerUniforms) — seed it identically so mesh bone cannot
    // drift from the march's key either.
    if (ctx.render.segMeshRenderer) {
      ctx.render.segMeshRenderer.uniforms.lightDir.value.copy(v.lightDir.value);
      ctx.render.segMeshRenderer.uniforms.keyColor.value.copy(v.keyColor.value);
      ctx.render.segMeshRenderer.uniforms.lightCfg.value.copy(v.lightCfg.value);
      ctx.render.segMeshRenderer.uniforms.boneColor.value.copy(v.boneColor.value);
      ctx.render.segMeshRenderer.uniforms.deepColor.value.copy(v.deepColor.value);
      ctx.render.segMeshRenderer.uniforms.ambient.value.copy(ctx.render.boneInstancer.uniforms.ambient.value);
    }
  }
  // Baked chunks (close-up task 5): same seed from body 1's view — the
  // mesh shade fn is boneShade's formula, so it takes the same diet. The
  // per-frame FLASHLIGHT refresh happens in the render callback beside the
  // bone instancer's; this seed is the room's key/ambient. No bodies (the
  // Void): no seed, and chunks never bake.
  if (ctx.world.actors[0]) {
    const v = ctx.world.actors[0].view.uniforms;
    const seedBaked = (m: BakedChunkMaterial) => {
      m.uniforms.lightDir.value.copy(v.lightDir.value);
      m.uniforms.keyColor.value.copy(v.keyColor.value);
      m.uniforms.lightCfg.value.copy(v.lightCfg.value);
      m.uniforms.deepColor.value.copy(v.deepColor.value);
      const walls = [v.wallNegX, v.wallPosX, v.wallNegY, v.wallPosY, v.wallNegZ, v.wallPosZ].map(w => w.value);
      let mr = 0, mg = 0, mb = 0;
      for (const c of walls) { mr += c.r / 6; mg += c.g / 6; mb += c.b / 6; }
      const fill = v.lightCfg.value.y, key = v.keyColor.value, pw = v.bounceCfg.value.x;
      m.uniforms.ambient.value.setRGB(
        fill * key.r + pw * mr * 0.5, fill * key.g + pw * mg * 0.5, fill * key.b + pw * mb * 0.5);
    };
    ctx.bake.seed = seedBaked;
    if (ctx.bake.mat) ctx.bake.seed(ctx.bake.mat);
  }

  /** Ground radius the crowd separates zombies at — the same 0.35 m the
   *  player's soft-obstacle boxes already use, so the two agree. */
  const ZOMBIE_RADIUS = 0.35;
  /** Set when the weapon fires; consumed by the next tick to turn heads in
   *  the player's room. Sticky rather than instantaneous because a shot lands
   *  in an event handler, not in the frame callback. */
  ctx.weapon.shotAlert = false;

  // -----------------------------------------------------------------------
  mark('player-start');
  // Player: pointer lock + WASD + gravity + capsule-vs-AABB.
  // -----------------------------------------------------------------------
  // BOOT SELECT. `?room=6` (or any room id, or its name) starts the player at
  // that room's centre facing +z — the tuning loop's entry point, so a reload
  // with a different ?fxsize lands you straight in the arena instead of walking
  // there. Absent = the level's player start, bit-identical to before this existed. The
  // in-page equivalent is __sdfGame.teleport(id).
  ctx.boot.roomParam = new URLSearchParams(location.search).get('room');
  ctx.boot.room = ctx.boot.roomParam === null ? null
    : ctx.world.level.rooms.find(r => r.name === ctx.boot.roomParam
      || r.id === Number(ctx.boot.roomParam)) ?? null;
  ctx.player.player = {
    pos: ctx.boot.room
      ? [(ctx.boot.room.minX + ctx.boot.room.maxX) / 2,
        standingFloor(ctx.world.level.ground, (ctx.boot.room.minX + ctx.boot.room.maxX) / 2, (ctx.boot.room.minZ + ctx.boot.room.maxZ) / 2),
        (ctx.boot.room.minZ + ctx.boot.room.maxZ) / 2]
      : [ctx.world.level.playerStart.x,
        standingFloor(ctx.world.level.ground, ctx.world.level.playerStart.x, ctx.world.level.playerStart.z),
        ctx.world.level.playerStart.z],
    vel: [0, 0, 0],
    yaw: ctx.boot.room ? 0 : ctx.world.level.playerStart.yaw,
    pitch: ctx.world.level.playerStart.pitch,
    grounded: true,
  };
  ctx.player.keys = new Set<string>();
  ctx.boot.canvas = ctx.boot.handle.canvas;
  ctx.boot.canvas.addEventListener('click', () => {
    if (document.pointerLockElement !== ctx.boot.canvas) ctx.boot.canvas.requestPointerLock();
  });
  document.addEventListener('pointerlockchange', () => {
    ctx.boot.hud.lockHint = document.pointerLockElement !== ctx.boot.canvas;
  });

  // -----------------------------------------------------------------------
  // THE INPUT SEAM (deterministic demo recordings stage 3, 2026-09-14).
  //
  // The listeners no longer MUTATE anything. They accumulate the frame's raw
  // input (held keys, mouse delta, fire/reload events) and one function,
  // `readInputFrame()`, snapshots it at the tick boundary; `applyInputFrame()`
  // then performs every state change the listeners used to make inline. The
  // replay driver feeds the SAME `applyInputFrame` from a recorded frame, so
  // live play and replay cannot take different code paths.
  //
  // WHY DEFER FIRE/RELOAD TO THE TICK. They are edge events, not held state,
  // and an event that lands between two ticks has no frame index — a recording
  // built from it would be one frame ambiguous. Moving them onto the tick gives
  // every action exactly one frame, which is what makes `dt`-fixed replay
  // possible at all. The cost is at most one 16 ms frame of latency in live
  // play, and nothing about the game's feel depends on that.
  // -----------------------------------------------------------------------
  /** Accumulated mouse delta for the frame about to tick. Consumed (and
   *  zeroed) by readInputFrame. */
  ctx.player.pendingDx = 0, ctx.player.pendingDy = 0;
  /** Edge events for the frame about to tick: 0 = none, 1 = one barrel,
   *  2 = both; `pendingReload` = a reload started this frame. */
  ctx.weapon.pendingFire = 0;
  ctx.weapon.pendingReload = false;
  /** TRUE while a recording is being replayed. The listeners still fire but
   *  inject nothing — the player owns the frame. */
  ctx.demo.replayActive = false;
  /** Frames consumed by the current replay (demoInfo().frame). */
  ctx.demo.replayFrame = 0;
  /** The input frame the next tick consumes. Live: readInputFrame(); replay:
   *  the player's next(). */
  ctx.player.currentInputFrame = { keys: [], dx: 0, dy: 0, fire: 0, reload: false, look: [0, 0] };
  /** The previous frame's key set, so applyInputFrame can derive rising edges
   *  (toggles like slug mode) from an absolute held-key snapshot. */
  ctx.player.prevInputKeys = new Set<string>();
  /** The active recorder, or null. Pushed once per tick while recording. */
  ctx.demo.recorder = null;

  document.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== ctx.boot.canvas) return;
    if (ctx.demo.replayActive) return; // the player owns the pose
    ctx.player.pendingDx += e.movementX;
    ctx.player.pendingDy += e.movementY;
  });
  window.addEventListener('keydown', (e) => {
    if (ctx.demo.replayActive) return;
    ctx.player.keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => ctx.player.keys.delete(e.code));
  ctx.player.parked = DEFAULT_PROBE_WEIGHT;

  // GRAPESHOT INPUT. Left = both barrels (owner, 2026-10-25: the default shot is the double), right = one —
  // the single barrel stays as the shell-saving option. Mapped HERE, at capture, not in applyInputFrame: a
  // recorded demo's frame says how many barrels went off, so old recordings still replay as recorded. The first click only
  // locks the pointer; shots need lock so a stray desktop click cannot fire.
  // DYNAMITE (slot 3) takes the same left button but as a HELD input: press
  // lights the fuse, release throws (fpv.ts's cook machine). Right button stays
  // a shotgun verb — a bundle has no second barrel.
  ctx.boot.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  // Every button press and release is QUEUED for the next tick, which applies
  // it through applyMouseButton (game-player-input.ts) and logs it in the
  // demo frame — so a recording carries every weapon's clicks, not only the
  // shotgun's. The listener keeps only the input gates: a press needs pointer
  // lock (a stray desktop click must not fire), a release is tagged with
  // whether the pointer was locked (the dynamite throw needs it; the flail,
  // rod and axe let go anywhere).
  ctx.boot.canvas.addEventListener('mousedown', (e) => {
    if (document.pointerLockElement !== ctx.boot.canvas) return;
    if (ctx.demo.replayActive) return; // the player owns the shot
    ctx.weapon.pendingMouse.push(`d${e.button}`);
  });
  window.addEventListener('mouseup', (e) => {
    if (ctx.demo.replayActive) return;
    ctx.weapon.pendingMouse.push(`${document.pointerLockElement === ctx.boot.canvas ? 'u' : 'x'}${e.button}`);
  });

  await setupWeapons(ctx, mark, roomIdAt);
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

  // -----------------------------------------------------------------------
  mark('bleed-start');
  // BLEED (bleeding-wounds spec, 2026-08-31). Wounds ooze/spurt/gush per
  // calibre; flying chunks trail droplets; everything settles into floor
  // splats. The pure sim lives in blood-sim.ts, the ledger in
  // bleed-registry.ts; this block owns anchors + the seeded stream.
  // Ships ON (it is the feature); __sdfGame.setBleed(false) is the off
  // gate, and OFF must be pixel-identical to the pre-feature page.
  // -----------------------------------------------------------------------
  ctx.vfx.bloodSim = createBloodSim();
  ctx.vfx.surfaceBlood = createSurfaceBloodView({
    scene, level: ctx.world.levelGroup, sim: ctx.vfx.bloodSim, renderer: ctx.boot.handle.renderer,
    roomFor: mesh => typeof mesh.userData.room === 'number' ? mesh.userData.room : roomIdAt(mesh.position.x, mesh.position.z),
    lightsFor: mesh => ctx.world.levelLightLists.get(typeof mesh.userData.room === 'number' ? mesh.userData.room : roomIdAt(mesh.position.x, mesh.position.z)) ?? null,
    // BLOOD PAINT (phase A): floor landings baked into a texture. The renderer has finished init() above
    // (createLabRenderer), so the paint view's tile budget is clamped to the real device limit.
    paint: new URLSearchParams(location.search).get('bloodpaint') === '0' ? false
      : { initialLayers: ((n: number) => (Number.isFinite(n) && n >= 1 ? n : undefined))(
        Math.floor(Number(new URLSearchParams(location.search).get('bloodpaintlayers') ?? NaN))) },
  });
  // ON by default since 2026-12-08 (owner: all blood fx default on this branch); ?surfaceblood=0 turns it off.
  ctx.vfx.surfaceBlood.setEnabled(new URLSearchParams(location.search).get('surfaceblood') !== '0');
  ctx.boot.deferredApi?.router.register(ctx.vfx.surfaceBlood.group, 'forward');
  import.meta.hot?.dispose(() => ctx.vfx.surfaceBlood?.dispose());
  ctx.vfx.bleed = new BleedRegistry();

  // -----------------------------------------------------------------------
  // STABLE EMITTER STREAM IDS (blood-connections provenance, 2026-09-13).
  // blood-connections only ever fuses droplets that share a stream tag, so
  // the tag must be a real emitter identity — never a proximity guess.
  //
  // A wound's id is ALLOCATED ONCE (WeakMap on the wound reference the
  // registry stores) and reused by every per-frame droplet and its impact
  // gout, so two adjacent wounds are always two streams. Trail droplets take
  // a namespaced chunk id. Nothing here rolls an RNG and stepBlood never
  // reads `stream`, so the shipped physics is bit-identical.
  // -----------------------------------------------------------------------
  ctx.boot.nextEmitterStream = 1;
  ctx.vfx.woundStreamIds = new WeakMap<Wound, number>();

  // -----------------------------------------------------------------------
  mark('goo-start');
  setupGoo(ctx);

  // Wound tuning panel (wound pass r2 task 8). One key table (WOUND_KEYS)
  // drives the sliders, the setter and the COPY text, so the panel cannot
  // emit a key the seam ignores — that drift shipped twice before (setBeam,
  // then the goo panel) and both times the tuning LOOKED applied and was
  // not. The four ramp keys are live uniform writes; boneRatio rebuilds the
  // cast (see rebuildCast — bones are derived at build time and there is no
  // live repack), which is why it commits on release instead of per tick.
  // Wounds read best with actual wounds on screen: aim + fire, then sweep.
  ctx.panels.woundPanel = createWoundPanel({
    get: () => ({ ...ctx.vfx.woundTuning }),
    set: (key, v) => applyWoundTuning(ctx, { [key]: v }),
    presets: [
      { label: 'shipped', values: { ...ctx.vfx.woundTuning } },
      {
        // A "what the ramp can do" reference: knees pulled deep. For seeing
        // the fat/muscle bands at a glance, not a look.
        label: 'raw',
        values: { woundDepthAmp: 1, fatDepth: 0.008, muscleDepth: 0.03 },
      },
    ],
  });
  // Visible on boot, for the same reason the goo panel is (owner ask,
  // 2026-09-02: the sliders could not be found). `woundPanel(true)` was the
  // only way in, and a tuning panel nobody can find is a panel that does not
  // exist — the owner played a whole session against defaults without knowing
  // the knobs were there. `__sdfGame.woundPanel(false)` dismisses it, and
  // capture scripts already guard the seam typeof-style.
  ctx.panels.woundPanel?.setVisible(true);

  // `?goreparts=1` lays the gore-part bench out in front of the spawn (see
  // spawnGoreShowcase). It needs a live actor for the palette, so it runs here
  // rather than at the top of boot, and it is idempotent: the seam re-lays it
  // wherever the player is standing.
  if (ctx.vfx.goreShowcaseOn) {
    const n = spawnGoreShowcase(ctx);
    console.log(`[gore-parts] showcase: ${n} parts in front of the spawn`);
  }
  // `?gibparts=sprite` (or `?gibsprites=1`) lays the SPRITE bench instead — the
  // reference look, for judging the approach.
  ctx.gibs.partsMode = ctx.boot.search.get('gibparts');
  if (ctx.gibs.partsMode === 'sprite' || ctx.gibs.partsMode === 'sheet' || ctx.boot.search.get('gibsprites') === '1') {
    void ensureGibAtlas(ctx, ctx.gibs.partsMode === 'sheet' ? 'sheet' : 'placeholder').then(() => {
      const n = laySpriteBench(ctx);
      console.log(`[gib-sprites] bench: ${n} billboards in front of the spawn`);
    });
  }
  // `?gibrender=sprite` needs the GENERATED sheet loaded BEFORE the first
  // detonation, because a blast is synchronous and cannot await a fetch. This is
  // the only preload in the path; a player who detonates before it resolves gets
  // marched pieces for that one blast (and a warning), never a body with no gore.
  // `?gibrender=carve` builds the archetype library at BOOT, not on the first
  // blast: the carve is ~2 s of CPU (18 pieces x surface nets), and paying that
  // inside a detonation would be a two-second freeze at the worst possible
  // moment. Once built it is reused for every zombie in the session.
  if (ctx.gibs.renderMode === 'carve') {
    // The ONLY boot-time carve trigger. Under the shipped default URL (no
    // ?gibrender=) this branch does not run: measured 2026-09-16, the default
    // mode is 'march' and the historical carve build cost is NOT boot cost.
    mark('carve-boot-scheduled');
    setTimeout(() => { mark('carve-build-start'); ensureCarvedLibrary(ctx); mark('carve-build-end'); }, 0);
  }
  if (ctx.gibs.renderMode === 'sprite') {
    void ensureGibAtlas(ctx, 'sheet').then((n) => {
      console.log(`[gib-sprites] blast render mode: sprite, ${n} frames, `
        + `live cap ${ctx.gibs.spriteLiveCap}, rest cap ${ctx.gibs.spriteRestCap}, size x${ctx.gibs.spriteSizeScale}`);
    });
  }
  // `?gibrender=assets` (task 2) preloads the committed offline sets at boot, so
  // the first detonation has meshes to deform. It is a fetch + decode, not an
  // extraction, so unlike carve it costs no surface nets; a body gibbed before
  // it resolves still gets marched pieces (counted), never no gore.
  if (ctx.gibs.renderMode === 'assets') {
    mark('gib-assets-boot-scheduled');
    void ensureGibAssets(ctx).then(() => {
      mark('gib-assets-boot-ready');
      console.log(`[gib-assets] blast render mode: assets, armed=${gibAssetArmed(ctx)}`);
    });
  }

  // DYNAMITE / GIB (dynamite-panel.ts). Same contract as the other three: ships
  // VISIBLE but COLLAPSED at the fourth slot, so its title bar is findable while
  // it covers nothing. The two presets are the comparison the owner asked for —
  // the split piece set with a pool wide enough not to degrade it, and the
  // one-chunk-per-limb shape he rejected, one click apart.
  ctx.panels.dynamitePanel = createDynamitePanel({
    get: (...a) => dynamiteTuningValues(ctx, ...a),
    set: (key, v) => applyDynamiteTuning(ctx, { [key]: v } as Partial<DynamiteTuningValues>),
    presets: [
      { label: 'optical wave', values: { blastdistort: 1, bdstrength: 2 } },
      { label: 'split', values: { mode: 2, bones: 2, maxchunks: 64, tearSec: 0.1 } },
      { label: 'tubes (old)', values: { mode: 0, bones: 0, maxchunks: 24 } },
      { label: 'plume', values: { plume: 1, capflat: 0.55, ringreach: 1.4 } },
      { label: 'ball (old)', values: { plume: 0 } },
    ],
  });
  ctx.panels.dynamitePanel.setVisible(true);

  // VHS tuning panel. The rows are derived from VHS_TERM_RANGES and every
  // emitted call is keyed by a `keyof VhsTerms`, so unlike the setBeam bug the
  // COPY text cannot name a key the setter ignores. Ships visible+collapsed
  // like its siblings; capture scripts dismiss it with __sdfGame.vhsPanel(false).
  ctx.panels.vhsPanel = createVhsPanel({
    setVhs: (preset) => { ctx.render.postAa.setVhs(preset); return ctx.render.postAa.vhs; },
    setVhsTerm: (name, value) => ctx.render.postAa.setVhsTerm(name, value),
    get vhs() { return ctx.render.postAa.vhs; },
    get vhsTerms() { return ctx.render.postAa.vhsTerms; },
  });
  ctx.panels.vhsPanel.setVisible(true);
  // LIGHT LAYERS (light-layers.ts): the body-lighting switches since the melee branch, all off by
  // default. Most are read where they apply each frame; these three hold state and are pushed here.
  onLayerChange((key) => {
    if (key === 'list') setLightListOn(layerOn('list'));
    if (key === 'sCurve') ctx.render.postAa.setContrast(layerOn('sCurve') ? CONTRAST_DEFAULT : 0);
    if (key === 'skinDetail') for (const a of ctx.world.actors) a.view.setSkinDetail?.(layerOn('skinDetail') ? skinDetailFor(a.profileName()) : 0);
  });
  ctx.panels.lightLayersPanel = createLightLayersPanel();
  ctx.panels.lightLayersPanel.setVisible(true);
  // BULLET TIME (bullet-time-panel.ts): the mode's time scales as sliders, beside LIGHT LAYERS. Visible+collapsed
  // like its siblings; __sdfGame.bulletTimePanel(false) dismisses it.
  ctx.panels.bulletTimePanel = createBulletTimePanel();
  ctx.panels.bulletTimePanel.setVisible(true);
  // The lab's droplet renderer, game-tuned: depth-WRITING cutout droplets
  // (the SDF composite's depth test then occludes droplets both ways — see
  // BloodViewOpts.dropletDepthWrite) at sim size (the lab's 0.45 is close-
  // camera compensation; BLOOD_TRAIL.size is already game-camera tuned).
  // Splats keep the lab's soft depthWrite:false — the floor's depth already
  // arbitrates them, and their 0.005 m lift beats z-fighting.
  // dropletViewScale 0.5: the owner's first-look verdict (2026-08-31) was
  // "really big" at FPV range — the lab's own 0.45 compensation exists for
  // exactly this. 0.5 keeps them a hair beefier than the lab since the game
  // wants the blood to READ; the deeper look change (gooey spray + mist
  // instead of sprite blobs) is a tracked exploration, not a scale knob.
  // X1.bleed-look pass 1 (owner: "big oval blood cells"): aggressive filament
  // stretch with volume-conserving thinning (fast spray reads as streaks, slow
  // drips stay beads) + a mist haze mesh (alphaHash so it survives the
  // composite's depth test while reading soft).
  ctx.vfx.bloodView = createBloodView({
    dropletDepthWrite: true,
    dropletViewScale: 0.5,
    stretch: { k: 0.5, max: 3.5, thin: true },
    mist: true,
    // Round 2 (owner): "ribbons and blood trails to create cohesive lines of
    // fluid" — beads sweep tapered strips through their path history.
    ribbons: true,
  });
  for (const o of ctx.vfx.bloodView.objects) {
    o.visible = true; // ships ON (it is the feature); setBleed(false) hides
    scene.add(o);
  }

  applyInitialGooVisibility(ctx);
  // The bleed stream is `rngStreams.bleed` (rng.ts): ONE seeded stream for
  // EVERY bleed decision (spawns, trails, splat stamps) — advanced only while
  // bleed is enabled, so setBleed(false) freezes the subsystem exactly (OFF
  // mid-stream = ON-stream-paused).
  ctx.vfx.bleedEnabled = true;

  // GUT ROPES — at most one per body (entrails-spawn.shouldSpill): the first
  // qualifying cavity wound spawns, a second TEARS the rope free instead of
  // growing another, which bounds both the verlet sim and the goo particle
  // count. The chain owns node positions (entrails.ts); the sim only holds
  // this rope's 'gut' droplets — stepBlood skips that kind — so the goo pass
  // draws the rope as fused metaballs riding the wound's emit point.
  ctx.vfx.gutRopes = new Map<number, { chain: GutChain; wound: Wound; droplets: Droplet[] }>();
  /** Bleed's own sim clock — an accumulator, never wall time, so hand-
   *  stepped captures are deterministic. */
  ctx.vfx.bleedClock = 0;
  ctx.vfx.lastSplashShot = new WeakMap<ZombieActor, number>();

  // Wire every actor's severs into the chunk spawner (template = that
  // actor's own look — the chunk shades like the flesh it came from), and
  // each sever's stump wound into the bleed ledger (the gushing emitter —
  // the wound is the actor's own reference, so the anchor rides the body).
  ctx.boot.onSeverDispatch = (a, piece, stumpWound) => {
    ctx.telemetry.telemetry.event('sever', { actor: a.id, limb: piece.limb });
    spawnChunkPiece(ctx, piece, { uniforms: a.view.uniforms, volumeTexture: a.view.volumeTexture }, piece.vel, actorSpawnCentre(ctx, a));
    if (stumpWound) registerBleed(ctx, a, stumpWound, 'stump');
  };
  ctx.boot.onGoreDispatch = (a, pieces) => {
    const from = actorSpawnCentre(ctx, a);
    for (const p of pieces) {
      spawnChunkPiece(ctx, { ...p, spinAngVel: p.angVel },
        { uniforms: a.view.uniforms, volumeTexture: a.view.volumeTexture }, p.vel, from);
    }
  };
  /** A kinematic SDF piece riding an actor (head-damage's dangling eye): no
   *  physics, never baked or evicted, one draw. `prims` are world-space at
   *  `pos`; each frame the caller moves it and bends it. Its view is a pooled
   *  one (a spare, else a new one on the shared material) kept OUT of
   *  `liveChunks`/`chunks` and listed in `bake.attachedViews`, so
   *  spawnChunkPiece's eviction never sees it; dispose() hands it back to
   *  `spareViews` hidden, exactly as a shot-apart live piece is released. */
  /** A mesh gib (the head damage's modelled brain): game-mesh-gibs.ts. */
  ctx.boot.spawnMeshGib = (object, pos, vel, angVel, radius, opts) => spawnMeshGib(ctx, object, pos, vel, angVel, radius, opts);
  // Torn meat chunks off gun craters (game-meat-gib.ts; MotionProfile.gore.chunks), lit like the brain: the level's
  // light list for the room they are thrown in.
  ctx.boot.meatGib = createMeatGib(ctx, {
    lightsAt: p => ctx.world.levelLightLists.get(roomIdAt(p[0], p[2])) ?? null,
    // The saw's buckets are warmed once slot 9 has been selected, not before (game-chainsaw.ts everEquipped).
    sawEquipped: () => ctx.weapon.chainsaw?.everEquipped() ?? false,
  });
  // The popping kit eye (game-kit-eye.ts): the teratoma's eyeball hangs out on a stalk, then snaps off.
  ctx.boot.kitEye = createKitEye(ctx, { lightsAt: p => ctx.world.levelLightLists.get(roomIdAt(p[0], p[2])) ?? null });
  // Every cast kit mesh drawn once, one a step, before the player first sees it (game-kit-prewarm.ts).
  ctx.boot.kitPrewarm = createKitPrewarm(ctx);
  // Every level mesh (sector batches, barrels, pickups) drawn once, nearest first, one build a step (game-level-prewarm.ts).
  ctx.boot.levelPrewarm = createLevelPrewarm(ctx);
  ctx.boot.attachPiece = (a, prims, pos, opts) => {
    // Zero velocity, and a fixed rng: makeChunk's tumble draws must not
    // consume rngStreams.misc (every other piece's sequence stays put).
    // 'torso', not 'head': a head chunk wears the face projection.
    const state = makeChunk('torso', pos, [0, 0, 0], chunkExtent(prims, pos),
      primsLongAxis(ctx, prims, pos), () => 0.5, 'gob');
    const template = { uniforms: a.view.uniforms, volumeTexture: a.view.volumeTexture };
    let view: ChunkGpuView | undefined = ctx.bake.spareViews.pop();
    if (view) {
      view.reset(state, prims, undefined, [], template.uniforms);
      dressPieceView(ctx, view, 'gob', false);
    } else {
      try {
        view = createPieceView(ctx, state, prims, undefined, [], template, 'gob', false);
      } catch (err) {
        if (!ctx.bake.attachWarned) {
          ctx.bake.attachWarned = true;
          console.warn('[attachPiece] shared chunk material is full; the piece is not drawn', err);
        }
        return { update() {}, dispose() {} };
      }
    }
    const v = view;
    // opts.clean: no torn-meat gore mask. reset() sets lodCfg.w = 1 on every
    // flesh chunk (and a setPackBones flip re-runs reset), so it is cleared
    // here and again before every update() — update() syncs it into the
    // view's record. A later reset (the view recycled as a gib) sets it back.
    const clean = () => { if (opts?.clean) v.uniforms.lodCfg.value.w = 0; };
    clean();
    ctx.bake.attachedViews.push(v);
    let live = true;
    return {
      update(at, localEnds) {
        if (!live) return;
        clean();
        v.morph(localEnds);
        v.update({ ...state, pos: at, quat: [0, 0, 0, 1], squash: 0 });
      },
      dispose() {
        if (!live) return;
        live = false;
        const i = ctx.bake.attachedViews.indexOf(v);
        if (i >= 0) ctx.bake.attachedViews.splice(i, 1);
        v.object.visible = false;
        ctx.bake.spareViews.push(v);
      },
    };
  };

  // -----------------------------------------------------------------------
  mark('hud-start');
  // HUD: frame time, bodies on screen, probeWeight, where you are.
  // -----------------------------------------------------------------------
  // THE RETICLE. A target graphic rather than a bare dot, per the owner: outer
  // ring, four ticks and a centre pip, drawn as one inline SVG so it stays crisp
  // at any size and costs no asset. It is the aim point in free-aim mode.
  {
    ctx.player.reticleEl = document.createElement('div');
    ctx.player.reticleEl.setAttribute('style',
      'position:fixed; left:50%; top:50%; width:34px; height:34px; z-index:35;'
      + ' margin:-17px 0 0 -17px; pointer-events:none;'
      + ' filter:drop-shadow(0 0 2px rgba(0,0,0,0.9));');
    ctx.player.reticleEl.innerHTML =
      '<svg viewBox="0 0 34 34" width="34" height="34" aria-hidden="true">'
      + '<circle cx="17" cy="17" r="10.5" fill="none" stroke="#ffd98a"'
      + ' stroke-width="1.4" opacity="0.85"/>'
      + '<circle cx="17" cy="17" r="1.6" fill="#ffd98a" opacity="0.95"/>'
      + '<g stroke="#ffd98a" stroke-width="1.4" opacity="0.9">'
      + '<line x1="17" y1="1.5" x2="17" y2="6.5"/>'
      + '<line x1="17" y1="27.5" x2="17" y2="32.5"/>'
      + '<line x1="1.5" y1="17" x2="6.5" y2="17"/>'
      + '<line x1="27.5" y1="17" x2="32.5" y2="17"/>'
      + '</g></svg>';
    document.body.appendChild(ctx.player.reticleEl);
    // THE STEERING CURSOR: while strafing, the crosshair (where the gun aims)
    // pulls to centre and the reticle is only a steering stick for the
    // camera. A small, dim ring marks where that stick is; the tick fades it
    // in with the separation and hides it standing still.
    ctx.player.steerEl = document.createElement('div');
    ctx.player.steerEl.setAttribute('style',
      'position:fixed; left:50%; top:50%; width:18px; height:18px; z-index:34;'
      + ' margin:-9px 0 0 -9px; pointer-events:none; display:none;');
    ctx.player.steerEl.innerHTML =
      '<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">'
      + '<circle cx="9" cy="9" r="6" fill="none" stroke="#ffd98a" stroke-width="1.2"/>'
      + '</svg>';
    document.body.appendChild(ctx.player.steerEl);
  }
  // THE HIT FLASH: a full-screen red multiply the tick drives from
  // ctx.player.hitFeedback.flash when an enemy blade lands.
  {
    ctx.player.hitFlashEl = document.createElement('div');
    ctx.player.hitFlashEl.setAttribute('style',
      'position:fixed; inset:0; z-index:34; pointer-events:none;'
      + ' background:#8a0000; mix-blend-mode:multiply; opacity:0;');
    document.body.appendChild(ctx.player.hitFlashEl);
  }

  ctx.boot.hudEl = document.getElementById('hud');
  ctx.boot.hud = { lockHint: true };
  ctx.boot.frameEma = 0;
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

  // Read scalar counters only; no field queries/readbacks during live play.
  ctx.telemetry.firstFrame = true;
  ctx.telemetry.visibilityGap = false;
  ctx.telemetry.gpuAttributor = createGpuFrameAttributor();
  document.addEventListener('visibilitychange', () => { ctx.telemetry.visibilityGap = true; });
  // GPU COLLECTOR. One collect() in flight at a time; a frame that ends while
  // one is pending simply rides the next resolve (the pool holds 2048 queries,
  // ~30 frames). The async resolve + 16 KB map never blocks tick or draw, and
  // its continuation runs outside both, so it is not in tickCpuMs/drawCpuMs.
  // State lives on ctx.telemetry (gpuCollecting / gpuAttributor) — main() may
  // carry only ctx as a state binding (game-context-coverage).
  const collectGpuFrames = () => {
    if (ctx.telemetry.gpuCollecting || !ctx.boot.passTiming.installed) return;
    ctx.telemetry.gpuCollecting = true;
    ctx.boot.passTiming.collect()
      .then((samples) => { for (const [frame, gpu] of ctx.telemetry.gpuAttributor.add(samples)) ctx.telemetry.telemetry.attachGpu(frame, gpu); })
      .catch(() => {})
      .finally(() => { ctx.telemetry.gpuCollecting = false; });
  };
  const telemetryFrame = (frame: FrameTiming) => {
    ctx.telemetry.telemetry.frame(frame, {
      hidden: document.hidden, visibilityGap: ctx.telemetry.visibilityGap, firstFrame: ctx.telemetry.firstFrame,
      pointerLocked: document.pointerLockElement === ctx.boot.canvas,
      actors: ctx.world.actors.length, bodiesOnScreen: bodiesOnScreen(ctx),
      liveChunks: ctx.bake.liveChunks.length, bakedChunks: ctx.bake.chunks.length,
      projectiles: ctx.weapon.pellets.length, droplets: ctx.vfx.bloodSim.droplets.length, splats: ctx.vfx.bloodSim.splats.length,
      player: [...ctx.player.player.pos], yaw: ctx.player.player.yaw, pitch: ctx.player.player.pitch,
      frameCap: ctx.boot.handle.frameCap, refreshMs: ctx.boot.handle.refreshMs,
      renderWidth: ctx.render.sdfLayer.marchTarget.width, renderHeight: ctx.render.sdfLayer.marchTarget.height,
      frozen: ctx.demo.wanderFrozen, chunkBake: ctx.bake.enabled, bleed: ctx.vfx.bleedEnabled,
      totalWounds: ctx.world.actors.reduce((n, a) => n + a.wounds().length, 0),
      pendingBake: ctx.bake.jobs.pendingId, bakeError: ctx.bake.jobs.error,
      tiles: ctx.boot.gameTiles.diagnostics(), sdfScale: ctx.render.sdfScale, adaptive: ctx.render.adaptiveEnabled,
      woundStep: ctx.world.actors[0]?.view.uniforms.perfCfg.value.z, analyticNormals: ctx.telemetry.normalGradientMode,
      // Fill-bound march: cost tracks covered pixels, so a capture without an
      // area term cannot separate "wounds are expensive" from "close bodies
      // are expensive". CPU estimate — see the `coverage` declaration.
      coverageFrac: +ctx.world.coverage.screenFrac.toFixed(4),
      nearestBodyM: +ctx.world.coverage.nearestM.toFixed(2),
      biggestBodyFrac: +ctx.world.coverage.biggestFrac.toFixed(4),
      actorCull: ctx.render.actorCullEnabled, visibleBodies: ctx.world.cullCounts.visible,
      // Visual-actor cull (task 2): how many actors get per-actor visual
      // upkeep this frame — the seam the hull/viewtime/skeleton savings scale with.
      visualActors: ctx.render.visualActors.size,
      halfRate: ctx.render.sdfLayer.halfRate, halfRateMode: ctx.render.sdfLayer.halfRateMode,
      depthPrepass: ctx.render.sdfLayer.depthPreEnabled,
      fieldMode: ctx.render.sdfLayer.fieldMode, fieldStyle: ctx.render.sdfLayer.fieldStyle, fieldComb: ctx.render.sdfLayer.fieldComb,
    }, ctx.telemetry.gpuFrame);
    collectGpuFrames();
    ctx.telemetry.firstFrame = false; ctx.telemetry.visibilityGap = false;
    ctx.telemetry.controls?.afterFrame();
  };
  ctx.telemetry.controls = import.meta.env.DEV ? createTelemetryControls(ctx.telemetry.telemetry, async () => ({
    build: await fetch('/__lab/telemetry-build', { cache: 'no-store', signal: AbortSignal.timeout(5000) }).then(r => { if (!r.ok) throw new Error('Build identity unavailable'); return r.json(); }),
    buildAtServerStart: import.meta.env.VITE_TELEMETRY_BUILD ?? { commit: 'unknown', dirty: true },
    captureVersion: 4, targetFrameMs: 1000 / 30, lateToleranceMs: 2, tiles: ctx.boot.gameTiles.diagnostics(),
    page: location.pathname, query: location.search, userAgent: navigator.userAgent, backend: ctx.boot.handle.backend,
    visibility: document.visibilityState, frameCap: ctx.boot.handle.frameCap,
    fisheye: fisheyeReport(ctx), renderWidth: ctx.render.sdfLayer.marchTarget.width, renderHeight: ctx.render.sdfLayer.marchTarget.height,
    woundStep: ctx.world.actors[0]?.view.uniforms.perfCfg.value.z,
    hullExitBound: ctx.world.actors[0]?.view.uniforms.perfCfg.value.x,
    halfRate: ctx.render.sdfLayer.halfRate, halfRateMode: ctx.render.sdfLayer.halfRateMode,
    depthPrepass: ctx.render.sdfLayer.depthPreEnabled, actorCull: ctx.render.actorCullEnabled,
    fieldMode: ctx.render.sdfLayer.fieldMode, fieldStyle: ctx.render.sdfLayer.fieldStyle, fieldComb: ctx.render.sdfLayer.fieldComb,
    coverageMeaning: 'coverageFrac/biggestBodyFrac are a CPU bounding-sphere '
      + 'estimate of screen area covered by VISIBLE bodies, not a GPU pixel '
      + 'count; overlapping bodies double-count and occlusion is ignored, so '
      + 'it OVERESTIMATES when bodies stack. Read as a trend, not an absolute.',
    gpuTiming: 'frames[].gpu = { busyMs, idleMs, exact, passes } from GPU timestamp queries, attributed exclusively by completion order (gpu-frame-summary.ts). busyMs is GPU work charged to the frame; idleMs is the GPU waiting for work. GPU-bound = idleMs ~ 0 with busyMs ~ intervalMs; CPU/cap-bound = large idleMs. Attached a few frames late, so the last frames of a recording have none. exact:false = wall durations (overlapping), busy over-reads.',
    intervalMeaning: 'natural drawn-frame start intervals, including frame cap/vsync and scheduling; not pure GPU time',
    cpuMeaning: 'tickCpuMs and drawCpuMs are synchronous CPU time, including submission, not GPU execution',
    phaseMeaning: 'inclusive spans accumulated since previous draw; nested hit/flush/bake spans must not be added to parents',
    selfPhaseMeaning: 'selfPhases are EXCLUSIVE ms (a span minus the spans inside it) and may be summed/ranked; tick:*/draw:* are region laps partitioning the frame, cpu:<pass> is CPU submission time per GPU pass label; unattributedCpuMs is tick+draw CPU no span covered',
    autoEvents: 'long-frame (tick+draw CPU >= 20 ms, names the top self spans), shader-build (three r186 onNodeBuilderCreated; mode sync stalls a frame), flare-shot',
    spikeAttribution: 'a frame interval describes the gap BEFORE that row; inspect previous-row CPU spans and events in that gap',
    limits: { maxFrames: 18000, maxEvents: 4000, durationMs: 180000, maxSnapshots: 16, maxBytes: 12 * 1024 * 1024 },
    snapshots: 'At recording start and F9 only; snapshot-cost events identify instrumentation work.',
  }), undefined, active => {
    ctx.telemetry.firstFrame = true; ctx.telemetry.visibilityGap = false;
    ctx.boot.handle.setFrameObserver(active ? telemetryFrame : null);
    // PER-PASS CPU SUBMISSION. Every GPU pass is already announced through
    // setPassLabel; while recording, each label change is a 'pass' lap, so the
    // capture says how long the CPU spent submitting sdf:polys, sdf:march,
    // the post chain... — nested under whichever span was open.
    // The recorder owns the timestamp drain while it runs (see setTimestampDrain).
    ctx.boot.handle.setTimestampDrain(!active);
    if (active) ctx.telemetry.gpuAttributor = createGpuFrameAttributor();
    if (!active) ctx.telemetry.gpuFrame = undefined;
    setPassLabelObserver(active ? (label) => ctx.telemetry.telemetry.lap('pass', `cpu:${label}`) : null);
    // SHADER BUILDS AS EVENTS (three r186 `debug.onNodeBuilderCreated`). A
    // mid-game node build is never free and rarely expected: the weapon-switch
    // stall (2026-09-20) was 16-19 of these per switch and the recording could
    // not see one. Wrapping build() times it; the event names what rebuilt.
    const debug = ctx.boot.handle.renderer.debug as unknown as {
      onNodeBuilderCreated: ((builder: { build(): unknown; buildAsync(): Promise<unknown> }, target: unknown) => void) | null;
    };
    debug.onNodeBuilderCreated = !active ? null : (builder, target) => {
      const t = target as { material?: { name?: string; type?: string }; object?: { name?: string; type?: string }; name?: string } | null;
      const note = (mode: 'sync' | 'async', t0: number) => ctx.telemetry.telemetry.event('shader-build', {
        mode, ms: Math.round((performance.now() - t0) * 10) / 10,
        material: t?.material?.name || t?.material?.type || (t?.name ?? 'compute'),
        object: t?.object?.name || t?.object?.type || null,
      });
      const build = builder.build.bind(builder);
      const buildAsync = builder.buildAsync.bind(builder);
      // 'sync' is the one that stalls a frame; 'async' (compileAsync) yields.
      builder.build = () => { const t0 = performance.now(); try { return build(); } finally { note('sync', t0); } };
      builder.buildAsync = () => { const t0 = performance.now(); return buildAsync().finally(() => note('async', t0)); };
    };
    if (active) captureTelemetryScene(ctx, 'recording-start');
  }, () => captureTelemetryScene(ctx, 'visual-issue')) : null;
  import.meta.hot?.dispose(() => ctx.telemetry.controls?.dispose());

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

  // --- DEMO HASH READBACK (deterministic demo recordings stage 2, 2026-09-10).
  // The two GPU layers the frame hash digests, read back WITH the caller's
  // padding intact: demo-hash.ts owns de-padding, because doing it in two
  // places is how a stride gets miscounted twice. See webgpu/demo-hash.ts for
  // why these two layers and not the composited frame.
  const readMarchTargetForHash = async (): Promise<{
    width: number; height: number; floatsPerTexel: number; data: ArrayLike<number>;
  }> => {
    const t = ctx.render.sdfLayer.marchTarget;
    const w = t.width, h = t.height;
    // 4 floats per texel is the march target's contract (rgba32f). Asserted
    // rather than assumed: a format change would otherwise be hashed as
    // garbage that still looks like a number.
    const floatsPerTexel = 4;
    if (!w || !h) throw new Error(`frameHash: marchTarget is ${w}x${h}`);
    const data = await ctx.boot.handle.renderer.readRenderTargetPixelsAsync(t, 0, 0, w, h);
    return { width: w, height: h, floatsPerTexel, data: data as ArrayLike<number> };
  };
  /** The gather's dynamic probe layer, or null when the gather is not bound
   *  (a legitimate boot: `?probedyn=0` and the lab pages have none). */
  const readProbeDynForHash = async (): Promise<Float32Array | null> =>
    ctx.probes.gather ? await ctx.probes.gather.readback() : null;
  /** THE GATHER'S PACKED INPUTS — the bone capsules it gathers against, and the
   *  live count. Hashing these separates "two boots posed the bodies
   *  differently" from "the gather diverged on identical inputs", which is the
   *  open question from the 2026-09-10 frame-hash runs. See DemoHashDeps. */
  const readInstancesForHash = async (): Promise<{ data: ArrayLike<number>; count: number; floatsPerInstance: number } | null> =>
    // `probeLastCapsules` is the module-scope mirror of the draw callback's own
    // `probeCapsuleCount` (the count is written there and published here), which
    // is the only one this scope can see.
    ({ data: ctx.probes.capsuleArrays.ab, count: ctx.probes.lastCapsules, floatsPerInstance: INSTANCE_FLOATS });

  /** THE ONE frame-hash dependency set. Kept as a single object on purpose:
   *  this was four inline object literals, and they SILENTLY DRIFTED — two grew
   *  `readInstances` and two did not, so the instances layer vanished from a
   *  run with no error. A hash whose layer set depends on which call site asked
   *  is not a hash. */
  ctx.boot.frameHashDeps = {
    readMarchTarget: readMarchTargetForHash,
    readProbeDyn: readProbeDynForHash,
    readInstances: readInstancesForHash,
  };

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
  mountGameMenu(ctx.boot.canvas, ctx.world.level.id, installReprojection(ctx));
  (window as unknown as { __sdfGame: unknown }).__sdfGame = mergeSeams(
    // mergeSeams, NOT an object spread of the factories: a spread reads every getter
    // once and copies the value, which froze 95 seam getters at their boot
    // values after the decomposition. See seam-merge.ts. Factories first,
    // then the inline members — later parts win, as later spreads did.
    createGibsBakeSeams(ctx),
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
    {
    /** Replay a `.dem` (`file` object, or a path/URL to fetch) headlessly and
     *  return `{ frames, census, ... }`. `hash: true` also digests the frame
     *  every `every` steps — the surface scripts/sdf-demo-hash.mjs drives for
     *  DEMO_HASH_DEM. The caller owns booting a page with the matching seed. */
    /** WATCHABLE REPLAY (debug). `name` = a file in docs/dev-notes/demos
     *  (with or without .dem.json), a full path, or omitted = the newest
     *  recording (F7 records). Real-time by default; `stopAt: n` freezes on
     *  frame n (e.g. the frame after a headshot). `__sdfGame.setLoopRunning(true)`
     *  resumes live play afterwards. */
    replayDemo: async (name?: string, opts: DemoReplayOpts = {}) => {
      let path = name;
      if (!path) {
        const list = await fetch('/__lab/list-demos', { cache: 'no-store' }).then(r => r.json()) as string[];
        if (!list.length) throw new Error('replayDemo: no recordings in docs/dev-notes/demos (press F7 to record)');
        path = list[0]!;
      }
      if (!path.includes('/')) path = `/docs/dev-notes/demos/${path.endsWith('.json') ? path : `${path}.dem.json`}`;
      const file = await fetch(path, { cache: 'no-store' }).then(r => {
        if (!r.ok) throw new Error(`replayDemo: fetch ${path} -> ${r.status}`);
        return r.json() as Promise<DemoFile>;
      });
      console.info(`[sdf-game] replayDemo ${path}: ${file.frames.length} frames`);
      return runDemoReplay(ctx, file, { speed: 1, resume: true, ...opts });
    },
    /** Recordings on disk, newest first. */
    demoList: () => fetch('/__lab/list-demos', { cache: 'no-store' }).then(r => r.json() as Promise<string[]>),
    /** FRAME-BY-FRAME REPLAY, for capture scripts. Open a recording (a
     *  DemoFile or a URL path to one) on a fresh `?demo=replay` page, then
     *  `demoReplayStep(n)` plays n frames and resolves once the last one is
     *  drawn and the GPU is idle, so the canvas IS that frame — screenshot it
     *  — and `demoReplayClose()` restores the page and returns the summary.
     *  See docs/tasks/engineering.md "Recording and replaying a run". */
    demoReplayOpen: async (fileOrPath: DemoFile | string) => {
      if (ctx.demo.replaySession && !ctx.demo.replaySession.done) throw new Error('demoReplayOpen: a replay is already open (demoReplayClose() first)');
      const file = typeof fileOrPath === 'string'
        ? await fetch(fileOrPath, { cache: 'no-store' }).then((r) => {
          if (!r.ok) throw new Error(`demoReplayOpen: fetch ${fileOrPath} -> ${r.status}`);
          return r.json() as Promise<DemoFile>;
        })
        : fileOrPath;
      ctx.demo.replaySession = await openDemoReplay(ctx, file);
      return { total: ctx.demo.replaySession.total, fromBoot: file.meta?.fromBoot === true, traced: Array.isArray(file.meta?.stateTrace) };
    },
    demoReplayStep: async (n = 1) => {
      if (!ctx.demo.replaySession) throw new Error('demoReplayStep: no replay open (demoReplayOpen first)');
      let last: { frame: number; stateHash: string; matches: boolean | null } | null = null;
      let mismatches = 0;
      for (let i = 0; i < Math.max(1, Math.floor(n)); i++) {
        const r = await ctx.demo.replaySession.stepOne();
        if (!r) break;
        last = r;
        if (r.matches === false) mismatches++;
      }
      await ctx.boot.handle.resolveGpu();
      return { ...(last ?? { frame: ctx.demo.replaySession.frame - 1, stateHash: null, matches: null }), mismatches, done: ctx.demo.replaySession.done, total: ctx.demo.replaySession.total };
    },
    demoReplayClose: (opts: { resume?: boolean } = {}) => {
      if (!ctx.demo.replaySession) return null;
      const r = ctx.demo.replaySession.close(opts);
      ctx.demo.replaySession = null;
      return r;
    },
    demoReplay: (fileOrPath: DemoFile | string, opts: DemoReplayOpts = {}) => {
      if (typeof fileOrPath === 'string') {
        return fetch(fileOrPath, { cache: 'no-store' })
          .then((r) => {
            if (!r.ok) throw new Error(`demoReplay: fetch ${fileOrPath} -> ${r.status}`);
            return r.json() as Promise<DemoFile>;
          })
          .then((file) => runDemoReplay(ctx, file, opts));
      }
      return runDemoReplay(ctx, fileOrPath, opts);
    },
    /** The executor's stand-in for a hand-played run: drive the scripted
     *  firefight through the input seam and return the recording. See
     *  demoSynthesize's note — it records a fight that actually happened. */
    demoSynthesize: withCtx(ctx, demoSynthesize),
    setTiles: setGameTiles,
    /** CROWD STAGE A: switch between the per-body path and one draw per
     *  character type (?crowd=1 at boot). BOTH directions rebuild the cast:
     *  view.rebind leaves a view's own material pointing at the crowd type's
     *  record buffer, so a plain detach cannot restore the per-body path, and
     *  a fresh spawn is the only honest way back (Task 5 note). `?crowd=0` is
     *  the cheaper canonical opt-out — it never attaches at all. */
    setCrowd(on: boolean) {
      if (on === ctx.crowd.on) return;
      ctx.crowd.on = on;
      rebuildCast(ctx);
    },
    /** Smallest centre-to-centre distance between any two zombies (m).
     *  Two 0.35 m bodies touch at 0.70; below that they are interpenetrating. */
    crowdMinDist: () => minPairDistance(ctx.world.actors.map(a => {
      const p = a.pose().pos;
      return { x: p[0], z: p[2], r: ZOMBIE_RADIUS, mobile: true };
    })),
    clearDepthProbes: () => clearDepthProbes(),

    /** Wound pass r2's tuning surface (wound-panel.ts). The key names are
     *  the panel's WOUND_KEYS — the table the COPY button emits from — so a
     *  pasted COPY always round-trips. Partial: only the keys present are
     *  applied (the panel's per-slider set() sends exactly one). The ramp
     *  trio, the viscera pair and organAmp are live uniform writes; gutSize,
     *  spillChance and the spring pair govern ropes/rolls from now on;
     *  boneRatio rebuilds the cast and drops on-body wounds (documented in
     *  rebuildCast and the slider's tooltip).
     *  Returns the applied record PLUS the live surfCfg3 uniform from body
     *  1, so a caller can confirm the record actually reached the field —
     *  the verify-the-panel-drives-the-shader check, one call, no guessing. */
    setWoundTuning(o: Partial<WoundTuningValues>) {
      applyWoundTuning(ctx, o);
      return woundTuningNow(ctx);
    },
    /** P3 capture: replace every actor with the default cast (fresh, unwounded bodies). */
    resetCast: () => { rebuildCast(ctx); return ctx.world.actors.length; },
    /** The TEST ARENA's respawn (game-arena.ts), for automation: `step` characters on (0 = the same one); returns the enemy's name. */
    arena: (step = 0) => { arenaRespawn(ctx, step); return ctx.boot.spawnOverride ?? 'zombie'; },
    /** A FLESH LOOK (flesh-look.ts): a named set of material values over every body's own, live. `null` = off.
     *  Returns the look in force, its values, and the zombie's own material, for a fit against it. */
    setFleshLook: (name: string | null) => {
      const look = setFleshLook(ctx, name);
      return { look, values: fleshLookNamed(look), base: { ...ctx.vfx.flesh } };
    },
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
    // ——— DYNAMITE (slot 3) ————————————————————————————————————————————————
    /** The REAL detonation — the same call a thrown bundle makes, gibs and all.
     *  `explode` above stays the wound-only capture twin: this one displaces
     *  bodies and destroys them, so a still frame of it is not reproducible. */
    detonate: (x: number, y: number, z: number) => {
      const before = { actors: ctx.world.actors.length, chunks: ctx.bake.liveChunks.length };
      detonateAt(ctx, [x, y, z]);
      return {
        // `dynLastRadiusM`, NOT `explosionRadiusM()`: see that field's block —
        // the constant made every radius knob invisible to every rig.
        radiusM: ctx.dynamite.lastRadiusM,
        actorsBefore: before.actors,
        actorsAfter: ctx.world.actors.length,
        chunksBefore: before.chunks,
        chunksAfter: ctx.bake.liveChunks.length,
        gibbed: ctx.dynamite.gibbed,
        gibPieces: ctx.dynamite.gibPieces,
        lastBlastMs: ctx.dynamite.lastBlastMs,
      };
    },
    /** AUTOMATION: the in-hand overcook, without waiting out the fuse. */
    overcook: () => { overcookInHand(ctx); return { ok: true }; },
    resetGibAssets: () => {
      const dropped = clearSpritePieces(ctx.vfx.spritePieces);
      ctx.gibs.assetRuntime.dispose();
      resetGibAssetCache();
      ctx.gibs.assetRuntime = createGibAssetRuntime(ctx);
      return dropped;
    },
    spawnDebugCharacter: (name: string, start?: Vec3) => {
      const rooms = ctx.world.level.rooms;
      const room = rooms.find(r => r.id === playerRoomId(ctx)) ?? rooms[0]!;
      const starts = roomSpawnPoints(ctx, room);
      // The game's own debug seam keeps the modulo default; crowdGridPoints()
      // callers pass an explicit point (perf 7f). An authored room with no
      // spawns falls back to its centre.
      const chosen = start ?? starts[ctx.world.actors.filter(a => a.room === room.id).length % starts.length]
        ?? [(room.minX + room.maxX) / 2, 0, (room.minZ + room.maxZ) / 2] as Vec3;
      const errs: string[] = [];
      const actor = spawnEnemy(ctx, name, room, chosen, errs);
      ctx.world.actors.push(actor);
      // A LATE BODY NEEDS A HULL (late-spawn fix, 2026-09-21). The shell is on
      // by default and the march DISCARDS every pixel no outer-hull instance
      // covers (shellOut <= 0, hull-bounds.wgsl.ts). While the cast is frozen
      // (?frozen=1, freeze(true) — every capture rig and harness) the hulls
      // build ONCE per frozen stretch; a body added after that build had no
      // instance, so it rasterised and marched nothing, forever. Invalidate
      // the one-shot build so the next tick rebuilds it with this body in it.
      // Unfrozen play rebuilds every tick and never needed this.
      ctx.render.frozenHullBuilt = false;
      if (errs.length > 0) console.error(`[sdf-game] spawnDebugCharacter(${name}):`, errs.join(' | ')) ;
      return { id: actor.id, room: room.id, errors: errs };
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
