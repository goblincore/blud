// src/lab/sdf-zombie/stalk-brain.ts
//
// The STALKER's decisions (the imp): he circles in quick rushes, watches from low down, and then throws or leaps.
//
// A small named state machine like soldier-brain.ts. Every attack has a tell long enough to answer: he rears up to
// throw, and flattens himself before a leap. A leap is aimed once, when he leaves the ground, so stepping aside works,
// and a miss carries him past you with his back turned. Pure and deterministic: the rolls are passed in.
import type { StalkCommand } from './motion/stalker';
import type { SwingVariant } from './attack';
import type { Vec3 } from './types';
import { IMP_TUNING } from './fireball';
import { wrapPi } from './wander';

export const STALK = {
  walk: 1.25, run: 5,
  /** He rushes between places about this far from you (m), staying at each this long (s). */
  range: { near: 4, far: 7 },
  watch: { least: 0.3, most: 0.85 },
  rushMost: 1.7,
  leap: { min: 2.3, max: 6.6, loadSec: 0.5, speed: 8.2, least: 0.34, most: 0.72, past: 0.9, touch: 1.0, landSec: 0.3, missSec: 0.62, cooldown: 2.6, first: 1.2 },
  throw: { min: 3.6, sec: IMP_TUNING.throwSec, fireAt: IMP_TUNING.fireAt, cooldown: 2.4, first: 0.9 },
  claw: { reach: 1.65, sec: 0.62, hitAt: 0.5, cooldown: 0.9 },
  downSec: 0.9,
  /** Shot out of a leap he keeps this share of its speed, and slides it off in about this long (s). */
  skid: { keep: 0.6, sec: 0.2 },
  flinchSec: 0.2,
} as const;

export type StalkState = 'idle' | 'rush' | 'watch' | 'load' | 'air' | 'land' | 'throw' | 'claw' | 'down';

export interface StalkBrain {
  state: StalkState;
  t: number;
  /** How long this state lasts (s). */
  sec: number;
  goal: Vec3 | null;
  side: 1 | -1;
  leapIn: number;
  throwIn: number;
  clawIn: number;
  leap: { vel: Vec3; rise: number; sec: number; hit: boolean } | null;
  /** What is left of a leap he was shot out of (m/s). */
  skid: Vec3 | null;
  /** Where the player was, for leading the leap. */
  seen: { x: number; z: number; vx: number; vz: number } | null;
  lostFor: number;
}

export interface StalkPrey {
  x: number; z: number;
  /** The way the player looks (world bearing), and whether his gun is empty or being loaded. Absent = not known. */
  facing?: number;
  busy?: boolean;
}

export interface StalkInput {
  dt: number;
  self: { x: number; z: number; yaw: number };
  player: StalkPrey | null;
  alerted: boolean;
  sight: boolean;
  /** Two fresh 0..1 rolls. */
  roll: number;
  roll2: number;
  /** Can he cross to there in a straight line? */
  clear: (to: Vec3) => boolean;
  /** The throwing arm is on. */
  arm: boolean;
}

export interface StalkOutput {
  brain: StalkBrain;
  target: Vec3 | null;
  speed: number;
  halt: boolean;
  command: StalkCommand | null;
  advance: Vec3 | null;
  fire: boolean;
  contact: SwingVariant | null;
}

export const makeStalkBrain = (): StalkBrain => ({
  state: 'idle', t: 0, sec: 0, goal: null, side: 1, leapIn: STALK.leap.first, throwIn: STALK.throw.first, clawIn: 0,
  leap: null, skid: null, seen: null, lostFor: 0,
});

/** How far the player's gaze is off him (0 = looking straight at him .. pi). */
const unwatched = (p: StalkPrey, self: { x: number; z: number }) =>
  p.facing === undefined ? 0 : Math.abs(wrapPi(Math.atan2(self.x - p.x, self.z - p.z) - p.facing));

/** Somewhere round the player to rush to: off to one side, out of his view when that can be had. */
function pickGoal(b: StalkBrain, input: StalkInput, p: StalkPrey): Vec3 | null {
  const from = Math.atan2(input.self.x - p.x, input.self.z - p.z), R = STALK.range;
  const far = R.near + (R.far - R.near) * input.roll2;
  let best: Vec3 | null = null, score = -Infinity;
  for (const step of [0.55, 0.95, 1.4, -0.55, -0.95, -1.4]) for (const r of [far, R.near]) {
    const at = from + step * b.side, to: Vec3 = [p.x + Math.sin(at) * r, 0, p.z + Math.cos(at) * r];
    if (!input.clear(to)) continue;
    const s = (step > 0 ? 0.5 : 0) + 0.7 * unwatched(p, { x: to[0], z: to[2] }) - 0.25 * Math.abs(r - far);
    if (s > score) { score = s; best = to; }
  }
  return best;
}

