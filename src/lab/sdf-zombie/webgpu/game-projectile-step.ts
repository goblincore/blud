// src/lab/sdf-zombie/webgpu/game-projectile-step.ts
//
// Advance enemy rounds, rockets, barrels, bile and fireballs.

import type { GameContext } from './game-context';
import { blastPlayerDamage, stepRockets } from '../rockets';
import { BILE, stepBile } from '../bile';
import { FIREBALL, burstPlayerDamage, stepFireballs } from '../fireball';
import type { Vec3 } from '../types';
import { segmentHitsBox } from './game-actor';
import { detonateAt } from './game-dynamite-step';
import { igniteExplosionLight } from './game-dynamite-throw';
import { scaleBurstVisual } from './game-wound-vfx';
import { blastShielded, ceilingAt } from './game-hit-trace';
import { damagePlayer } from './game-loop';
import { PLAYER } from './game-player';
import { expired, stepProjectiles } from './game-weapon';
import { spawnBurstStandIn } from './game-weapon-rig';
import { VITALS, segmentHitsCapsule } from './player-vitals';
import { sectorWorldHit } from './game-projectile-world';

export function stepEnemyProjectiles(ctx: GameContext, dt: number): void {
  ctx.telemetry.telemetry.lap('region', 'tick:post-hits');
  // SOLDIER PELLETS SIT OUTSIDE 'projectiles-and-hits' ON PURPOSE — see
  // the same argument at 'body-step'. This is work that did not exist when
  // that counter was calibrated on main, and quietly folding it in would
  // make new readings incomparable to recorded ones.
  // SOLDIER PELLETS: stepped, culled and drawn — never traced. Uses the
  // same integrator as the player's (semi-implicit Euler, gravity before
  // move); hand-rolling a second one would let the two drift apart.
  const soldierFrom = ctx.weapon.soldierPellets.map(p => [...p.pos] as Vec3);
  stepProjectiles(ctx.weapon.soldierPellets, dt);
  // BARRELS (plan 3b Task 14): the drums' own boxes, left out of the collider test below — the drum test
  // (segmentHit, the upright cylinder) is their collision for an enemy round, so a round meets a drum once.
  const drumBoxes = ctx.world.barrels ? new Set(ctx.world.barrels.liveBoxes()) : null;
  for (let i = ctx.weapon.soldierPellets.length - 1; i >= 0; i--) {
    const p = ctx.weapon.soldierPellets[i]!;
    // Sector levels: a wall, floor or ceiling cuts the segment; the player in front of it still
    // takes the round, behind it is safe (null on room levels: the segment as before). The first
    // step starts at the shooter's eye (launchFrom, set at the trigger on sector levels only), so a
    // point-blank muzzle past a wall line cannot fly on beyond it.
    const start = p.launchFrom ?? soldierFrom[i]!;
    p.launchFrom = undefined;
    const wall = sectorWorldHit(ctx, start, p.pos);
    let end = wall ? wall.point : p.pos;
    // BARRELS: the cut segment's first standing drum cuts it again, at the contact point on the drum; a level
    // box or the player in front of the drum still takes the round (the tests below run on the cut segment).
    const spent = expired(p, !!ctx.world.level.def?.sectors);
    const drum = spent ? null : ctx.world.barrels?.segmentHit(start, end, 0.02) ?? null;
    if (drum) end = drum.point;
    const boxed = !spent && ctx.world.colliders.some(box => !drumBoxes?.has(box) && segmentHitsBox(start, end, box));
    if (spent || boxed) {
      if (boxed) ctx.vfx.damageMarks?.round(p, start, end, true, 'round');
      ctx.weapon.soldierPellets.splice(i, 1);
    } else if (segmentHitsCapsule(start, end, ctx.player.player.pos, PLAYER.radius, PLAYER.height)) {
      // The game loop: soldier pellets and cultist rounds hit the player (never actors).
      damagePlayer(ctx, VITALS.soldierPellet, 'pellet');
      ctx.weapon.soldierPellets.splice(i, 1);
    } else if (drum) {
      ctx.world.barrels!.hit(drum.id, 'round', drum.point);
      ctx.weapon.soldierPellets.splice(i, 1);
    } else if (wall) {
      ctx.vfx.damageMarks?.round(p, start, end, true, 'round');
      ctx.weapon.soldierPellets.splice(i, 1);
    } else ctx.vfx.damageMarks?.round(p, start, end, false, 'round');
  }
  // ROCKETS (the warbull, rockets.ts): slow warheads that detonate on the
  // first thing they touch through the DYNAMITE path (detonateAt), so an
  // actor caught in one takes a bundle's wounds and gibs, and the player
  // takes the falloff share. Stepped here, after the actors, like the
  // pellets above; actors are coarse capsules at their feet.
  if (ctx.weapon.rockets.length) {
    const pp = ctx.player.player.pos;
    const stepped = stepRockets(ctx.weapon.rockets, dt, {
      hitsWorld: (from, to) => (ctx.world.level.def?.sectors ? sectorWorldHit(ctx, from, to) !== null
        : to[1] <= 0.02 || to[1] >= ceilingAt(ctx, to[0], to[2]))
        || ctx.world.colliders.some(box => segmentHitsBox(from, to, box)),
      hitsPlayer: (from, to) => segmentHitsCapsule(from, to, pp, PLAYER.radius, PLAYER.height),
      hitsActor: (from, to, owner, armed) => ctx.world.actors.some(a =>
        (armed || a.id !== owner) && segmentHitsCapsule(from, to, a.pose().pos, 0.45, 2.0)),
    });
    ctx.weapon.rockets = stepped.live;
    for (const d of stepped.detonations) {
      ctx.telemetry.telemetry.event('rocket-detonate', { cause: d.cause, owner: d.owner, x: d.at[0], y: d.at[1], z: d.at[2] });
      // The firer is spared its own blast (detonateAt's spareActorId): a point-blank shot no longer self-destructs.
      detonateAt(ctx, d.at, false, undefined, d.owner);
      const centre: Vec3 = [pp[0], pp[1] + PLAYER.height * 0.5, pp[2]];
      const hurt = blastPlayerDamage(Math.hypot(pp[0] - d.at[0], pp[1] + PLAYER.height * 0.5 - d.at[1], pp[2] - d.at[2]));
      // Sector levels (plan 3b review): the player behind sector geometry from the blast takes nothing, as a
      // barrel's blast (blastShielded is always false on room levels: the old rule there).
      if (hurt > 0 && !blastShielded(ctx, d.at, centre)) damagePlayer(ctx, hurt, 'blast');
    }
  }
  // BARRELS (plan 3b, sector levels only): fuses burn, lit drums go up through the dynamite blast and chain.
  ctx.world.barrels?.step(dt);
  // BILE (the gibbet's squirt, bile.ts): lobbed globs under gravity that
  // splash on the first thing they touch; only the player takes damage.
  if (ctx.weapon.bile.length) {
    const pp = ctx.player.player.pos;
    const stepped = stepBile(ctx.weapon.bile, dt, {
      hitsWorld: (from, to) => (ctx.world.level.def?.sectors ? sectorWorldHit(ctx, from, to) !== null
        : to[1] <= 0.02 || to[1] >= ceilingAt(ctx, to[0], to[2]))
        || ctx.world.colliders.some(box => segmentHitsBox(from, to, box)),
      hitsPlayer: (from, to) => segmentHitsCapsule(from, to, pp, PLAYER.radius + BILE.radius, PLAYER.height),
    });
    ctx.weapon.bile = stepped.live;
    for (const sp of stepped.splashes) {
      ctx.telemetry.telemetry.event('bile-splash', { cause: sp.cause, owner: sp.owner, x: sp.at[0], y: sp.at[1], z: sp.at[2] });
      if (sp.cause === 'player') damagePlayer(ctx, BILE.playerDamage, 'pellet');
    }
  }
  // FIREBALLS (the imp's throw, fireball.ts): flung straight with a slight droop, bursting on the first thing they
  // touch in a small fire flash (the dynamite's burst visual and light at a fraction of its height). Only the player
  // is hurt: a direct hit, or a singe from a burst beside them. Never the thrower or its kin (#69).
  if (ctx.weapon.fireballs.length) {
    const pp = ctx.player.player.pos;
    const stepped = stepFireballs(ctx.weapon.fireballs, dt, {
      hitsWorld: (from, to) => (ctx.world.level.def?.sectors ? sectorWorldHit(ctx, from, to) !== null
        : to[1] <= 0.02 || to[1] >= ceilingAt(ctx, to[0], to[2]))
        || ctx.world.colliders.some(box => segmentHitsBox(from, to, box)),
      hitsPlayer: (from, to) => segmentHitsCapsule(from, to, pp, PLAYER.radius + FIREBALL.radius, PLAYER.height),
    });
    ctx.weapon.fireballs = stepped.live;
    for (const b of stepped.bursts) {
      ctx.telemetry.telemetry.event('fireball-burst', { cause: b.cause, owner: b.owner, x: b.at[0], y: b.at[1], z: b.at[2] });
      const centre: Vec3 = [pp[0], pp[1] + PLAYER.height * 0.5, pp[2]];
      const hurt = burstPlayerDamage(b, centre);
      // A direct hit always lands; a near miss's singe stops at sector geometry, like the rocket's blast.
      if (hurt > 0 && (b.cause === 'player' || !blastShielded(ctx, b.at, centre))) damagePlayer(ctx, hurt, 'blast');
      if (b.cause === 'age') continue;
      // A fist-sized flash, not a bundle's blast: 0.55 m of fire against the dynamite's ~2 m.
      const burst = scaleBurstVisual(ctx, { kind: 'air', at: b.at, heightM: 0.55 });
      igniteExplosionLight(ctx, b.at);
      if (ctx.vfx.explosionVfx) ctx.vfx.explosionVfx.spawn(burst);
      else if (ctx.vfx.burstLayer) ctx.vfx.burstLayer.spawn(burst);
      else spawnBurstStandIn(ctx, burst.at, burst.heightM, burst.kind);
    }
  }
}
