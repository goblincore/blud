// src/lab/sdf-zombie/webgpu/game-seams-boot.ts
//
// The window.__sdfGame boot and frame diagnostics: backend, tiles, frame hash, pass timings, draw counts, frame cap and shadow toggles.
//
// Members lifted verbatim out of game-main.ts's `window.__sdfGame` literal.
// Every one needed nothing but the GameContext, so this factory takes no deps.
//
// Plan: docs/superpowers/plans/2026-09-17-game-main-decomposition.md

import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';
import { type DeferredDebugView } from './deferred-layer';
import { hashFrame } from './demo-hash';
import { setPassLabelObserver } from './gpu-pass-timing';
import { sectorOcclusion } from './actor-sight';
import { levelBatchOn } from './level-batch';
import { levelBatchLive, setLevelBatchLive } from './game-level-batch';
import { applyBulletTimeTuning } from '../bullet-time';
import {
  adrenalineBorderAt, adrenalineDrive, adrenalineEdgeAt, adrenalinePhase, adrenalineScalesAt, applyAdrenalineTuning,
  lowHealthDanger,
} from '../adrenaline';
import type { SectorGround } from './sector-ground';
import { type GameDeferredRendererDiagnostics, type GameSurfaceHash } from './game-deferred-renderer';

// Type aliases copied from game-main.ts, where they are module-scope and
// not exported.
type GraphicsLevel = 'default' | 'high';

