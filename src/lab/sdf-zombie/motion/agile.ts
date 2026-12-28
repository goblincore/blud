// src/lab/sdf-zombie/motion/agile.ts
//
// The AGILE body layer (MotionProfile.agile, the soldier): velocity steering, and a trunk that moves with the feet.
//
// Nothing here runs a clock of its own for the stride. The hip and shoulder swing, the bob and the weight shift are
// all read off the footwork's two feet, so the upper body cannot drift out of step with the legs. Pure.
import type { Vec3 } from '../types';
import type { SoldierFootwork } from '../soldier-footwork';
import type { WanderBounds } from '../wander';
import type { FirePose } from '../soldier-poses';
import { rotateYaw } from '../gait';
import { sub } from '../vec';
import { clamp, smooth01 } from './tuning';
import { makeStumble, stumblePose, type StumbleState } from './stumble';
import { HIP_BACK, HIP_SINK, makeGunRecoil, stepGunRecoil, type GunRecoil } from './gun-recoil';

export const AGILE = {
  /** Speeding up and slowing down (m/s²): a 3 m/s run is reached in a third of a second. */
  accel: 9,
  brake: 13,
  /** Share of his speed lost moving straight sideways. */
  sidewaysLoss: 0.45,
  /** The combat hunch (0..1): standing to shoot, at a walk, at a run. */
  hunch: { still: 0.75, walk: 0.9, run: 0.65 },
  hunchRate: 5,
  /** What a full hunch is: hips down (m), trunk forward (rad). */
  hunchDrop: 0.13,
  hunchLean: 0.62,
  /** Standing to fight, the left foot is this far ahead of the hips and the right this far behind (m). */
  split: [0.17, -0.13],
  /** Trunk lean per m/s of forward travel, and per m/s the body is ahead of its own smoothed speed. */
  speedLean: 0.05,
  pushLean: 0.09,
  lagSec: 0.16,
  /** Pelvis swing toward the leading foot, and the shoulders' swing against it, at a full run (rad). */
  hipSwing: 0.2,
  shoulderSwing: 0.26,
  /** Drop over the supporting leg at a full run (m). */
  bob: 0.045,
  /** Weight shift over the supporting foot (m). */
  sway: 0.022,
  /** Walk and run speeds the blends above run between (m/s). */
  walkAt: 1.4,
  runAt: 2.7,
  breath: { hz: 0.32, pitch: 0.014 },
} as const;

/** What each firing pose does to him, in place of the hunch: hips down (m), trunk forward (rad), the left and right
 *  foot's place ahead of the hips (m), and the left shoulder turned forward (rad). */
export const FIRE_STANCE: Record<FirePose, { drop: number; lean: number; split: readonly [number, number]; turn: number }> = {
  stand: { drop: 0.045, lean: 0.27, split: [0.2, -0.17], turn: 0 },
  low: { drop: 0.3, lean: 0.44, split: [0.27, -0.25], turn: 0 },
  // The right knee comes to the floor under his hip: see KNEEL.
  kneel: { drop: 0.485, lean: 0.24, split: [0.32, -0.42], turn: 0 },
  hip: { drop: 0.12, lean: 0.42, split: [0.17, -0.13], turn: 0.4 },
};
/** Into and out of a pose: a critically damped spring (1/s), there in under half a second (the aim warning is 0.5). */
const POSE_RATE = 12;
/** The kneeling foot is up on its toes: ankle raised (m), sole turned back (rad). */
export const KNEEL = { ankle: 0.058, toe: 1.1 } as const;

type PoseShare = Record<FirePose, { x: number; v: number }>;
const POSES = Object.keys(FIRE_STANCE) as FirePose[];
const noPose = (): PoseShare => ({ stand: { x: 0, v: 0 }, low: { x: 0, v: 0 }, kneel: { x: 0, v: 0 }, hip: { x: 0, v: 0 } });

