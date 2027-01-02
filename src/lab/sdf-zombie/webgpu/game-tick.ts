// src/lab/sdf-zombie/webgpu/game-tick.ts
//
// Schedule one simulation frame in order, from time scaling and input through camera feedback.

import { type GameContext } from './game-context';
import { neutralInput, readInputFrame, updateDemoHud } from './game-demo-record';
import { beginReplayEvents } from './demo-async-gate';
import { stepDisco } from './game-disco';
import { stepDynamicLight } from './game-dynamic-light';
import { stepSectorLight } from './game-sector-light';
import { stepEgg } from './game-egg';
import { stepLoop } from './game-loop';
import { stepOutdoor } from './game-outdoor';
import { applyInputFrame } from './game-player-input';
import { stepSequence } from './game-sequence';
import { stepEmergence } from './game-emergence';
import { restoreCaptureView } from './game-seams-capture-views';
import { lightSteam, stepTrain } from './game-train';
import { stepVoid } from './game-void';
import { scalesAt, stepBulletTime } from '../bullet-time';
import { ADRENALINE, adrenalineDrive, adrenalineScalesAt, combineScales, stepAdrenaline } from '../adrenaline';
import { billboardGib } from './gib-sprites';
import { advance as advanceSimClock } from './sim-clock';
import { stepPlayerMovement } from './game-player-movement';
import { updateActorVisibility } from './actors/visibility';
import { stepActors } from './actors/step';
import { stepWeapons } from './game-weapon-step';
import { stepShotgunPose } from './game-shotgun-pose';
import { stepPelletHits } from './game-pellet-hits';
import { stepEnemyProjectiles } from './game-projectile-step';
import { syncProjectileViews } from './game-projectile-views';
import { stepFlyers } from './game-flyer';
import { stepGibs } from './game-gib-step';
import { stepGameBlood } from './game-blood-step';
import { stepCamera } from './game-camera-step';