export function createBootSeams(ctx: GameContext) {
  return {
    /** Prototype: per-ray sphere compaction of the tile list. Only has an
     *  effect while tiles are on (tiles-playtest). */
    setTileRayCull: (on: boolean) => ctx.boot.gameTiles.setRayCull(on),
    tiles: () => ctx.boot.gameTiles.diagnostics(),
    backend: ctx.boot.handle.backend,
    setLoopRunning: (on: boolean) => ctx.boot.handle.setLoopRunning(on),
    /** THE FRAME HASH (deterministic demo recordings stage 2, 2026-09-10).
     *  Hashes the CURRENT rendered state — it does NOT step or mutate
     *  anything, which is what makes a recorded frame reproducible: the
     *  caller owns freeze/step ordering, this only measures.
     *
     *  `frame` is the caller's recording frame index, echoed back so a
     *  recording is self-describing.
     *
     *  Reads the march target and the gather's dynamic layer. The dynamic
     *  layer is when the gather is bound, which is the shipped configuration,
     *  so a missing layer means the gather is off rather than that the hash
     *  is broken — but an unreadable MARCH TARGET throws, because a hash
     *  seam that silently hashes nothing reports "identical" forever and
     *  gets trusted.
     *
     *  Usage (see scripts/sdf-demo-hash.mjs for the whole recipe):
     *    __sdfGame.setDemoHold(true);          // pin the render-side clocks
     *    __sdfGame.setLightClockFrozen(true);  // pin the flicker clock
     *    __sdfGame.step(90); __sdfGame.step(2);
     *    await __sdfGame.frameHash(0);         // step first, hash second
     */
    frameHash: async (frame = 0) =>
      hashFrame(ctx.boot.frameHashDeps, frame),
    /** THE PRESENTED FRAME, as the browser composes it.
     *
     *  WHY THIS IS A SEPARATE PATH from `frameHash`. `frameHash` reads GPU
     *  targets (the march target, the gather's layers) — the right instrument for
     *  asking "did the RENDERER change", and the one that catches a zeroed probe
     *  layer or a mistranscribed kernel. But it is NOT the image the owner looks
     *  at: everything downstream of the march — the interlaced field's held rows,
     *  FXAA, the VHS pass with its own temporal blend and 60/24 Hz row-noise
     *  hashes — runs after it, and a shader bug in any of those would be invisible
     *  to it. This returns the CANVAS instead, so a caller can hash what is
     *  actually on screen.
     *
     *  The trade, stated plainly: `toDataURL` yields 8-BIT premultiplied sRGB, so
     *  a difference below one 8-bit step is invisible here — and the 2026-09-05
     *  flicker wobble lives at exactly that level. Use this to check what the
     *  owner SEES; use `frameHash` to check what the renderer COMPUTED. Neither
     *  subsumes the other.
     *
     *  Returns base64 PNG without the data-URL prefix. The caller decodes and
     *  hashes it (scripts/sdf-demo-hash.mjs, using the same tested byte digest),
     *  so no image codec is needed in the page. */
    presentedShot: (): string => {
      const canvas = ctx.boot.handle.renderer.domElement as HTMLCanvasElement;
      const url = canvas.toDataURL('image/png');
      const comma = url.indexOf(',');
      return comma >= 0 ? url.slice(comma + 1) : url;
    },
    frameMs: () => ctx.boot.frameEma,
    // -------------------------------------------------------------------
    // BENCH SEAMS (2026-08-31). Everything the ablation legs toggle, plus
    // the fence the harness times against. Ship defaults are unchanged —
    // these only move when a driver moves them.
    // -------------------------------------------------------------------
    /** The GPU completion fence. Trust the fence, never a timestamp value. */
    resolveGpu: () => ctx.boot.handle.resolveGpu(),
    /** Per-pass GPU timestamps since the last call, labelled by pass site
     *  (gpu-pass-timing.ts). Ad-hoc probe; the bench's 'passes' mode is the
     *  measured form. `installed` false = no timestamp tracking on this page. */
    passTimings: async () => ({ installed: ctx.boot.passTiming.installed, samples: await ctx.boot.passTiming.collect() }),
    passCounts: () => ctx.boot.passTiming.countsSinceLast(),
    /** Median ms of `n` still frames, each drawn then fenced (CPU + GPU, no vsync or
     *  frame cap in the number). The mesh key gate's cost probe. */
    timeDraws: async (n = 30) => {
      const ms: number[] = [];
      for (let i = 0; i < n; i++) {
        const t0 = performance.now();
        ctx.boot.handle.drawOnce();
        await ctx.boot.handle.resolveGpu();
        ms.push(performance.now() - t0);
      }
      return ms.sort((a, b) => a - b)[n >> 1]!;
    },
    /** SECTOR CULL A/B (sector perf, 2026-10-25): false drops the sector occluder from the render culls
     *  (bodies behind sector walls drawn again, kits shown by frustum only, the pre-fix behaviour); true
     *  restores it. Returns whether it is on. A room level has none: always false. */
    setSectorCull: (on: boolean) => {
      // Rebuilt from the CURRENT level each time (never a stash that could outlive a level change).
      const map = ctx.world.level.def?.sectors;
      if (on && map) {
        if (!ctx.world.sightOccluder) ctx.world.sightOccluder = sectorOcclusion(map, ctx.world.level.ground as SectorGround);
      } else if (ctx.world.sightOccluder) {
        ctx.world.sightOccluder = null;
        for (const a of ctx.world.actors) {
          a.setViewSync(true);
          if (a.character?.kit) a.character.kit.object.visible = true;
          if (a.character?.prop) a.character.prop.object.visible = true;
        }
      }
      return !!ctx.world.sightOccluder;
    },
    /** FRAME SPLIT (sector perf, 2026-10-25): `n` hand-stepped frames with the rAF loop STOPPED, each
     *  split into the tick's CPU ms, the draw's CPU ms (encode + submit) and the wait for the GPU fence
     *  after it; medians, plus the tick's telemetry phases (median per phase, inclusive). `drawOnly`
     *  repeats `timeDraws` with the loop stopped (no rAF frame can land inside the fence wait). The sim
     *  advances `dt` per frame. The loop is restarted afterwards. */
    frameSplit: async (n = 21, dt = 1 / 30) => {
      const med = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? NaN;
      const handle = ctx.boot.handle, tel = ctx.telemetry.telemetry;
      const wasActive = tel.active;
      handle.setLoopRunning(false);
      const tick: number[] = [], draw: number[] = [], fence: number[] = [], drawOnly: number[] = [];
      const phases: Record<string, number[]> = {};
      try {
        tel.active = true;
        for (let i = 0; i < n; i++) {
          tel.drainPhases();
          const t = handle.stepTimed(dt);
          tel.lap('region', null); tel.lap('pass', null);   // close the open laps before the fence wait
          const f0 = performance.now();
          await handle.resolveGpu();
          tick.push(t.tickMs); draw.push(t.drawMs); fence.push(performance.now() - f0);
          for (const [k, v] of Object.entries(tel.drainPhases())) (phases[k] ??= []).push(v);
        }
        tel.active = wasActive;
        for (let i = 0; i < n; i++) {
          const t0 = performance.now();
          handle.drawOnce();
          await handle.resolveGpu();
          drawOnly.push(performance.now() - t0);
        }
      } finally {
        tel.active = wasActive;
        handle.setLoopRunning(true);
      }
      const phaseMed: Record<string, number> = {};
      for (const [k, v] of Object.entries(phases)) {
        // Phases that ran on only some frames: median over all n (absent = 0).
        while (v.length < n) v.push(0);
        const m = med(v);
        if (m >= 0.05) phaseMed[k] = +m.toFixed(2);
      }
      return { tickMs: med(tick), drawMs: med(draw), fenceMs: med(fence), drawOnlyMs: med(drawOnly), phases: phaseMed };
    },
    // ---------------------------------------------------------------
    // FRAME PACING. setFrameCap(fps) presents on a fixed cadence; 0
    // uncaps and restores the raw rAF behaviour. Default 30, matching
    // adaptiveBudgetMs. `refreshMs` is MEASURED from raw tick gaps
    // (the loop still wakes every vsync under a cap, so the skipped
    // ticks measure the display for free) -- check it before trusting
    // any arithmetic that assumes 60 Hz.
    // ---------------------------------------------------------------
    /** DRAW CENSUS BY PASS (optimisation pass, 2026-09-26): draw calls per pass label over `n`
     *  drawn frames, per frame. Borrows the pass-label observer for its duration (the telemetry's
     *  CPU attribution is off while it runs). */
    drawsByLabel: async (n = 6) => {
      const info = ctx.boot.handle.renderer.info;
      info.autoReset = false;
      const by: Record<string, number> = {};
      let label = 'frame:start', last = info.render.drawCalls;
      setPassLabelObserver((next) => {
        const now = info.render.drawCalls;
        by[label] = (by[label] ?? 0) + (now - last);
        last = now; label = next;
      });
      try {
        for (let i = 0; i < n; i++) { ctx.boot.handle.drawOnce(); await ctx.boot.handle.resolveGpu(); }
      } finally {
        setPassLabelObserver(null);
      }
      by[label] = (by[label] ?? 0) + (info.render.drawCalls - last);
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(by)) if (v > 0) out[k] = Math.round(v / n);
      return out;
    },
    /** DRAWS BY OBJECT (level batching pass, 2026-10-28): every object three actually renders over `n` drawn
     *  frames, per frame, keyed by its nearest named ancestor's name (digits and ids stripped) and the camera
     *  (`main` = the game camera, else the camera's type: shadow and layer passes). Borrows the render-object
     *  function for its duration. `objects` counts distinct objects drawn by the main camera; `triangles` is
     *  keyed like `draws`. */
    drawsByObject: async (n = 4, detail = false) => {
      const det: Record<string, Set<THREE.Object3D>> = {}, detN: Record<string, number> = {}, tris: Record<string, number> = {};
      let nested = 0;
      const r = ctx.boot.handle.renderer, main = ctx.boot.handle.camera;
      const prev = r.getRenderObjectFunction();
      const by: Record<string, number> = {};
      const seen = new Set<THREE.Object3D>();
      const keyOf = (o: THREE.Object3D) => {
        let q: THREE.Object3D | null = o, k = '';
        while (q && !k) { k = q.name; q = q.parent; }
        return (k || `(${o.type})`).replace(/[:#].*$/, '').replace(/-?\d+/g, '#');
      };
      r.setRenderObjectFunction((object, scene, camera, geometry, material, group, lightsNode, clip, passId) => {
        let k = `${camera === main ? 'main' : camera.type}|${keyOf(object)}`;
        // An unnamed mesh is told apart by what it is made of, as in uploadsByObject.
        if (k.includes('|(')) k += ` ${material.name || material.type} [${Object.keys(geometry.attributes).join(',')}] ${(geometry.index ?? geometry.getAttribute('position'))?.count ?? 0}i`;
        by[k] = (by[k] ?? 0) + 1;
        if (camera === main) seen.add(object);
        if (detail) { const rt = r.getRenderTarget(); const t = `${camera === main ? 'main' : camera.type}@${rt ? (rt.texture?.name || `rt${rt.width}x${rt.height}`) : 'screen'}|${keyOf(object)}`; (det[t] ??= new Set()).add(object); detN[t] = (detN[t] ?? 0) + 1; }
        // A draw can start other passes (a node that renders a target first), so those triangles are taken back out.
        const t0 = r.info.render.triangles, n0 = nested;
        r.renderObject(object, scene, camera, geometry, material, group, lightsNode, clip, passId);
        const all = r.info.render.triangles - t0;
        tris[k] = (tris[k] ?? 0) + all - (nested - n0);
        nested = n0 + all;
      });
      ctx.boot.handle.setLoopRunning(false);   // no rAF frame inside the awaits
      try {
        for (let i = 0; i < n; i++) { ctx.boot.handle.drawOnce(); await ctx.boot.handle.resolveGpu(); }
      } finally {
        r.setRenderObjectFunction(prev);
        ctx.boot.handle.setLoopRunning(true);
      }
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(by).sort((a, b) => b[1] - a[1])) out[k] = +(v / n).toFixed(1);
      const targets = detail ? Object.fromEntries(Object.entries(det).map(([k, v]) => [k, { objects: v.size, draws: +(detN[k]! / n).toFixed(1) }])) : undefined;
      const triangles: Record<string, number> = {};
      for (const [k, v] of Object.entries(tris).sort((a, b) => b[1] - a[1])) if (v > 0) triangles[k] = Math.round(v / n);
      return { objects: seen.size, draws: out, triangles, targets };
    },
    /** UPLOADS BY OBJECT (CPU draw pass, 2026-11-10): every GPU buffer write over `n` hand-stepped frames, per frame,
     *  keyed by the object three was drawing when it happened (as drawsByObject names it) or `(outside a draw)`, with
     *  the buffer's size. Borrows the render-object function and the queue's writeBuffer for its duration. */
    uploadsByObject: async (n = 6) => {
      const r = ctx.boot.handle.renderer;
      type Write = (buffer: { size: number }, offset: number, data: ArrayBufferView | ArrayBuffer, dataOffset?: number, size?: number) => void;
      const queue = (r.backend as unknown as { device: { queue: { writeBuffer: Write } } }).device.queue;
      const prev = r.getRenderObjectFunction();
      const orig = queue.writeBuffer;
      const by: Record<string, { calls: number; bytes: number }> = {};
      let current = '(outside a draw)';
      const keyOf = (o: THREE.Object3D) => {
        let q: THREE.Object3D | null = o, k = '';
        while (q && !k) { k = q.name; q = q.parent; }
        return (k || `(${o.type})`).replace(/[:#].*$/, '').replace(/-?\d+/g, '#');
      };
      queue.writeBuffer = function (this: unknown, buffer, offset, data, dataOffset, size) {
        const el = (data as { BYTES_PER_ELEMENT?: number }).BYTES_PER_ELEMENT ?? 1;
        const bytes = size !== undefined ? size * el : data.byteLength - (dataOffset ?? 0) * el;
        const e = (by[`${current} | ${buffer.size} B`] ??= { calls: 0, bytes: 0 });
        e.calls++; e.bytes += bytes;
        return orig.call(this, buffer, offset, data, dataOffset, size);
      } as Write;
      r.setRenderObjectFunction((object, scene, camera, geometry, material, group, lightsNode, clip, passId) => {
        current = keyOf(object);
        // An unnamed mesh is told apart by what it is made of: material, vertex layout, vertex count.
        if (current.startsWith('(')) current = `${current} ${material.name || material.type} [${Object.keys(geometry.attributes).join(',')}] ${geometry.getAttribute('position')?.count ?? 0}v`;
        try { r.renderObject(object, scene, camera, geometry, material, group, lightsNode, clip, passId); } finally { current = '(outside a draw)'; }
      });
      ctx.boot.handle.setLoopRunning(false);
      try {
        for (let i = 0; i < n; i++) { ctx.boot.handle.step(1 / 30); await ctx.boot.handle.resolveGpu(); }
      } finally {
        r.setRenderObjectFunction(prev);
        queue.writeBuffer = orig;
        ctx.boot.handle.setLoopRunning(true);
      }
      return Object.entries(by).map(([k, v]) => ({ key: k, calls: +(v.calls / n).toFixed(1), bytes: Math.round(v.bytes / n) })).sort((x, y) => y.bytes - x.bytes);
    },
    /** LEVEL BATCHING (level-batch.ts, 2026-10-28): whether it is on (`?batch=0` off), the pickup batches (members,
     *  instances drawn this frame) and the casing pools (all, and those in the render). Pair with drawsByObject. */
    levelBatch: () => {
      let pools = 0, shown = 0;
      ctx.boot.handle.scene.traverse(o => {
        if (o.name !== 'spent-shotgun-shells') return;
        pools++;
        if (o.children.some(c => c.visible)) shown++;
      });
      return { on: levelBatchLive(), booted: levelBatchOn(location.search), pickups: ctx.world.loop?.batches?.report() ?? null, barrels: ctx.world.barrels?.batches() ?? null, casingPools: pools, casingPoolsDrawn: shown };
    },
    /** In-boot A/B of the level batching (game-level-batch.ts setLevelBatchLive): false = the per-object path.
     *  Returns whether batching is on. A level booted with `?batch=0` cannot switch. */
    setLevelBatch: (on: boolean) => setLevelBatchLive(ctx, on),
    /** What the main camera's polygonal pass can draw: visible meshes on its layers, grouped by
     *  the nearest named ancestor (optimisation pass census). */
    /** Diagnostics: visible objects whose name matches `re`, with world position, scale and bounds. */
    findObjects: (re: string, max = 12) => {
      const rx = new RegExp(re, 'i'), out: unknown[] = [];
      const p = new THREE.Vector3(), sc = new THREE.Vector3(), box = new THREE.Box3();
      ctx.boot.handle.scene.traverseVisible(o => {
        if (out.length >= max || !rx.test(o.name)) return;
        o.getWorldPosition(p); o.getWorldScale(sc); box.setFromObject(o);
        out.push({ name: o.name, type: o.type, pos: p.toArray().map(v => +v.toFixed(2)), scale: +sc.x.toFixed(3),
          size: box.isEmpty() ? null : box.getSize(new THREE.Vector3()).toArray().map(v => +v.toFixed(2)), layers: o.layers.mask });
      });
      return out;
    },
    drawCensus: () => {
      const cam = ctx.boot.handle.camera;
      const out: Record<string, number> = {};
      ctx.boot.handle.scene.traverseVisible(o => {
        const m = o as THREE.Mesh;
        if (!(m.isMesh || (o as THREE.Sprite).isSprite || (o as THREE.Line).isLine || (o as THREE.Points).isPoints)) return;
        if (!o.layers.test(cam.layers)) return;
        let n: THREE.Object3D | null = o, key = '';
        while (n && !key) { key = n.name; n = n.parent; }
        const mat = Array.isArray(m.material) ? m.material[0] : m.material;
        key = `${(key || '(unnamed)').split(/[:.#\d]/)[0]}|${o.type}|${(mat as THREE.Material | undefined)?.type ?? '-'}`;
        out[key] = (out[key] ?? 0) + 1;
      });
      return out;
    },
    setFrameCap: (fps: number) => {
      ctx.boot.handle.setFrameCap(fps);
      return { frameCap: ctx.boot.handle.frameCap, refreshMs: ctx.boot.handle.refreshMs };
    },
    get frameCap() { return ctx.boot.handle.frameCap; },
    get refreshMs() { return ctx.boot.handle.refreshMs; },
    // DRAW CENSUS (spike program): per-frame draw/compute totals from the
    // renderer's info. This frame is MANY render() calls (one per pass), and
    // info auto-resets per call by default, so the seam flips autoReset off
    // and the caller samples then resets — one drawStats(true) per frame is
    // the per-frame total.
    drawStats(reset = false) {
      const info = ctx.boot.handle.renderer.info;
      info.autoReset = false;
      const out = {
        drawCalls: info.render.drawCalls,
        triangles: info.render.triangles,
        computeCalls: (info as unknown as { compute?: { drawCalls?: number } }).compute?.drawCalls ?? null,
      };
      if (reset) info.reset();
      return out;
    },
    // ---------------------------------------------------------------
    // DEFERRED RENDERER SEAM (M2 task 5). Everything is null-safe: on a
    // legacy boot they are no-ops / report the legacy mode, so a capture
    // script can call them unconditionally. diagnostics() is a bounded,
    // JSON-serialisable record for the task-6 gate: routes, unsupported
    // materials, light selection, shadow generation-vs-sampling counters
    // (deliberately SEPARATE toggles), sizes and errors.
    // ---------------------------------------------------------------
    get renderMode() { return ctx.boot.deferredMode ? 'deferred' : 'legacy'; },
    deferredDiagnostics: (): GameDeferredRendererDiagnostics | { mode: 'legacy' } =>
      ctx.boot.deferredApi ? ctx.boot.deferredApi.diagnostics() : { mode: 'legacy' as const },
    /** Shadow map GENERATION. false skips both raster passes; the boot
     *  ?spotshadow=0 seeds this. */
    setSpotShadow: (on: boolean) => ctx.boot.deferredApi?.setShadowGeneration(on),
    get spotShadow() { return ctx.boot.deferredApi?.diagnostics().shadow.generationRequested ?? null; },
    /** Diagnostic SAMPLING-only toggle: maps keep rendering, the lit stage
     *  ignores them. Its counter state lives in deferredDiagnostics().shadow
     *  (sampling flag vs renderedMaps — the two never conflate). */
    setSpotShadowSampling: (on: boolean) => ctx.boot.deferredApi?.setShadowSampling(on),
    /** The one exposure knob — scales the CONVERTED deferred lights without
     *  touching the source THREE lights (task 6/7 calibration seam). */
    setDeferredLightGain: (v: number) => ctx.boot.deferredApi?.setLightGain(v),
    setDeferredDebugView: (v: DeferredDebugView) => ctx.boot.deferredApi?.setDebugView(v),
    /** RAW G-buffer sample at an NDC point (composition review fix evidence
     *  seam): lets a gate assert the gun/hand SURFACE CHANNELS — not just
     *  metadata — follow setGunTuning on the live frame. Draws a still frame
     *  FIRST by default so the sample always reflects the CURRENT state;
     *  pass drawStill=false for BULK scans of an already-rendered locked
     *  frame (each still is a full render). Null-safe on legacy. */
    readSurfaceAt: (ndcX: number, ndcY: number, drawStill = true) => {
      if (!ctx.boot.deferredApi) return Promise.resolve(null);
      if (drawStill) ctx.boot.handle.drawOnce();
      return ctx.boot.deferredApi.readSurfaceAt(ndcX, ndcY);
    },
    /** Depth-gate color before FXAA/lens; null when presenting to canvas. */
    readCompositeAt: (ndcX: number, ndcY: number) => {
      if (!ctx.boot.deferredApi) return Promise.resolve(null);
      ctx.boot.handle.drawOnce();
      return ctx.boot.deferredApi.readCompositeAt(ndcX, ndcY);
    },
    /** BOUNDED MULTI-POINT surface sample (task-6 lattice scans): one
     *  readback set for up to 512 NDC points. Draws a still first so the
     *  samples reflect the current state. Null-safe on legacy. */
    sampleSurfacePoints: (points: Array<{ x: number; y: number }>) => {
      if (!ctx.boot.deferredApi) return Promise.resolve(null);
      ctx.boot.handle.drawOnce();
      return ctx.boot.deferredApi.sampleSurfacePoints(points);
    },
    /** WHOLE-G-buffer digest (task-6 regression-gate seam): four per-
     *  attachment FNV-1a digests over the logical texels plus the class
     *  histogram and depth extent, computed IN PAGE — raw attachments never
     *  cross CDP. Draws a still frame FIRST, so two consecutive calls are
     *  two SEPARATE renders of the current state — the no-change repeated-
     *  render control the gate needs — not one target read twice. Null on
     *  a legacy boot. */
    hashSurface: (): Promise<GameSurfaceHash | null> => {
      if (!ctx.boot.deferredApi) return Promise.resolve(null);
      ctx.boot.handle.drawOnce();
      return ctx.boot.deferredApi.hashSurface();
    },
    /** The boot's graphics level (`?graphics=high`) — which SHIPPED_UPSCALE entry was loaded.
     *  Not a setter: 'high' allocates the normal attachments + refine targets at boot. */
    graphics: (): GraphicsLevel => ctx.boot.graphics,
    /**
     * STARTUP ATTRIBUTION SEAM (2026-09-16). `bootMarks` are main()'s phase
     * marks (performance.now()), `warmDone` the warm-up's own sub-phase record,
     * `gpuDiagnostics` the device-loss / uncaptured-error channel, and
     * `loopRunning` the current rAF state (so a caller can prove the warm did
     * not restart a loop it had deliberately paused).
     */
    bootMarks: () => ctx.boot.marks.slice(),
    gpuDiagnostics: () => ctx.boot.handle.gpuDiagnostics,
    loopRunning: () => ctx.boot.handle.loopRunning,
    uptime: () => (performance.now() - ctx.boot.time) / 1000,
    /** BULLET TIME (bullet-time.ts; Q in game): the toggle, the eased intensity, the live droplet count, and the
     *  live TUNING. Pass a partial to retune it (validated: a finite number inside BULLET_TIME_RANGES, else listed
     *  in `rejected` and left alone; `reset: true` restores the defaults):
     *    __sdfGame.bulletTime({ moveScale: 0.66, reloadScale: 0.6 })
     *    __sdfGame.bulletTime({ reset: true })
     *  Knobs: worldScale moveScale aimScale fireScale reloadScale shotScale airScale rampSec wakeStrength ownWakeMul.
     *  The same knobs boot from ?bt_move= ?bt_aim= ?bt_fire= ?bt_reload= ?bt_shot= ?bt_world= ?bt_air= ?bt_ramp=. */
    bulletTime: (partial?: Record<string, unknown>) => {
      const { tuning, rejected } = applyBulletTimeTuning(partial);
      if (partial) ctx.panels.bulletTimePanel?.refresh();
      return {
        ...ctx.player.bulletTime, droplets: ctx.vfx.bloodSim.droplets.length, pellets: ctx.weapon.pellets.map(p => p.pos),
        tuning, ...(rejected.length ? { rejected } : {}),
      };
    },
    setBulletTime: (on: boolean) => { ctx.player.bulletTime.on = on; return { ...ctx.player.bulletTime }; },
    /** ADRENALINE (adrenaline.ts): the automatic rush a player hit on an enemy sets off — a sustained state that
     *  glides in, holds while hits land, and glides out `sustainSec` after the last one. Returns the envelope
     *  (phase, level, sinceHit, triggers), this tick's scales and edge FX amount, and the live tuning. Pass a partial
     *  to retune it, validated as bulletTime's (`reset: true` restores the defaults):
     *    __sdfGame.adrenaline({ worldScale: 0.45, sustainSec: 10 })   __sdfGame.adrenaline({ on: false })
     *  Knobs: on flail lowHealthAlways (true/false) worldScale playerScale shotScale rampInSec sustainSec rampOutSec
     *  edgeFx, and LOW HEALTH's lowHealthStart lowHealthFull lowHealthWorldScale lowHealthPlayerScale
     *  lowHealthSlewSec lowHealthEdgeFx lowHealthBorder lowHealthBorderWidth lowHealthPulseHz. `danger` is the slewed
     *  low-health amount (`dangerTarget` the current health's), `drive` the level the scales follow, `border` the
     *  red border's {strength, width} this frame (pulse included; ?flashes=reduced not).
     *  URL: ?adrenaline=0 ?adr_flail=0 ?adr_world= ?adr_player= ?adr_shot= ?adr_in= ?adr_sustain= ?adr_out= ?adr_fx=
     *  ?adr_low_always=0|1 ?adr_low_start= ?adr_low_full= ?adr_low_world= ?adr_low_player= ?adr_low_slew=
     *  ?adr_low_fx= ?adr_low_border= ?adr_low_width= ?adr_low_pulse=. */
    adrenaline: (partial?: Record<string, unknown>) => {
      const { tuning, rejected } = applyAdrenalineTuning(partial);
      if (partial) ctx.panels.bulletTimePanel?.refresh();
      const adr = ctx.player.adrenaline, drive = adrenalineDrive(adr);
      const health = ctx.world.loop?.vitals.health ?? null;
      return {
        ...adr, phase: adrenalinePhase(adr, ctx.player.bulletTime.on), drive, health,
        dangerTarget: lowHealthDanger(health ?? Infinity),
        scales: adrenalineScalesAt(drive, undefined, adr.danger), edge: adrenalineEdgeAt(drive, undefined, adr.danger),
        border: adrenalineBorderAt(drive, adr.danger, adr.pulse, false),
        tuning, ...(rejected.length ? { rejected } : {}),
      };
    },
    /**
     * THE SURFACE 'bodies' COMPOSITES INTO, read back (2026-09-10).
     *
     * WHY THIS EXISTS. The march target and the composited output are DIFFERENT
     * textures, and the frame hash only ever read the former — which is why the
     * h/3 and h/4 investigation could prove the flesh is marched (3.9% of the
     * march target is surface at every divisor) and still not see that it never
     * reaches the frame. Chasing that without this seam means guessing, and three
     * guesses were already wrong.
     *
     * Returns the same padded float readback shape as `__sdfGameDebug`
     * .readMarchTarget() — base64 rgba32f plus the real width and height — because
     * a multi-megabyte float readback must not cross CDP as a returnByValue
     * object. WIDTH AND HEIGHT ARE THE LOGICAL ONES; the caller must de-pad with
     * `stride = Math.ceil(w * 16 / 256) * 64` floats, exactly as the hash does.
     *
     * Null when there is no redirect (nothing is rendering into an offscreen
     * target, so "the output" is the canvas — use presentedShot for that).
     */
    readOutputTarget: async (): Promise<{ w: number; h: number; rgba32f: string } | null> => {
      const rt = ctx.render.sdfLayer.outputTarget;
      if (!rt) return null;
      const w = rt.width, h = rt.height;
      const raw = new Float32Array(await ctx.boot.handle.renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h));
      const bytes = new Uint8Array(raw.buffer);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return { w, h, rgba32f: btoa(binary) };
    },

    warmDone: () => (window as unknown as Record<string, unknown>).__warmDone ?? null,
    /** DEFER-COMPILE (2026-09-19): the background-compile state machine —
     *  `{ gib, crowd }` each pending|compiling|ready|failed. A driver reads it
     *  to know whether a gib/crowd draw will use the fast path or degrade. */
    warmBackground: () => ctx.boot.warmBackground.snapshot(),
  };
}
