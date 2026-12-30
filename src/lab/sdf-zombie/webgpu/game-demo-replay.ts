// src/lab/sdf-zombie/webgpu/game-demo-replay.ts
//
// Demo replay: applying a recording's boot flags, the replay driver that owns the sim clock, and demo synthesis.
//
// Extracted from game-main.ts's main() closure. Each function takes the
// GameContext explicitly instead of capturing main()'s scope.
//
// Plan: docs/superpowers/plans/2026-09-17-game-main-decomposition.md

import type { GameContext } from './game-context';
import { hashFrame } from './demo-hash';
import { DEMO_VERSION, createDemoPlayer, createDemoRecorder, type DemoFile, type DemoFrame, type DemoRecorder } from './demo-recorder';
import { actionsAt, buildFirefight, validateScenario } from './game-bench-scenario';
import { awaitBakes, awaitRecordedBakes } from './game-chunk-bake';
import { beginDemoRun, neutralInput, placeFromDemo } from './game-demo-record';
import { fromBootReplayProblem, recordedQueryFor, replayFreeAimPin } from './demo-boot-mode';
import { firstDivergence } from './sim-state-hash';
import { beginReplayEvents, paceStep } from './demo-async-gate';
import { applySdfScale } from './game-render-controls';
import { rebuildCast } from './game-spawn';
import { sceneCensus } from './game-telemetry-scene';
import { aimAtNearestSurface, fire, performBenchAction } from './game-weapon-rig';
import { setRngSeed } from './rng';
import { resetSimClock } from './sim-clock';

export type DemoReplayOpts = { hold?: boolean; hash?: boolean; every?: number; hashFrom?: number; label?: string;
  speed?: number; stopAt?: number; resume?: boolean;
  /** Called after every played frame (progress readouts). */
  onFrame?: (frame: number, total: number, matches: boolean | null) => void };


/** Apply the DEMO-BOOT flags a replay cares about — the ones that change the
 *  SCENE, not the dev levers the caller pins. Only crowd and sdf scale today;
 *  add a flag here the moment a recording depends on it, or a replay of a
 *  crowd run would silently measure the per-body path. */
export function applyDemoQuery(ctx: GameContext, query: string): void {
  const q = new URLSearchParams(query);
  if (q.has('crowd')) {
    const on = q.get('crowd') === '1';
    if (on !== ctx.crowd.on) { ctx.crowd.on = on; rebuildCast(ctx); }
  }
  if (q.has('scale')) {
    const v = Number(q.get('scale'));
    if (Number.isFinite(v) && v > 0) applySdfScale(ctx, v);
  }
}

/** One replay in progress: the recording, a cursor into it, and everything
 *  the replay borrowed from the page (restored by close()). */
export interface DemoReplaySession {
  readonly total: number;
  /** Frames replayed so far (the next one to play is `frame`). */
  readonly frame: number;
  readonly done: boolean;
  /** Play the next frame (awaiting any worker reply first) and return what it
   *  left: the frame index played, its sim state hash, and whether it matches
   *  the hash the recording carries for that frame (null: nothing to compare).
   *  Null once the recording is exhausted. */
  stepOne(): Promise<{ frame: number; stateHash: string; matches: boolean | null } | null>;
  /** Restore the page and summarise. Idempotent. */
  close(opts?: { resume?: boolean; label?: string }): DemoReplayResult;
}

export type DemoReplayResult = ReturnType<typeof summarise>;

