// src/lab/sdf-zombie/flyer-brain.ts
//
// THE FLYER'S BRAIN (the homunculus, a burning skull): it drifts round the player, glares, and hurls itself at them.
//
// Pure: no three, no clock, no rng of its own. It owns the body's HEIGHT and velocity and does its own collision, against
// a small world it is handed (FlyerWorld), so the same code flies on a room level and on a sector level.
//
//   drift    circles the player at arm's length and a bit, bobbing. With no player in sight it goes to where it is sent,
//            or idles round its post.
//   windup   THE TELL: it stops, rears back and shakes while the fire in it rises. It follows the player until
//            `lockSec` before the end; from then on the line is fixed, and a sidestep clears it.
//   charge   a straight line at `charge.speed`, which nothing corrects. One hit at most.
//   stunned  it met a wall: thrown back off it, tumbling, its fire nearly out. The best moment to shoot it.
//   recover  it missed, or it hit the player: it coasts to a stop and gathers itself.
//
// Heights are WORLD metres of the skull's centre. Speeds are m/s, times s. Bearings are atan2(x, z), as everywhere.

import type { Vec3 } from './types';

export const FLYER = {
  /** The ball that has to fit: its radius against walls, and what hangs below and stands above its centre (m). */
  body: { radius: 0.3, below: 0.34, above: 0.34 },
  notice: 14,
  drift: {
    speed: 2.6, seek: 4, accel: 6,
    /** It likes to be this far off (m), and circles there. */
    near: 3.6, far: 6,
    /** Over the player's feet (m), and the bob on top. */
    height: 1.55, bob: 0.16, bobHz: 0.55, climb: 1.8,
    /** How often it changes the way it circles (s, lo..hi). */
    turn: [1.6, 3.4] as readonly [number, number],
    /** With nobody about: how fast, and how far from its post. */
    idleSpeed: 0.7, leash: 2.5,
  },
  /** Seconds between charges, lo..hi: a roll, so a group does not come on one beat. */
  wait: [1.1, 2.8] as readonly [number, number],
  /** Sight of the player this long before the first one (lo..hi). */
  first: [0.5, 1.9] as readonly [number, number],
  /** It charges from this far, and its line has to be clear to `short` of them: they may be backed against a wall. */
  band: { min: 1.6, max: 11, short: 0.9 },
  windup: { sec: 0.7, lockSec: 0.14, back: 0.9 },
  charge: {
    /** The player walks at 6.5: it cannot be outrun, only sidestepped. */
    speed: 10.5,
    /** Carries this far past where the player stood (m), and never longer than this (s). */
    past: 3.2, maxSec: 1.7,
    /** Aimed this high over the player's feet. */
    aim: 1.25,
  },
  /** The player as it hits them: a post of this radius, from `low` to `high` over their feet. */
  player: { radius: 0.36, low: 0.25, high: 1.7 },
  hit: { back: 3.6, up: 1.2, sec: 1.0 },
  miss: { sec: 0.85, drag: 3.2 },
  wall: { keep: 0.34, sec: 1.35, drag: 2.6, sink: 0.55 },
  /** A light hit breaks a windup for this long; a heavy one stuns it for this long. */
  flinchSec: 0.45, staggerSec: 0.8,
  /** How bright it burns in each state (0..1). */
  glow: { drift: 0.5, charge: 1, recover: 0.38, stunned: 0.14 },
} as const;

export type FlyerMode = 'drift' | 'windup' | 'charge' | 'stunned' | 'recover';

/** What it can fly through. */
export interface FlyerWorld {
  /** The floor and the ceiling over the disc of its body at (x, z); null = a wall, or off the map. */
  opening(x: number, z: number): { floor: number; ceil: number } | null;
  /** Nothing solid stands between the two points at this height. */
  clear(from: Vec3, to: Vec3): boolean;
}

/** What the body shows (motion/flyer.ts and the fire read it). */
export interface FlyCommand {
  mode: FlyerMode;
  /** 0..1 through the mode; 0 while drifting. */
  phase: number;
  /** World height of the skull's centre. */
  y: number;
  vel: Vec3;
  /** Bearing to face; null = as it is. */
  face: number | null;
  /** Nose up or down to this (rad, + = down), following where it is aimed. */
  aim: number;
  glow: number;
}