/** Exact step of a critically damped spring, the same at any frame rate. */
function settle(s: { x: number; v: number }, want: number, dt: number): { x: number; v: number } {
  const d = s.x - want, c = s.v + POSE_RATE * d, e = Math.exp(-POSE_RATE * dt);
  return { x: want + (d + c * dt) * e, v: (s.v - POSE_RATE * c * dt) * e };
}

export interface AgileState {
  /** How far he is into each firing pose (0..1); together never more than 1. */
  pose: PoseShare;
  /** The one he is taking or holding. */
  taking: FirePose | null;
  /** Intended world velocity (m/s); survives a halt so he pulls up instead of freezing. */
  vel: Vec3;
  /** The same, smoothed: how far vel is from it is the push he leans into. */
  smooth: Vec3;
  hunch: number;
  /** How fast his body is turning (rad/s). */
  turn: number;
  t: number;
  recoil: GunRecoil;
  /** What the hits he has taken are doing to him (motion/stumble.ts). */
  stumble: StumbleState;
}

export const makeAgile = (): AgileState => ({ pose: noPose(), taking: null, vel: [0, 0, 0], smooth: [0, 0, 0], hunch: 0, turn: 0, t: 0, recoil: makeGunRecoil(), stumble: makeStumble() });

/** What his turning may gain or lose (rad/s²), and how near he must be to facing right round before he keeps the way he is
 *  already turning (rad). */
const TURN = { gather: 70, either: 0.5 } as const;

/** His turn, with weight: he gathers into it and slows into the end of it. At a flat rate he went from still to full speed
 *  in one frame, and a change of mind threw his arms out and back. Returns the turn rate for this step (rad/s). */
export function stepTurn(turn: number, off: number, most: number, dt: number): number {
  if (dt <= 0) return turn;
  let left = off;
  if (Math.PI - Math.abs(off) < TURN.either && Math.abs(turn) > 0.5 && turn * off < 0) left = off - Math.sign(off) * 2 * Math.PI;
  const want = Math.sign(left) * Math.min(most, Math.sqrt(1.4 * TURN.gather * Math.abs(left)), Math.abs(left) / dt);
  const next = turn + Math.max(-TURN.gather * dt, Math.min(TURN.gather * dt, want - turn));
  // Never past it.
  return next * left > 0 && Math.abs(next) * dt > Math.abs(left) ? left / dt : next;
}

/** How fast he is really travelling: his own legs' speed and the push of the hits. */
export const travel = (s: AgileState): Vec3 => [s.vel[0] + s.stumble.push[0], 0, s.vel[2] + s.stumble.push[2]];

/** Off balance his legs only bleed his own speed away; he cannot dig in and stop. */
export function coastDown(vel: Vec3, rate: number, dt: number): Vec3 {
  const speed = Math.hypot(vel[0], vel[2]), k = speed > 0 ? Math.max(0, speed - rate * dt) / speed : 0;
  return [vel[0] * k, 0, vel[2] * k];
}

/** Steer a velocity toward a target (null = pull up). Turning costs the same as speeding up, so he rounds a corner. */
export function steerVelocity(vel: Vec3, pos: Vec3, target: Vec3 | null, cruise: number, dt: number): Vec3 {
  let want: Vec3 = [0, 0, 0];
  if (target) {
    const dx = target[0] - pos[0], dz = target[2] - pos[2], d = Math.hypot(dx, dz);
    // The speed he can still stop from, with a little in hand.
    const speed = d < 0.05 ? 0 : Math.min(cruise, Math.sqrt(2 * AGILE.brake * d) * 0.75);
    if (speed > 0) want = [dx / d * speed, 0, dz / d * speed];
  }
  const ex = want[0] - vel[0], ez = want[2] - vel[2], e = Math.hypot(ex, ez);
  const slowing = Math.hypot(want[0], want[2]) < Math.hypot(vel[0], vel[2]);
  const max = (slowing ? AGILE.brake : AGILE.accel) * dt;
  return e <= max ? want : [vel[0] + ex / e * max, 0, vel[2] + ez / e * max];
}

