// src/lab/sdf-zombie/fireball.ts
//
// The imp's FIREBALL (characters/imp.blob) and its THROW. Plain data like bile.ts and rockets.ts: no three, no clock
// of its own, no world of its own; game-tick steps it with the world's segment tests and draws it as a tinted tracer,
// and enemy-mind.ts makeImpMind decides when to throw.
//
// WHY NOT THE ROCKET. The teratoma's fireball is the warbull's rocket: a 9 m/s warhead whose blast is the dynamite's
// (45 at the centre, gibs, concussion). An imp throws often, from a body that is quick on its feet, so its fireball is
// a lighter thing: a ball of fire flung straight from the hand, faster than the rocket (it is thrown, and an imp is a
// skirmisher) but still slow enough to read and sidestep across a room, which hurts on a direct hit and singes on a
// near miss. It bursts on whatever it touches and harms only the player (the zombie mind's teammates are not its
// targets, and #69's lesson is that monsters must not wound themselves with their own blasts).
//
// THE LOOK is ember-ball.ts: the fire building in the palm, the ball, its trail and its impact.
//
// THE THROW. The fireball builds in the open right palm (MotionProfile.palm) and leaves from it: the arm
// cocks up and back over the shoulder, whips forward overhand, and the ball flies on the release, from the hand's
// tip (MotionProfile.spit from handTipR), at the player's chest. The arm motion is attack.ts's `throw` arc; the
// beat timings below place the release where that arc's strike carries the hand forward of the shoulder.
import type { Vec3 } from './types';

export const FIREBALL = {
  /** Flight speed, m/s: quicker than the rocket's 9, slower than any round; ~0.9 s across a 10 m room. */
  speed: 11,
  /** A slight droop, m/s^2: a thrown ball, not a laser. Aimed with it allowed for (fireballVelocity). */
  gravity: 1.5,
  /** Drawn and collision radius, m. */
  radius: 0.085,
  /** Seconds before it can hit anything (it leaves from inside the hand). */
  armSec: 0.08,
  /** Gone after this long in flight, s. */
  maxAge: 2.5,
  /** Player damage on a direct hit (player-vitals.ts scale: a zombie bite is 10, a sword hit 15, a rocket 45). */
  playerDamage: 14,
  /** A burst within this distance of the player's middle that missed still singes, for this much. */
  splashRadius: 0.9,
  splashDamage: 5,
} as const;

/** The throw's beats and the imp mind's ranged tuning (enemy-mind.ts makeImpMind). */
export const IMP_TUNING = {
  /** The whole throw, s, on attack.ts THROW_TUNING's beats: a 0.48 s cock (the telegraph), a 0.11 s whip, the
   *  follow-through, the recovery. */
  throwSec: 1.15,
  /** The phase the ball leaves the hand: late in the strike (0.42-0.52), the arm whipped forward past the shoulder. */
  fireAt: 0.49,
  /** It throws at a player between these distances (m) it can see, every cooldown seconds, the first after `first`.
   *  Inside `min` it closes and claws instead. */
  band: { min: 2.6, max: 16 },
  cooldown: 1.9,
  first: 0.8,
} as const;

/** THE TALLOW'S VOLLEY (enemy-mind.ts makeTallowMind): both arm-cannons braced level (attack.ts 'brace', on
 *  BRACE_TUNING's beats) and four fireballs, alternating right and left, through the hold. Slower and longer than the
 *  imp's throw, with a longer telegraph (the raise), from further away. */
export const TALLOW_VOLLEY = {
  /** The whole brace, s: a 0.84 s raise (the telegraph), the hold, the lowering. */
  braceSec: 2.8,
  /** The phases the shots leave at, and from which cannon: right, left, right, left through the hold (0.34-0.85). */
  shots: [{ at: 0.40, side: 'R' }, { at: 0.52, side: 'L' }, { at: 0.64, side: 'R' }, { at: 0.76, side: 'L' }] as const,
  /** It fires at a player between these distances (m) it can see; inside `min` it closes and clubs instead. */
  band: { min: 3.0, max: 18 },
  cooldown: 2.6,
  first: 1.2,
  /** Each shot's direct-hit damage (owner, 2026-11-15, after the arena: four imp-strength 14s were 56 a volley, more
   *  than a rocket's 45, and two volleys killed a player standing still). 9: a full volley is 36, its singe 3. */
  shotDamage: 9,
  /** Each shot's muzzle blast (game-spawn.ts): a flash of light and a smoke plume (muzzle-smoke.ts) this far ahead. */
  blast: { aheadM: 0.18 },
} as const;

/** The volley's shot that leaves this frame (prevPhase -> phase crosses its `at`), or null. */
export function volleyShot(prevPhase: number, phase: number): (typeof TALLOW_VOLLEY.shots)[number] | null {
  return TALLOW_VOLLEY.shots.find(s => prevPhase < s.at && phase >= s.at) ?? null;
}

