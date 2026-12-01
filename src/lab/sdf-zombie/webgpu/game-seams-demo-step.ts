// src/lab/sdf-zombie/webgpu/game-seams-demo-step.ts
//
// The window.__sdfGame demo recording, demo info, manual stepping, bodies-on-screen and demo-hold members.
//
// Members lifted verbatim out of game-main.ts's `window.__sdfGame` literal.
// Every one needed nothing but the GameContext, so this factory takes no deps.
//
// Plan: docs/superpowers/plans/2026-09-17-game-main-decomposition.md

import type { GameContext } from './game-context';
import { withCtx } from './game-context';
import { demoRecordStart } from './game-demo-record';
import { demoRecordStop } from './game-demo-save';
import { updateHud } from './game-hud';
import { playerRoomId } from './game-player-input';
import { bodiesOnScreen } from './game-hit-trace';
import { simStateHash, simStateSnap } from './game-sim-state';

export function createDemoStepSeams(ctx: GameContext) {
  return {
    /** CPU-only digest of the simulation (sim-state-hash.ts): the measure a
     *  replay is checked with. `parts` names each component's own hash. */
    simState: () => simStateHash(ctx),
    /** The plain snapshot simState hashes (player, actors, counts). Read-only. */
    simSnap: () => simStateSnap(ctx),
    /** Queue a shot exactly as the pointer-locked mousedown does (1 = one
     *  barrel, 2 = both): the next tick consumes it through readInputFrame, so
     *  a headless driver can record a fight. Pointer lock is refused headless. */
    queueFire: (barrels: 1 | 2 = 2) => { ctx.weapon.pendingFire = barrels === 1 ? 1 : 2; return ctx.weapon.pendingFire; },
    /** Queue a mouse-button event exactly as the listeners do once their
     *  pointer-lock gate passes ('d0' press, 'u0' locked release, 'x0'
     *  unlocked release; DemoFrame.mouse). Drives every weapon headless. */
    queueMouse: (ev: string) => {
      if (!/^[dux][0-4]$/.test(ev)) throw new Error(`queueMouse: '${ev}' is not d|u|x + button 0-4`);
      ctx.weapon.pendingMouse.push(ev);
      return ctx.weapon.pendingMouse.length;
    },
    /** STAGE-3 RECORDER SEAMS. `demoRecord('start')` begins logging the input
     *  frames the tick consumes; `'stop'` returns the DemoFile and saves it via
     *  POST /__lab/save-demo. F7 does the same toggle. */
    demoRecord: (action: 'start' | 'stop') => (action === 'start' ? demoRecordStart(ctx) : demoRecordStop(ctx, true)),
    /** What the recorder/player is doing right now. `frame` is frames recorded
     *  (live) or frames replayed (replay) — never a wall-clock measure. */
    demoInfo: () => ({
      recording: !!ctx.demo.recorder,
      replaying: ctx.demo.replayActive,
      frame: ctx.demo.replayActive ? ctx.demo.replayFrame : (ctx.demo.recorder?.frames ?? 0),
      seed: ctx.demo.seed,
      room: playerRoomId(ctx),
      demoHold: ctx.demo.hold,
    }),
    /** Hand-step N frames at dt seconds each; stops the rAF loop first. */
    step(n: number, dt = 1 / 60) {
      ctx.boot.handle.setLoopRunning(false);
      for (let i = 0; i < n; i++) {
        ctx.boot.handle.step(dt);
        if (ctx.demo.frameCount++ % 10 === 0) updateHud(ctx);
      }
    },
    bodiesOnScreen: withCtx(ctx, bodiesOnScreen),
    /** Pin the render-side subsampling clocks the frame hash needs constant
     *  (actor animation phase, gather frameSeed). See the demoHold declaration.
     *  OFF by default and inert in normal play. */
    setDemoHold: (on: boolean) => {
      ctx.demo.hold = on;
      ctx.demo.seedBase = ctx.probes.frame;
      // VHS's time hashes come off `performance.now()` 60/24/chromaBurst times a
      // second, so pin them with the hold. Its temporal blend is NOT pinned by
      // this and cannot be — see post-aa setTimeFrozen: that is exactly why the
      // frame hash measures the march target and not the presented image.
      ctx.render.postAa.setTimeFrozen(on);
      // NOTE, and it is a lesson worth keeping: an earlier cut RESET
      // `probeFrame` here to re-anchor the gather's per-dispatch seed phase. It
      // was removed because (a) the seed is now PINNED for a recording (see the
      // frameSeed site), so the phase no longer exists to anchor, and (b) the
      // reset silently corrupted `seedIdle` — a diagnostic computed as
      // `probeFrame - demoSeedBase` across a reset boundary, which made it
      // NEGATIVE (-34, -37, -1 in the stored runs). A diagnostic that can read
      // as nonsense is worse than no diagnostic: it was briefly used as
      // evidence. Do not reset a running counter to fix a phase problem.
      return ctx.demo.hold;
    },
  };
}
