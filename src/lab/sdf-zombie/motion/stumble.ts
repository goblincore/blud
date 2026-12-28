// src/lab/sdf-zombie/motion/stumble.ts
//
// Hits as MOMENTUM (the agile soldier): every hit shoves him, shoves add up, and his feet have to catch him.
//
// There is no reaction clip and no "already staggering, ignore it". A hit adds velocity to `push`, which moves his
// root; the footwork (soldier-footwork.ts) takes whatever steps that needs, so a second volley landing before he has
// recovered sends him reeling further back. What the body does comes from WHERE he was hit: off-centre spins him, low
// folds him over it, high throws his trunk back, a leg gives way. Every channel is a spring with weight (slightly
// under-damped, unlike his own gun's recoil, which he is braced for). Pure and deterministic.
import type { Vec3 } from '../types';
import { rotateYaw } from '../gait';
import { clamp, smooth01 } from './tuning';

/** Tiers of being off balance: what he can still do. */
export type Balance = 'steady' | 'flinch' | 'stagger' | 'stumble';

export const STUMBLE = {
  /** The shove of one hit by its level (m/s), before its own gain. */
  shove: { small: 0.32, medium: 1.15, heavy: 1.75 },
  /** A hit on a man already off balance shoves this much harder, at most. */
  topple: 0.45,
  maxPush: 3.1,
  /** What his feet take off the push (m/s²): braced, and while he is only trying to stay up. */
  grip: 4.4,
  gripStumble: 3.1,
  /** His own run bleeds off this slowly while he is off balance (m/s²): a man shot running stumbles on. */
  coast: 3.6,
  /** Load is the shoves of the last moment, draining at this rate (m/s per s). Its height is the tier. */
  drain: 1.8,
  staggerAt: 0.75,
  stumbleAt: 1.9,
  maxLoad: 3.4,
  /** Below this load, and this push, he has caught himself. */
  steadyLoad: 0.3,
  steadyPush: 0.35,
  /** He drops through the tier this far below where he entered it. */
  slack: 0.45,
} as const;

export type StumbleChannel = 'pitch' | 'roll' | 'twist' | 'nod' | 'buckle' | 'armL' | 'armR';
type Channels = Record<StumbleChannel, number>;

/** rate rad/s, damping ratio, and the peak a 1 m/s shove gives (rad; m for buckle; 0..1 for the arms). */
export const STUMBLE_SPRING: Record<StumbleChannel, { rate: number; damping: number; limit: number }> = {
  pitch: { rate: 8.5, damping: 0.72, limit: 0.62 },
  roll: { rate: 8, damping: 0.75, limit: 0.4 },
  twist: { rate: 9.5, damping: 0.75, limit: 0.75 },
  nod: { rate: 11, damping: 0.6, limit: 0.5 },
  buckle: { rate: 7, damping: 0.9, limit: 0.17 },
  armL: { rate: 7.5, damping: 0.85, limit: 1 },
  armR: { rate: 7, damping: 0.85, limit: 1 },
};
const CHANNELS = Object.keys(STUMBLE_SPRING) as StumbleChannel[];
const zero = (): Channels => ({ pitch: 0, roll: 0, twist: 0, nod: 0, buckle: 0, armL: 0, armR: 0 });

export interface StumbleState {
  /** World velocity the hits have given him (m/s). */
  push: Vec3;
  load: number;
  balance: Balance;
  x: Channels;
  v: Channels;
  hits: number;
}

export interface StumbleHit {
  dirWorld: Vec3;
  level: 'small' | 'medium' | 'heavy';
  gain?: number;
  /** Where it landed, body-local: x sideways from the spine over half the shoulder width 
   *  y up the body, 0 the hips and 1 the shoulders. */
  at: { x: number; y: number };
  /** Which way body-local x his LEFT side is. */
  left: 1 | -1;
}

export const makeStumble = (): StumbleState =>
  ({ push: [0, 0, 0], load: 0, balance: 'steady', x: zero(), v: zero(), hits: 0 });

