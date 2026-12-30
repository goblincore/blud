// src/lab/sdf-zombie/webgpu/game-demo-record.ts
//
// Demo recording helpers: reading input frames, describing recorded wounds, placing from a demo, the demo HUD and recording start.
//
// Extracted from game-main.ts's main() closure. Each function takes the
// GameContext explicitly instead of capturing main()'s scope.
//
// Plan: docs/superpowers/plans/2026-09-17-game-main-decomposition.md


import { recordedQueryFor } from './demo-boot-mode';
import { type GameContext } from './game-context';
import { woundWorldPos, type Wound } from '../damage';
import { type DemoFile, type DemoFrame, createDemoRecorder } from './demo-recorder';
import { type ZombieActor } from './game-actor';
import { type Scenario, type ScenarioStep } from './game-bench-scenario';
import { playerRoomId } from './game-player-input';
import { standingFloor } from './level-ground';
import { setRngSeed } from './rng';
import { asyncGate, type AsyncGate } from './demo-async-gate';

/** This tick's gate for worker results (demo-async-gate.ts): records what a
 *  live tick consumed, restricts a from-boot replay to the recorded frames. */
export function demoAsyncGate(ctx: GameContext): AsyncGate {
  const rec = !ctx.demo.replayActive ? ctx.demo.recorder : null;
  return asyncGate(ctx.demo, rec ? (ev) => rec.annotate(ev) : null);
}
import { resetSimClock } from './sim-clock';

/** Frame 0 of a recording AND of its replay: zero the sim clock and reseed the
 *  named RNG streams from the run's seed. Both sides call exactly this, so a
 *  draw index or a dwell timer means the same thing on either side. */
export function beginDemoRun(seed: number): void {
  resetSimClock();
  setRngSeed(seed);
}

/** Snapshot the listeners' accumulated input as the frame the next tick will
 *  consume. Zeroes the accumulators: a delta belongs to exactly one frame. */
export function readInputFrame(ctx: GameContext): DemoFrame {
  const frame: DemoFrame = {
    keys: [...ctx.player.keys],
    dx: ctx.player.pendingDx,
    dy: ctx.player.pendingDy,
    fire: ctx.weapon.pendingFire,
    reload: ctx.weapon.pendingReload,
    look: [ctx.player.player.yaw, ctx.player.player.pitch],
    ...(ctx.weapon.pendingMouse.length ? { mouse: ctx.weapon.pendingMouse } : {}),
  };
  ctx.weapon.pendingMouse = [];
  ctx.player.pendingDx = 0;
  ctx.player.pendingDy = 0;
  ctx.weapon.pendingFire = 0;
  ctx.weapon.pendingReload = false;
  return frame;
}

export function describeRecordedWound(ctx: GameContext, a: ZombieActor, w: Wound) {
  const prims = a.posed().prims;
  const prim = prims[w.primIdx];
  return { ...w, world: prim ? woundWorldPos(prims, w, a.pose().yaw) : null,
    bone: prim?.bone ?? null, sourceLine: prim?.src ?? null,
    region: prim ? a.posed().clusters[prim.cluster]?.limb ?? null : null };
}

/** Put the player where the recording's frame 0 starts. meta.startPose wins:
 *  the scripted standoff is computed from where the bodies happen to be and
 *  cannot be re-derived from a room id. Room centre is the fallback. */
export function placeFromDemo(ctx: GameContext, file: DemoFile): void {
  const sp = file.meta?.startPose as { x?: number; z?: number; yaw?: number; pitch?: number } | undefined;
  if (sp && Number.isFinite(sp.x) && Number.isFinite(sp.z)) {
    ctx.player.player.pos = [sp.x as number, standingFloor(ctx.world.level.ground, sp.x as number, sp.z as number), sp.z as number];
    ctx.player.player.vel = [0, 0, 0];
    ctx.player.player.yaw = Number.isFinite(sp.yaw) ? (sp.yaw as number) : 0;
    ctx.player.player.pitch = Number.isFinite(sp.pitch) ? (sp.pitch as number) : 0;
    ctx.player.player.grounded = true;
    ctx.player.player.stepLag = 0;
    return;
  }
  const r = ctx.world.level.rooms.find(x => x.id === file.room);
  if (r) {
    const x = (r.minX + r.maxX) / 2, z = (r.minZ + r.maxZ) / 2;
    ctx.player.player.pos = [x, standingFloor(ctx.world.level.ground, x, z), z];
    ctx.player.player.vel = [0, 0, 0];
    ctx.player.player.yaw = 0;
    ctx.player.player.pitch = 0;
    ctx.player.player.grounded = true;
    ctx.player.player.stepLag = 0;
  }
}

