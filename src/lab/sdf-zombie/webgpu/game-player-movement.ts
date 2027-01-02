// src/lab/sdf-zombie/webgpu/game-player-movement.ts
//
// Player movement, autopilot and carrying freshly fired shots along with the player.

import type { GameContext } from './game-context';
import type { Vec3 } from '../types';
import { loopBlocksInput } from './game-loop';
import { PLAYER, stepPlayer, type MoveInput } from './game-player';
import { airScaleAt } from '../bullet-time';
import { carryFreshShots } from './game-weapon';
import { fovControlScale } from './game-fov';

export function stepPlayerMovement(ctx: GameContext, moveDt: number, held: readonly string[]): void {
  let input: MoveInput = ctx.player.holdPlayerPose
    ? { x: 0, z: 0, jump: false }
    : {
      x: (held.includes('KeyD') ? 1 : 0) - (held.includes('KeyA') ? 1 : 0),
      z: (held.includes('KeyW') ? 1 : 0) - (held.includes('KeyS') ? 1 : 0),
      jump: held.includes('Space'),
    };
  // Normalize diagonals before slowing only the lateral component. This
  // keeps W+D's forward speed unchanged and leaves scripted pulls alone.
  const lateral = fovControlScale(ctx.player.centerFovDeg, ctx.player.strafePct);
  if (input.x && lateral < 1) {
    const length = Math.hypot(input.x, input.z);
    input.x *= lateral / length;
    input.z /= length;
  }
  if (ctx.player.autopilot && !ctx.player.holdPlayerPose) {
    const dx = ctx.player.autopilot.x - ctx.player.player.pos[0];
    const dz = ctx.player.autopilot.z - ctx.player.player.pos[2];
    if (Math.hypot(dx, dz) < 0.25) {
      ctx.player.autopilot = null;
      input = { x: 0, z: 0, jump: false };
    } else if (ctx.player.strafeT > 0) {
      ctx.player.strafeT -= moveDt;
      input = { x: ctx.player.strafeDir, z: 0.2, jump: false };
    } else {
      ctx.player.player.yaw = Math.atan2(dx, -dz);
      input = { x: 0, z: 1, jump: false };
    }
    if (ctx.player.lastWalkPos
      && Math.hypot(ctx.player.player.pos[0] - ctx.player.lastWalkPos[0], ctx.player.player.pos[2] - ctx.player.lastWalkPos[1]) < 0.02) {
      ctx.player.stuckT += moveDt;
      if (ctx.player.stuckT > 0.5) {
        // Strafe AWAY from whatever is ahead: nearest zombie within 1.2 m
        // in front picks the side; walls just get the fallback flip.
        const sy = Math.sin(ctx.player.player.yaw), cy = Math.cos(ctx.player.player.yaw);
        let bestLat: number | null = null;
        let bestFwd = Infinity;
        for (const a of ctx.world.actors) {
          const ox = a.pose().pos[0] - ctx.player.player.pos[0];
          const oz = a.pose().pos[2] - ctx.player.player.pos[2];
          const fwdDist = ox * sy - oz * cy;
          const lat = ox * cy + oz * sy;
          if (fwdDist > 0 && fwdDist < 1.2 && Math.abs(lat) < 0.9 && fwdDist < bestFwd) {
            bestFwd = fwdDist;
            bestLat = lat;
          }
        }
        ctx.player.strafeDir = bestLat !== null ? (bestLat > 0 ? -1 : 1) : -ctx.player.strafeDir;
        ctx.player.strafeT = 0.8;
        ctx.player.stuckT = 0;
      }
    } else {
      ctx.player.stuckT = 0;
    }
    ctx.player.lastWalkPos = [ctx.player.player.pos[0], ctx.player.player.pos[2]];
  }
  // Zombies are soft obstacles: one fat AABB each, rebuilt per frame.
  const zombieBoxes = ctx.world.actors.filter(a=>!a.motionFrame()?.collapsed && !a.flies && !a.offFloor?.()).map(a => {
    const p = a.pose().pos;
    // From the body's feet (its floor; 0 on room levels, so 0 .. 1.8 exactly as before).
    return { min: [p[0] - 0.35, p[1], p[2] - 0.35] as Vec3, max: [p[0] + 0.35, p[1] + 1.8, p[2] + 0.35] as Vec3 };
  });
  // THE CHAINSAW'S PULL (game-chainsaw.ts pull(), chainsaw/cut.ts SAW_CUT.pull): a biting saw draws the player in, as
  // forward MOVE INTENT, so the step below collides it like a walk (walls, the body's own box). From last tick's bite.
  // Before the two things that zero the input, so they zero the pull too: a held player pose (the seams' stance:
  // `input` starts at zero for it above) and the loop's block below.
  const sawPull = ctx.player.holdPlayerPose ? 0 : ctx.weapon.chainsaw?.pull() ?? 0;
  if (sawPull > 0) input = { ...input, z: Math.min(1, input.z + sawPull) };
  if (loopBlocksInput(ctx)) input = { x: 0, z: 0, jump: false };   // dead or done
  const preStep = [...ctx.player.player.pos] as Vec3;
  // Bullet time's shootdodge hang: the jump eases from the walk's pace into the apex hang (BULLET_TIME.airScale)
  // and back out for the landing (airScaleAt).
  stepPlayer(ctx.player.player, input, moveDt, [...ctx.world.colliders, ...zombieBoxes], ctx.world.level.ground,
    airScaleAt(ctx.player.bulletTime.intensity, ctx.player.player.vel[1], ctx.player.player.grounded, PLAYER.jumpSpeed));
  // This tick's shots left the muzzle where last frame's camera put it; the
  // camera follows the step, so the shots must too (carryFreshShots).
  carryFreshShots(ctx.weapon.pellets, [
    ctx.player.player.pos[0] - preStep[0], ctx.player.player.pos[1] - preStep[1], ctx.player.player.pos[2] - preStep[2],
  ]);
}