export function tick(ctx: GameContext, dt: number) {
  // A capture camera (game-seams-capture-views.ts) was for the last draw only: the sim reads the camera.
  restoreCaptureView(ctx);
  if (ctx.demo.simLocked) return; // render-lock: drawFn still runs; nothing mutates.
  // The step this tick was GIVEN, before any scaling: what the demo recorder
  // stores. A replay calls tick() with it and every scale below is re-derived
  // from the replayed state. Recording a scaled dt (as this did until
  // 2026-11-30) applied the flail's hit-stop twice on replay — and advanced
  // its timers on the already-scaled step — so the first flail hit diverged.
  const tickDt = dt;
  // FLAIL HIT-STOP AND SLOW TAIL: a landed strike nearly freezes the sim for
  // 70-100 ms, then steps the time scale to 0.4 and eases it back to 1
  // (flail-impact.ts timeScale, spec §14.1). Its timers — and the impact
  // feel's view springs — run on the unscaled step.
  dt *= ctx.weapon.flail?.timeScale(dt) ?? 1;
  // BULLET TIME (bullet-time.ts, Q): the WORLD runs on `dt`; the PLAYER on
  // four steps of its own — `moveDt` (walking, autopilot timers, the walk
  // bob), `aimDt` (the view-model's catch-up, the free-aim turn, hit
  // feedback), `fireDt` (cooldown, flash, recoil, weapon switch, melee) and
  // `reloadDt` (the shotgun reload, the launcher) — all scaled from `rdt`,
  // the real step (the ramp eases on it). The recorder stores `tickDt` (the
  // toggle replays from the recorded keys, so the replay re-derives the
  // scales; a replay under a retuned BULLET_TIME differs, like any tuning).
  const rdt = dt;
  // ADRENALINE (adrenaline.ts): the automatic rush a player hit on an enemy sets off (triggered below, in the pellet
  // loop, and by a flail strike). Stepped on the same real dt; per channel the slower of it and bullet time wins.
  // Low health deepens it (adrenaline.ts lowHealthDanger: 35 HP normal .. 20 HP world 0.2), slewed on the same dt.
  const adr = ctx.player.adrenaline;
  stepAdrenaline(adr, rdt, ctx.player.bulletTime.on, ADRENALINE, ctx.world.loop?.vitals.health ?? Infinity);
  const btScales = combineScales(stepBulletTime(ctx.player.bulletTime, rdt),
    scalesAt(ctx.player.bulletTime.intensity), adrenalineScalesAt(adrenalineDrive(adr), ADRENALINE, adr.danger));
  dt *= btScales.world;
  const moveDt = rdt * btScales.move;
  const aimDt = rdt * btScales.aim;
  const fireDt = rdt * btScales.fire;
  const reloadDt = rdt * btScales.reload;
  // The sim clock advances ONLY here, from the step's own dt — never from
  // wall time. This is the single source of "how much simulated time has
  // passed", so every dwell/timer that reads it is reproducible under a
  // replay. See the declaration next to lastSeenMs for the why.
  advanceSimClock(dt);
  ctx.demo.simFrame++;
  stepOutdoor(ctx, dt);
  stepVoid(ctx, dt);
  stepTrain(ctx, dt);
  ctx.world.breath?.step(dt);
  stepDynamicLight(ctx, dt);
  if (ctx.world.sectorFx) stepSectorLight(ctx);
  lightSteam(ctx);
  stepDisco(ctx);
  stepEgg(ctx);
  stepLoop(ctx, dt);
  stepSequence(ctx, dt);
  // The emergence in the Flat (after stepSequence: this step's clock, and the hand-off the step its sequence finishes).
  stepEmergence(ctx, dt);
  ctx.telemetry.telemetry.lap('region', 'tick:input-player');
  // BLAST REFRACTION ages on SIM time, like every other sim clock — never
  // wall time — so a frozen capture advances it exactly one frame per step and
  // an on/off pair at the same frame is a real comparison (post-aa.ts).
  ctx.render.postAa.stepBlastDistort(dt);
  // Billboard the gib sprites. Cheap (a handful of quads) and it has to be per
  // frame: a piece that stops facing the camera vanishes edge-on.
  for (const s of ctx.vfx.spriteBenchSprites) billboardGib(s, ctx.boot.handle.camera);
  ctx.render.segMeshRenderer?.stepDebris(dt);
  // ONE INPUT FRAME PER TICK (stage 3). Live, this snapshots the listeners'
  // accumulated state; replaying, it is the player's next frame. Both go
  // through applyInputFrame, so the input path is identical either way; and
  // while recording, the frame the tick CONSUMED is what gets logged (not a
  // re-read after the fact, which could see a later event).
  const inputFrame = ctx.demo.replayActive ? ctx.player.currentInputFrame : readInputFrame(ctx);
  applyInputFrame(ctx, inputFrame);
  if (ctx.demo.replayActive) {
    // A recorded frame is consumed by exactly ONE tick. Reset to a neutral
    // frame (keeping the last look) so a repeated step — the bench's warmup,
    // say — cannot re-fire the same shot.
    ctx.player.currentInputFrame = neutralInput(ctx, inputFrame);
    ctx.demo.replayFrame++;
    // From boot, worker results are consumed only on the frames the recording
    // consumed them on (demo-async-gate.ts).
    if (ctx.demo.replayFromBoot) beginReplayEvents(ctx.demo, inputFrame.events ?? []);
  } else {
    // The frame the tick CONSUMED, not a re-read after the fact: a live
    // event that lands mid-tick must belong to the next frame, not this one.
    if (ctx.demo.recorder) { ctx.demo.recorder.push({ ...inputFrame, dt: tickDt }); updateDemoHud(ctx); }
  }
  stepPlayerMovement(ctx, moveDt, inputFrame.keys);
  // DOORS (sector levels): after the player's step (its motion triggers them), before the actors step (their travel
  // reads this tick's leaves). A handful of doors, a few dot products each.
  ctx.world.doors?.step(dt);
  ctx.world.lifts?.step(dt);
  ctx.world.closets?.step(dt);

  // Damage transitions use their own clock; frozen pose captures must
  // still show a newly selected preset. Refresh exclusions as it grows.
  for (const a of ctx.world.actors) if (a.advanceWoundPreview(dt)) ctx.render.frozenHullBuilt = false;
  // A head's pop swells on its own clock too (game-actor.ts advanceHeadPop), BEFORE the actors step, so this frame's
  // pose carries this frame's swell; a frozen actor is re-posed by the call itself.
  for (const a of ctx.world.actors) if (a.advanceHeadPop(dt)) ctx.render.frozenHullBuilt = false;
  // The head split's spring (game-head-split.ts), BEFORE the actors step: their step is what asks the split hook, so
  // this frame's pose carries this frame's angle. Outside the wanderFrozen branch: a frozen actor is re-posed by the
  // tick itself.
  ctx.weapon.headSplit?.tick(dt);
  updateActorVisibility(ctx);
  stepActors(ctx, dt);

  stepWeapons(ctx, dt, { moveDt, aimDt, fireDt, reloadDt });
  stepShotgunPose(ctx, dt, fireDt, reloadDt);

  // Player rounds have a separate bullet-time scale. Enemy rounds follow world time.
  ctx.vfx.bulletTrails?.begin(dt);
  stepPelletHits(ctx, rdt * btScales.shot);
  stepEnemyProjectiles(ctx, dt);
  ctx.vfx.bulletTrails?.end();
  ctx.vfx.surfaceHits?.step();
  ctx.vfx.hitLight?.step(ctx);
  ctx.vfx.damageMarks?.step();
  ctx.vfx.wallDebris?.step();
  // The burning skulls: a dead one breaks here, before it can be drawn lying down; the rest get their fire.
  stepFlyers(ctx, dt);
  syncProjectileViews(ctx, dt);

  // Chunk physics and blood share a capped step. Scheduled gibs and melts still use world time.
  const cdt = Math.min(dt, 1 / 30);
  stepGibs(ctx, dt, cdt);
  stepGameBlood(ctx, cdt);
  stepCamera(ctx, aimDt);
}