/** -1..1, a fixed shuffle of the hit's number: two hits in one place are not the same movie twice. */
const vary = (n: number, salt: number) => {
  const s = Math.sin((n + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return 2 * (s - Math.floor(s)) - 1;
};

const settleBalance = (was: Balance, load: number, push: number): Balance => {
  const S = STUMBLE;
  if (load >= S.stumbleAt || (was === 'stumble' && load >= S.stumbleAt - S.slack)) return 'stumble';
  // Still travelling after a stumble is still catching himself, however long ago the hit was.
  if (load >= S.staggerAt || ((was === 'stumble' || was === 'stagger') && (load >= S.staggerAt - S.slack || push > S.steadyPush))) return 'stagger';
  return load >= S.steadyLoad || (was !== 'steady' && push > S.steadyPush) ? 'flinch' : 'steady';
};

/** The velocity a hit gives each channel, for a peak that grows with the shove. */
function jolt(hit: StumbleHit, shove: number, yaw: number, n: number): Channels {
  const [dx, , dz] = rotateYaw(hit.dirWorld, -yaw), l = Math.hypot(dx, dz) || 1;
  const fwd = dz / l, across = dx / l;                      // +fwd: pushed the way he faces (hit from behind)
  const x = clamp(hit.at.x, -1.2, 1.2), y = clamp(hit.at.y, -1.6, 1.8);
  const low = smooth01((0.55 - y) / 0.5) * smooth01((y + 0.55) / 0.4);   // the gut
  const leg = smooth01((-0.12 - y) / 0.35), head = smooth01((y - 1.15) / 0.35);
  const back = 1 - low - leg * 0.8;
  const s = Math.min(1.5, shove), v = (salt: number, by: number) => 1 + by * vary(n, salt);
  const out = zero();
  // Thrown the way of the shot, or doubled over it when it takes him in the gut from the front.
  out.pitch = s * (0.27 * fwd * back * v(1, 0.25) + 0.36 * low * (fwd < 0 ? 1 : 0.4) * v(2, 0.2));
  out.roll = s * (-0.2 * across * v(3, 0.2) + 0.13 * leg * Math.sign(x || vary(n, 9)) * -1 + 0.05 * vary(n, 4));
  // The struck side goes with the round: a couple about the spine (r x F).
  out.twist = s * (0.52 * (x * -fwd + 0.25 * across) * (1 - leg) * v(5, 0.2) + 0.1 * vary(n, 6));
  out.nod = s * (head * 0.5 * fwd - (1 - head) * 0.17 * fwd * back) * v(7, 0.25);
  out.buckle = s * (0.05 + 0.13 * leg + 0.06 * low) * v(8, 0.2);
  // Off the gun and out for balance. A gut hit keeps both hands in; a hit in one shoulder throws that arm.
  const wide = smooth01((shove - 0.7) / 0.9) * (1 - 0.75 * low);
  out.armL = wide * clamp(0.62 + 0.45 * x * hit.left + 0.35 * vary(n, 10), 0, 1);
  out.armR = wide * clamp(0.42 - 0.45 * x * hit.left + 0.35 * vary(n, 11), 0, 1);
  return out;
}

/** The peak of a unit velocity kick on a spring, so jolt() can speak in peaks. */
const peakOf = (w: number, z: number) => {
  const d = Math.sqrt(1 - z * z);
  return Math.exp(-z / d * Math.atan2(d, z)) / w;
};

export function stepStumble(prev: StumbleState, input: { dt: number; yaw: number; hit: StumbleHit | null }): StumbleState {
  const { dt, hit, yaw } = input, S = STUMBLE;
  const x = zero(), v = zero();
  for (const c of CHANNELS) {
    // Exact for any dt.
    const { rate: w, damping: z } = STUMBLE_SPRING[c], a = z * w, wd = w * Math.sqrt(1 - z * z);
    const e = Math.exp(-a * dt), cos = Math.cos(wd * dt), sin = Math.sin(wd * dt);
    const x0 = prev.x[c], v0 = prev.v[c], k = (v0 + a * x0) / wd;
    x[c] = e * (x0 * cos + k * sin);
    v[c] = e * (v0 * cos - (a * k + wd * x0) * sin);
    if (Math.abs(x[c]) < 1e-6 && Math.abs(v[c]) < 1e-5) x[c] = v[c] = 0;
  }
  const speed = Math.hypot(prev.push[0], prev.push[2]);
  const kept = speed > 0 ? Math.max(0, speed - (prev.balance === 'stumble' ? S.gripStumble : S.grip) * dt) / speed : 0;
  let push: Vec3 = [prev.push[0] * kept, 0, prev.push[2] * kept];
  let load = Math.max(0, prev.load - S.drain * dt), hits = prev.hits;
  if (hit) {
    const l = Math.hypot(hit.dirWorld[0], hit.dirWorld[2]);
    const shove = S.shove[hit.level] * (hit.gain ?? 1) * (1 + S.topple * Math.min(1, load / S.stumbleAt));
    if (l > 1e-6) push = [push[0] + hit.dirWorld[0] / l * shove, 0, push[2] + hit.dirWorld[2] / l * shove];
    const p = Math.hypot(push[0], push[2]);
    if (p > S.maxPush) push = [push[0] * S.maxPush / p, 0, push[2] * S.maxPush / p];
    load = Math.min(S.maxLoad, load + shove);
    const j = jolt(hit, shove, yaw, hits++);
    for (const c of CHANNELS) v[c] += j[c] / peakOf(STUMBLE_SPRING[c].rate, STUMBLE_SPRING[c].damping);
  }
  return { push, load, x, v, hits, balance: settleBalance(prev.balance, load, Math.hypot(push[0], push[2])) };
}

export interface StumblePose { pitch: number; roll: number; twist: number; nod: number; buckle: number; armL: number; armR: number; wave: number }

/** The springs soft-limited, with his trunk hanging back over the feet that chase it. `lead` is how far the left foot
 *  leads (-1..1): the free arms beat the air against his steps. */
export function stumblePose(s: StumbleState, yaw: number, lead: number): StumblePose {
  const soft = (c: StumbleChannel) => { const m = STUMBLE_SPRING[c].limit; return m * Math.tanh(s.x[c] / m); };
  const local = rotateYaw(s.push, -yaw);
  const reeling = s.balance === 'stumble' ? 1 : s.balance === 'stagger' ? 0.55 : 0.25;
  return {
    pitch: soft('pitch') + clamp(local[2] * 0.085, -0.24, 0.24) * reeling,
    roll: soft('roll') - clamp(local[0] * 0.07, -0.18, 0.18) * reeling,
    twist: soft('twist'), nod: soft('nod'),
    buckle: Math.max(0, soft('buckle')),
    armL: Math.max(0, soft('armL')), armR: Math.max(0, soft('armR')),
    wave: lead * Math.min(1, Math.hypot(local[0], local[2]) / 1.5),
  };
}

/** Too busy staying up to aim, shoot or go anywhere. */
export const offBalance = (s: StumbleState | undefined): boolean => s?.balance === 'stagger' || s?.balance === 'stumble';
