// src/lab/sdf-zombie/webgpu/game-camera-step.ts
//
// Apply view feedback and camera transforms, then synchronize goo and motion blur with the new view.

import type { GameContext } from './game-context';
import { stepHitFeedback } from '../player-hit-feedback';
import type { Vec3 } from '../types';
import { connectionBlobsForSim } from './blood-connections';
import { applyDeathCamera } from './game-loop';
import { eyeOf } from './game-player';
import { gibBlurSubjects } from './game-render-controls';
import { applySequenceCamera } from './game-sequence';
import { applyEmergenceCamera } from './game-emergence';
import { applyCaptureView } from './game-seams-capture-views';
import { applyTrainCamera } from './game-train';
import { stepBulletTimeFx } from './game-bullet-time';

export function stepCamera(ctx: GameContext, aimDt: number): void {
  // Melee hit feedback: the shake offsets the eye (and so the look target,
  // which is taken from `eye` below: the view shakes, it does not swivel);
  // the flash drives the overlay.
  ctx.player.hitFeedback = stepHitFeedback(ctx.player.hitFeedback, aimDt);
  // Bullet time's looks: the projectiles' air wakes (after every projectile stepped), the gore boost, the vignette.
  stepBulletTimeFx(ctx);
  if (ctx.player.hitFlashEl) ctx.player.hitFlashEl.style.opacity = String(ctx.player.hitFeedback.flash * 0.55);
  // THE FLAIL'S IMPACT (flail-impact.ts, published by flail.timeScale):
  // its judder is SUMMED with the hit-feedback shake — x along the view's
  // right, y up — its pitch kick rides next to recoilPitch, and its roll
  // composes like the train's (rotateZ after the look).
  const eye0 = eyeOf(ctx.player.player), shake = ctx.player.hitFeedback.offset;
  const imp = ctx.weapon.impact, yaw = ctx.player.player.yaw;
  const eye: Vec3 = [
    eye0[0] + shake[0] + Math.cos(yaw) * imp.shake[0],
    eye0[1] + shake[1] + imp.shake[1],
    eye0[2] + shake[2] + Math.sin(yaw) * imp.shake[0],
  ];
  ctx.boot.handle.camera.position.set(eye[0], eye[1], eye[2]);
  const viewPitch = ctx.player.player.pitch + ctx.weapon.recoilPitch + imp.pitch;
  const cp = Math.cos(viewPitch);
  ctx.boot.handle.camera.lookAt(
    eye[0] + Math.sin(yaw) * cp,
    eye[1] + Math.sin(viewPitch),
    eye[2] - Math.cos(yaw) * cp,
  );
  if (imp.shake[2] !== 0) ctx.boot.handle.camera.rotateZ(imp.shake[2]);
  // THE FOV PUNCH. camera.fov moves, so the lens is re-synced IN THE SAME
  // BREATH (the CO-INVARIANT at FISHEYE_DEFAULTS.renderFovDeg): the render
  // and centre FOVs both narrow by the punch, the bend stays put. The
  // sdfLayer's cone geometry is left at the base FOV on purpose: a wider
  // cone than the pinched frame needs is conservative (sdf-layer.ts
  // setConeGeometry: a too-NARROW cone is the fatal one), and re-sizing
  // the layer every frame of a 0.27 s punch is not worth it. The render FOV
  // is restored EXACTLY from fovBase when the punch ends.
  if (imp.fovDeg !== imp.fovApplied) {
    if (imp.fovApplied === 0) imp.fovBase = ctx.boot.handle.camera.fov;
    ctx.boot.handle.camera.fov = imp.fovDeg === 0 ? imp.fovBase : imp.fovBase + imp.fovDeg;
    ctx.boot.handle.camera.updateProjectionMatrix();
    const center = ctx.player.dynamicFov?.center ?? ctx.player.centerFovDeg;
    ctx.render.postAa.setLens(ctx.boot.handle.camera.fov, center + imp.fovDeg);
    imp.fovApplied = imp.fovDeg;
  }
  // The train's roll and bob ride on the view only (never the player or collision).
  applyTrainCamera(ctx, ctx.boot.handle.camera);
  applyDeathCamera(ctx, ctx.boot.handle.camera);
  applySequenceCamera(ctx, ctx.boot.handle.camera);
  applyEmergenceCamera(ctx, ctx.boot.handle.camera);
  applyCaptureView(ctx);
  ctx.boot.handle.camera.updateMatrixWorld();

  // Optional impact crown: rebuild from the current event times after the
  // camera is final (its sync takes the camera for parity; geometry is
  // world-space). No-op when the feature is off.
  ctx.panels.impactSplashLayer?.sync(ctx.boot.handle.camera);

  // GOO DENSITY QUADS — pose them from the same sim state, every frame,
  // AFTER the camera is final and before the drawFn composites. The lab
  // has always done this (lab-main: bloodView.sync then gooLayer.sync);
  // the game-page port shipped without it, and that ONE MISSING LINE is
  // why the goo never appeared here.
  //
  // Without sync the InstancedMesh keeps its zeroed instance matrices, so
  // every density quad is degenerate, the field is empty on every frame,
  // and NO threshold can ever be crossed. That is not a look bug with a
  // tuning fix — it is the pass rendering nothing at all, which is exactly
  // what five threshold sweeps and a depth-reconstruction investigation
  // were unknowingly chasing. There is a source tripwire on this call in
  // goo-layer.test.ts; do not remove one without the other.
  //
  // Unconditional, NOT under bleedEnabled like bloodView.sync above: floor
  // splats persist in the sim after bleed is switched off, and the goo
  // draws them. Gating this would freeze the pools mid-frame instead.
  const gooTiming = ctx.telemetry.telemetry.begin();
  // CANDIDATE connections: derived deterministically from the SAME droplet
  // array the sim already owns (no new particles, no new RNG). Set BEFORE
  // sync so the density instancer poses them in the same pass. When the
  // feature is off this clears any stale extras, so the shipped frame is
  // bit-identical again on the very next frame after disabling it.
  ctx.goo.layer?.setExtraBlobs(ctx.goo.connectionsEnabled
    ? connectionBlobsForSim(ctx.vfx.bloodSim.droplets, {
      enableStrands: ctx.goo.strandsEnabled, enableSheets: ctx.goo.sheetsEnabled,
    })
    : []);
  // SHUTTER BLUR PARTITION: when on, this sync poses only the sharp
  // remainder (pools/guts/leftover drops). The selected airborne partition is
  // posed and shaded later by the capture stage, exactly once. When off this
  // clears the selection, so the frame is the shipped fused goo.
  ctx.panels.shutterGame?.poseSharp();
  // The blood shutter's targets need the goo density size, which boot's prewarm can run before: until it lands,
  // this (outside post-aa's callback) allocates, primes and warms them (shutter-game-layer prewarm; a no-op after).
  if (ctx.render.postAa) ctx.panels.shutterGame?.prewarm(ctx.render.postAa.captureTarget);
  ctx.goo.layer?.sync(ctx.vfx.bloodSim, ctx.boot.handle.camera);
  // GIB SHUTTER PARTITION: lift this frame's moving pieces onto the blur
  // layer BEFORE the base scene renders (the draw callback follows this tick),
  // so the capture's clean background has no selected gib in it. When the
  // switch is off the list is empty and every mesh is put back where it was.
  // THE FLAIL rides the same layer (spike-flail Task 28): its ball and chain segments while a swing is
  // live and fast. Its subjects come from this tick's drawn chain and the camera placed above, so it runs
  // here, after the camera is final and before select(). Flail pieces go FIRST (the layer keeps the first
  // GIB_BLUR_MAX_PIECES). Called even with the switch off, so its prior stays one frame old.
  const flailBlur = ctx.weapon.flail?.blurSubjects() ?? [];
  if (ctx.gibs.shutter) {
    ctx.gibs.shutter.select(ctx.gibs.shutter.enabled ? [...flailBlur, ...gibBlurSubjects(ctx)] : []);
    if (!ctx.gibs.shutter.enabled) ctx.gibs.blurPrevKeys = new Set();
  }
  ctx.telemetry.telemetry.end('goo-sync', gooTiming);
  ctx.telemetry.telemetry.lap('region', 'tick:tail');
}
