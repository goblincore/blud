// src/lab/sdf-zombie/webgpu/game-projectile-views.ts
//
// Synchronize muzzle smoke and the tracer pools with the surviving projectiles.

import type { GameContext } from './game-context';
import * as THREE from 'three/webgpu';
import { ROCKET } from '../rockets';
import { BILE } from '../bile';
import { FIREBALL } from '../fireball';
import { TRAIL_SMOKE, emitTrailPuff, stepMuzzleSmoke } from './muzzle-smoke';
import { hideRocketsFrom, placeRocket } from './rocket-view';
import { liveRocketLights, updateRocketLightPool } from './rocket-light';
import { drawSpitFires } from './spit-fire';
import { eyeOf } from './game-player';
import { hideTracer, newTracerView, placeTracer } from './game-weapon-rig';

export function syncProjectileViews(ctx: GameContext, dt: number): void {
  // The tallow's muzzle smoke (muzzle-smoke.ts) drifts and faces the camera.
  stepMuzzleSmoke(ctx, dt, ctx.boot.handle.camera);
  // Tracers face the player even on frames without a hit.
  const tracerEye = eyeOf(ctx.player.player);
  while (ctx.weapon.bileViews.length < ctx.weapon.bile.length) {
    const view = newTracerView(ctx);
    // Bile, not fire: the additive tracer tinted a sick yellow-green.
    for (const m of [view.streak, view.ember]) (m.material as THREE.MeshBasicMaterial).color.setRGB(0.55, 0.85, 0.12);
    ctx.weapon.bileViews.push(view);
  }
  for (let k = 0; k < ctx.weapon.bileViews.length; k++) {
    const v = ctx.weapon.bileViews[k]!;
    const b = ctx.weapon.bile[k];
    if (b) placeTracer(ctx, v, { pos: b.pos, vel: b.vel, ageSec: b.ageSec, radius: BILE.radius, kind: 'slug' }, tracerEye);
    else hideTracer(ctx, v);
  }
  while (ctx.weapon.fireballViews.length < ctx.weapon.fireballs.length) {
    ctx.weapon.fireballViews.push(newTracerView(ctx));
  }
  let rockets = 0;
  for (let k = 0; k < ctx.weapon.fireballViews.length; k++) {
    const v = ctx.weapon.fireballViews[k]!;
    const b = ctx.weapon.fireballs[k];
    if (!b) { hideTracer(ctx, v); continue; }
    // A volley ROCKET (the tallow) draws as a shell, an exhaust flame and a nozzle glow (rocket-view.ts), and
    // drops a smoke trail: a puff each time its flight crosses a TRAIL_SMOKE.everySec mark, just behind the tail.
    if (b.look === 'rocket') {
      hideTracer(ctx, v);
      placeRocket(ctx, rockets++, b.pos, b.vel, tracerEye);
      if (Math.floor(b.ageSec / TRAIL_SMOKE.everySec) > Math.floor((b.ageSec - dt) / TRAIL_SMOKE.everySec)) {
        const sp = Math.hypot(b.vel[0], b.vel[1], b.vel[2]) || 1, back = 0.45 / sp;
        emitTrailPuff(ctx, [b.pos[0] - b.vel[0] * back, b.pos[1] - b.vel[1] * back, b.pos[2] - b.vel[2] * back], b.vel);
      }
      continue;
    }
    // The pool is shared with rockets, so the imp's ball sets its colour each step. Fire: the additive tracer
    // pushed to a hot orange.
    for (const m of [v.streak, v.ember]) (m.material as THREE.MeshBasicMaterial).color.setRGB(1.0, 0.45, 0.08);
    placeTracer(ctx, v, { pos: b.pos, vel: b.vel, ageSec: b.ageSec, radius: FIREBALL.radius, kind: 'slug' }, tracerEye);
  }
  hideRocketsFrom(ctx, rockets);
  // ...and light the level as they fly: the mesh pool goes to the rockets nearest the eye.
  updateRocketLightPool(ctx, liveRocketLights(ctx), tracerEye);
  while (ctx.weapon.rocketViews.length < ctx.weapon.rockets.length) {
    ctx.weapon.rocketViews.push(newTracerView(ctx));
  }
  for (let k = 0; k < ctx.weapon.rocketViews.length; k++) {
    const v = ctx.weapon.rocketViews[k]!;
    const r = ctx.weapon.rockets[k];
    // A rocket draws as a fat tracer at its own calibre (placeTracer reads
    // the radius); the slug kind gives it the heavy streak.
    if (r?.look === 'fire') hideTracer(ctx, v);   // drawn below
    else if (r) placeTracer(ctx, v, { pos: r.pos, vel: r.vel, ageSec: r.ageSec, radius: ROCKET.radius, kind: 'slug' }, tracerEye);
    else hideTracer(ctx, v);
  }
  drawSpitFires(ctx, tracerEye);
  while (ctx.weapon.soldierPelletViews.length < ctx.weapon.soldierPellets.length) {
    ctx.weapon.soldierPelletViews.push(newTracerView(ctx));
  }
  for (let k = 0; k < ctx.weapon.soldierPelletViews.length; k++) {
    const v = ctx.weapon.soldierPelletViews[k]!;
    const p = ctx.weapon.soldierPellets[k];
    if (p) placeTracer(ctx, v, p, tracerEye);
    else hideTracer(ctx, v);
  }
  // Sync the mesh pool to the sim list — growing it on demand (the
  // pool is ONLY grown here; fire() must not touch meshes because it
  // runs from an evaluate() with no frame in between).
  while (ctx.weapon.pelletViews.length < ctx.weapon.pellets.length) {
    ctx.weapon.pelletViews.push(newTracerView(ctx));
  }
  for (let k = 0; k < ctx.weapon.pelletViews.length; k++) {
    const v = ctx.weapon.pelletViews[k]!;
    const p = ctx.weapon.pellets[k];
    // A slug is drawn at its own (larger) calibre — placeTracer reads the
    // projectile's radius, so no branch is needed here.
    if (p) placeTracer(ctx, v, p, tracerEye);
    else hideTracer(ctx, v);
  }
}