/** What he can make of his speed across his own facing: legs that must not cross only shuffle sideways. */
export function sidewaysShare(at: { pos: Vec3; target: Vec3 | null }, yaw: number): number {
  if (!at.target) return 1;
  const [x, , z] = rotateYaw(sub(at.target, at.pos), -yaw), d = Math.hypot(x, z);
  return d < 1e-6 ? 1 : 1 - AGILE.sidewaysLoss * (x / d) ** 2;
}

export function drive(pos: Vec3, vel: Vec3, bounds: WanderBounds, dt: number): Vec3 {
  return [clamp(pos[0] + vel[0] * dt, bounds.minX, bounds.maxX), pos[1], clamp(pos[2] + vel[2] * dt, bounds.minZ, bounds.maxZ)];
}

/** A foot's place ahead of the hips in the fighting stance (at once the firing pose's own: he steps to it, not after
 *  it), closing up as he gets moving (`left` = the gun's support side). */
export const splitStance = (s: AgileState, left: boolean): number =>
  (s.taking ? FIRE_STANCE[s.taking].split[left ? 0 : 1] : AGILE.split[left ? 0 : 1] * s.hunch)
  * (planting(s) ? 1 : 1 - smooth01(Math.hypot(travel(s)[0], travel(s)[2]) / 0.8));

/** Pulling up into a planted firing pose: his feet go to their places in it, even the one already in the air. */
export const planting = (s: AgileState): boolean => s.taking !== null && s.taking !== 'hip';

/** A value of his ordinary hunch, moved toward the firing pose's by how far he is into it. */
function posed(s: AgileState, plain: number, of: (p: (typeof FIRE_STANCE)[FirePose]) => number): number {
  let out = plain;
  for (const p of POSES) out += s.pose[p].x * (of(FIRE_STANCE[p]) - plain);
  return out;
}

/** How far he is down in a pose his other ducks must not add to (0..1). */
export const lowShare = (s: AgileState): number => clamp(s.pose.kneel.x + s.pose.low.x, 0, 1);

/** How far the right foot is up on its toes behind him (0..1): kneeling, and only once the foot is back there. */
export function kneelingFoot(s: AgileState, foot: Vec3, pelvis: Vec3, yaw: number): number {
  return s.pose.kneel.x < 0.01 ? 0 : smooth01(s.pose.kneel.x) * smooth01(-rotateYaw(sub(foot, pelvis), -yaw)[2] / 0.3);
}

/** 0 at a walk, 1 at a full run. */
export const runShare = (speed: number) => smooth01((speed - AGILE.walkAt) / (AGILE.runAt - AGILE.walkAt));

export function stepAgile(prev: AgileState, vel: Vec3, stumble: StumbleState, input: { dt: number; turn?: number; fired: boolean; alert: boolean; pose?: FirePose | null }): AgileState {
  const { dt } = input;
  const speed = Math.hypot(vel[0], vel[2]), run = runShare(speed), H = AGILE.hunch;
  const moving = smooth01(speed / 0.8);
  const want = input.alert ? H.still + (H.walk + (H.run - H.walk) * run - H.still) * moving : 0;
  const a = 1 - Math.exp(-dt / AGILE.lagSec);
  const pose = noPose();
  for (const p of POSES) pose[p] = settle(prev.pose[p], input.pose === p ? 1 : 0, dt);
  return {
    pose,
    taking: input.pose ?? null,
    vel,
    smooth: [prev.smooth[0] + (vel[0] - prev.smooth[0]) * a, 0, prev.smooth[2] + (vel[2] - prev.smooth[2]) * a],
    hunch: prev.hunch + (want - prev.hunch) * (1 - Math.exp(-AGILE.hunchRate * dt)),
    turn: input.turn ?? 0,
    t: prev.t + dt,
    recoil: stepGunRecoil(prev.recoil, dt, input.fired),
    stumble,
  };
}