export function stepStalkBrain(prev: StalkBrain, input: StalkInput): StalkOutput {
  const { dt, self, player: p } = input;
  const b: StalkBrain = { ...prev, t: prev.t + dt, leapIn: Math.max(0, prev.leapIn - dt), throwIn: Math.max(0, prev.throwIn - dt),
    clawIn: Math.max(0, prev.clawIn - dt), lostFor: input.sight && p ? 0 : prev.lostFor + dt };
  if (p) {
    const k = prev.seen && dt > 0 ? 1 - Math.exp(-dt / 0.12) : 0, s = prev.seen;
    b.seen = { x: p.x, z: p.z, vx: s ? s.vx + ((p.x - s.x) / dt - s.vx) * k : 0, vz: s ? s.vz + ((p.z - s.z) / dt - s.vz) * k : 0 };
    if (dt <= 0 && s) b.seen = s;
  } else b.seen = null;
  const go = (state: StalkState, sec = 0, goal: Vec3 | null = null) => { b.state = state; b.t = 0; b.sec = sec; b.goal = goal; };
  const dist = p ? Math.hypot(p.x - self.x, p.z - self.z) : Infinity;
  const face = p ? Math.atan2(p.x - self.x, p.z - self.z) : undefined;
  const look = p ? { x: p.x, z: p.z } : null;
  const done = b.t >= b.sec;
  const out: StalkOutput = { brain: b, target: null, speed: STALK.walk, halt: false, command: null, advance: null, fire: false, contact: null };

  // Finish what is under way first: none of these can be talked out of it, only shot out of it (hurtStalkBrain).
  if (b.state === 'air' && b.leap) {
    const L = b.leap, phase = Math.min(1, b.t / L.sec);
    out.advance = [L.vel[0] * dt, 0, L.vel[2] * dt];
    if (p && !L.hit && phase > 0.3 && dist < STALK.leap.touch) {
      out.contact = 'pounce'; L.hit = true; b.leap = { ...L, hit: true };
      go('land', STALK.leap.landSec);
    } else if (phase >= 1) go('land', STALK.leap.missSec);
    out.halt = true;
    out.command = b.state === 'air' ? { mode: 'air', phase, vel: L.vel, rise: L.rise, sec: L.sec, face: Math.atan2(L.vel[0], L.vel[2]), look }
      : { mode: 'land', phase: 0, look };
    return out;
  }
  if ((b.state === 'land' || b.state === 'down') && !done) {
    out.halt = true;
    out.command = { mode: b.state, phase: b.t / b.sec, look, low: b.state === 'land' ? 0.35 : 0 };
    if (b.state === 'down' && b.skid) { const k = Math.exp(-b.t / STALK.skid.sec) * dt; out.advance = [b.skid[0] * k, 0, b.skid[2] * k]; }
    return out;
  }
  if (b.state === 'throw' && !done && input.arm) {
    const phase = b.t / b.sec, before = prev.t / b.sec;
    out.halt = true;
    out.fire = before < STALK.throw.fireAt && phase >= STALK.throw.fireAt;
    out.command = { mode: 'throw', phase, look, ...(face !== undefined ? { face } : {}) };
    return out;
  }
  if (b.state === 'claw' && !done) {
    const phase = b.t / b.sec;
    out.halt = true;
    if (prev.t / b.sec < STALK.claw.hitAt && phase >= STALK.claw.hitAt && dist < STALK.claw.reach + 0.1) out.contact = 'bite';
    out.command = { mode: 'claw', phase, look, ...(face !== undefined ? { face } : {}) };
    return out;
  }
  // One rake and away: he never stands and trades. The same once he is back up from a hard hit.
  const spent = b.state === 'claw' || b.state === 'down';
  if (b.state === 'load' && p) {
    if (!done) {
      out.halt = true;
      out.command = { mode: 'load', phase: b.t / b.sec, look, face: face! };
      return out;
    }
    // Aimed now and not again: at where the player will be, and a little past.
    const T = STALK.leap, lead = Math.min(T.most, Math.max(T.least, dist / T.speed)) * 0.6;
    let tx = p.x + b.seen!.vx * lead - self.x, tz = p.z + b.seen!.vz * lead - self.z;
    const d = Math.hypot(tx, tz) || 1;
    let far = Math.min(d + T.past, T.max + 1);
    tx /= d; tz /= d;
    while (far > 1 && !input.clear([self.x + tx * far, 0, self.z + tz * far])) far -= 0.3;
    const sec = Math.min(T.most, Math.max(T.least, far / T.speed));
    b.leap = { vel: [tx * far / sec, 0, tz * far / sec], rise: 0.34 + 0.055 * far, sec, hit: false };
    b.leapIn = T.cooldown;
    go('air', sec);
    out.halt = true;
    out.command = { mode: 'air', phase: 0, vel: b.leap.vel, rise: b.leap.rise, sec, face: Math.atan2(tx, tz), look };
    return out;
  }

  if (!p || (b.lostFor > 0.6 && b.state !== 'rush') || (b.state === 'idle' && !input.sight && !input.alerted)) {
    // Nobody to hunt, or out of sight: the encounter director walks him there.
    if (!p) go('idle');
    out.speed = p ? STALK.run * 0.75 : STALK.walk;
    out.target = p ? [p.x, 0, p.z] : null;
    out.command = p ? { mode: 'prowl', phase: 0, look } : null;
    return out;
  }

  const running = b.state === 'rush';
  if (b.state === 'rush') {
    const at = b.goal ? Math.hypot(b.goal[0] - self.x, b.goal[2] - self.z) : 0;
    if (at < 0.5 || b.t > STALK.rushMost) go('watch', STALK.watch.least + (STALK.watch.most - STALK.watch.least) * input.roll);
  } else if (spent) go('watch', 0);
  else if (b.state !== 'watch') go('watch', STALK.watch.least + 0.25 * input.roll);

  // An opening is worth cutting a watch short for.
  const opening = !!p.busy || unwatched(p, self) > 1.1;
  const T = STALK.leap;
  const mayThrow = b.throwIn <= 0 && input.arm && dist > STALK.throw.min && b.t >= b.sec;
  if (input.sight && !running) {
    if (spent) { /* away first */ } else if (dist < STALK.claw.reach && b.clawIn <= 0 && input.arm) {
      go('claw', STALK.claw.sec); b.clawIn = STALK.claw.cooldown;
    } else if (b.leapIn <= 0 && dist > T.min && dist < T.max && (opening || b.t >= b.sec) && (opening || input.roll < (mayThrow ? 0.4 : 0.7))
      && input.clear([p.x - (p.x - self.x) / dist * 0.5, 0, p.z - (p.z - self.z) / dist * 0.5])) {
      go('load', T.loadSec);
    } else if (mayThrow) {
      go('throw', STALK.throw.sec); b.throwIn = STALK.throw.cooldown;
    }
  }
  if (b.state === 'watch' && b.t >= b.sec) {
    if (input.roll2 < 0.3) b.side = b.side === 1 ? -1 : 1;
    const goal = pickGoal(b, input, p);
    if (goal) go('rush', 0, goal); else go('watch', STALK.watch.least);
  }
  if (b.state === 'rush') {
    out.target = b.goal; out.speed = STALK.run;
    out.command = { mode: 'prowl', phase: 0, look };
  } else {
    out.halt = true;
    const mode = b.state === 'load' || b.state === 'throw' || b.state === 'claw' ? b.state : 'prowl';
    out.command = { mode, phase: 0, look, face: face!, low: 0.4 };
  }
  return out;
}

/** Shot: a heavy hit, or any that finds him in the air, sends him reeling; a light one only makes him move. */
export function hurtStalkBrain(b: StalkBrain, heavy: boolean): StalkBrain {
  if (b.state === 'down') return b;
  if (heavy || b.state === 'air') return { ...b, state: 'down', t: 0, sec: STALK.downSec, goal: null, leap: null,
    skid: b.state === 'air' && b.leap ? [b.leap.vel[0] * STALK.skid.keep, 0, b.leap.vel[2] * STALK.skid.keep] : null };
  return b.state === 'watch' ? { ...b, sec: Math.min(b.sec, b.t + STALK.flinchSec) } : b;
}