export interface FlyerBrain {
  mode: FlyerMode;
  t: number;
  /** How long this mode lasts. */
  sec: number;
  /** World height; null until the first step finds the floor. */
  y: number | null;
  vel: Vec3;
  /** The locked line of the charge (unit). */
  dir: Vec3;
  locked: boolean;
  lockDist: number;
  travelled: number;
  hit: boolean;
  wait: number;
  circle: 1 | -1;
  circleIn: number;
  clock: number;
  glow: number;
  post: readonly [number, number] | null;
  idleBearing: number;
  alert: boolean;
}

export const makeFlyerBrain = (): FlyerBrain => ({
  mode: 'drift', t: 0, sec: 0, y: null, vel: [0, 0, 0], dir: [0, 0, 1], locked: false, lockDist: 0, travelled: 0, hit: false,
  wait: -1, circle: 1, circleIn: 0, clock: 0, glow: FLYER.glow.drift, post: null, idleBearing: 0, alert: false,
});

export interface FlyerInput {
  dt: number;
  self: { x: number; z: number };
  /** The player, `y` at their feet; null = nobody known. */
  player: { x: number; y: number; z: number } | null;
  sight: boolean;
  /** Where the encounter sends it while it cannot see them. */
  goal: Vec3 | null;
  /** Two fresh 0..1 each step. */
  roll: number;
  roll2: number;
  world: FlyerWorld;
}

export interface FlyerOutput {
  brain: FlyerBrain;
  /** How far the root goes this step (x and z; the height is in the command). */
  move: Vec3;
  command: FlyCommand;
  /** It struck the player on this step. */
  contact: boolean;
}