function summarise(ctx: GameContext, file: DemoFile, frames: number, stateTrace: string[], started: number, label?: string) {
  return {
    frames,
    census: sceneCensus(ctx),
    ms: Math.round(performance.now() - started),
    dispatches: ctx.probes.frame - ctx.demo.seedBase,
    label: label ?? file.startedAt,
    // The sim state hash after every replayed tick, the final one, and where
    // the run first departed from the hashes the recording carries (-1: it
    // never did; null: the recording has no trace to compare with).
    stateTrace,
    stateHash: stateTrace[stateTrace.length - 1] ?? null,
    firstDivergence: firstDivergence(file.meta?.stateTrace, stateTrace),
    // Recorded worker consumptions that found nothing ready (should be 0).
    eventMisses: ctx.demo.replayEventMisses,
    // Bake outcomes, so a diverging replay can be blamed on a swap without a
    // second run: which soldiers baked, the last gib swap frame, bake count.
    bakes: { corpse: ctx.world.soldierCorpses?.stats() ?? null, chunkSwapFrame: ctx.bake.lastSwapFrame, chunkBakes: ctx.bake.totalBakes, chunkError: ctx.bake.jobs.error },
  };
}

/** OPEN A REPLAY. Owns the sim from here until close(): stops the loop,
 *  resets the sim clock and reseeds the streams, (legacy recordings only)
 *  applies the scene flags and the start pose, and settles everything in
 *  flight. Each stepOne() then plays one recorded frame through the same
 *  tick + draw a live frame runs (handle.step), so after it resolves the
 *  canvas shows that frame — the seam a capture script steps.
 *
 *  The render lock is OFF (a replay mutates) and `demoHold` pins the
 *  render-side clocks, exactly as `demoScenario` does for a recording. */