/** A neutral frame for the tick after a recorded one is consumed: it keeps
 *  the last look (so a repeat step cannot snap the camera) but drops every
 *  event, so a warmup step cannot re-fire a shot. */
export function neutralInput(ctx: GameContext, prev: DemoFrame): DemoFrame {
  return { keys: [], dx: 0, dy: 0, fire: 0, reload: false, look: [prev.look[0], prev.look[1]] };
}

/** A one-line demo message in the REC slot (saved file, replay progress), or
 *  null to clear it. The REC counter wins while recording. */
export function setDemoBanner(ctx: GameContext, text: string | null): void {
  ctx.demo.banner = text;
  updateDemoHud(ctx);
}

export function updateDemoHud(ctx: GameContext): void {
  if (!ctx.demo.recorder && ctx.demo.banner === null) {
    if (ctx.demo.hudEl) ctx.demo.hudEl.hidden = true;
    return;
  }
  if (!ctx.demo.hudEl) {
    ctx.demo.hudEl = document.createElement('div');
    ctx.demo.hudEl.id = 'demo-rec-status';
    ctx.demo.hudEl.setAttribute('style',
      'position:fixed;bottom:52px;left:12px;z-index:10001;padding:4px 8px;'
      + 'background:#2a0d0dee;color:#ffb4b4;font:12px monospace;border:1px solid #a04a4a;'
      + 'border-radius:5px;pointer-events:none');
    document.body.appendChild(ctx.demo.hudEl);
  }
  ctx.demo.hudEl.hidden = false;
  ctx.demo.hudEl.style.pointerEvents = 'none';
  ctx.demo.hudEl.style.userSelect = 'text';
  ctx.demo.hudEl.textContent = ctx.demo.recorder
    ? `REC \u25cf  frames: ${ctx.demo.recorder.frames}  (F7 stops and saves)`
    : ctx.demo.banner;
}

/** Turn a recording into a bench Scenario: one `input` action per frame, and
 *  equal thirds as segments (t0/t1/t2) because a live recording does not
 *  carry the scripted walk/fire/gib boundaries. Feeding it through runBench
 *  keeps the per-pass timers and the per-segment census identical to every
 *  other bench row. */
export function demoScenarioOf(ctx: GameContext, file: DemoFile): Scenario {
  const frames = file.frames.length;
  const steps: ScenarioStep[] = [];
  for (let f = 0; f < frames; f++) {
    steps.push({ at: f, action: { kind: 'input', frame: file.frames[f]! } });
  }
  const a = Math.floor(frames / 3);
  const b = Math.floor((2 * frames) / 3);
  return {
    frames,
    steps,
    segments: [
      { name: 't0', from: 0, to: a },
      { name: 't1', from: a, to: b },
      { name: 't2', from: b, to: frames },
    ],
  };
}

/** F7 / `__sdfGame.demoRecord('start')`. The header is snapshotted at START,
 *  not stop: the seed and query must be the ones the run BEGAN under, or a
 *  replay boots into a different world than the recording captured. */
export function demoRecordStart(ctx: GameContext, o: { fromBoot?: boolean } = {}): boolean {
  if (ctx.demo.recorder) return false;
  ctx.demo.replayActive = false;
  beginDemoRun(ctx.demo.seed);
  ctx.demo.recorder = createDemoRecorder({
    seed: ctx.demo.seed,
    query: recordedQueryFor(location.search),
    room: playerRoomId(ctx),
    dt: 1 / 60,
    meta: {
      startPose: { x: ctx.player.player.pos[0], z: ctx.player.player.pos[2], yaw: ctx.player.player.yaw, pitch: ctx.player.player.pitch },
      // Free-aim moves a RETICLE; mouselook turns the camera. Which one is
      // live decides whether a replay pins `look` or integrates dx/dy, so it
      // is part of the recording's state, not the view's.
      freeAim: ctx.player.freeAimOn,
      label: 'live',
      // A recording armed by ?demo=record starts at the page's first tick and
      // replays ONLY from a fresh ?demo=replay page (demo-boot-mode.ts). One
      // started mid-session cannot be reproduced; it says so rather than lie.
      fromBoot: o.fromBoot === true,
      startSimFrame: ctx.demo.simFrame,
    },
  });
  ctx.demo.stateTrace = [];
  updateDemoHud(ctx);
  return true;
}