const clamp = (v: number, lo: number, hi: number): number => (hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
const between = ([lo, hi]: readonly [number, number], k: number): number => lo + (hi - lo) * k;
const toward = (v: number, want: number, by: number): number => v + clamp(want - v, -by, by);
/** The longest stride it takes between two looks at the wall (m). */
const STRIDE = 0.12;

/** The heights its centre may have here; null = it does not fit. */
function bandAt(world: FlyerWorld, x: number, z: number): [number, number] | null {
  const o = world.opening(x, z), B = FLYER.body;
  if (!o) return null;
  const lo = o.floor + B.below, hi = o.ceil - B.above;
  return hi >= lo ? [lo, hi] : null;
}

/** How near the segment a..b comes to the player (m, from the post's axis). */
export function playerGap(a: Vec3, b: Vec3, player: { x: number; y: number; z: number }): number {
  const P = FLYER.player, d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const flat = d[0] * d[0] + d[2] * d[2];
  const k = flat < 1e-9 ? 0 : clamp(((player.x - a[0]) * d[0] + (player.z - a[2]) * d[2]) / flat, 0, 1);
  const y = a[1] + d[1] * k, over = Math.max(player.y + P.low - y, y - (player.y + P.high), 0);
  return Math.hypot(a[0] + d[0] * k - player.x, over, a[2] + d[2] * k - player.z);
}

interface Flight { at: Vec3; vel: Vec3; struck: 'x' | 'z' | 'both' | null; contact: boolean }

/** Move along `vel` for dt, looking every STRIDE. A wall turns back the axis it stands across; floor and ceiling are
 *  skimmed along. `player` set: stop at the first touch of them. */
function fly(from: Vec3, vel: Vec3, dt: number, world: FlyerWorld, player: FlyerInput['player']): Flight {
  const n = Math.max(1, Math.ceil(Math.hypot(...vel) * dt / STRIDE)), h = dt / n;
  const reach = FLYER.player.radius + FLYER.body.radius;
  let at = from, v = vel;
  for (let i = 0; i < n; i++) {
    const open = (x: number, z: number): [number, number] | null => {
      const band = bandAt(world, x, z);
      // A step up or a low beam it can skim over or under; anything taller is a wall.
      if (!band || at[1] < band[0] - 0.3 || at[1] > band[1] + 0.3) return null;
      return world.clear(at, [x, at[1], z]) ? band : null;
    };
    const x = at[0] + v[0] * h, z = at[2] + v[2] * h;
    const band = open(x, z);
    if (!band) {
      const sideX = v[0] !== 0 && !open(x, at[2]), sideZ = v[2] !== 0 && !open(at[0], z);
      const both = sideX === sideZ;
      return { at, vel: [both || sideX ? -v[0] : v[0], v[1], both || sideZ ? -v[2] : v[2]], struck: both ? 'both' : sideX ? 'x' : 'z', contact: false };
    }
    const y = at[1] + v[1] * h, held = clamp(y, band[0], band[1]);
    const next: Vec3 = [x, held, z];
    if (held !== y) v = [v[0], 0, v[2]];
    if (player && playerGap(at, next, player) <= reach) return { at: next, vel: v, struck: null, contact: true };
    at = next;
  }
  return { at, vel: v, struck: null, contact: false };
}

const begin = (b: FlyerBrain, mode: FlyerMode, sec = 0): FlyerBrain => ({ ...b, mode, sec, t: 0 });
const rest = (b: FlyerBrain, mode: 'recover' | 'stunned', sec: number, roll: number): FlyerBrain =>
  ({ ...begin(b, mode, sec), wait: between(FLYER.wait, roll), locked: false });

/** It was shot and lived. Heavy: stunned. Light: it loses a windup, and nothing else stops a charge. */
export function hurtFlyerBrain(b: FlyerBrain, heavy: boolean): FlyerBrain {
  if (heavy) return { ...rest(b, 'stunned', FLYER.staggerSec, 0.5), alert: true };
  return b.mode === 'windup' ? { ...rest(b, 'recover', FLYER.flinchSec, 0), alert: true } : { ...b, alert: true };
}

export function stepFlyerBrain(was: FlyerBrain, input: FlyerInput): FlyerOutput {
  const F = FLYER, { self, player, world, roll, roll2 } = input, dt = Math.max(0, input.dt);
  const here = bandAt(world, self.x, self.z);
  let b: FlyerBrain = { ...was, t: was.t + dt, clock: was.clock + dt, post: was.post ?? [self.x, self.z] };
  const floor = here ? here[0] - F.body.below : (b.y ?? F.drift.height) - F.drift.height;
  const y = b.y ?? clamp(floor + F.drift.height, here?.[0] ?? -Infinity, here?.[1] ?? Infinity);
  const at: Vec3 = [self.x, y, self.z];
  const dx = player ? player.x - self.x : 0, dz = player ? player.z - self.z : 0, dist = Math.hypot(dx, dz);
  const sees = !!player && input.sight && dist < F.notice;
  const bearing = Math.atan2(dx, dz);
  if (sees) b.alert = true; else if (!player && !input.goal) b.alert = false;
  const bob = F.drift.bob * Math.sin(2 * Math.PI * F.drift.bobHz * b.clock);

  let vel = b.vel, face: number | null = sees ? bearing : null, aim = 0, glow: number = F.glow.drift, phase = 0, contact = false;
  const line = (): { dir: Vec3; far: number } => {
    const up = player!.y + F.charge.aim - y, far = Math.hypot(dx, up, dz) || 1;
    return { dir: [dx / far, up / far, dz / far], far };
  };

  if (b.mode === 'windup') {
    if (!player && !b.locked) b = begin(b, 'drift');
    else {
      if (!b.locked) {
        const l = line();
        b.dir = l.dir; b.lockDist = l.far;
        if (b.t >= b.sec - F.windup.lockSec) b.locked = true;
      }
      if (b.t >= b.sec) b = { ...begin(b, 'charge', F.charge.maxSec), travelled: 0, hit: false };
    }
  }
  if (b.mode === 'stunned' || b.mode === 'recover') if (b.t >= b.sec) b = begin(b, 'drift');

  if (b.mode === 'drift') {
    if (b.wait < 0 && sees) b.wait = between(F.first, roll);
    b.circleIn -= dt;
    if (b.circleIn <= 0) { b.circleIn = between(F.drift.turn, roll); b.circle = roll2 < 0.5 ? 1 : -1; b.idleBearing += (roll2 - 0.5) * 4; }
    let want: Vec3 = [0, 0, 0], height = floor + F.drift.height;
    if (sees && player) {
      b.wait = Math.max(0, b.wait - dt);
      const ux = dist > 1e-6 ? dx / dist : 0, uz = dist > 1e-6 ? dz / dist : 1;
      const inward = dist > F.drift.far ? 1 : dist < F.drift.near ? -1 : 0, round = inward === 0 ? 1 : 0.5;
      const l = Math.hypot(inward, round), s = F.drift.speed / l;
      want = [(ux * inward - uz * b.circle * round) * s, 0, (uz * inward + ux * b.circle * round) * s];
      height = player.y + F.drift.height;
      if (b.wait <= 0 && dist >= F.band.min && dist <= F.band.max && world.clear(at, [player.x - ux * Math.min(dist, F.band.short), y, player.z - uz * Math.min(dist, F.band.short)])) {
        const l2 = line();
        b = { ...begin(b, 'windup', F.windup.sec), dir: l2.dir, lockDist: l2.far, locked: false };
      }
    } else {
      const to = input.goal;
      const gx = (to ? to[0] : b.post![0]) - self.x, gz = (to ? to[2] : b.post![1]) - self.z, far = Math.hypot(gx, gz);
      if (to ? far > 0.4 : far > F.drift.leash) {
        const s = to ? F.drift.seek : F.drift.idleSpeed;
        want = [gx / far * s, 0, gz / far * s];
        b.idleBearing = Math.atan2(gx, gz);
      } else want = [Math.sin(b.idleBearing) * F.drift.idleSpeed, 0, Math.cos(b.idleBearing) * F.drift.idleSpeed];
      face = Math.atan2(want[0], want[2]);
    }
    if (b.mode === 'drift') {
      const a = F.drift.accel * dt;
      vel = [toward(vel[0], want[0], a), toward(vel[1], clamp((height + bob - y) * 3, -F.drift.climb, F.drift.climb), a * 2), toward(vel[2], want[2], a)];
    }
  }
  if (b.mode === 'windup') {
    phase = Math.min(1, b.t / b.sec);
    const a = F.drift.accel * 2 * dt, back = F.windup.back * (1 - phase);
    vel = [toward(vel[0], -b.dir[0] * back, a), toward(vel[1], 0, a), toward(vel[2], -b.dir[2] * back, a)];
    face = Math.atan2(b.dir[0], b.dir[2]);
    aim = -Math.asin(clamp(b.dir[1], -1, 1));
    glow = F.glow.drift + (F.glow.charge - F.glow.drift) * phase;
  } else if (b.mode === 'charge') {
    phase = Math.min(1, b.t / b.sec);
    vel = [b.dir[0] * F.charge.speed, b.dir[1] * F.charge.speed, b.dir[2] * F.charge.speed];
    face = Math.atan2(b.dir[0], b.dir[2]);
    aim = -Math.asin(clamp(b.dir[1], -1, 1));
    glow = F.glow.charge;
  } else if (b.mode === 'stunned' || b.mode === 'recover') {
    phase = b.sec > 0 ? Math.min(1, b.t / b.sec) : 1;
    const hurt = b.mode === 'stunned', k = Math.exp(-(hurt ? F.wall.drag : F.miss.drag) * dt);
    const height = (here ? floor : y - F.drift.height) + F.drift.height - (hurt ? F.wall.sink * Math.sin(Math.PI * phase) : 0);
    vel = [vel[0] * k, toward(vel[1] * k, clamp((height - y) * 2.5, -F.drift.climb, F.drift.climb), 9 * dt), vel[2] * k];
    // Stunned it is not looking at anyone; recovering it comes round to them.
    if (hurt) face = null;
    glow = hurt ? F.glow.stunned : F.glow.recover;
  }

  const went = fly(at, vel, dt, world, b.mode === 'charge' && !b.hit ? player : null);
  vel = went.vel;
  if (b.mode === 'charge') {
    b.travelled += Math.hypot(went.at[0] - at[0], went.at[1] - at[1], went.at[2] - at[2]);
    if (went.contact) {
      contact = true;
      b = { ...rest(b, 'recover', F.hit.sec, roll), hit: true };
      vel = [-b.dir[0] * F.hit.back, F.hit.up, -b.dir[2] * F.hit.back];
    } else if (went.struck) {
      b = rest(b, 'stunned', F.wall.sec, roll);
      vel = [vel[0] * F.wall.keep, vel[1] * F.wall.keep, vel[2] * F.wall.keep];
    } else if (b.travelled >= b.lockDist + F.charge.past || b.t >= b.sec) b = rest(b, 'recover', F.miss.sec, roll);
  } else if (went.struck) {
    // Drifting into a wall: turn the other way round.
    b.circle = b.circle === 1 ? -1 : 1;
    b.circleIn = between(F.drift.turn, roll);
    b.idleBearing = Math.atan2(vel[0], vel[2]);
  }
  // Fire catches at once and dies down slowly.
  b.glow = glow > b.glow ? toward(b.glow, glow, 6 * dt) : toward(b.glow, glow, 1.8 * dt);
  b.vel = vel;
  b.y = went.at[1];
  return {
    brain: b, contact, move: [went.at[0] - at[0], 0, went.at[2] - at[2]],
    command: { mode: b.mode, phase: b.mode === was.mode ? phase : 0, y: b.y, vel, face, aim, glow: b.glow },
  };
}
