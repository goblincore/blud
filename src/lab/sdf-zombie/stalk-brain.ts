// src/lab/sdf-zombie/stalk-brain.ts
//
// The STALKER's decisions (the imp): he circles in quick rushes, watches from low down, and then throws or leaps.
//
// A small named state machine like soldier-brain.ts. Every attack has a tell long enough to answer: he rears up to
// throw, and flattens himself before a leap. A leap is aimed once, when he leaves the ground, so stepping aside works,
// and a miss carries him past you with his back turned. Pure and deterministic: the rolls are passed in.
import type { StalkCommand } from './motion/stalker';
import type { SwingVariant } from './attack';
import { isCrawlState, knockLoose, stepClimb, type Climb, type CrawlState, type CrawlTuning } from './crawl-brain';
import { clingOf, hangCrawl, mountCrawl, planCrawl, routeFoot, type CrawlRoute, type CrawlWorld } from './wall-crawl';
import type { Vec3 } from './types';
import { IMP_TUNING } from './fireball';
import { wrapPi } from './wander';

/** One stalker's tempers and timings: STALK is the imp's. */
export interface StalkTuning {
  walk: number; run: number;
  range: { near: number; far: number };
  watch: { least: number; most: number };
  rushMost: number;
  leap: { min: number; max: number; loadSec: number; speed: number; least: number; most: number; past: number; touch: number; landSec: number; missSec: number; cooldown: number; first: number };
  throw: { min: number; sec: number; fireAt: number; cooldown: number; first: number };
  claw: { reach: number; sec: number; hitAt: number; cooldown: number };
  downSec: number;
  skid: { keep: number; sec: number };
  flinchSec: number;
  /** He walks from place to place at this pace (m/s), and only now and then goes down on all fours to cover ground
   *  at `run`: for this long at most, this often, with this chance, and no nearer than `beyond` (m). Absent: every
   *  move is at `run` on all fours. */
  upright?: { pace: number; burst: { sec: number; cooldown: number; chance: number; beyond: number } };
  /** He takes to the walls and the ceiling (crawl-brain.ts). Absent: he keeps to the floor. */
  crawl?: CrawlTuning;
}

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
  crawl: {
    climb: 3.1, creep: 1.6, cooldown: 4, first: 1.5, retry: 1.2, chance: 0.65, mountMost: 3, lurk: { least: 0.6, most: 1.6 }, hangMost: 8,
    poise: { sec: 0.65, unseen: 0.35 }, plunge: { fastest: 7.5, offWall: 1.5, touch: 0.95 },
  },
} as const satisfies StalkTuning;

export type StalkState = 'idle' | 'rush' | 'watch' | 'load' | 'air' | 'land' | 'throw' | 'claw' | 'down' | 'mount' | CrawlState;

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
  /** An upright one: this move is a rush on all fours, and how long until he may make another (s). */
  fours: boolean;
  burstIn: number;
  /** The way up he is running for, the climb he is on, and how long until he may look for another (s). */
  way: CrawlRoute | null;
  climb: Climb | null;
  climbIn: number;
  /** He is to start on the ceiling, facing this way (world bearing): undefined once he has. */
  hang?: number | undefined;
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
  /** The walls and ceilings round him, and whether he has both arms to climb with. */
  crawl?: CrawlWorld;
  hands?: boolean;
  /** One who hangs waiting lets the player by (crawl-brain.ts). */
  held?: boolean;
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

/** Does a body of this profile take to the walls? */
export const crawls = (p: { stalker?: boolean; stalkTuning?: StalkTuning }): boolean => !!p.stalker && !!(p.stalkTuning ?? STALK).crawl;

export const makeStalkBrain = (K: StalkTuning = STALK, hang?: number): StalkBrain => ({
  state: 'idle', t: 0, sec: 0, goal: null, side: 1, leapIn: K.leap.first, throwIn: K.throw.first, clawIn: 0,
  leap: null, skid: null, seen: null, lostFor: 0, fours: false, burstIn: K.upright ? K.upright.burst.cooldown / 2 : 0,
  way: null, climb: null, climbIn: K.crawl?.first ?? 0, ...(hang !== undefined && K.crawl ? { hang } : {}),
});

/** How far the player's gaze is off him (0 = looking straight at him .. pi). */
const unwatched = (p: StalkPrey, self: { x: number; z: number }) =>
  p.facing === undefined ? 0 : Math.abs(wrapPi(Math.atan2(self.x - p.x, self.z - p.z) - p.facing));