/** The ball leaves this frame (prevPhase -> phase crosses IMP_TUNING.fireAt). */
export function throwFires(prevPhase: number, phase: number): boolean {
  const at = IMP_TUNING.fireAt;
  return prevPhase < at && phase >= at;
}

export interface Fireball {
  pos: Vec3;
  vel: Vec3;
  ageSec: number;
  /** Actor id of the thrower. */
  owner: number;
  /** Direct-hit damage when it is not FIREBALL.playerDamage (the tallow's volley shots); its singe scales with it. */
  damage?: number;
  /** How it draws (game-tick.ts): absent, the imp's small orange ball; 'rocket', the tallow's shell, exhaust flame
   *  and smoke trail (webgpu/rocket-view.ts). Collision is the same ball either way. */
  look?: 'rocket';
  /** How big it is drawn and lights, and its collision is not (the kiln's); absent = 1. */
  size?: number;
}

export interface FireballWorld {
  /** True when the segment crosses solid level geometry (walls, floor, ceiling, furniture). */
  hitsWorld(from: Vec3, to: Vec3): boolean;
  /** True when the segment passes through the player. */
  hitsPlayer(from: Vec3, to: Vec3): boolean;
}

export type FireballCause = 'world' | 'player' | 'age';
export interface Burst { at: Vec3; cause: FireballCause; owner: number; damage?: number;
  /** What its look needs: the velocity it struck with, its drawn size, and whether it was a shell. */
  vel?: Vec3; size?: number; look?: 'rocket' }

/** The launch velocity that carries a ball from `origin` to `target` at FIREBALL.speed under its slight droop: the
 *  straight line, lifted by the drop over the flight time. Pure. */
export function fireballVelocity(origin: Vec3, target: Vec3, speed: number = FIREBALL.speed, g: number = FIREBALL.gravity): Vec3 {
  const d: Vec3 = [target[0] - origin[0], target[1] - origin[1], target[2] - origin[2]];
  const l = Math.hypot(d[0], d[1], d[2]);
  if (l < 1e-6) return [0, 0, speed];
  const t = l / speed;
  const v: Vec3 = [d[0] / t, d[1] / t + 0.5 * g * t, d[2] / t];
  const s = speed / (Math.hypot(v[0], v[1], v[2]) || 1);
  return [v[0] * s, v[1] * s, v[2] * s];
}

export function spawnFireball(origin: Vec3, target: Vec3, owner: number, damage?: number, look?: 'rocket', size?: number): Fireball {
  const b: Fireball = { pos: [...origin] as Vec3, vel: fireballVelocity(origin, target), ageSec: 0, owner };
  if (damage !== undefined) b.damage = damage;
  if (look) b.look = look;
  if (size !== undefined) b.size = size;
  return b;
}

/** Advance every ball one step. Returns the survivors and this step's bursts (at the last free point, so a burst is
 *  never inside a wall). Unarmed balls pass through everything. */
export function stepFireballs(balls: readonly Fireball[], dt: number, world: FireballWorld): { live: Fireball[]; bursts: Burst[] } {
  const live: Fireball[] = [];
  const bursts: Burst[] = [];
  for (const b of balls) {
    // Exact for constant gravity, like bile.ts, so it lands where fireballVelocity aimed it at any frame rate.
    const g = FIREBALL.gravity;
    const vel: Vec3 = [b.vel[0], b.vel[1] - g * dt, b.vel[2]];
    const from = b.pos;
    const to: Vec3 = [from[0] + b.vel[0] * dt, from[1] + b.vel[1] * dt - 0.5 * g * dt * dt, from[2] + b.vel[2] * dt];
    const ageSec = b.ageSec + dt;
    const armed = ageSec >= FIREBALL.armSec;
    const cause: FireballCause | null = !armed ? null
      : world.hitsPlayer(from, to) ? 'player'
        : world.hitsWorld(from, to) ? 'world'
          : ageSec >= FIREBALL.maxAge ? 'age' : null;
    if (cause) {
      const burst: Burst = { at: [...from] as Vec3, cause, owner: b.owner, vel };
      if (b.size !== undefined) burst.size = b.size;
      if (b.look) burst.look = b.look;
      if (b.damage !== undefined) burst.damage = b.damage;
      bursts.push(burst); continue;
    }
    live.push({ ...b, pos: to, vel, ageSec });
  }
  return { live, bursts };
}

/** The player's share of a burst: the full hit when it struck them, a singe when it burst near (within splashRadius
 *  of `playerMid`, the middle of their capsule), else 0. */
export function burstPlayerDamage(burst: Burst, playerMid: Vec3): number {
  const hit = burst.damage ?? FIREBALL.playerDamage;
  if (burst.cause === 'player') return hit;
  const d = Math.hypot(burst.at[0] - playerMid[0], burst.at[1] - playerMid[1], burst.at[2] - playerMid[2]);
  return d <= FIREBALL.splashRadius ? Math.round(FIREBALL.splashDamage * hit / FIREBALL.playerDamage) : 0;
}