export async function openDemoReplay(ctx: GameContext, file: DemoFile): Promise<DemoReplaySession> {
  if (!file || file.version !== DEMO_VERSION) throw new Error(`demoReplay: version ${file?.version} is not ${DEMO_VERSION}`);
  if (!Array.isArray(file.frames) || file.frames.length === 0) throw new Error('demoReplay: recording has no frames');
  if (ctx.demo.replayActive) throw new Error('demoReplay: a replay is already open on this page (close it first)');
  const fromBoot = file.meta?.fromBoot === true;
  const bootProblem = fromBootReplayProblem(file.meta, ctx.demo.simFrame, ctx.demo.bootMode);
  if (bootProblem) throw new Error(`demoReplay: ${bootProblem}`);
  ctx.boot.handle.setLoopRunning(false);
  const hadAdaptive = ctx.render.adaptiveEnabled; ctx.render.adaptiveEnabled = false;
  const hadReplay = ctx.demo.replayActive; ctx.demo.replayActive = true;
  const hadLock = ctx.demo.simLocked;
  // Render-side cadences reset + settled BEFORE the sim runs, exactly as the
  // bench does under ?simidle. inert for a non-hash caller and REQUIRED for a
  // hash: without it the frame parity and instance pack at frame 0 depend on
  // how long the page happened to boot. (The hold is always on while a replay
  // runs; DemoReplayOpts.hold is kept for old callers and ignored.)
  ctx.demo.hold = true;
  ctx.demo.seedBase = ctx.probes.frame;
  ctx.render.postAa.setTimeFrozen(true);
  ctx.render.sdfLayer.resetFieldPhase();
  ctx.probes.gatherTick = 0;
  // AND the pack waiting to be dispatched. Without this the first replay draw
  // dispatches a pack left over from boot, so the gather gets one extra
  // dispatch in one run and not the other (measured: 301 vs 300), which moves
  // the blended dynamic layer and makes the frame hash flap.
  ctx.probes.pendingGather = null;
  ctx.probes.gather?.reset();
  ctx.demo.simLocked = false;
  const hadHoldPlayer = ctx.player.holdPlayerPose; ctx.player.holdPlayerPose = false;
  // Free-aim vs mouselook is a SIM input mode: it decides whether `look` is
  // pinned or dx/dy drives the reticle. A legacy recording says which one it
  // was captured in; a from-boot one derives it as live play did.
  const hadFreeAim = ctx.player.freeAimOn;
  const freeAimPin = replayFreeAimPin(file.meta);
  if (freeAimPin !== null) ctx.player.freeAimOn = freeAimPin;
  const hadFromBoot = ctx.demo.replayFromBoot; ctx.demo.replayFromBoot = fromBoot;
  ctx.demo.replayEventMisses = 0;
  const iter = createDemoPlayer(file);
  const recorded = Array.isArray(file.meta?.stateTrace) ? file.meta.stateTrace as string[] : null;
  const started = performance.now();
  let frames = 0;
  let closed: DemoReplayResult | null = null;
  ctx.demo.replayFrame = 0;
  const restore = () => {
    const stateTrace = ctx.demo.stateTrace ?? [];
    beginReplayEvents(ctx.demo, null); // the last frame's leftovers count too; stop gating
    ctx.demo.stateTrace = null;
    ctx.demo.replayActive = hadReplay;
    ctx.demo.simLocked = hadLock;
    ctx.render.adaptiveEnabled = hadAdaptive;
    ctx.player.holdPlayerPose = hadHoldPlayer;
    ctx.player.freeAimOn = hadFreeAim;
    ctx.demo.replayFromBoot = hadFromBoot;
    ctx.player.currentInputFrame = neutralInput(ctx, ctx.player.currentInputFrame);
    return stateTrace;
  };
  try {
    // The replay starts from the SAME origin the recorder did: sim clock
    // zeroed and the named streams reseeded, so a recorded draw index means
    // the same thing here as it did when captured.
    beginDemoRun(file.seed);
    // A from-boot recording's page booted from the SAME query and has not
    // ticked: the world is already the recording's frame 0. Re-applying flags
    // or re-placing the player would only move it away from that.
    if (!fromBoot) {
      applyDemoQuery(ctx, file.query);
      placeFromDemo(ctx, file);
    }
    ctx.player.prevInputKeys = new Set<string>();
    ctx.player.currentInputFrame = { keys: [], dx: 0, dy: 0, fire: 0, reload: false, look: [ctx.player.player.yaw, ctx.player.player.pitch] };
    // SETTLE BEFORE FRAME 0. Two replays of one recording differed at the
    // FIRST sampled frame only (frame 0 or 92 alike) — whatever the boot left
    // queued (worker replies, uploads, the first GPU fence) landed on the
    // same yield that took the first hash. Drain it here, before any sim
    // frame, so frame 0 starts from a page that has nothing in flight.
    await awaitBakes(ctx);
    await ctx.boot.handle.resolveGpu();
    ctx.demo.stateTrace = [];
  } catch (e) {
    restore();
    throw e;
  }
  return {
    total: file.frames.length,
    get frame() { return frames; },
    get done() { return closed !== null || iter.done; },
    async stepOne() {
      if (closed) throw new Error('demoReplay: session is closed');
      const frame = iter.next();
      if (!frame) return null;
      ctx.player.currentInputFrame = frame;
      // The bake replies a recorded consumption needs are in hand before the
      // step, so it always finds its result.
      // A from-boot replay waits for a worker ONLY on a frame where the
      // recording consumed its result (demo-async-gate.ts): live play never
      // waited, and a soldier-corpse bake can take ~20 s on the worker, so
      // waiting before every frame froze playback for 15-60 s at a time.
      // A legacy replay keeps the old every-frame wait (its pin needs it).
      if (fromBoot) await awaitRecordedBakes(ctx, frame.events);
      else await awaitBakes(ctx);
      // Per-frame dt when the recording has it (live play is variable-rate).
      ctx.boot.handle.step(frame.dt ?? file.dt);
      const f = frames++;
      const stateHash = ctx.demo.stateTrace?.[ctx.demo.stateTrace.length - 1] ?? '';
      return { frame: f, stateHash, matches: recorded ? recorded[f] === stateHash : null };
    },
    close(o = {}) {
      if (closed) return closed;
      const stateTrace = restore();
      closed = summarise(ctx, file, frames, stateTrace, started, o.label);
      if (o.resume) ctx.boot.handle.setLoopRunning(true);
      return closed;
    },
  };
}

