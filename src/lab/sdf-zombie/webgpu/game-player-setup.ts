// src/lab/sdf-zombie/webgpu/game-player-setup.ts
//
// Place the player, set up pointer lock and queue keyboard and mouse input for the tick.

import { standingFloor } from './level-ground';
import type { GameContext } from './game-context';

export function setupPlayer(ctx: GameContext, probeWeight: number): void {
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
  // Queue the release through the demo input seam, including a down edge
  // still waiting for its first tick when focus went away.
  const stopAutomatic = () => {
    if (ctx.weapon.slotState?.live === 'machinegun' && !ctx.demo.replayActive) ctx.weapon.pendingMouse.push('x0');
  };
  window.addEventListener('blur', stopAutomatic);
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement !== ctx.boot.canvas) stopAutomatic();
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
  ctx.player.parked = probeWeight;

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
}
