// src/lab/sdf-zombie/soldier-footwork.ts
//
// Soldier footwork controller: alternating foot swings and planted feet that follow the root (stepSoldierFootwork).

import type { Vec3 } from './types';
import { add, len, lerp, sub } from './vec';
import { rotateYaw } from './gait';

type Side = 0 | 1;

export interface SoldierFootwork {
  root: Vec3;
  feet: [Vec3, Vec3];
  /** `sec` is the step's own length, fixed at lift-off; absent = STEP.duration. */
  swing: { side: Side; from: Vec3; to: Vec3; age: number; sec?: number } | null;
  next: Side;
  /** Controller intent, independent of waiting for a supporting foot. */
  driveSpeed: number;
}

interface FootworkInput {
  fromRoot: Vec3;
  desiredRoot: Vec3;
  yaw: number;
  feet: [Vec3, Vec3];
  /** Body-local anchors, with absolute standing height in Y. */
  hips: [Vec3, Vec3];
  homes: [Vec3, Vec3];
  reach: [number, number];
  lift: [number, number];
  /** Choose the next step's duration at toe-off. Changes in speed must
   * never retime the foot that's already in the air. */
  duration?: number;
  /** Per-side stride reach, used by persistent injury shuffles. */
  stepScale?: [number, number];
  groundY: number;
  dt: number;
  /** AGILE gait (motion/agile.ts): longer steps that land AHEAD of the body, quickening and lifting into a run.
   *  Absent = the short combat shuffle every other family member keeps. */
  agile?: boolean;
  /** The widest stance he may take standing still (m); absent = .64. A kneel spreads the feet further. */
  stillSpan?: number;
  /** A foot that landed past the leg's reach may still be walked toward (the agile gait always may). */
  catchUp?: boolean;
  /** He is pulling up into a firing stance: a step in the air turns for its place in it. */
  planting?: boolean;
}

const STEP = { duration: .18, trigger: .065, minLane: .065 } as const;
const AGILE_STEP = { walkSec: .25, runSec: .2, walkAt: 1.2, runAt: 3, lead: 1.5, maxSpan: 1.2, runTrack: .5, heelKick: .13, stanceSec: .19, hurry: 2.6, aimUntil: .75 } as const;

/** Alternating, distance-triggered walking and combat steps. A support is a fixed WORLD
 * contact. If the body outruns that contact it waits for the swing to finish;
 * moving the support to catch the body is precisely the old floor glide. */