/** THE REPLAY DRIVER: open, play every frame (or up to `stopAt`), close.
 *
 *  `hash: true` additionally digests the march target and gather layers every
 *  `every` frames — the surface scripts/sdf-demo-hash.mjs drives for
 *  DEMO_HASH_DEM. `speed` paces the frames to wall time (1 = recorded speed),
 *  for watching; without it frames run as fast as the GPU allows. */
export async function runDemoReplay(ctx: GameContext, file: DemoFile, opts: DemoReplayOpts = {}) {
  const session = await openDemoReplay(ctx, file);
  const hashes: import('./frame-hash').FrameHash[] = [];
  const parity: number[] = [];
  const every = Math.max(1, Math.floor(opts.every ?? 4));
  const hashFrom = Math.max(0, Math.floor(opts.hashFrom ?? 0));
  // Wall-clock origin of the paced playback. Shifted forward after a hitch
  // (see below), so it is not the replay's start time.
  let paceOrigin = performance.now();
  let simMs = 0;
  try {
    for (let f = 0; ; f++) {
      if (opts.stopAt !== undefined && f >= opts.stopAt) break;
      if (session.done) break;
      if (opts.speed && opts.speed > 0) {
        // After a hitch the lost time is dropped, not sprinted through (paceStep).
        const pace = paceStep(paceOrigin, simMs, opts.speed, performance.now());
        paceOrigin = pace.origin;
        const wait = pace.wait;
        // rAF never fires in a background tab, so a hidden page paces on timers instead of stalling.
        await new Promise(r => (wait > 1 || document.hidden ? setTimeout(r, Math.max(0, wait)) : requestAnimationFrame(() => r(null))));
      }
      const played = await session.stepOne();
      if (!played) break;
      opts.onFrame?.(played.frame, session.total, played.matches);
      simMs += (file.frames[f]!.dt ?? file.dt) * 1000;
      // `hashFrom` skips the RENDER warm-up frames: the scripted recorder
      // settles `warmup` frames before its first hash, and a replay gets the
      // same treatment by not sampling its own first `hashFrom` frames. The
      // SIM still advances through every frame — only the samples are skipped.
      // The final frame is sampled only when it sits on the same interlace
      // field as the regular samples: a recording with an even frame count
      // would otherwise mix parities and the ab gate refuses the run.
      if (opts.hash && f >= hashFrom && (f % every === 0 || (f === file.frames.length - 1 && (f & 1) === (hashFrom & 1)))) {
        await ctx.boot.handle.resolveGpu();
        hashes.push(await hashFrame(ctx.boot.frameHashDeps, f));
        parity.push(f % 2);
      }
    }
  } finally {
    session.close({ resume: opts.resume && opts.stopAt === undefined, label: opts.label });
  }
  return { ...session.close(), hashes, parity, every };
}

/** Build a SYNTHETIC recording by driving the scripted firefight through the
 *  SAME input seam a live run uses. The executor cannot play by hand, so this
 *  is the honest stand-in: it does not fabricate a fight, it records one the
 *  scenario actually fights, as an input log. The slug shot is expressed the
 *  way a player would — a KeyE press before, a second press after — so the
 *  recording is self-contained and re-toggles cleanly on replay. */
