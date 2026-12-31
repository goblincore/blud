// src/lab/sdf-zombie/webgpu/game-weapon-step.ts
//
// Weapon cooldowns, melee strikes, switching, aim, bob and reticle updates.

import type { GameContext } from './game-context';
import * as THREE from 'three/webgpu';
import { reticleNdc } from './fisheye';
import { fovControlScale } from './game-fov';
import { updateDynamicLens } from './game-render-controls';
import { easeAimToCentre } from './aim-style';
import { approachAngle, approachBob, approachStrafe, bobPose, pivotOffset, shotAim, strafeSpeed01, turnFromAim, viewmodelFrustum, weaponAngles, weaponSlide } from './free-aim';
import { stepDynamite } from './game-dynamite-step';
import { PLAYER, WALK } from './game-player';
import { aimArms, aimFrustum, weaponAimPoint, stepWeaponSlots } from './game-weapon-rig';
import { GUN_REST } from './game-shotgun-rest';

interface WeaponClocks {
  moveDt: number;
  aimDt: number;
  fireDt: number;
  reloadDt: number;
}

export function stepWeapons(ctx: GameContext, dt: number, clocks: WeaponClocks): void {
  const { moveDt, aimDt, fireDt, reloadDt } = clocks;
  ctx.telemetry.telemetry.lap('region', 'tick:weapon-rig-reload');
  ctx.weapon.cooldown = Math.max(0, ctx.weapon.cooldown - fireDt);
  ctx.weapon.flare?.tickCooldown(fireDt);
  ctx.weapon.melter?.tickCooldown(fireDt);
  ctx.weapon.rod?.tick(fireDt);
  ctx.weapon.axe?.tick(fireDt);
  ctx.weapon.chainsaw?.tick(fireDt);
  ctx.weapon.launcher?.tick(reloadDt);   // its cycle is mostly the reload (bullet time reloadScale)
  ctx.weapon.recoilPitch *= Math.exp(-9 * fireDt);
  // ——— FREE AIM ————————————————————————————————————————————————————
  // The reticle only turns the camera once it is shoved past the dead zone;
  // inside it, aiming is free and the world stays put. While strafing the
  // zone fades out (FREE_AIM.strafeDeadzoneScaleX) so the reticle steers the
  // camera like a stick -- how circle-strafing is done -- and the gun aims at
  // the centre instead (shotAim). The strafe envelope is updated in the
  // walk-bob block below from this frame's displacement, so it lags one frame,
  // far inside its own smoothing.
  const strafeScale = fovControlScale(ctx.player.centerFovDeg, ctx.player.strafePct);
  if (ctx.player.freeAimOn) {
    const turnScale = fovControlScale(ctx.player.centerFovDeg, ctx.player.turnPct);
    const zone = ctx.weapon.controls[ctx.weapon.slotState.target].deadzonePct / 100;
    const turn = turnFromAim(ctx.weapon.aim, aimDt * turnScale, ctx.player.strafeAmount, zone);
    ctx.player.player.yaw += turn.yaw;
    ctx.player.player.pitch = Math.min(PLAYER.pitchLimit,
      Math.max(-PLAYER.pitchLimit, ctx.player.player.pitch + turn.pitch));
  } else {
    // MOUSELOOK (the shotgun's style, or G off — aim-style.ts): the crosshair belongs at the centre. A reticle left
    // off-centre by a switch out of free aim eases home; the gun, crosshair and shot all follow it, the camera does
    // not move, so the hand-over has no jump. At the centre this is a no-op.
    ctx.weapon.aim = easeAimToCentre(ctx.weapon.aim, aimDt);
  }
  if (ctx.player.dynamicFov) {
    const { vel, yaw } = ctx.player.player;
    const lateral = strafeSpeed01(vel[0], vel[2], yaw, 1, WALK.mps * strafeScale);
    updateDynamicLens(ctx, lateral, aimDt);
  }
  {
    // The gun follows the SHOT aim, not the steering reticle: the same point
    // standing still, pulled to the centre while strafing. Through the view
    // model's own FOV scale, or the barrel points short of the reticle by
    // exactly that scale (free-aim.ts viewmodelFrustum).
    const shot = weaponAimPoint(ctx);
    const vf = viewmodelFrustum(aimFrustum(ctx), ctx.weapon.fovRig?.scale.x ?? 1);
    // Off-centre in mouselook only while easing home (above), so the lean eases out with it.
    const aimed = ctx.player.freeAimOn || shot.x !== 0 || shot.y !== 0;
    const w = aimed ? weaponAngles(shot, vf) : { yawDeg: 0, pitchDeg: 0 };
    ctx.weapon.yawDeg = approachAngle(ctx.weapon.yawDeg, w.yawDeg, aimDt);
    ctx.weapon.pitchDeg = approachAngle(ctx.weapon.pitchDeg, w.pitchDeg, aimDt);
    // ...and the weapon CARRIES across the frame as well as turning. Rotation
    // alone pins the grip near screen centre at every reticle position --
    // that is what pivoting about the grip means -- so the gun read as bolted
    // to the camera with a hinged barrel (owner report). approachAngle is a
    // plain exponential catch-up, so it smooths metres as happily as degrees.
    const s = aimed ? weaponSlide(shot) : { x: 0, y: 0 };
    ctx.weapon.slideXm = approachAngle(ctx.weapon.slideXm, s.x, aimDt);
    ctx.weapon.slideYm = approachAngle(ctx.weapon.slideYm, s.y, aimDt);
  }
  // WALK BOB, driven by distance rather than time so it stays locked to the
  // stride when the player speeds up, slows down or stops.
  {
    const pos = ctx.player.player.pos;
    const dx = pos[0] - ctx.player.prevPlayerPos[0], dz = pos[2] - ctx.player.prevPlayerPos[2];
    const step = Math.hypot(dx, dz);
    ctx.player.strafeAmount = approachStrafe(ctx.player.strafeAmount,
      strafeSpeed01(dx, dz, ctx.player.player.yaw, moveDt, WALK.mps * strafeScale), moveDt);
    ctx.player.prevPlayerPos = [pos[0], pos[1], pos[2]];
    // Scaled by the live speed setting, so the gun keeps the default walk's cadence at any speed.
    ctx.player.bobDistance += step * (PLAYER.walkSpeed / WALK.mps);
    const speed01 = moveDt > 0 ? Math.min(1, step / moveDt / WALK.mps) : 0;
    ctx.player.bobAmount = approachBob(ctx.player.bobAmount, speed01, moveDt);
  }
  if (ctx.weapon.aimRig) {
    const b = bobPose(ctx.player.bobDistance, ctx.player.bobAmount);
    const yaw = THREE.MathUtils.degToRad(ctx.weapon.yawDeg);
    const pitch = THREE.MathUtils.degToRad(ctx.weapon.pitchDeg);
    const roll = THREE.MathUtils.degToRad(b.rollDeg);
    // ROTATE ABOUT THE GRIP, not about the eye. Without this offset the rig
    // pivots on the player's head and the weapon leaves the frame the moment
    // it points anywhere near the edge of the viewport. Roll (the walk bob)
    // has to be passed too -- it is small alone but combines with yaw/pitch
    // under Three.js's 'XYZ' Euler order in a way pivotOffset must match.
    const o = pivotOffset(GUN_REST.pos, pitch, yaw, roll);
    // Bob + pivot correction + the aim slide. Order does not matter (they are
    // all translations) but the roles do: `o` holds the grip STILL under the
    // rotation, and the slide is what then carries that held grip across the
    // frame. Without the slide the two cancel to a gun that only ever nods.
    ctx.weapon.aimRig.position.set(
      b.x + o.x + ctx.weapon.slideXm,
      b.y + o.y + ctx.weapon.slideYm,
      o.z,
    );
    ctx.weapon.aimRig.rotation.set(pitch, yaw, roll);
    // The rig just moved; the shoulders did not. Re-aim the arms at them.
    aimArms(ctx);
  }
  // Weapon slots + the dynamite, AFTER the rig has been placed for this frame
  // (the holster travel is a local transform on gunRig/bundleRig, so it does
  // not care where the rig is — but the burst sprites the dynamite spawns are
  // world-space and want the frame's final camera).
  stepWeaponSlots(ctx, fireDt);
  ctx.weapon.pistol?.tick(fireDt, reloadDt * ctx.weapon.reloadSpeed);
  ctx.weapon.machinegun?.tick(fireDt, reloadDt * ctx.weapon.reloadSpeed);
  ctx.weapon.pump?.tick(fireDt, reloadDt * ctx.weapon.reloadSpeed);
  // The flail, after the rig AND the holster are placed (game-flail.ts).
  ctx.weapon.flail?.tick(fireDt);
  // The head damage model after the flail (actors stepped earlier this frame,
  // so the dangling eye follows this frame's pose).
  ctx.weapon.headDamage?.tick(dt);
  stepDynamite(ctx, dt);
  if (ctx.player.reticleEl) {
    const crosshair = ctx.weapon.controls[ctx.weapon.slotState.live].crosshair;
    const visible = !(ctx.player.reticleHidden ?? !crosshair) && !ctx.world.sequence?.started;
    if (ctx.player.centreDot && ctx.player.centreDot.hidden === visible) ctx.player.centreDot.hidden = !visible;
    ctx.player.reticleEl.style.display = visible ? 'block' : 'none';
    {
      // Position against the CANVAS, not the window. Percent-of-viewport put
      // the reticle outside the render area whenever the canvas did not fill
      // the page -- so the thing marking where you are aiming sat somewhere
      // you could not shoot.
      const r = ctx.boot.canvas.getBoundingClientRect();
      // Through the LENS. The fisheye moves the world under the crosshair,
      // so the crosshair rides the inverse map or it stops marking where
      // the shot lands. Pushed outward, because the centre is magnified.
      // Lens off (k = 0) returns `aim` unchanged — this is the old line.
      // The crosshair marks the SHOT aim; while strafing that is pulled to the
      // centre, and the faint steering cursor marks where the reticle that
      // turns the camera actually is.
      const shot = weaponAimPoint(ctx);
      const p = reticleNdc(shot, ctx.render.postAa.lens);
      ctx.player.reticleEl.style.left = `${r.left + r.width * (0.5 + p.x * 0.5)}px`;
      ctx.player.reticleEl.style.top = `${r.top + r.height * (0.5 - p.y * 0.5)}px`;
      if (ctx.player.steerEl && !ctx.player.freeAimOn) {
        ctx.player.steerEl.style.display = 'none';   // mouselook: the mouse steers the camera, there is no cursor
      } else if (ctx.player.steerEl) {
        // Shown only once it has come apart from the crosshair, fading in
        // with the separation so it never pops.
        // The steering dot marks strafe separation only. Don't draw a second cursor during a saw bite.
        const raw = shotAim(ctx.weapon.aim, ctx.player.strafeAmount);
        const apart = Math.hypot(ctx.weapon.aim.x - raw.x, ctx.weapon.aim.y - raw.y);
        const alpha = Math.min(1, apart / 0.08) * 0.6;
        const q = reticleNdc(ctx.weapon.aim, ctx.render.postAa.lens);
        ctx.player.steerEl.style.display = alpha > 0.01 && visible ? 'block' : 'none';
        ctx.player.steerEl.style.opacity = alpha.toFixed(3);
        ctx.player.steerEl.style.left = `${r.left + r.width * (0.5 + q.x * 0.5)}px`;
        ctx.player.steerEl.style.top = `${r.top + r.height * (0.5 - q.y * 0.5)}px`;
      }
    }
  }
}