/** Somewhere round the player to rush to: off to one side, out of his view when that can be had. */
function pickGoal(b: StalkBrain, input: StalkInput, p: StalkPrey, K: StalkTuning): Vec3 | null {
  const from = Math.atan2(input.self.x - p.x, input.self.z - p.z), R = K.range;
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

export function stepStalkBrain(prev: StalkBrain, input: StalkInput, K: StalkTuning = STALK): StalkOutput {
  const { dt, self, player: p } = input;
  const b: StalkBrain = { ...prev, t: prev.t + dt, leapIn: Math.max(0, prev.leapIn - dt), throwIn: Math.max(0, prev.throwIn - dt),
    clawIn: Math.max(0, prev.clawIn - dt), lostFor: input.sight && p ? 0 : prev.lostFor + dt, burstIn: Math.max(0, prev.burstIn - dt),
    climbIn: Math.max(0, prev.climbIn - dt) };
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
  const out: StalkOutput = { brain: b, target: null, speed: K.walk, halt: false, command: null, advance: null, fire: false, contact: null };

  if (b.hang !== undefined && input.crawl) {
    const body = hangCrawl(input.crawl, self, b.hang);
    b.hang = undefined;
    if (body) { b.climb = { body, hung: 0, speed: 0, armed: false, ground: clingOf(body, input.crawl).ground }; go('hang'); }
  }
  // Off the floor: crawl-brain.ts has him until he is down again.
  if (b.climb && K.crawl && input.crawl && isCrawlState(b.state)) {
    const c = stepClimb(b.state, b.t, b.sec, b.climb, { dt, world: input.crawl, self, prey: p && b.seen ? { ...p, vx: b.seen.vx, vz: b.seen.vz } : null,
      lostFor: b.lostFor, hands: input.hands !== false, held: input.held === true, roll: input.roll, roll2: input.roll2 }, K.crawl);
    b.climb = c.climb; b.sec = c.sec;
    if (c.state === 'land' || c.state === 'down' || c.state === 'lost') {
      b.climb = null; b.climbIn = K.crawl.cooldown; b.leapIn = Math.max(b.leapIn, 0.8);
      go(c.state === 'lost' ? 'idle' : c.state, c.state === 'down' ? K.downSec : c.struck ? K.leap.landSec : K.leap.missSec);
    } else if (c.fresh) go(c.state, c.sec);
    out.halt = true; out.command = c.command; out.contact = c.contact;
    return out;
  }
  // Finish what is under way first: none of these can be talked out of it, only shot out of it (hurtStalkBrain).
  if (b.state === 'air' && b.leap) {
    const L = b.leap, phase = Math.min(1, b.t / L.sec);
    out.advance = [L.vel[0] * dt, 0, L.vel[2] * dt];
    if (p && !L.hit && phase > 0.3 && dist < K.leap.touch) {
      out.contact = 'pounce'; L.hit = true; b.leap = { ...L, hit: true };
      go('land', K.leap.landSec);
    } else if (phase >= 1) go('land', K.leap.missSec);
    out.halt = true;
    out.command = b.state === 'air' ? { mode: 'air', phase, vel: L.vel, rise: L.rise, sec: L.sec, face: Math.atan2(L.vel[0], L.vel[2]), look }
      : { mode: 'land', phase: 0, look };
    return out;
  }
  if ((b.state === 'land' || b.state === 'down') && !done) {
    out.halt = true;
    out.command = { mode: b.state, phase: b.t / b.sec, look, low: b.state === 'land' ? 0.35 : 0 };
    if (b.state === 'down' && b.skid) { const k = Math.exp(-b.t / K.skid.sec) * dt; out.advance = [b.skid[0] * k, 0, b.skid[2] * k]; }
    return out;
  }
  if (b.state === 'throw' && !done && input.arm) {
    const phase = b.t / b.sec, before = prev.t / b.sec;
    out.halt = true;
    out.fire = before < K.throw.fireAt && phase >= K.throw.fireAt;
    out.command = { mode: 'throw', phase, look, ...(face !== undefined ? { face } : {}) };
    return out;
  }
  if (b.state === 'claw' && !done) {
    const phase = b.t / b.sec;
    out.halt = true;
    if (prev.t / b.sec < K.claw.hitAt && phase >= K.claw.hitAt && dist < K.claw.reach + 0.1) out.contact = 'bite';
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
    const T = K.leap, lead = Math.min(T.most, Math.max(T.least, dist / T.speed)) * 0.6;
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
    out.speed = !p ? K.walk : K.upright ? K.upright.pace * 1.15 : K.run * 0.75;
    out.target = p ? [p.x, 0, p.z] : null;
    out.command = p ? { mode: 'prowl', phase: 0, look } : null;
    return out;
  }

  if (b.state === 'mount' && b.way && input.crawl) {
    // To the foot of the wall, square up to it, and up.
    const foot = routeFoot(b.way), d = Math.hypot(foot[0] - self.x, foot[2] - self.z), up = Math.atan2(-b.way.normal[0], -b.way.normal[2]);
    if (d < 0.3 && (Math.abs(wrapPi(up - self.yaw)) < 0.6 || b.goal === null && b.t > 0.4)) {
      const body = mountCrawl(b.way, self), cling = clingOf(body, input.crawl);
      b.climb = { body, hung: 0, speed: 0.8, armed: false, ground: cling.ground };
      b.way = null;
      go('climb');
      out.halt = true;
      out.command = { mode: 'prowl', phase: 0, look, cling };
      return out;
    }
    if (d < 0.3 && b.goal) go('mount');
    if (b.t < K.crawl!.mountMost) {
      out.halt = b.goal === null; out.target = b.goal; out.speed = K.run;
      out.command = { mode: 'prowl', phase: 0, look, ...(b.goal ? {} : { face: up }) };
      return out;
    }
    b.way = null; b.climbIn = K.crawl!.retry;
  }

  const running = b.state === 'rush';
  if (b.state === 'rush') {
    const at = b.goal ? Math.hypot(b.goal[0] - self.x, b.goal[2] - self.z) : 0;
    if (at < 0.5 || b.t > (b.fours ? K.upright!.burst.sec : K.rushMost)) go('watch', K.watch.least + (K.watch.most - K.watch.least) * input.roll);
  } else if (spent) go('watch', 0);
  else if (b.state !== 'watch') go('watch', K.watch.least + 0.25 * input.roll);

  // An opening is worth cutting a watch short for.
  const opening = !!p.busy || unwatched(p, self) > 1.1;
  const T = K.leap;
  const mayThrow = b.throwIn <= 0 && input.arm && dist > K.throw.min && b.t >= b.sec;
  // The walls come first, when he has the time: a reload is answered with a leap.
  if (K.crawl && input.crawl && b.climbIn <= 0 && b.state === 'watch' && (b.t >= b.sec || opening) && !spent && !p.busy && input.sight && input.hands !== false && input.arm) {
    b.climbIn = K.crawl.retry;
    b.way = input.roll < K.crawl.chance ? planCrawl(input.crawl, self, p, input.clear, input.roll2) : null;
    if (b.way) go('mount', 0, routeFoot(b.way));
  }
  if (input.sight && !running && b.state !== 'mount') {
    if (spent) { /* away first */ } else if (dist < K.claw.reach && b.clawIn <= 0 && input.arm) {
      go('claw', K.claw.sec); b.clawIn = K.claw.cooldown;
    } else if (b.leapIn <= 0 && dist > T.min && dist < T.max && (opening || b.t >= b.sec) && (opening || input.roll < (mayThrow ? 0.4 : 0.7))
      && input.clear([p.x - (p.x - self.x) / dist * 0.5, 0, p.z - (p.z - self.z) / dist * 0.5])) {
      go('load', T.loadSec);
    } else if (mayThrow) {
      go('throw', K.throw.sec); b.throwIn = K.throw.cooldown;
    }
  }
  if (b.state === 'watch' && b.t >= b.sec) {
    if (input.roll2 < 0.3) b.side = b.side === 1 ? -1 : 1;
    const goal = pickGoal(b, input, p, K);
    if (goal) {
      go('rush', 0, goal);
      const B = K.upright?.burst;
      b.fours = !!B && b.burstIn <= 0 && input.arm && dist > B.beyond && input.roll < B.chance;
      if (B && b.fours) b.burstIn = B.cooldown;
    } else go('watch', K.watch.least);
  }
  if (b.state === 'rush' || b.state === 'mount') {
    out.target = b.goal; out.speed = K.upright && !b.fours ? K.upright.pace : K.run;
    out.command = { mode: 'prowl', phase: 0, look, ...(b.fours ? { fours: true } : {}) };
  } else {
    out.halt = true;
    const mode = b.state === 'load' || b.state === 'throw' || b.state === 'claw' ? b.state : 'prowl';
    out.command = { mode, phase: 0, look, face: face!, low: 0.4 };
  }
  return out;
}

/** Shot: a heavy hit, or any that finds him in the air, sends him reeling; a light one only makes him move. */
export function hurtStalkBrain(b: StalkBrain, heavy: boolean, K: StalkTuning = STALK): StalkBrain {
  if (b.state === 'down' || b.state === 'tumble') return b;
  if (b.climb && isCrawlState(b.state)) {
    // Off the wall: a hard hit throws him down, and so does any while he falls. A light one hurries him.
    if (heavy || b.state === 'plunge') return { ...b, state: 'tumble', t: 0, sec: 0, climb: knockLoose(b.climb) };
    if (b.state === 'hang') return { ...b, state: 'lurk', t: 0, sec: K.flinchSec };
    return b.state === 'lurk' ? { ...b, sec: Math.min(b.sec, b.t + K.flinchSec) } : b;
  }
  if (heavy || b.state === 'air') return { ...b, state: 'down', t: 0, sec: K.downSec, goal: null, leap: null,
    skid: b.state === 'air' && b.leap ? [b.leap.vel[0] * K.skid.keep, 0, b.leap.vel[2] * K.skid.keep] : null };
  return b.state === 'watch' ? { ...b, sec: Math.min(b.sec, b.t + K.flinchSec) } : b;
}