export interface AgilePose {
  /** Hips down (m), on top of the stance's own drop. */
  drop: number;
  /** The part of it the firing pose adds to the hunch. */
  poseDrop: number;
  /** Body-local shift of everything the pelvis carries (m). */
  shift: Vec3;
  /** Trunk forward pitch, sideways roll and turn about the spine; the pelvis's own turn (rad). */
  pitch: number;
  roll: number;
  twist: number;
  hipTwist: number;
  /** Head pitch relative to the trunk (rad, + = down). */
  nod: number;
  /** Recoil share for the carry (rad). */
  arm: number;
  /** Thrown off balance: how far each arm is flung off the gun (0..1), and their beat against his steps (-1..1). */
  openL: number;
  openR: number;
  wave: number;
}

/** `side` is the sign of the LEFT hip's x in body space; the right is its mirror. */
export function agilePose(s: AgileState, yaw: number, footwork: SoldierFootwork | undefined, side: number): AgilePose {
  const local = rotateYaw(s.vel, -yaw), was = rotateYaw(s.smooth, -yaw), r = s.recoil.x;
  const moving = rotateYaw(travel(s), -yaw), pace = Math.hypot(moving[0], moving[2]);
  const run = runShare(pace);
  const amount = smooth01(pace / 1.2) * (0.45 + 0.55 * run);
  // A side-step has no hips to swing: the shift would only carry him off his feet.
  const ahead = Math.abs(moving[2]) / (pace || 1);
  let apart = 0, weight = 0;
  if (footwork) {
    const span = rotateYaw(sub(footwork.feet[0], footwork.feet[1]), -yaw);
    apart = clamp(span[2] / 0.55, -1, 1);          // +1: the left foot leads
    if (footwork.swing) {
      const u = clamp(footwork.swing.age / (footwork.swing.sec ?? 0.18), 0, 1);
      weight = Math.sin(Math.PI * u) * (footwork.swing.side === 0 ? -side : side);
    }
  }
  const hurt = stumblePose(s.stumble, yaw, apart);
  const breath = Math.sin(2 * Math.PI * AGILE.breath.hz * s.t) * AGILE.breath.pitch * (1 - amount);
  const plainDrop = AGILE.hunchDrop * s.hunch, down = posed(s, plainDrop, p => p.drop);
  const lean = posed(s, AGILE.hunchLean * s.hunch, p => p.lean), knee = s.pose.kneel.x;
  return {
    // Down on a knee there is nothing left to sink into.
    drop: down + AGILE.bob * amount * (1 - Math.abs(apart)) + (HIP_SINK * r.hips + hurt.buckle) * (1 - clamp(knee, 0, 1)),
    poseDrop: down - plainDrop,
    shift: [AGILE.sway * weight * amount * ahead, 0, -HIP_BACK * r.hips],
    pitch: lean + clamp(local[2] * AGILE.speedLean + (local[2] - was[2]) * AGILE.pushLean, -0.12, 0.3)
      - r.trunk + breath + hurt.pitch,
    roll: clamp(-(local[0] - was[0]) * AGILE.pushLean, -0.14, 0.14) + r.roll + hurt.roll,
    // rotateYaw by +a carries +x to -z: this sign brings the leading foot's hip forward and the shoulders against it.
    twist: side * (AGILE.shoulderSwing * apart * amount - r.twist - posed(s, 0, p => p.turn)) + hurt.twist,
    hipTwist: -side * AGILE.hipSwing * apart * amount + 0.3 * hurt.twist,
    nod: r.head + hurt.nod - 0.88 * lean,
    arm: r.arm,
    openL: hurt.armL,
    openR: hurt.armR,
    wave: hurt.wave,
  };
}
