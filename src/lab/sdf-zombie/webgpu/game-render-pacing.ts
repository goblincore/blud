// src/lab/sdf-zombie/webgpu/game-render-pacing.ts
//
// Select background compilation and frame pacing for this boot.

import { createWarmBackgroundTracker } from './warm-background';
import type { GameContext } from './game-context';

export function setupFramePacing(ctx: GameContext): void {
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
}