export function stepSoldierFootwork(previous: SoldierFootwork | undefined, input: FootworkInput): SoldierFootwork {
  const { fromRoot, desiredRoot, yaw, groundY, dt } = input;
  const delta = sub(desiredRoot, fromRoot);
  const speed = dt > 0 ? Math.hypot(delta[0], delta[2]) / dt : 0;
  const run = input.agile ? Math.min(1, Math.max(0, (speed - AGILE_STEP.walkAt) / (AGILE_STEP.runAt - AGILE_STEP.walkAt))) : 0;
  const duration = input.agile && speed < .04 ? AGILE_STEP.stanceSec : input.agile ? AGILE_STEP.walkSec + (AGILE_STEP.runSec - AGILE_STEP.walkSec) * run : input.duration ?? STEP.duration;
  // A step landing under where the body WILL be always trails it. Half a stride more puts the foot out in front.
  const lead = input.agile ? AGILE_STEP.lead : 1;
  const ahead: Vec3 = dt > 0 ? [delta[0] * duration * lead / dt, 0, delta[2] * duration * lead / dt] : [0, 0, 0];
  // The faster he goes the narrower his track.
  const track = 1 - (1 - AGILE_STEP.runTrack) * run;
  const homes = input.homes.map(p => add(fromRoot, rotateYaw([p[0] * track, p[1], p[2]], yaw)));
  // Collision/crowd corrections may have translated the whole actor since
  // the last step. Rebase its contacts by exactly that external correction.
  const shift = previous ? sub(fromRoot, previous.root) : [0, 0, 0] as Vec3;
  const feet: [Vec3, Vec3] = previous
    ? [add(previous.feet[0], shift), add(previous.feet[1], shift)]
    : input.feet.map(p => [p[0], groundY, p[2]] as Vec3) as [Vec3, Vec3];
  let swing = previous?.swing
    ? { ...previous.swing, from: add(previous.swing.from, shift), to: add(previous.swing.to, shift) } : null;
  const localTravel = rotateYaw(delta, -yaw);
  let next: Side = previous?.next ?? (input.homes[0][0] * localTravel[0] > 0 ? 0 : 1);

  /** Where a step comes down, given the foot it leaves the weight on and how far ahead of the body to reach. */
  const landing = (side: Side, reachAhead: Vec3): Vec3 => {
    const support = feet[side === 0 ? 1 : 0];
    const across = rotateYaw(sub(add(homes[side]!, reachAhead), support), -yaw);
    const sign = Math.sign(input.homes[side][0]);
    const x = sign * Math.max(.14, sign * across[0]);
    const span = Math.hypot(x, across[2]);
    // Sideways he still shuffles: only TRAVEL along his facing may open a step up.
    const most = input.agile && speed > .04
      ? .64 + (AGILE_STEP.maxSpan - .64) * Math.abs(localTravel[2]) / Math.hypot(localTravel[0], localTravel[2]) : input.stillSpan ?? .64;
    const scale = span > most ? most / span : 1;
    const target = add(support, rotateYaw([x * scale, across[1], across[2] * scale], yaw));
    return [target[0], groundY, target[2]];
  };

  /** Seconds the body can keep this velocity before the foot it stands on is out of reach or in its way. */
  const supportLasts = (side: Side, most: number): number => {
    const holds = (t: number): boolean => {
      const root = add(fromRoot, [delta[0] * t / dt, 0, delta[2] * t / dt]);
      const lane = Math.sign(input.homes[side][0]) * rotateYaw(sub(feet[side], root), -yaw)[0];
      return lane >= STEP.minLane && len(sub(feet[side], add(root, rotateYaw(input.hips[side], yaw)))) <= input.reach[side];
    };
    if (holds(most)) return most;
    let lo = 0, hi = most;
    for (let i = 0; i < 8; i++) { const mid = (lo + hi) / 2; if (holds(mid)) lo = mid; else hi = mid; }
    return lo;
  };

  if (swing) {
    let rate = 1;
    if (input.agile && dt > 0) {
      // A step begun slowly has to keep up with a body that has since sped up: it takes the pace of the moment,
      // lands before the leg he stands on runs out, and reaches for where he is going NOW.
      const sec = swing.sec ?? duration, left = Math.max(0, sec - swing.age);
      rate = Math.max(1, sec / duration);
      if (speed > .04 && left > 0) rate = Math.min(AGILE_STEP.hurry, Math.max(rate, left / Math.max(1e-4, supportLasts(swing.side === 0 ? 1 : 0, left))));
      if ((speed > .04 || input.planting) && swing.age / sec < AGILE_STEP.aimUntil) {
        const t = left / rate + (lead - 1) * duration, stepScale = input.stepScale?.[swing.side] ?? 1;
        swing.to = landing(swing.side, [delta[0] * t * stepScale / dt, 0, delta[2] * t * stepScale / dt]);
      }
    }
    swing.age += Math.max(0, dt) * rate;
    const seconds = swing.sec ?? STEP.duration;
    // Twelve 60 Hz ticks add to just under 0.2. Touch down on that tick.
    const u = swing.age >= seconds - 1e-9 ? 1 : swing.age / seconds;
    // A definite lift, transfer and touchdown; no spring chasing a curve.
    const p = lerp(swing.from, swing.to, u * u * (3 - 2 * u));
    // At a run the heel comes up behind first, then the foot reaches through low.
    const kick = AGILE_STEP.heelKick * run * Math.sin(Math.PI * Math.pow(u, 0.7));
    feet[swing.side] = [p[0], groundY + input.lift[swing.side] * Math.sin(Math.PI * u) + kick, p[2]];
    if (u === 1) {
      feet[swing.side] = swing.to;
      next = swing.side === 0 ? 1 : 0;
      swing = null;
    }
  }

  if (!swing) {
    const error = (side: Side) => len(sub(feet[side], add(homes[side]!, [ahead[0] * .5, 0, ahead[2] * .5])));
    const other: Side = next === 0 ? 1 : 0;
    // Taking up a stance, the foot with further to go moves first.
    if ((speed < .04 || input.planting) && (error(next) < STEP.trigger || (input.agile && error(other) > error(next) + .1))) next = other;
    if (error(next) > STEP.trigger) {
      const stepScale = input.stepScale?.[next] ?? 1;
      const target = landing(next, [ahead[0] * stepScale, 0, ahead[2] * stepScale]);
      swing = { side: next, from: feet[next], to: target, age: 0,
        ...(input.agile || input.duration !== undefined ? { sec: duration } : {}) };
    }
  }

  const fits = (root: Vec3): boolean => {
    for (const side of [0, 1] as const) {
      if (swing?.side !== side) {
        const hip = add(root, rotateYaw(input.hips[side], yaw));
        const out = len(sub(feet[side], hip));
        // A long step can land past the leg's reach when the body was held up. Coming TOWARD that foot is always
        // allowed, or neither could ever move again.
        if (out > input.reach[side] + 1e-6 && !((input.agile || input.catchUp)
          && out < len(sub(feet[side], add(fromRoot, rotateYaw(input.hips[side], yaw)))))) return false;
      }
      const sign = Math.sign(input.homes[side][0]);
      const oldLane = sign * rotateYaw(sub(feet[side], fromRoot), -yaw)[0];
      // A turning body may already be across a lane; let the next step
      // correct that. Ordinary lateral travel never drags a foot across it.
      if (oldLane >= STEP.minLane && sign * rotateYaw(sub(feet[side], root), -yaw)[0] < STEP.minLane) return false;
    }
    return true;
  };
  let root = desiredRoot;
  if (!fits(root)) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (fits(lerp(fromRoot, desiredRoot, mid))) lo = mid; else hi = mid;
    }
    root = lerp(fromRoot, desiredRoot, lo);
  }
  return { root, feet, swing, next, driveSpeed: speed };
}
