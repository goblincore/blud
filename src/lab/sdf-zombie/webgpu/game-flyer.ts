// src/lab/sdf-zombie/webgpu/game-flyer.ts
//
// The flyers (MotionProfile.flyer, the homunculus) as the game runs them: their fire, its light, and how they end.
//
// A flyer never leaves a corpse. The blow that kills it breaks it: the skull flies apart along the shards its kit is cut
// into (kit-burst.ts), its fire goes up in one burst, and the actor leaves the world on that tick.
import type { GameContext } from './game-context';
import type { Vec3 } from '../types';
import type { ZombieActor } from './actors/contract';
import { fireLights, fireQuads, stepBursts, type BurningSkull, type SkullBurst } from '../skull-fire';
import { createSkullFireView, type SkullFireView } from './skull-fire-view';
import { retireActor } from './game-gib-spawn';
import { eyeOf } from './game-player';
import { setSkullLights } from './rocket-light';

interface Fires { view: SkullFireView; skulls: BurningSkull[]; bursts: SkullBurst[]; seen: Map<number, { at: Vec3; vel: Vec3 }>; clock: number }
const fires = new WeakMap<GameContext, Fires>();

function firesOf(ctx: GameContext): Fires {
  let f = fires.get(ctx);
  if (!f) {
    f = { view: createSkullFireView(), skulls: [], bursts: [], seen: new Map(), clock: 0 };
    ctx.vfx.characterEffects.scene.add(f.view.object);
    fires.set(ctx, f);
  }
  return f;
}

/** How its pieces leave (m/s): out from the middle, on with the way it was flying or was shot, and a little up. */
const SHATTER = { out: 2.6, up: 1.5, carry: 0.35, push: 2.2 } as const;

/** Break it. `from` = where the blow came from. */
export function shatterFlyer(ctx: GameContext, a: ZombieActor, from: Vec3): void {
  const f = firesOf(ctx), root = a.pose().pos;
  const last = f.seen.get(a.id) ?? { at: [root[0], root[1] + 1.4, root[2]] as Vec3, vel: [0, 0, 0] as Vec3 };
  const away: Vec3 = [last.at[0] - from[0], 0, last.at[2] - from[2]], far = Math.hypot(away[0], away[2]) || 1;
  if (ctx.gibs.kitDebris) {
    const left = a.character?.surrenderEquipment((_key, c) => {
      const d: Vec3 = [c[0] - last.at[0], c[1] - last.at[1], c[2] - last.at[2]], r = Math.hypot(...d) || 1;
      return [
        d[0] / r * SHATTER.out + last.vel[0] * SHATTER.carry + away[0] / far * SHATTER.push,
        d[1] / r * SHATTER.out + SHATTER.up,
        d[2] / r * SHATTER.out + last.vel[2] * SHATTER.carry + away[2] / far * SHATTER.push,
      ];
    }, last.at, ctx.demo.seed ^ a.id);
    if (left) ctx.gibs.kitRemains.add(left);
  }
  f.bursts.push({ at: last.at, age: 0, seed: (a.id * 0.7548) % 1 });
  f.seen.delete(a.id);
  retireActor(ctx, a);
  ctx.telemetry.telemetry.event('flyer-shatter', { actor: a.id });
}

/** After the shots of this tick have landed: break the dead ones and place the fire of the rest. */
export function stepFlyers(ctx: GameContext, dt: number): void {
  let any = false;
  for (const a of [...ctx.world.actors]) {
    if (!a.flies) continue;
    any = true;
    const now = a.flight?.();
    if (now) firesOf(ctx).seen.set(a.id, { at: now.at, vel: now.command.vel });
    else if (a.motionFrame()?.collapsed && !a.melting() && !a.tearing()) shatterFlyer(ctx, a, eyeOf(ctx.player.player));
  }
  const f = any ? firesOf(ctx) : fires.get(ctx);
  if (!f || (!any && !f.bursts.length && !f.skulls.length)) return;
  f.clock += dt;
  f.bursts = stepBursts(f.bursts, dt);
  f.skulls = [];
  for (const a of ctx.world.actors) {
    const now = a.flies ? a.flight?.() : null;
    if (now) f.skulls.push({ id: a.id, at: now.at, vel: now.command.vel, glow: now.command.glow });
  }
  const eye = eyeOf(ctx.player.player);
  f.view.sync(fireQuads(f.skulls, f.bursts, eye), f.clock);
  setSkullLights(ctx, fireLights(f.skulls, f.bursts, eye, f.clock));
}
