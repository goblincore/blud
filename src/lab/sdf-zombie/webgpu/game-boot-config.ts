// src/lab/sdf-zombie/webgpu/game-boot-config.ts
//
// Initialize the loop controller, deterministic seed, tuning, loader and renderer choice.

import { parseIntParam } from './boot-params';
import { GameTelemetry } from './game-telemetry';
import { setPipelineLogEnabled } from './pipeline-log';
import { createLoopController } from './warm-gate';
import { applyBulletTimeTuning, bulletTimeFromParams } from '../bullet-time';
import { adrenalineFromParams, applyAdrenalineTuning } from '../adrenaline';
import { setWalkSpeed } from './game-player';
import { setRngSeed } from './rng';
import { resolveGameBootMode } from './game-deferred-renderer';
import { setLoader } from './game-loader-status';
import type { GameContext } from './game-context';

export function configureBoot(ctx: GameContext): void {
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

  // WALK SPEED (?walk=6.5, m/s): written by Esc > Debug > Player speed.
  setWalkSpeed(Number(ctx.boot.seedSearch.get('walk')));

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
}