export async function demoSynthesize(ctx: GameContext, o: { room?: number; walkFrames?: number; fireFrames?: number; gibFrames?: number; label?: string } = {}): Promise<DemoFile> {
  const room = o.room ?? 2;
  const scenario = buildFirefight({ room, walkFrames: o.walkFrames, fireFrames: o.fireFrames, gibFrames: o.gibFrames });
  const problems = validateScenario(scenario);
  if (problems.length) throw new Error(`demoSynthesize: bad scenario: ${problems.join('; ')}`);
  ctx.boot.handle.setLoopRunning(false);
  const hadLock = ctx.demo.simLocked; ctx.demo.simLocked = false;
  const hadAdaptive = ctx.render.adaptiveEnabled; ctx.render.adaptiveEnabled = false;
  const hadReplay = ctx.demo.replayActive; ctx.demo.replayActive = true;
  const hadHold = ctx.demo.hold; ctx.demo.hold = true;
  const slugWas = ctx.weapon.slugMode;
  // The scripted aim sets player.yaw/pitch directly, so the synthetic
  // recording is captured in MOUSELOOK mode (freeAim=false) and records that
  // as a precondition. Otherwise a replay would run the reticle path and
  // ignore the recorded look.
  const aimWas = ctx.player.freeAimOn;
  ctx.player.freeAimOn = false;
  let rec: DemoRecorder | null = null;
  try {
    // The scenario's frame-0 teleport is a PRECONDITION, not an input: its
    // computed standoff is recorded as the start pose so a replay can put the
    // player there without re-deriving it from a room id.
    const tele = scenario.steps.find(s => s.at === 0 && s.action.kind === 'teleport');
    if (tele) performBenchAction(ctx, tele.action);
    resetSimClock();
    setRngSeed(ctx.demo.seed);
    ctx.weapon.slugMode = false;
    ctx.player.currentInputFrame = { keys: [], dx: 0, dy: 0, fire: 0, reload: false, look: [ctx.player.player.yaw, ctx.player.player.pitch] };
    rec = createDemoRecorder({
      seed: ctx.demo.seed,
      query: recordedQueryFor(location.search),
      room,
      dt: 1 / 60,
      meta: {
        label: o.label ?? `synthetic-firefight-room${room}`,
        script: 'firefight',
        synthetic: true,
        freeAim: false,
        startPose: { x: ctx.player.player.pos[0], z: ctx.player.player.pos[2], yaw: ctx.player.player.yaw, pitch: ctx.player.player.pitch },
      },
    });
    ctx.player.prevInputKeys = new Set<string>();
    for (let f = 0; f < scenario.frames; f++) {
      let fire: 0 | 1 | 2 = 0;
      let toggleSlug = false;
      for (const a of actionsAt(scenario, f)) {
        if (a.kind === 'aimSurface') aimAtNearestSurface(ctx);
        else if (a.kind === 'fire') fire = a.barrels;
        else if (a.kind === 'fireSlug') { toggleSlug = true; fire = 1; }
      }
      const frame: DemoFrame = {
        keys: toggleSlug ? ['KeyE'] : [], dx: 0, dy: 0, fire, reload: false,
        look: [ctx.player.player.yaw, ctx.player.player.pitch],
      };
      // Stage, do NOT apply: `tick` consumes currentInputFrame through
      // applyInputFrame, exactly as the bench's `input` action does. Applying
      // it here too would fire every shot twice.
      ctx.player.currentInputFrame = frame;
      rec.push(frame);
      await awaitBakes(ctx);
      ctx.boot.handle.step(1 / 60);
      if (toggleSlug) {
        const off: DemoFrame = {
          keys: ['KeyE'], dx: 0, dy: 0, fire: 0, reload: false,
          look: [ctx.player.player.yaw, ctx.player.player.pitch],
        };
        ctx.player.currentInputFrame = off;
        rec.push(off);
        await awaitBakes(ctx);
        ctx.boot.handle.step(1 / 60);
      }
    }
  } finally {
    ctx.weapon.slugMode = slugWas;
    ctx.player.freeAimOn = aimWas;
    ctx.demo.replayActive = hadReplay;
    ctx.demo.simLocked = hadLock;
    ctx.render.adaptiveEnabled = hadAdaptive;
    ctx.demo.hold = hadHold;
    ctx.player.currentInputFrame = neutralInput(ctx, ctx.player.currentInputFrame);
  }
  if (!rec) throw new Error('demoSynthesize: recorder was never created');
  return rec.stop();
}
