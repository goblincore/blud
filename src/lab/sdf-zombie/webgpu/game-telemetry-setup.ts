// src/lab/sdf-zombie/webgpu/game-telemetry-setup.ts
//
// Connect frame timings, GPU counters and development telemetry controls.

import { setPassLabelObserver } from './gpu-pass-timing';
import { createGpuFrameAttributor } from './gpu-frame-summary';
import type { FrameTiming } from './game-telemetry';
import { createTelemetryControls } from './game-telemetry-controls';
import { fisheyeReport } from './game-render-controls';
import { bodiesOnScreen } from './game-hit-trace';
import { captureTelemetryScene } from './game-telemetry-scene';
import type { GameContext } from './game-context';

export async function setupTelemetry(ctx: GameContext): Promise<void> {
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
}
