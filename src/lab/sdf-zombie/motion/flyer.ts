// src/lab/sdf-zombie/motion/flyer.ts
//
// THE FLYER'S BODY (MotionProfile.flyer, the homunculus): a hard skull carried as one piece, and a spine that trails it.
//
// As with the stalker, nothing here is an offset on a walk: every rig point is placed. The head is a rigid frame at the
// height its mind flies at (flyer-brain.ts), pitched, rolled and shaken by what it is doing; the chain of `hem` joints
// hangs off it and is dragged through the air behind. Pure and deterministic. Body-local axes: +x its left, +z ahead.
import type { FlyCommand } from '../flyer-brain';
import type { GaitJointName } from '../gait';
import { rotateYaw } from '../gait';
import type { Vec3 } from '../types';
import { add, len, qFromAxisAngle, qMul, qRotate, scale, sub } from '../vec';
import type { MotionJoints } from './joints';
import { clamp, smooth01 } from './tuning';

export const FLYER_BODY = {
  /** Nose up through the windup, nose down in the charge (rad). */
  rear: 0.62, lunge: 0.2,
  /** The shake of a windup at its height: how far (m, rad) and how fast (Hz). */
  shake: { move: 0.014, turn: 0.07, hz: 19 },
  /** It leans into a turn: rad per m/s of sideways speed, and at most this. */
  bank: 0.085, bankMax: 0.38,
  /** Knocked off a wall it rolls right over this many times. */
  tumble: 1,
  /** How fast its attitude follows (1/s), and the charge's, which has to snap. */
  ease: 9, snap: 24,
  /** The tail: how fast it swings back under it (1/s), and what the air does to it (share of its speed). */
  tail: { ease: 7, drag: 0.075, wag: 0.035, wagHz: 1.7 },
  /** A hit jolts it back: rad for a light one, and how fast that settles (1/s). */
  jolt: 0.35, joltDie: 7,
} as const;

/** The dragged chain, from the skull out (gait/joints.ts). */
const TAIL: readonly GaitJointName[] = ['hem', 'hem2', 'hem3'];

export interface FlyerBody {
  pitch: number;
  roll: number;
  t: number;
  /** The chain's points, world; null before the first step. */
  tail: Vec3[] | null;
  jolt: number;
  joltSide: number;
  /** Which way it tumbles. */
  spin: 1 | -1;
}
export const makeFlyerBody = (): FlyerBody => ({ pitch: 0, roll: 0, t: 0, tail: null, jolt: 0, joltSide: 0, spin: 1 });

export interface FlyerBodyInput {
  dt: number;
  root: Vec3;
  yaw: number;
  joints: MotionJoints;
  cmd: FlyCommand;
  /** This step's shot, which way it went. */
  hit: { dirWorld: Vec3; heavy: boolean } | null;
}

const ease = (v: number, want: number, rate: number, dt: number): number => want + (v - want) * Math.exp(-rate * dt);

export function stepFlyerBody(was: FlyerBody, input: FlyerBodyInput): { state: FlyerBody; targets: Vec3[] } {
  const { dt, root, yaw, joints, cmd, hit } = input, B = FLYER_BODY, t = was.t + dt;
  const local = rotateYaw(cmd.vel, -yaw);
  let jolt = was.jolt * Math.exp(-B.joltDie * dt), joltSide = was.joltSide * Math.exp(-B.joltDie * dt), spin = was.spin;
  if (hit) {
    const from = rotateYaw(hit.dirWorld, -yaw), k = hit.heavy ? 2 : 1;
    jolt = clamp(jolt + from[2] * B.jolt * k, -0.9, 0.9);
    joltSide = clamp(joltSide - from[0] * B.jolt * k, -0.9, 0.9);
    spin = from[0] > 0 ? -1 : 1;
  }
  const bank = clamp(-local[0] * B.bank, -B.bankMax, B.bankMax);
  let pitch = cmd.aim, roll = bank, rate: number = B.ease, rear = 0;
  if (cmd.mode === 'windup') { rear = smooth01(clamp(cmd.phase / 0.75, 0, 1)); pitch = cmd.aim - B.rear * rear; }
  else if (cmd.mode === 'charge') { pitch = cmd.aim + B.lunge; roll = 0; rate = B.snap; }
  const state: FlyerBody = {
    t, jolt, joltSide, spin, tail: null,
    pitch: ease(was.pitch, pitch, rate, dt), roll: ease(was.roll, roll, rate, dt),
  };
  // Off the wall: one whole turn that runs down, so it ends level.
  const over = cmd.mode === 'stunned' ? 1 - (1 - cmd.phase) ** 2 : 0;
  const shake = cmd.mode === 'windup' ? cmd.phase * cmd.phase : 0, w = 2 * Math.PI * B.shake.hz * t;
  const turn = (axis: Vec3, by: number) => qFromAxisAngle(axis, by);
  const q = qMul(turn([0, 1, 0], yaw + shake * B.shake.turn * Math.sin(w)),
    qMul(turn([1, 0, 0], state.pitch - jolt),
      turn([0, 0, 1], state.roll + joltSide + spin * over * 2 * Math.PI * B.tumble + shake * B.shake.turn * Math.sin(w * 1.31 + 1))));
  const centre = joints.base[joints.index.pelvis]!;
  const at: Vec3 = [root[0] + shake * B.shake.move * Math.sin(w * 0.9), cmd.y + shake * B.shake.move * Math.sin(w * 1.17 + 2), root[2] + shake * B.shake.move * Math.cos(w)];
  const placed = (i: number): Vec3 => add(at, qRotate(q, sub(joints.base[i]!, centre)));
  const targets = joints.names.map((_, i) => placed(i));

  // The chain hangs where the skull holds it, blown back by the air, and never stretches.
  const chain = TAIL.map(n => joints.index[n]).filter((i): i is number => i !== undefined);
  if (chain.length) {
    const neck = joints.index.hips ?? joints.index.pelvis;
    let hold = targets[neck]!, holdBase = joints.base[neck]!;
    state.tail = chain.map((i, n) => {
      const reach = len(sub(joints.base[i]!, holdBase)), deep = n + 1;
      const wag = B.tail.wag * deep * Math.sin(2 * Math.PI * B.tail.wagHz * t - n * 0.9);
      const want = add(placed(i), add(scale(cmd.vel, -B.tail.drag * deep), rotateYaw([wag, 0, 0], yaw)));
      const before = was.tail?.[n] ?? want, k = Math.exp(-B.tail.ease * dt / Math.sqrt(deep));
      const loose: Vec3 = [want[0] + (before[0] - want[0]) * k, want[1] + (before[1] - want[1]) * k, want[2] + (before[2] - want[2]) * k];
      const off = sub(loose, hold), l = len(off);
      const p = l > 1e-6 ? add(hold, scale(off, reach / l)) : placed(i);
      targets[i] = p; hold = p; holdBase = joints.base[i]!;
      return p;
    });
  }
  return { state, targets };
}
